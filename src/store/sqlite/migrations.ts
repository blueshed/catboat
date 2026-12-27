// Migrations: a change to a store, each by its name, run once, with its record in `catboat_forward`: a store says how far it
// has come. A table, a view, a trigger or a row is made by one, and changed by another after it. What one made is left alone:
// a start drops what the last start made, by its record of that, and makes it again.
import type { Database } from "bun:sqlite";

import type { Migrations } from "../../features/people/members/members.ts";
import { untold } from "../seal.ts";
import { folded, quote } from "./sql.ts";

/** Whether the store has a table (or a view), or that column of it. */
export const has = (db: Database, table: string, column?: string) =>
  db
    .query<{ name: string }, [string]>(`select name from pragma_table_info(?)`)
    .all(table)
    .some((c) => column == null || c.name === column);

/** Whether a step has run. */
export const hasRun = (db: Database, name: string) =>
  !!db.query<unknown, [string]>(`select 1 from catboat_forward where name = ?`).get(name);

/** The record that a step has run, in the transaction that ran it: the library's, an app's, and an assembly's. */
export const record = (db: Database, name: string) =>
  void db.run(`insert into catboat_forward (name) values (?)`, [name]);

/** The record of what the last start made: each view and trigger, by its kind and name. */
export const STARTS = "what a start makes";

/** What is said where a start would change or drop what a migration made. */
export const changedByAnother = (name: string) =>
  `${name} was made by a migration, so it is changed by another (*.sql)`;

/** Default CatBoat views an assembly migration may take over by dropping and recreating; once taken over, a start
 * leaves them as migrated views. */
export const OVERRIDABLE = new Set(["view link", "view doc_members", "view approvers", "view auditors"]);

/** A view or a trigger, by its kind and name. */
const keyOf = ({ type, name }: { type: string; name: string }) => `${type} ${name}`;

/** The views and triggers in `main`, with each row's schema identity (`rowid`) and its target table/view (`tbl_name`). */
const standing = (on: Database) =>
  on
    .query<{ rowid: number; type: string; name: string; tbl_name: string; sql: string }, []>(
      `select rowid, type, name, tbl_name, sql from main.sqlite_master where type in ('view', 'trigger')`,
    )
    .all();

/** What a migration made that stands in `main`, views before triggers. */
const migrated = (on: Database) =>
  (told(on).migrated ?? []).sort((a, b) => (a.type === b.type ? a.rowid - b.rowid : a.type === "view" ? -1 : 1));

/** Run `work` with every view and trigger dropped (so strict table renames don't trip on stale start-made views),
 * then restore every migrated view and trigger that stood before. */
export function withoutViews(on: Database, work: () => void) {
  const kept = migrated(on);
  dropViews(on);
  work();
  for (const { sql } of kept) on.run(sql);
}

/** Run an assembly's migration `work`, and refuse where it dropped or replaced a non-overridable start-made view or
 * trigger, or put a new trigger on one. Replacing an overridable default view (`link`, `doc_members`, `approvers`,
 * `auditors`) promotes it out of `STARTS` so future starts leave it alone. A trailing view held during `work` ensures
 * no dropped `rowid` is reused. */
export function guardAssemblyMigration(
  on: Database,
  work: () => void,
  refuse: (name: string, kind: string, onView?: string) => Error,
) {
  const { remade = [] } = told(on);
  const was = new Map(remade.map((it) => [folded(keyOf(it)), it]));
  on.run(`create view catboat_last as select 1`);
  try {
    work();
  } finally {
    on.run(`drop view if exists catboat_last`);
  }
  const now = standing(on);
  const present = new Set<string>();
  const promoted = new Set<string>();
  for (const it of now) {
    const key = folded(keyOf(it));
    present.add(key);
    const had = was.get(key);
    if (had) {
      if (it.rowid !== had.rowid) {
        if (OVERRIDABLE.has(key)) promoted.add(key);
        else throw refuse(it.name, it.type);
      }
    }
  }
  // Check dropped start-made objects (a trigger dropped as collateral of dropping a promoted view is fine — remake restores it)
  for (const [key, had] of was) {
    if (present.has(key)) continue;
    if (had.type === "trigger" && promoted.has(folded(`view ${had.tbl_name}`))) continue;
    if (key === "view docs") continue;
    throw refuse(had.name, had.type);
  }
  for (const it of now) {
    const key = folded(keyOf(it));
    if (!was.has(key) && it.type === "trigger") {
      const target = folded(`view ${it.tbl_name}`);
      if (was.has(target) && !promoted.has(target)) throw refuse(it.name, it.type, it.tbl_name);
    }
  }
  if (promoted.size) {
    const kept = remade.map(keyOf).filter((k) => !promoted.has(folded(k)));
    on.run(
      `insert into catboat_forward (name, made) values (?, ?) on conflict (name) do update set made = excluded.made`,
      [STARTS, JSON.stringify(kept)],
    );
  }
}

/** Drop views and triggers: all there are, before strict table renames, or some. */
export function dropViews(on: Database, some: { type: string; name: string }[] = standing(on)) {
  for (const { type, name } of some) on.run(`drop ${type} if exists main.${quote(name)}`);
}

/** What stands in the store, as what the last start made (`remade`) and what migrations did (`migrated`). A start before 0.5.0
 * made every one, `asks` among them, and kept no record of it. */
function told(on: Database) {
  const last = has(on, "catboat_forward", "made")
    ? on.query<{ made: string }, [string]>(`select made from catboat_forward where name = ?`).get(STARTS)
    : null;
  const its = new Set(last ? (JSON.parse(last.made) as string[]) : []);
  const every = !last && has(on, "asks");
  return Object.groupBy(standing(on), (it) => (every || its.has(keyOf(it)) ? "remade" : "migrated"));
}

/** Do a start's `work`, which makes catboat's views and triggers and the assemblies', in the place of the last start's; and
 * keep what it made, for the next to drop. What a migration made it leaves as it is. */
export function making(on: Database, work: () => void) {
  const { remade = [], migrated = [] } = told(on);
  dropViews(on, remade);
  work();
  const all = new Map(standing(on).map((it) => [keyOf(it), it.sql]));
  for (const it of migrated) {
    if (all.get(keyOf(it)) !== it.sql) throw new Error(changedByAnother(it.name));
    all.delete(keyOf(it));
  }
  on.run(
    `insert into catboat_forward (name, made) values (?, ?) on conflict (name) do update set made = excluded.made`,
    [STARTS, JSON.stringify([...all.keys()])],
  );
}

/** What a store's migrations leave made, as SQL that says it: what they have made, then each that is still to run. */
export function left(db: Database, once: Migrations) {
  const { migrated = [] } = told(db);
  const waits = Object.entries(once).filter(([name]) => !has(db, "catboat_forward") || !hasRun(db, name));
  return [...migrated.map(({ sql }) => sql), ...waits.map(([, text]) => text)];
}

/** Do some `work` in one transaction, or none of it, with no row asked, till it is done, to point at one that is there. */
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

/** The store's one record of its steps, made before any is asked. A store from before 0.4.0 kept it as
 * `brought_forward (step, at)`: its rows are copied, names and times as they were, and it goes, in one
 * transaction. It is copied, not renamed, so no view or trigger from the last start is read. A store that has
 * both can't say which steps it has had, and isn't started. */
function history(db: Database) {
  const was = has(db, "brought_forward");
  if (was && has(db, "catboat_forward"))
    throw new Error(
      "This store keeps its steps twice, in brought_forward and catboat_forward, so which it has had isn't known: " +
        "on a copy of it, keep the one that is right and drop the other",
    );
  db.transaction(() => {
    db.run(`create table if not exists catboat_forward (name text primary key,
      at text not null default current_timestamp, made text)`);
    // one from before 0.5.0 says no more than a name and a time, and the catboat it ran on passes over what is added
    if (!has(db, "catboat_forward", "made")) db.run(`alter table catboat_forward add column made text`);
    if (!was) return;
    db.run(`insert into catboat_forward (name, at) select step, at from brought_forward order by rowid`);
    db.run(`drop table brought_forward`);
  })();
}

/** `const migrate = migrations(db)`; then `migrate(name, how)` for each, in the order they were written: a change to
 * a table before `app()`, whose views read it, and first rows after it, when there is a first member. A migration is SQL,
 * or a function. It is run once, on every store, a new one too: in one transaction with the record that it was, so one
 * that fails leaves the store and its record as they stood, and the next start tries it again.
 *
 * While one runs, rows may point at ones that aren't there yet (a table is made again by making another,
 * and naming it as the first was): what is asked is that none does once it is done.
 *
 * One that changes what some stores never had asks first (`has`), and does nothing where it doesn't apply. */
export function migrations(db: Database) {
  // a rename checks every view and trigger, as SQLite does by default; a Mac's own SQLite doesn't, and a step
  // that runs there could fail where it is deployed. It stays off: off is SQLite's own default
  db.run(`pragma legacy_alter_table = off`);
  // and what it checks, in a store whose links are sealed, names `encrypt` and `decrypt` (`seal` and `unseal`, from
  // before 0.4.0): SQL has the names from here, whoever opened the store, and their answers once its secret is said
  untold(db);
  history(db);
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
