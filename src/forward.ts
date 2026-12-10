// Bringing a store forward. The view and its triggers are made anew at each start; the tables beneath them
// are not, and hold what was written when they were another shape. A change to them is a step: named, run
// once, and kept with its record, so a store says how far it has come.
import type { Database } from "bun:sqlite";

/** Whether the store has a table (or a view), or that column of it. */
export const has = (db: Database, table: string, column?: string) =>
  db
    .query<{ name: string }, [string]>(`select name from pragma_table_info(?)`)
    .all(table)
    .some((c) => column == null || c.name === column);

/** `const step = forward(db)`, asked before anything is made; then `step(name, how)` for each change, in the
 * order they were written, wherever in the start it belongs. A step is SQL, or a function. It is run once: in
 * one transaction with the record that it was, so a step that fails leaves the store as it stood. A store
 * that is new has had every step: it is made as its SQL says now.
 *
 * While a step runs, rows may point at ones that aren't there yet (a table is made again by making another,
 * and naming it as the first was): what is asked is that none does once it is done.
 *
 * A step written before stores kept this record (any here now) asks the store's shape whether it applies
 * (`has`): a store with no record may have had it already. One written after needn't. */
export function forward(db: Database) {
  // new: nothing has been made in it yet, but perhaps this record, by whoever asked first
  const fresh = !db.query(`select 1 from sqlite_master where tbl_name <> 'brought_forward'`).get();
  db.run(
    `create table if not exists brought_forward (step text primary key, at text not null default (datetime('now')))`,
  );
  const had = db.query<unknown, [string]>(`select 1 from brought_forward where step = ?`);
  const record = db.query<unknown, [string]>(`insert into brought_forward (step) values (?)`);
  return (name: string, how: string | (() => void)) => {
    if (had.get(name)) return;
    if (fresh) return void record.run(name);
    const { foreign_keys } = db.query<{ foreign_keys: number }, []>(`pragma foreign_keys`).get()!;
    db.run(`pragma foreign_keys = off`);
    // a rename checks every view and trigger, as SQLite does by default; a Mac's own SQLite doesn't, and a
    // step that runs there could fail where it is deployed. It stays off: off is SQLite's own default
    db.run(`pragma legacy_alter_table = off`);
    try {
      db.transaction(() => {
        if (typeof how === "string") db.run(how);
        else how();
        if (db.query(`pragma foreign_key_check`).get())
          throw new Error(`"${name}" leaves a row pointing at one that isn't there`);
        record.run(name);
      })();
    } finally {
      db.run(`pragma foreign_keys = ${foreign_keys}`);
    }
  };
}
