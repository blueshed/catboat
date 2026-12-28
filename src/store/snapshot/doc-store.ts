// A store on SQLite whose database is kept as a snapshot in a bucket. It reads and writes docs as any SQLite store does, but each
// write is made on a copy of the database, and the copy is uploaded before anyone reads from it.
import type { Database } from "bun:sqlite";

import { createHooks } from "../sqlite/hooks.ts";
import type { SqliteDocStoreOptions } from "../sqlite/sqlite.ts";
import { sqliteAuth } from "../sqlite/who/accounts.ts";
import { enforceEncrypted } from "../sqlite/who/links.ts";
import { linkOpens, seals } from "../sqlite/who/seal.ts";
import { type ChangeTracker, trackChanges } from "../sqlite/write/touched.ts";
import { createWatchers } from "../sqlite/write/watchers.ts";
import {
  type AppHooks,
  appHooksOf,
  checkStillAllowed,
  executeWork,
  executeWrite,
  markPresent,
  sayKept,
} from "../sqlite/write/write.ts";
import { registerHooks, type SqliteDocStore, type StoreHooks } from "../store.ts";
import type { Outcome } from "../write.ts";
import type { SnapshotStore } from "./snapshot.ts";

/** Thrown inside a commit to give it up, as there is nothing to keep. */
class NothingToKeep extends Error {
  constructor(readonly outcome: Outcome) {
    super();
  }
}

/** `db` is another database after each write. A write that is refused, or changes nothing, uploads nothing. */
export function snapshotDocStore(snapshot: SnapshotStore, { secret }: SqliteDocStoreOptions = {}): SqliteDocStore {
  const { watch, notify } = createWatchers();
  const appHooks: AppHooks = { arounds: [], recorders: [] };
  const database = () => {
    seals(snapshot.db, secret);
    return snapshot.db;
  };

  /** Do some work on a copy, which is then the store. `onKept` is called as it becomes that, before anything reads from it. */
  const commit = <T>(work: (copy: Database, tracker: ChangeTracker) => T, onKept?: () => void) =>
    snapshot.commit((copy) => {
      if (seals(copy, secret).sealed && linkOpens(copy)) enforceEncrypted(copy);
      return work(copy, trackChanges(copy));
    }, onKept);
  const mutate = async <T>(work: (db: Database) => T): Promise<T> => {
    const { value, wrote } = await commit((copy, tracker) => executeWork(copy, tracker, work));
    notify(wrote);
    return value;
  };

  const store: SqliteDocStore = {
    get db() {
      return database();
    },
    get fenced() {
      return snapshot.fenced;
    },
    auth: sqliteAuth(database, mutate, secret),
    watch,
    around: (f) => void appHooks.arounds.push(f),
    recorded: (f) => void appHooks.recorders.push(f),
    mutate,
  };

  /** Each database's own tracker. It makes no triggers, as nothing is written to a database that is read from. */
  const trackers = new WeakMap<Database, ChangeTracker>();
  const tracker = () => {
    const db = database();
    const its = trackers.get(db) ?? trackChanges(db, false);
    trackers.set(db, its);
    return its;
  };
  const writing: Pick<StoreHooks, "write" | "present"> = {
    present: (who, isHere) => store.mutate((db) => markPresent(db, who, isHere)),
    async write(me, write, skip, writer) {
      try {
        const wrote = await commit(
          (copy, tracker) => {
            checkStillAllowed(writer, me);
            const outcome = executeWrite(copy, tracker, me, write, appHooks);
            if ("no" in outcome || !outcome.wrote) throw new NothingToKeep(outcome);
            return outcome.wrote;
          },
          () => sayKept(writer),
        );
        notify(wrote, skip);
        return { wrote };
      } catch (e) {
        if (e instanceof NothingToKeep) return e.outcome;
        throw e;
      }
    },
  };
  appHooksOf.set(store, appHooks);
  registerHooks(store, createHooks(database, tracker, secret, writing));
  return store;
}
