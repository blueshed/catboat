// A copy of a SQLite store, in memory, for an assembly to be made live on: for its trial (`trials.ts`), and for each Preview
// of it (`src/building/preview-copies.ts`).
import { Database } from "bun:sqlite";

import { type Catboat } from "../../runtime/loop.ts";
import { runSync } from "../../store/in-write.ts";
import { has, inOne } from "../../store/sqlite/migrations.ts";
import { quote } from "../../store/sqlite/sql.ts";
import { enforceEncrypted } from "../../store/sqlite/who/links.ts";
import { rowsIn } from "../../store/sqlite/write/in-write.ts";
import { type SqliteDocStore, type Who } from "../../store/store.ts";
import { No } from "../../store/write.ts";
import { makeLiveOnCopy } from "../approval.ts";
import { CLEARED } from "../schema/catboat-tables.ts";
import { explain, migrate } from "../sql.ts";

/** Makes a store's docs and rules again, on the store or on a copy of it. `members` gives it. */
export type Remake = ((on: Database) => void) & {
  /** Get a copy ready for its SQL: links are encrypted and read on it as they are on the store. */
  ready: (on: Database) => void;
  /** The SQL it runs, for another process to run (`trial.ts`). */
  parts: (on: Database) => string[];
  /** The secret that links are encrypted with, if they are. */
  seal?: string;
};

/** Copy the store. Nothing in the copy lets anyone into the app: each link in it is replaced by one of its own, every
 * credential is empty, and the tables that say who did what, or how people sign in, have no rows. */
export function copyStore(db: Database, remake: Remake) {
  const bytes = db.serialize();
  // these two bytes say that the store has a write-ahead log. SQLite won't open one from memory until they say it hasn't
  bytes[18] = bytes[19] = 1;
  const copy = Database.deserialize(bytes);
  remake.ready(copy);
  copy.run(`pragma foreign_keys = on`);
  // a link is always in a column named `token`, whether the table is catboat's or the app's. The new ones are encrypted too,
  // for any rule that asks it
  const withLinks = copy.query<{ name: string }, []>(
    `select t.name from sqlite_master t join pragma_table_info(t.name) c on c.name = 'token' where t.type = 'table'`,
  );
  for (const { name } of withLinks.all())
    copy.run(
      `update ${quote(name)} set token = encrypt('copy.' || lower(hex(randomblob(16)))) where token is not null`,
    );
  // `trail_entry` is the trail of a store from before 0.4
  for (const table of [...CLEARED, "trail_entry"])
    if (copy.query(`select 1 from sqlite_master where type = 'table' and name = ?`).get(table))
      copy.run(`delete from "${table}"`);
  // the assembly's SQL is held to encrypting a link here, as it will be on the store
  enforceEncrypted(copy);
  if (has(copy, "catboat_compute_credential")) copy.run(`update catboat_compute_credential set value = ''`);
  return copy;
}

/** Make the docs and rules again. A fault in an assembly's SQL is told as one. */
export function remakeOn(on: Database, remake: Remake) {
  try {
    remake(on);
  } catch (e) {
    throw new No(`its SQL: ${explain(on, e)}`);
  }
}

/** Make an assembly live on a copy, as approving it would on the store. */
export const applyToCopy = (remake: Remake, copy: Database, assembly: Who) =>
  inOne(copy, () => {
    runSync(makeLiveOnCopy(rowsIn(copy), assembly));
    migrate(copy, assembly, () => remakeOn(copy, remake));
  });

/** Write to the store as catboat itself, and tell the pages of it. */
export const writeAsCatboat = (s: Catboat, write: (on: Database) => unknown) =>
  (s.store as SqliteDocStore).mutate((on) => void write(on) as never);
