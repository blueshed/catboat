// What files need of SQLite: their tables, and its `FileStore` (`record.ts`).
import type { Database } from "bun:sqlite";

import type { Catboat } from "../../../runtime/loop.ts";
import { has, migrations } from "../../../store/sqlite/migrations.ts";
import { runStep } from "../../../store/sqlite/write/in-write.ts";
import type { SqliteDocStore } from "../../../store/store.ts";
import { whosePass } from "../../people/links/pass.ts";
import type { FileStore } from "../record.ts";

// each file kept: who kept it first, how big, and when; and since when no doc has held it, as a sweep found
// (kept, none yet; null, one does)
const KEPT = `create table if not exists catboat_file (name text primary key, who not null, size integer not null,
  at integer not null, unheld integer)`;
// each file a sweep has copied and not done with, so one that stops partway is finished by the next
const SWEEPING = `create table if not exists catboat_sweeping (name text primary key)`;
/** A file's name as it is now: before 0.4 it had no `file:`. */
const NAMED = `iif(name glob 'file:*', name, 'file:' || name)`;

/** Make `catboat_file` and `catboat_sweeping`, or bring forward a store that has them by the names they had before 0.4.
 * `files()` calls it. */
export function fileTables(db: Database) {
  const step = migrations(db);
  // copied, not renamed: a rename checks every view, and one of an app's may read `link`, which this start has yet to make
  step("catboat's own file tables are catboat_file and catboat_sweeping", () => {
    if (has(db, "kept_file") && !has(db, "catboat_file")) {
      db.run(`${KEPT};
        insert into catboat_file (name, who, size, at, unheld) select ${NAMED}, who, size, at, unheld from kept_file;
        drop table kept_file`);
    }
    if (has(db, "sweeping_file") && !has(db, "catboat_sweeping")) {
      db.run(`${SWEEPING};
        insert into catboat_sweeping (name) select ${NAMED} from sweeping_file;
        drop table sweeping_file`);
    }
  });
  step("catboat's file tables", () => {
    db.run(KEPT);
    db.run(`create index if not exists catboat_file_who on catboat_file (who)`);
    db.run(SWEEPING);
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
