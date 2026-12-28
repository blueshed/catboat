// Opens an app's SQLite store, for one server at a time.
import { Database } from "bun:sqlite";
import { resolve } from "node:path";

/** Open a store as catboat keeps one: a row may not point at one that isn't there, renaming a table checks every view, as it
 * does on Linux and not by default on a Mac, and those who read needn't wait for one who writes. */
export function database(file: string) {
  if (file !== ":memory:") lock(file);
  const db = new Database(file);
  db.run(
    `pragma foreign_keys = on; pragma legacy_alter_table = off; pragma journal_mode = wal; pragma busy_timeout = 5000`,
  );
  return db;
}

/** The lock on each store that this process has. They are kept on `globalThis`, because `bun --hot` runs this file again in the
 * same process, which has its locks already. */
const kept = globalThis as { catboatHolds?: Map<string, Database> };
const locks = (kept.catboatHolds ??= new Map());

/** Take the store for this process, or refuse if another server has it. Two servers on one file would each run its migrations
 * and take away files the other keeps, and a write by one would never reach the pages open on the other. The lock is one
 * that SQLite takes on `<file>.lock`, and it goes when the process ends, however it does. */
function lock(file: string) {
  const path = resolve(`${file}.lock`);
  if (locks.has(path)) return;
  const db = new Database(path);
  try {
    db.run(`begin immediate`);
  } catch (cause) {
    db.close();
    throw new Error(`${file} is open in another server already: stop that one first`, { cause });
  }
  locks.set(path, db);
}
