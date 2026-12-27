// The store on SQLite in this process, on disk or in memory (`sqliteDocStore`), put together from its steps: docs read by
// their views (`read/`) and written by their triggers (`write/`). What it is asked is `StoreHooks` (`src/store/store.ts`).
import { Database } from "bun:sqlite";

import { type LocalDocStore, registerHooks, type StoreHooks } from "../store.ts";
import { asksOf } from "./hooks.ts";
import { sqliteAuth } from "./who/accounts.ts";
import { seals } from "./who/seal.ts";
import { touched } from "./write/touched.ts";
import { watchers } from "./write/watchers.ts";
import { executeWork, executeWrite, type Hooks, markPresent, stillTheirs, storeHooks } from "./write/write.ts";

// a write and what it tells ask more than twenty statements: kept, none is worked out again at the next
Database.MAX_QUERY_CACHE_SIZE = 200;

export type SqliteDocStoreOptions = {
  /** Secret used to seal links on every opened/deserialized `Database` handle (`catboat/seal`). */
  secret?: string;
};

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
    present: async (who, here) => markPresent(db, who, here),
    // no `await` in it: who is writing, what they write and what is kept with it are one moment
    async write(me, msg, skip, writer) {
      stillTheirs(writer, me);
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
