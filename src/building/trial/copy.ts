// A copy of a SQLite store to try an assembly on; and each assembly written, tried there off the server's thread.
import { Database } from "bun:sqlite";

import { type Catboat } from "../../runtime/loop.ts";
import { runSync } from "../../store/in-write.ts";
import { has, inOne } from "../../store/sqlite/migrations.ts";
import { quote } from "../../store/sqlite/sql.ts";
import { enforceEncrypted } from "../../store/sqlite/who/links.ts";
import { rowsIn } from "../../store/sqlite/write/in-write.ts";
import { type SqliteDocStore, type Who } from "../../store/store.ts";
import { logged, No } from "../../store/write.ts";
import { fit, forward, makeCopyLive } from "../sql.ts";
import { CLEARED } from "./catboat-tables.ts";
import { runTrial, type Task } from "./trial.ts";

/** What makes a store's docs and rules again, on it or on a copy of it: `members` gives it. `ready` readies a
 * copy for its SQL first (its links sealed, and opened, as the store's are); `parts` and `seal` let a trial worker
 * run the same remake off the server's thread. */
export type Remake = ((on: Database) => void) & {
  ready: (on: Database) => void;
  parts: (on: Database) => string[];
  seal?: string;
};

/** A copy of the store, in memory, to try an assembly on: it holds no link that opens anything. A link is kept in a
 * column named `token`, in any table, the members' or the app's own: each is made a link of the copy's, sealed as
 * the store's are, so it opens to the copy's own and a rule that a link is sealed still holds. */
export function copy(db: Database, remake: Remake) {
  const bytes = db.serialize();
  // a store kept with a write-ahead log says so in its header, and isn't opened from memory until it says not
  bytes[18] = bytes[19] = 1;
  const it = Database.deserialize(bytes);
  remake.ready(it);
  it.run(`pragma foreign_keys = on`);
  const kept = it.query<{ name: string }, []>(
    `select t.name from sqlite_master t join pragma_table_info(t.name) c on c.name = 'token' where t.type = 'table'`,
  );
  for (const { name } of kept.all())
    it.run(`update ${quote(name)} set token = encrypt('copy.' || lower(hex(randomblob(16)))) where token is not null`);
  // `trail_entry` is the trail of a store from before 0.4
  for (const cleared of [...CLEARED, "trail_entry"])
    if (it.query(`select 1 from sqlite_master where type = 'table' and name = ?`).get(cleared))
      it.run(`delete from "${cleared}"`);
  // and an assembly's SQL keeps a link there as it must on the store
  enforceEncrypted(it);
  // a credential's value goes nowhere a copy goes: the copy keeps where each goes, and asks for its value again
  if (has(it, "catboat_compute_credential")) it.run(`update catboat_compute_credential set value = ''`);
  return it;
}

/** Make what is said, and what a write means, again: an assembly's SQL that fails is said by its name. */
export function again(remake: Remake, on: Database) {
  try {
    remake(on);
  } catch (e) {
    throw new No(`its SQL: ${fit(on, e)}`);
  }
}

/** An assembly made live on a copy of the store, as approving it would. */
export const apply = (remake: Remake, on: Database, assembly: Who) =>
  inOne(on, () => {
    runSync(makeCopyLive(rowsIn(on), assembly));
    forward(on, assembly, () => again(remake, on));
  });

/** Keep a write of catboat's own, and tell the pages. */
export const keep = (s: Catboat, write: (on: Database) => unknown) =>
  (s.store as SqliteDocStore).mutate((on) => void write(on) as never);

/** Try an assembly on a copy of the store, as approving it would, and say what it did. */
async function tested(on: Database, remake: Remake, assembly: Who, timeout: number) {
  const it = copy(on, remake);
  try {
    const task: Task = { bytes: it.serialize(), assembly, parts: remake.parts(it), seal: remake.seal };
    it.close();
    return await runTrial(task, timeout);
  } finally {
    it.close();
  }
}

/** Tries what is written and not yet tried, one at a time and off the server's thread, once whoever asks it to is done. */
export function testing(s: Catboat, remake: Remake, timeout: number) {
  const next = () =>
    s.db
      .query<{ id: number; draft: number; version: number }, []>(
        `select id, draft, (select coalesce(max(version), 0) from catboat_assembly) version
         from catboat_assembly where tested is null and approved is null order by id limit 1`,
      )
      .get();
  let busy = false;
  async function test() {
    try {
      for (let it; !s.unavailable() && (it = next());) {
        const { id, draft, version } = it;
        const { words, fails } = await tested(s.db, remake, id, timeout);
        await keep(s, (on) =>
          on.run(
            `update catboat_assembly set tested = ?, fails = ? where id = ? and draft = ? and approved is null
             and (select coalesce(max(version), 0) from catboat_assembly) = ?`,
            [words, fails, id, draft, version],
          ),
        );
      }
    } catch (e) {
      // nobody hears a timer's error: it is said, and the server goes on
      logged("trying an assembly, or telling what it did, failed:", e);
    } finally {
      busy = false;
    }
  }
  return () => {
    if (busy || s.unavailable() || !next()) return;
    busy = true;
    setTimeout(() => void test());
  };
}
