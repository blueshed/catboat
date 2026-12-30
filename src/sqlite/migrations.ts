// How a store that exists is brought up to date. A migration is a change to it, SQL or a function, run once on each store and
// recorded there by name (`catboat_forward`). It is never changed after that: another migration, after it, changes what it made.
//
// Views and triggers are made in two ways. catboat makes its own, and each assembly's, again at every start, so a start first
// drops what the last one made, by a record of it (`STARTS`). What a migration made isn't in that record, and is left alone.
import type { Database } from "bun:sqlite";

import type { Migrations } from "../core/store.ts";
import { untold } from "./seal.ts";
import { foldCase, quote } from "./sql.ts";

/** Whether the store has a table or a view of this name, with this column if one is named. */
export const has = (db: Database, table: string, column?: string) =>
  db
    .query<{ name: string }, [string]>(`select name from pragma_table_info(?)`)
    .all(table)
    .some((c) => column == null || c.name === column);

/** Whether a migration has been run. */
export const hasRun = (db: Database, name: string) =>
  !!db.query<unknown, [string]>(`select 1 from catboat_forward where name = ?`).get(name);

/** Record that a migration has been run. It must be in the same transaction. */
export const record = (db: Database, name: string) =>
  void db.run(`insert into catboat_forward (name) values (?)`, [name]);

/** The name of the record of what the last start made. */
export const STARTS = "what a start makes";

/** What is said if a start would change or drop what a migration made. */
export const changedByAnother = (name: string) =>
  `${name} was made by a migration, so it is changed by another (*.sql)`;

/** catboat's own views that an app may have its own of. An assembly's migration drops one and makes another, which is a
 * migration's from then on, and no start makes it again. */
export const OVERRIDABLE = new Set(["view link", "view doc_members", "view approvers", "view auditors"]);

/** A view or a trigger. `rowid` tells one from another made later in its place, and `tbl_name` is the table or view it is on. */
type Made = { rowid: number; type: string; name: string; tbl_name: string; sql: string };
const keyOf = ({ type, name }: Pick<Made, "type" | "name">) => `${type} ${name}`;

const viewsAndTriggers = (on: Database) =>
  on
    .query<Made, []>(
      `select rowid, type, name, tbl_name, sql from main.sqlite_master where type in ('view', 'trigger')`,
    )
    .all();

/** The store's views and triggers, parted into those that the last start made (`byStart`) and those that a migration did. */
function byMaker(on: Database): { byStart: Made[]; byMigration: Made[] } {
  const last = has(on, "catboat_forward", "made")
    ? on.query<{ made: string }, [string]>(`select made from catboat_forward where name = ?`).get(STARTS)
    : null;
  // before 0.5.0 a start made every one of them, and kept no record of it
  const isOlder = !last && has(on, "asks");
  const recorded = new Set(last ? (JSON.parse(last.made) as string[]) : []);
  const [byStart, byMigration]: [Made[], Made[]] = [[], []];
  for (const it of viewsAndTriggers(on)) (isOlder || recorded.has(keyOf(it)) ? byStart : byMigration).push(it);
  return { byStart, byMigration };
}

const recordStart = (on: Database, keys: string[]) =>
  void on.run(
    `insert into catboat_forward (name, made) values (?, ?) on conflict (name) do update set made = excluded.made`,
    [STARTS, JSON.stringify(keys)],
  );

/** Drop these views and triggers, or every one there is. */
export function dropViews(on: Database, some: { type: string; name: string }[] = viewsAndTriggers(on)) {
  for (const { type, name } of some) on.run(`drop ${type} if exists main.${quote(name)}`);
}

/** Do some work with no view or trigger in the store, and then make a migration's again. SQLite reads every one of them when a
 * table is renamed, and refuses if any names what is no longer there. */
export function withoutViews(on: Database, work: () => void) {
  const { byMigration } = byMaker(on);
  const views = byMigration.filter(({ type }) => type === "view");
  const triggers = byMigration.filter(({ type }) => type === "trigger");
  dropViews(on);
  work();
  for (const its of [views, triggers]) for (const { sql } of its.sort((a, b) => a.rowid - b.rowid)) on.run(sql);
}

/** Do the work of a start, which makes catboat's views and triggers and the assemblies', after dropping what the last start made.
 * What it makes is recorded for the next. It may not change what a migration made. */
export function making(on: Database, work: () => void) {
  const { byStart, byMigration } = byMaker(on);
  dropViews(on, byStart);
  work();
  const now = new Map(viewsAndTriggers(on).map((it) => [keyOf(it), it.sql]));
  for (const it of byMigration) {
    if (now.get(keyOf(it)) !== it.sql) throw new Error(changedByAnother(it.name));
    now.delete(keyOf(it));
  }
  recordStart(on, [...now.keys()]);
}

/** Run an assembly's migration, and refuse it if it drops, replaces or puts a trigger on a view that a start makes, as the next
 * start would undo that. The four in `OVERRIDABLE` it may replace. `refuse` makes the error. */
export function guardAssemblyMigration(
  on: Database,
  work: () => void,
  refuse: (name: string, kind: string, onView?: string) => Error,
) {
  const { byStart } = byMaker(on);
  const key = (it: Pick<Made, "type" | "name">) => foldCase(keyOf(it));
  const before = new Map(byStart.map((it) => [key(it), it]));
  // SQLite gives the last rowid again once its row is gone, so what is made in place of the last view could look like the same
  // one. With this view last, none is given twice
  on.run(`create view catboat_last as select 1`);
  try {
    work();
  } finally {
    on.run(`drop view if exists catboat_last`);
  }
  const now = new Map(viewsAndTriggers(on).map((it) => [key(it), it]));

  const replaced = new Set<string>();
  for (const [name, it] of now) {
    const was = before.get(name);
    if (!was || was.rowid === it.rowid) continue;
    if (!OVERRIDABLE.has(name)) throw refuse(it.name, it.type);
    replaced.add(name);
  }
  const isReplaced = (view: string) => replaced.has(foldCase(`view ${view}`));
  for (const [name, was] of before) {
    if (now.has(name) || name === "view docs") continue;
    // a view's triggers go with it, and the start makes them again
    if (was.type === "trigger" && isReplaced(was.tbl_name)) continue;
    throw refuse(was.name, was.type);
  }
  for (const [name, it] of now) {
    if (it.type !== "trigger" || before.has(name)) continue;
    if (before.has(foldCase(`view ${it.tbl_name}`)) && !isReplaced(it.tbl_name))
      throw refuse(it.name, it.type, it.tbl_name);
  }
  if (replaced.size)
    recordStart(
      on,
      byStart.map(keyOf).filter((name) => !replaced.has(foldCase(name))),
    );
}

/** The SQL of each migration that is still to be run. */
export function waiting(db: Database, migrations: Migrations) {
  const isWaiting = (name: string) => !has(db, "catboat_forward") || !hasRun(db, name);
  return Object.entries(migrations).flatMap(([name, sql]) => (isWaiting(name) ? [sql] : []));
}

/** The SQL of everything that a store's migrations will have made: what stands now, and each that is still to be run. */
export function left(db: Database, migrations: Migrations) {
  return [...byMaker(db).byMigration.map(({ sql }) => sql), ...waiting(db, migrations)];
}

/** Do some work in one transaction, in which a row may point at one that isn't there yet. */
export function inOne(on: Database, work: () => void) {
  const { foreign_keys } = on.query<{ foreign_keys: number }, []>(`pragma foreign_keys`).get()!;
  on.run(`pragma foreign_keys = off`);
  on.run(`pragma legacy_alter_table = off`);
  try {
    on.transaction(work)();
  } finally {
    on.run(`pragma foreign_keys = ${foreign_keys}`);
  }
}

/** Make the table that migrations are recorded in, if the store has none. Before 0.4.0 it was `brought_forward`, whose rows are
 * copied to it. It isn't renamed, as a rename would read every view, and some may no longer be readable. */
function prepareRecord(db: Database) {
  const hasOlder = has(db, "brought_forward");
  if (hasOlder && has(db, "catboat_forward"))
    throw new Error(
      "This store keeps its steps twice, in brought_forward and catboat_forward, so which it has had isn't known: " +
        "on a copy of it, keep the one that is right and drop the other",
    );
  db.transaction(() => {
    db.run(`create table if not exists catboat_forward (name text primary key,
      at text not null default current_timestamp, made text)`);
    // new in 0.5.0, and the versions before it take no notice of it
    if (!has(db, "catboat_forward", "made")) db.run(`alter table catboat_forward add column made text`);
    if (!hasOlder) return;
    db.run(`insert into catboat_forward (name, at) select step, at from brought_forward order by rowid`);
    db.run(`drop table brought_forward`);
  })();
}

/** Answers a function that runs a migration, if it hasn't been run: `migrate(name, how)`, with SQL or a function. Call it for
 * each, in the order they were written: those that change a table, before `app()`, whose views read it; those that add the first
 * rows, after it, once there is a first member.
 *
 * Each runs in one transaction with the record of it, so one that fails changes nothing and is tried again at the next start.
 * While it runs, rows may point at others that aren't there, as they must while a table is made again, but not once it is done.
 * One that changes what only some stores have asks first (`has`). */
export function migrations(db: Database) {
  // SQLite reads every view and trigger when a table is renamed. A Mac's own SQLite is built not to, so a migration that worked
  // there could fail where it is deployed. This makes every SQLite the same
  db.run(`pragma legacy_alter_table = off`);
  // the views and triggers it reads may call `encrypt` and `decrypt`, so those must exist by now
  untold(db);
  prepareRecord(db);
  return (name: string, how: string | (() => void)) => {
    if (hasRun(db, name)) return;
    inOne(db, () => {
      record(db, name);
      if (typeof how === "string") db.run(how);
      else how();
      if (db.query(`pragma foreign_key_check`).get())
        throw new Error(`"${name}" leaves a row pointing at one that isn't there`);
    });
  };
}
