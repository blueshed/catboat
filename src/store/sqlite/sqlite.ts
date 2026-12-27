import { Database } from "bun:sqlite";

import { enforceEncrypted } from "../../features/people/members/members.ts";
// The stores on SQLite: on disk or in memory (`sqliteDocStore`), or kept as a snapshot in object storage
// (`snapshotDocStore`), put together from their steps, in `src/store/sqlite/`.
import { anything, type Invalidation } from "../invalidation.ts";
import { seals } from "../seal.ts";
import type { SnapshotStore } from "../snapshot/snapshot.ts";
import {
  type DocStore,
  type LocalDocStore,
  type Outcome,
  registerHooks,
  RevokedError,
  type SqliteDocStore,
  type StoreHooks,
  type Watcher,
  type Who,
} from "../store.ts";
import { sqliteAuth } from "./auth.ts";
import { asksOf } from "./hooks.ts";
import { type Touched, touched } from "./write/touched.ts";
import { executeWork, executeWrite, type Hooks, storeHooks } from "./write/write.ts";

export { markAccountsIn, usesAccounts } from "./auth.ts";
export { viewIn } from "./read/view.ts";
export { applyWithHooks, applyWrite } from "./write/write.ts";
export type { DocStore, LocalDocStore, SqliteDocStore };

// a write and what it tells ask more than twenty statements: kept, none is worked out again at the next
Database.MAX_QUERY_CACHE_SIZE = 200;

export type SqliteDocStoreOptions = {
  /** Secret used to seal links on every opened/deserialized `Database` handle (`catboat/seal`). */
  secret?: string;
};

function watchers() {
  const all = new Set<Watcher>();
  return {
    watch: (onChanged: Watcher) => {
      all.add(onChanged);
      return () => void all.delete(onChanged);
    },
    notify: (what: Invalidation, skip?: Watcher) => {
      if (!anything(what)) return;
      const names = what.whole || what.blind ? ["*"] : what.tables;
      for (const fn of [...all]) {
        if (!all.has(fn) || fn === skip) continue;
        void Promise.try(fn, names, what).catch((e: Error) => console.error("store watcher failed:", e.message));
      }
    },
  };
}

/** Stops a snapshot's commit where there is nothing to keep, and carries why. */
class Skip extends Error {
  constructor(readonly outcome: Outcome) {
    super();
  }
}

/** A store on SQLite in this process. */
export function sqliteDocStore(db: Database, { secret }: SqliteDocStoreOptions = {}): LocalDocStore {
  seals(db, secret);
  const since = touched(db);
  const { watch, notify } = watchers();
  const added: Hooks = { arounds: [], recorders: [] };
  const mutate = <T>(work: (db: Database) => T): Promise<T> =>
    Promise.try(() => {
      const { value, wrote } = db.transaction(() => executeWork(db, since, work))();
      notify(wrote);
      return value;
    });
  const store: LocalDocStore = {
    db,
    touched: since,
    auth: sqliteAuth(() => db, mutate, secret),
    watch,
    around: (f) => void added.arounds.push(f),
    recorded: (f) => void added.recorders.push(f),
    mutate,
  };
  storeHooks.set(store, added);
  const its: Pick<StoreHooks, "write" | "present"> = {
    present: (who, here) => markPresent(db, who, here),
    write(me, msg, skip, may) {
      if (may && !may()) throw new RevokedError();
      const out = executeWrite(db, since, me, msg, added);
      if ("wrote" in out && out.wrote) notify(out.wrote, skip);
      return out;
    },
  };
  const ask = asksOf(
    () => db,
    () => since,
    secret,
    its,
  );
  registerHooks(store, ask);
  return store;
}

const markPresent = (db: Database, who: Who, here: boolean) =>
  void db.run(
    here ? `insert or ignore into catboat_present (who) values (?)` : `delete from catboat_present where who = ?`,
    [who],
  );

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
