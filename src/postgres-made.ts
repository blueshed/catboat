// What a start makes in PostgreSQL and what an app's migrations did, as `src/migrations.ts` tells them apart on SQLite: a start
// drops what the last one made, and leaves the rest alone. A copy of the schema, which is its tables and their rows, is given
// what the migrations made: its views, triggers and functions.
import type { TransactionSQL } from "bun";

import { changedByAnother, STARTS } from "./migrations.ts";
import { qi } from "./postgres-sql.ts";

/** A view, a trigger or a function that stands in a schema: no other has its `key`, and `sql` makes it in whichever schema is
 * asked. */
type Standing = { key: string; type: "view" | "trigger" | "function"; name: string; on: string | null; sql: string };

/** What stands in `schema`. Catboat's own triggers aren't an app's to make, and one that is disabled does nothing. */
async function standing(tx: TransactionSQL, schema: string) {
  const all = (await tx`
    with here as (select oid from pg_namespace where nspname = ${schema})
    select 'view' as type, c.relname as name, null as on, '' as args, c.oid, format('create view %I%s as %s', c.relname,
      ' with (' || array_to_string(c.reloptions, ', ') || ')', pg_get_viewdef(c.oid)) as sql
    from pg_class c join here on here.oid = c.relnamespace where c.relkind = 'v'
    union all
    select 'trigger', t.tgname, c.relname, '', t.oid, pg_get_triggerdef(t.oid, true)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join here on here.oid = c.relnamespace
    where not t.tgisinternal and t.tgname !~ '^catboat_' and t.tgenabled <> 'D'
    union all
    select 'function', p.proname, null, format('(%s)', pg_get_function_identity_arguments(p.oid)), p.oid, pg_get_functiondef(p.oid)
    from pg_proc p join here on here.oid = p.pronamespace where p.prokind <> 'a'
    order by oid
  `) as (Omit<Standing, "key"> & { args: string })[];
  // a function alone is said with its schema, and with a search path where it was made with one (`from current`)
  return all.map(({ type, name, on, args, sql }): Standing => ({
    key: `${type} ${name}${on ? ` on ${on}` : args}`,
    type,
    name,
    on,
    sql:
      type === "function"
        ? sql
            .replace(/^(create or replace \w+ )(?:"(?:[^"]|"")+"|[^".]+)\./i, "$1")
            .replace(`\n SET search_path TO '${schema}'\n`, "\n SET search_path FROM CURRENT\n")
        : sql,
  }));
}

/** What stands in `schema`, as what the last start made (`remade`) and what migrations did (`migrated`). A start before 0.5.0
 * made every one, `asks` among them, and kept no record of it. */
async function told(tx: TransactionSQL, schema: string) {
  const [last] = (await tx.unsafe(`select made from ${qi(schema)}.catboat_forward where name = $1`, [STARTS])) as {
    made: string;
  }[];
  const its = new Set(JSON.parse(last?.made ?? "[]") as string[]);
  const all = await standing(tx, schema);
  const every = !last && all.some(({ key }) => key === "view asks");
  return Object.groupBy(all, ({ key }) => (every || its.has(key) ? "remade" : "migrated"));
}

/** What a copy of `schema` is given beside its tables: all that stands but what a start makes, which it makes there too. */
export const migratedPg = async (tx: TransactionSQL, schema: string) => (await told(tx, schema)).migrated ?? [];

/** Keep what a start made, by its `key`s. */
const keep = (tx: TransactionSQL, keys: string[]) =>
  tx`insert into catboat_forward (name, made) values (${STARTS}, ${JSON.stringify(keys)})
    on conflict (name) do update set made = excluded.made`;

/** The names of the views in the schema that `tx` is on. */
export async function viewsPg(tx: TransactionSQL) {
  const all = (await tx`select viewname as name from pg_views where schemaname = current_schema()`) as {
    name: string;
  }[];
  return new Set(all.map(({ name }) => name));
}

/** Drop the views and triggers that the last start made. A function stays, as a table may be made with one: it is replaced. */
export async function dropMadePg(tx: TransactionSQL, schema: string) {
  const { remade = [], migrated = [] } = await told(tx, schema);
  for (const { type, name, on } of remade)
    if (type === "trigger") await tx.unsafe(`drop trigger ${qi(name)} on ${qi(schema)}.${qi(on!)}`);
  const views = remade.filter(({ type }) => type === "view").map(({ name }) => name);
  // its triggers go with a view
  const lost = migrated.find(({ on }) => on && views.includes(on));
  if (lost) throw new Error(changedByAnother(lost.name));
  if (views.length) await tx.unsafe(`drop view ${views.map((name) => `${qi(schema)}.${qi(name)}`).join(", ")}`);
  await keep(
    tx,
    remade.filter(({ type }) => type === "function").map(({ key }) => key),
  );
}

/** Do a start's `work`, and keep what it made for the next to drop. What a migration made it leaves as it is. */
export async function makingPg(tx: TransactionSQL, schema: string, work: () => Promise<unknown>) {
  const { migrated = [] } = await told(tx, schema);
  await work();
  const all = new Map((await standing(tx, schema)).map(({ key, sql }) => [key, sql]));
  for (const { key, name, sql } of migrated) {
    if (all.get(key) !== sql) throw new Error(changedByAnother(name));
    all.delete(key);
  }
  await keep(tx, [...all.keys()]);
}

/** Make in this copy what migrations made in the schema it is of. One may read another made after it, as a view changed since
 * does: each that can't be made yet waits for the rest. */
export async function copyMadePg(tx: TransactionSQL, all: Standing[]) {
  await tx.unsafe(`set local check_function_bodies = off`);
  const kinds = ["function", "view", "trigger"];
  let left = all.toSorted((a, b) => kinds.indexOf(a.type) - kinds.indexOf(b.type));
  while (left.length) {
    const waiting: Standing[] = [];
    let why: unknown;
    for (const it of left)
      await tx
        .savepoint((sp) => sp.unsafe(it.sql))
        .catch((e: unknown) => {
          waiting.push(it);
          why = e;
        });
    if (waiting.length === left.length) throw why;
    left = waiting;
  }
  await tx.unsafe(`set local check_function_bodies = on`);
}
