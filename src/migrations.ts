// Migrations: a change to a store, each by its name, run once, with its record in `catboat_forward`: a store says how far it
// has come. A table, a view, a trigger or a row is made by one, and changed by another after it.
import type { Database } from "bun:sqlite";

import { untold } from "./seal.ts";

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
      at text not null default current_timestamp)`);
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
    const { foreign_keys } = db.query<{ foreign_keys: number }, []>(`pragma foreign_keys`).get()!;
    db.run(`pragma foreign_keys = off`);
    try {
      db.transaction(() => {
        if (typeof how === "string") db.run(how);
        else how();
        if (db.query(`pragma foreign_key_check`).get())
          throw new Error(`"${name}" leaves a row pointing at one that isn't there`);
        record(db, name);
      })();
    } finally {
      db.run(`pragma foreign_keys = ${foreign_keys}`);
    }
  };
}
