// A copy of a SQLite store, in memory, for an assembly to be made live on: for its trial (`trials/trials.ts`), and for each Preview
// of it (`src/preview/preview.ts`).
import { Database } from "bun:sqlite";

import { runSync } from "../core/in-write.ts";
import type { Catboat } from "../core/loop.ts";
import type { SqliteDocStore, Who } from "../core/store.ts";
import { No } from "../core/write.ts";
import { rowsIn } from "../sqlite/in-write.ts";
import { enforceEncrypted } from "../sqlite/links.ts";
import { has, inOne } from "../sqlite/migrations.ts";
import { quote } from "../sqlite/sql.ts";
import { makeLiveOnCopy } from "./approval.ts";
import { explain, migrate } from "./sql.ts";

/** Makes a store's docs and rules again, on the store or on a copy of it. `members` gives it. */
export type Remake = ((on: Database) => void) & {
  /** Get a copy ready for its SQL: links are encrypted and read on it as they are on the store. */
  ready: (on: Database) => void;
  /** The SQL it runs, for another process to run (`trials/trial.ts`). */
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

// Which of catboat's own tables have rows in a copy of the store. A table added to catboat is added here, and a test
// (`tests/core/catboat-tables.test.ts`) fails where it isn't.

/** Each table, and whether a copy has its rows. An assembly's SQL can read a copy, so it has none that say who did what or how
 * people sign in, nor those that only a running server uses. A link and a credential are replaced in the copy
 * itself, above. */
export const IN_A_COPY: Record<string, boolean> = {
  catboat_account: false,
  catboat_assembly: true,
  catboat_assembly_code: true,
  catboat_assembly_live: true,
  catboat_assembly_seen: true,
  catboat_auth: false,
  catboat_bag_due: true,
  catboat_cell: true,
  catboat_cell_dirty: true,
  catboat_cell_input: true,
  catboat_compute_credential: true,
  catboat_compute_lead: false,
  catboat_compute_log: true,
  catboat_credential_posts: true,
  catboat_file: true,
  catboat_forward: true,
  catboat_link: true,
  catboat_pass: false,
  catboat_post: true,
  catboat_present: true,
  catboat_present_instance: false,
  catboat_preview: false,
  catboat_session: false,
  catboat_source_set: true,
  catboat_sweeping: true,
  catboat_trail: false,
  catboat_trail_limit: true,
  catboat_undo: false,
};

/** The tables that are empty in a copy. */
export const CLEARED = Object.keys(IN_A_COPY).filter((table) => !IN_A_COPY[table]);
