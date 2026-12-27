// What a start makes in PostgreSQL and what an app's migrations did, as `src/store/sqlite/migrations.ts` tells them apart on SQLite: a start
// drops what the last one made, and leaves the rest alone. A copy of the schema, which is its tables and their rows, is given
// what the migrations made: its views, triggers and functions.
import type { TransactionSQL } from "bun";

import { changedByAnother, OVERRIDABLE, STARTS } from "../sqlite/migrations.ts";
import { qi } from "./sql.ts";

/** The app's SQL on PostgreSQL: as it is, or as the schema says it. */
export type PgAppSql = string | ((tx: TransactionSQL) => string | Promise<string>);

export const evalAppSql = async (sql: PgAppSql, tx: TransactionSQL) =>
  typeof sql === "function" ? await sql(tx) : sql;

/** A view, a trigger or a function that stands in a schema: no other has its `key`, and `sql` makes it in whichever schema is
 * asked. `oid` and `rev` (a view's `_RETURN` rule transaction id) identify whether a migration replaced it. */
type Standing = {
  key: string;
  type: "view" | "trigger" | "function";
  name: string;
  on: string | null;
  oid: number;
  rev: string | null;
  sql: string;
};

const TRIGGER_MODE: Record<string, string> = { D: "disable", A: "enable always", R: "enable replica" };

/** What stands in `schema`. Catboat's own triggers aren't an app's to make. Non-default trigger firing modes (`D`, `A`, `R`)
 * are kept with the trigger's definition so a copy preserves them. */
async function standing(tx: TransactionSQL, schema: string, withCatboatTriggers = false) {
  const all = (await tx`
    with here as (select oid from pg_namespace where nspname = ${schema})
    select 'view' as type, c.relname as name, null as on, '' as args, c.oid::int as oid,
      (select r.xmin::text from pg_rewrite r where r.ev_class = c.oid and r.rulename = '_RETURN') as rev,
      null::text as enabled,
      format('create view %I%s as %s', c.relname,
        ' with (' || array_to_string(c.reloptions, ', ') || ')', pg_get_viewdef(c.oid)) as sql
    from pg_class c join here on here.oid = c.relnamespace where c.relkind = 'v'
    union all
    select 'trigger', t.tgname, c.relname, '', t.oid::int, t.xmin::text, t.tgenabled::text, pg_get_triggerdef(t.oid, true)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join here on here.oid = c.relnamespace
    where not t.tgisinternal and (${withCatboatTriggers} or t.tgname !~ '^catboat_')
    union all
    select 'function', p.proname, null, format('(%s)', pg_get_function_identity_arguments(p.oid)), p.oid::int, p.xmin::text, null,
      pg_get_functiondef(p.oid)
    from pg_proc p join here on here.oid = p.pronamespace where p.prokind <> 'a'
    order by oid
  `) as (Omit<Standing, "key"> & { args: string; enabled: string | null })[];
  // a function alone is said with its schema, and with a search path where it was made with one (`from current`)
  return all.map(({ type, name, on, args, oid, rev, enabled, sql }): Standing => {
    const mode = type === "trigger" && enabled ? TRIGGER_MODE[enabled] : undefined;
    return {
      key: `${type} ${name}${on ? ` on ${on}` : args}`,
      type,
      name,
      on,
      oid,
      rev,
      sql:
        type === "function"
          ? sql
              .replace(/^(create or replace \w+ )(?:"(?:[^"]|"")+"|[^".]+)\./i, "$1")
              .replace(`\n SET search_path TO '${schema}'\n`, "\n SET search_path FROM CURRENT\n")
          : mode
            ? `${sql}; alter table ${qi(on!)} ${mode} trigger ${qi(name)}`
            : sql,
    };
  });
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

/** Core CatBoat views, triggers and functions recreated outside `STARTS` that an assembly migration must never replace
 * or drop. Per-table `catboat_touched_*` triggers are excluded so app tables can be renamed or dropped;
 * `installPgTriggers()` reconciles them after the migration. */
const CORE_PG = (it: Standing) =>
  (it.name.startsWith("catboat_") && !(it.type === "trigger" && it.name.startsWith("catboat_touched_"))) ||
  (it.type === "view" && ["asks", "member_links", "members"].includes(it.name));

/** Run an assembly's migration `work` on PostgreSQL, and refuse where it dropped or replaced a non-overridable start-made
 * or core CatBoat view, trigger or function, put a new trigger on one, or created a new trigger named `catboat_*`.
 * Replacing an overridable default view (`link`, `doc_members`, `approvers`, `auditors`) promotes it out of `STARTS` so
 * future starts leave it alone. */
export async function guardAssemblyMigrationPg(
  tx: TransactionSQL,
  schema: string,
  work: () => Promise<unknown>,
  refuse: (name: string, kind: string, onView?: string) => Error,
) {
  const { remade = [] } = await told(tx, schema);
  const beforeAll = await standing(tx, schema, true);
  const remadeKeys = new Set(remade.map(({ key }) => key));
  const was = new Map(beforeAll.filter((it) => remadeKeys.has(it.key) || CORE_PG(it)).map((it) => [it.key, it]));
  const beforeTriggerOids = new Set(beforeAll.filter((it) => it.type === "trigger").map(({ oid }) => oid));
  await work();
  const now = await standing(tx, schema, true);
  const present = new Set<string>();
  const promoted = new Set<string>();
  for (const it of now) {
    present.add(it.key);
    const had = was.get(it.key);
    if (had && (it.oid !== had.oid || it.rev !== had.rev)) {
      if (OVERRIDABLE.has(it.key)) promoted.add(it.key);
      else throw refuse(it.name, it.type);
    }
  }
  for (const [key, had] of was) {
    if (present.has(key) || key === "view docs") continue;
    if (had.type === "trigger" && had.on && promoted.has(`view ${had.on}`)) continue;
    throw refuse(had.name, had.type);
  }
  for (const it of now) {
    if (!was.has(it.key) && it.type === "trigger" && it.on) {
      const target = `view ${it.on}`;
      if (was.has(target) && !promoted.has(target)) throw refuse(it.name, it.type, it.on);
      if (it.name.startsWith("catboat_") && !beforeTriggerOids.has(it.oid)) throw refuse(it.name, it.type);
    }
  }
  if (promoted.size) {
    const kept = remade.map(({ key }) => key).filter((k) => !promoted.has(k));
    await keep(tx, kept);
  }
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

/** Run legacy live-SQL promotion `work`, and unmark any function it creates or replaces from `STARTS` so `makingPg`
 * keeps it as a migrated function rather than a start-made one. */
export async function promotePg(tx: TransactionSQL, schema: string, work: () => Promise<void>) {
  const { remade = [] } = await told(tx, schema);
  const before = new Map(remade.filter(({ type }) => type === "function").map((it) => [it.key, it]));
  await work();
  const after = await standing(tx, schema);
  const promoted = new Set(
    after
      .filter(({ type, key, oid, rev }) => {
        if (type !== "function") return false;
        const had = before.get(key);
        return had && (oid !== had.oid || rev !== had.rev);
      })
      .map(({ key }) => key),
  );
  if (promoted.size)
    await keep(
      tx,
      remade.map(({ key }) => key).filter((k) => !promoted.has(k)),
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
