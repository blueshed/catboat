// What files need of SQLite: their tables, and its `FileStore` (`record.ts`).
import type { Database } from "bun:sqlite";

import type { Catboat } from "../../../runtime/loop.ts";
import { has, migrations } from "../../../store/sqlite/migrations.ts";
import { runStep } from "../../../store/sqlite/write/in-write.ts";
import type { SqliteDocStore } from "../../../store/store.ts";
import { whosePass } from "../../people/links/pass.ts";
import type { FileStore } from "../record.ts";

/** Make `catboat_file` and `catboat_sweeping`, or bring forward a store that has them by the names they had before 0.4.
 * `files()` calls it. */
export function fileTables(db: Database) {
  const step = migrations(db);
  step("catboat's own file tables are catboat_file and catboat_sweeping", () => {
    if (has(db, "kept_file") && !has(db, "catboat_file")) {
      db.run(`drop index if exists kept_file_who;
        alter table kept_file rename to catboat_file;
        update catboat_file set name = 'file:' || name where name not glob 'file:*'`);
    }
    if (has(db, "sweeping_file") && !has(db, "catboat_sweeping")) {
      db.run(`alter table sweeping_file rename to catboat_sweeping;
        update catboat_sweeping set name = 'file:' || name where name not glob 'file:*'`);
    }
  });
  step("catboat's file tables", () => {
    // each file kept: who kept it first, how big, and when; and since when no doc has held it, as a sweep found
    // (kept, none yet; null, one does)
    db.run(`create table if not exists catboat_file (name text primary key, who not null, size integer not null,
      at integer not null, unheld integer)`);
    db.run(`create index if not exists catboat_file_who on catboat_file (who)`);
    // each file a sweep has copied and not done with, so one that stops partway is finished by the next
    db.run(`create table if not exists catboat_sweeping (name text primary key)`);
  });
}

/** What files need of a database, on SQLite. One server has it open, so a pass is kept in memory and a sweep has no other to
 * wait for. */
export const sqliteFileStore = (s: Catboat): FileStore => ({
  write: (work) => (s.store as SqliteDocStore).mutate((db) => runStep(db, work)),
  read: async (work) => runStep(s.db, work),
  held: `select distinct f.atom name from docs d, json_tree(d.fields) f where f.atom glob 'file:*'`,
  alone: (sweep) => sweep(),
  bearer: (pass) => whosePass(s, pass, "file", "try"),
});
