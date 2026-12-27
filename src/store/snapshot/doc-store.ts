// A store on SQLite kept as a snapshot in object storage (`snapshotDocStore`): its docs are read and written as any SQLite
// store's are, each write on a copy that is kept before it is read from.
import type { Database } from "bun:sqlite";

import { asksOf } from "../sqlite/hooks.ts";
import type { SqliteDocStoreOptions } from "../sqlite/sqlite.ts";
import { sqliteAuth } from "../sqlite/who/auth.ts";
import { enforceEncrypted } from "../sqlite/who/links.ts";
import { seals } from "../sqlite/who/seal.ts";
import { type Touched, touched } from "../sqlite/write/touched.ts";
import { watchers } from "../sqlite/write/watchers.ts";
import { executeWork, executeWrite, type Hooks, markPresent, storeHooks } from "../sqlite/write/write.ts";
import { registerHooks, type SqliteDocStore, type StoreHooks } from "../store.ts";
import { type Outcome, RevokedError } from "../write.ts";
import type { SnapshotStore } from "./snapshot.ts";

/** Stops a snapshot's commit where there is nothing to keep, and carries why. */
class Skip extends Error {
  constructor(readonly outcome: Outcome) {
    super();
  }
}

/** A store on SQLite kept as a snapshot in object storage (`catboat/snapshot`). A write is made on a copy, the copy is
 * kept, and then it is the store: so `db` is another after each. One refused, or that changes nothing, uploads nothing. */
export function snapshotDocStore(snapshot: SnapshotStore, { secret }: SqliteDocStoreOptions = {}): SqliteDocStore {
  const { watch, notify } = watchers();
  const added: Hooks = { arounds: [], recorders: [] };
  const current = () => {
    seals(snapshot.db, secret);
    return snapshot.db;
  };
  /** Do something to the copy a commit is made from. */
  const commit = <T>(work: (db: Database, since: Touched) => T) =>
    snapshot.commit((copy) => {
      const { sealed } = seals(copy, secret);
      if (sealed && copy.query(`select 1 from sqlite_master where type = 'view' and name = 'link'`).get())
        enforceEncrypted(copy);
      return work(copy, touched(copy));
    });
  const mutate = async <T>(work: (db: Database) => T): Promise<T> => {
    const { value, wrote } = await commit((copy, since) => executeWork(copy, since, work));
    notify(wrote);
    return value;
  };
  const store: SqliteDocStore = {
    get db() {
      return current();
    },
    get fenced() {
      return snapshot.fenced;
    },
    auth: sqliteAuth(current, mutate, secret),
    watch,
    around: (f) => void added.arounds.push(f),
    recorded: (f) => void added.recorders.push(f),
    mutate,
  };
  storeHooks.set(store, added);
  const trackers = new WeakMap<Database, Touched>();
  const tracked = () => {
    const db = current();
    return trackers.get(db) ?? trackers.set(db, touched(db, false)).get(db)!;
  };
  const its: Pick<StoreHooks, "write" | "present"> = {
    present: (who, here) => store.mutate((db) => markPresent(db, who, here)),
    async write(me, msg, skip, may) {
      try {
        const out = await commit((copy, since) => {
          if (may && !may()) throw new RevokedError();
          const out = executeWrite(copy, since, me, msg, added);
          if ("no" in out || !out.wrote) throw new Skip(out);
          return { wrote: out.wrote };
        });
        notify(out.wrote, skip);
        return out;
      } catch (e) {
        if (e instanceof Skip) return e.outcome;
        throw e;
      }
    },
  };
  registerHooks(store, asksOf(current, tracked, secret, its));
  return store;
}
