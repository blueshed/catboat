// Tells what a start makes in a schema from what an app's migrations did, as `src/store/sqlite/migrations.ts` does on SQLite: a
// start first drops what the last one made, by its record of that (`STARTS`), and leaves the rest alone. PostgreSQL has functions
// too, beside views and triggers.
import type { TransactionSQL } from "bun";

import { changedByAnother, OVERRIDABLE, STARTS } from "../sqlite/migrations.ts";
import type { Migrations } from "../store.ts";
import { quoteName } from "./sql.ts";

/** The app's SQL that is run at every start, or a function that reads it from the schema. It has migrations as `SQL` has. */
export type PgAppSql = string | (((tx: TransactionSQL) => string | Promise<string>) & { migrations?: Migrations });

export const evalAppSql = async (sql: PgAppSql, tx: TransactionSQL) =>
  typeof sql === "function" ? await sql(tx) : sql;

/** A view, a trigger or a function. */
type Made = {
  type: "view" | "trigger" | "function";
  name: string;
  /** The table or view that a trigger is on. */
  on: string | null;
  /** Its type and name, with what tells it from another of that name: what it is on, or what it takes. */
  key: string;
  /** With `oid`, these tell it from another made later in its place. */
  oid: number;
  rev: string | null;
  /** Makes it, in whichever schema this is run. */
  sql: string;
};

/** What `alter table` calls each state of a trigger that isn't the usual one. */
const TRIGGER_STATE: Record<string, string> = { D: "disable", A: "enable always", R: "enable replica" };

/** The views, triggers and functions in a schema. catboat's own triggers are left out, unless they are asked for. */
async function objectsIn(tx: TransactionSQL, schema: string, withCatboatTriggers = false): Promise<Made[]> {
  const rows = (await tx`
    with here as (select oid from pg_namespace where nspname = ${schema})
    select 'view' as type, c.relname as name, null as on, '' as takes, c.oid::int as oid,
      (select r.xmin::text from pg_rewrite r where r.ev_class = c.oid and r.rulename = '_RETURN') as rev,
      null::text as state,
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
  `) as (Omit<Made, "key"> & { takes: string; state: string | null })[];
  return rows.map(({ type, name, on, takes, oid, rev, state, sql }) => {
    const its = { type, name, on, oid, rev, key: `${type} ${name}${on ? ` on ${on}` : takes}` };
    if (type === "function") return { ...its, sql: withoutSchema(sql, schema) };
    const change = type === "trigger" && state ? TRIGGER_STATE[state] : undefined;
    return {
      ...its,
      sql: change ? `${sql}; alter table ${quoteName(on!)} ${change} trigger ${quoteName(name)}` : sql,
    };
  });
}

/** A function's SQL with its schema taken out, which PostgreSQL says of a function alone. */
const withoutSchema = (sql: string, schema: string) =>
  sql
    .replace(/^(create or replace \w+ )(?:"(?:[^"]|"")+"|[^".]+)\./i, "$1")
    .replace(`\n SET search_path TO '${schema}'\n`, "\n SET search_path FROM CURRENT\n");

/** What is in the schema, parted into what the last start made (`byStart`) and what a migration did (`byMigration`). */
async function byMaker(tx: TransactionSQL, schema: string): Promise<{ byStart: Made[]; byMigration: Made[] }> {
  const [last] = (await tx.unsafe(`select made from ${quoteName(schema)}.catboat_forward where name = $1`, [
    STARTS,
  ])) as { made: string }[];
  const recorded = new Set(JSON.parse(last?.made ?? "[]") as string[]);
  const all = await objectsIn(tx, schema);
  // before 0.5.0 a start made every one of them, and kept no record of it
  const isOlder = !last && all.some(({ key }) => key === "view asks");
  const isStarts = ({ key }: Made) => isOlder || recorded.has(key);
  return { byStart: all.filter(isStarts), byMigration: all.filter((it) => !isStarts(it)) };
}

const recordStart = (tx: TransactionSQL, keys: string[]) =>
  tx`insert into catboat_forward (name, made) values (${STARTS}, ${JSON.stringify(keys)})
    on conflict (name) do update set made = excluded.made`;

/** The views, triggers and functions that a schema's migrations made. A copy of the schema is given these beside its tables, and a
 * start makes the rest there. */
export const migratedPg = async (tx: TransactionSQL, schema: string) => (await byMaker(tx, schema)).byMigration;

/** The names of the views in the schema that `tx` is in. */
export async function viewsPg(tx: TransactionSQL) {
  const views = (await tx`select viewname as name from pg_views where schemaname = current_schema()`) as {
    name: string;
  }[];
  return new Set(views.map(({ name }) => name));
}

/** Drop the views and triggers that the last start made. Its functions stay, to be replaced, as a table may use one. */
export async function dropMadePg(tx: TransactionSQL, schema: string) {
  const { byStart, byMigration } = await byMaker(tx, schema);
  const inSchema = (name: string) => `${quoteName(schema)}.${quoteName(name)}`;
  for (const { type, name, on } of byStart)
    if (type === "trigger") await tx.unsafe(`drop trigger ${quoteName(name)} on ${inSchema(on!)}`);
  const views = byStart.filter(({ type }) => type === "view").map(({ name }) => name);
  // dropping a view would drop a migration's trigger on it
  const lost = byMigration.find(({ on }) => on && views.includes(on));
  if (lost) throw new Error(changedByAnother(lost.name));
  if (views.length) await tx.unsafe(`drop view ${views.map(inSchema).join(", ")}`);
  await recordStart(
    tx,
    byStart.filter(({ type }) => type === "function").map(({ key }) => key),
  );
}

/** Do the work of a start, and record what it makes for the next to drop. It may not change what a migration made. */
export async function makingPg(tx: TransactionSQL, schema: string, work: () => Promise<unknown>) {
  const { byMigration } = await byMaker(tx, schema);
  await work();
  const now = new Map((await objectsIn(tx, schema)).map(({ key, sql }) => [key, sql]));
  for (const { key, name, sql } of byMigration) {
    if (now.get(key) !== sql) throw new Error(changedByAnother(name));
    now.delete(key);
  }
  await recordStart(tx, [...now.keys()]);
}

const isSame = (a: Made, b: Made) => a.oid === b.oid && a.rev === b.rev;

/** Do some work that may replace a function that a start made. It is then a migration's, and no start makes it again. For an app
 * whose assemblies are from before migrations. */
export async function promotePg(tx: TransactionSQL, schema: string, work: () => Promise<void>) {
  const { byStart } = await byMaker(tx, schema);
  await work();
  const now = new Map((await objectsIn(tx, schema)).map((it) => [it.key, it]));
  const isReplaced = (was: Made) => {
    const it = now.get(was.key);
    return was.type === "function" && it != null && !isSame(was, it);
  };
  if (byStart.some(isReplaced))
    await recordStart(
      tx,
      byStart.filter((it) => !isReplaced(it)).map(({ key }) => key),
    );
}

/** Whether something is catboat's own, and so never an assembly's to change, though no start made it. The triggers that note
 * writes are left out, or an app's tables couldn't be dropped or renamed: they are put right after the migration. */
function isCore({ type, name }: Made) {
  if (type === "view" && ["asks", "member_links", "members"].includes(name)) return true;
  const notesWrites = type === "trigger" && name.startsWith("catboat_touched_");
  return name.startsWith("catboat_") && !notesWrites;
}

/** Run an assembly's migration, and refuse it if it drops, replaces or puts a trigger on what is catboat's or a start's. The four
 * views in `OVERRIDABLE` it may replace, and then they are a migration's. `refuse` makes the error. */
export async function guardAssemblyMigrationPg(
  tx: TransactionSQL,
  schema: string,
  work: () => Promise<unknown>,
  refuse: (name: string, kind: string, onView?: string) => Error,
) {
  const { byStart } = await byMaker(tx, schema);
  const all = await objectsIn(tx, schema, true);
  const startKeys = new Set(byStart.map(({ key }) => key));
  const before = new Map(all.filter((it) => startKeys.has(it.key) || isCore(it)).map((it) => [it.key, it]));
  const oldTriggers = new Set(all.filter(({ type }) => type === "trigger").map(({ oid }) => oid));
  await work();
  const now = new Map((await objectsIn(tx, schema, true)).map((it) => [it.key, it]));

  const replaced = new Set<string>();
  for (const [key, it] of now) {
    const was = before.get(key);
    if (!was || isSame(was, it)) continue;
    if (!OVERRIDABLE.has(key)) throw refuse(it.name, it.type);
    replaced.add(key);
  }
  for (const [key, was] of before) {
    if (now.has(key) || key === "view docs") continue;
    // a view's triggers go with it, and the start makes them again
    if (was.type === "trigger" && replaced.has(`view ${was.on}`)) continue;
    throw refuse(was.name, was.type);
  }
  for (const [key, it] of now) {
    if (before.has(key) || it.type !== "trigger" || !it.on) continue;
    const view = `view ${it.on}`;
    if (before.has(view) && !replaced.has(view)) throw refuse(it.name, it.type, it.on);
    if (it.name.startsWith("catboat_") && !oldTriggers.has(it.oid)) throw refuse(it.name, it.type);
  }
  if (replaced.size)
    await recordStart(
      tx,
      byStart.map(({ key }) => key).filter((key) => !replaced.has(key)),
    );
}

/** Make these in the schema that `tx` is in. One may need another that comes after it, so each that fails is tried again once the
 * rest are made, for as long as any more can be. */
export async function copyMadePg(tx: TransactionSQL, all: Made[]) {
  await tx.unsafe(`set local check_function_bodies = off`);
  const order = ["function", "view", "trigger"];
  let left = all.toSorted((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  while (left.length) {
    const failed: Made[] = [];
    let error: unknown;
    for (const it of left)
      await tx
        .savepoint((sp) => sp.unsafe(it.sql))
        .catch((e: unknown) => {
          failed.push(it);
          error = e;
        });
    if (failed.length === left.length) throw error;
    left = failed;
  }
  await tx.unsafe(`set local check_function_bodies = on`);
}
