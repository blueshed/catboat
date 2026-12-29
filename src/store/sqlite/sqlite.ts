// A store on SQLite in this process, on disk or in memory. A doc is read through its view (`read/`) and written through the view's
// triggers (`write/`).
import { Database } from "bun:sqlite";

import { type LocalDocStore, registerHooks, type StoreHooks } from "../store.ts";
import { createHooks } from "./hooks.ts";
import { sqliteAuth } from "./who/accounts.ts";
import { seals } from "./who/seal.ts";
import { trackChanges } from "./write/touched.ts";
import { createWatchers } from "./write/watchers.ts";
import {
  type AppHooks,
  appHooksOf,
  checkStillAllowed,
  executeWork,
  executeWrite,
  markPresent,
  sayKept,
} from "./write/write.ts";

// one write, with telling the docs it changed, is more than Bun's 20 statements: with room for all, none is prepared again
Database.MAX_QUERY_CACHE_SIZE = 200;

export type SqliteDocStoreOptions = {
  /** The secret that links are encrypted with in the store (`catboat/seal`). */
  secret?: string;
};

export function sqliteDocStore(db: Database, { secret }: SqliteDocStoreOptions = {}): LocalDocStore {
  seals(db, secret);
  const tracker = trackChanges(db);
  const { watch, notify } = createWatchers();
  const appHooks: AppHooks = { arounds: [], recorders: [] };

  const mutate = <T>(work: (db: Database) => T): Promise<T> =>
    Promise.try(() => {
      // it holds the write lock from the start, or it would fail where another connection writes once it has read something
      const done = db.transaction(() => executeWork(db, tracker, work)).immediate();
      notify(done.wrote);
      return done.value;
    });

  const store: LocalDocStore = {
    db,
    touched: tracker,
    auth: sqliteAuth(() => db, mutate, secret),
    watch,
    around: (f) => void appHooks.arounds.push(f),
    recorded: (f) => void appHooks.recorders.push(f),
    mutate,
  };
  const writing: Pick<StoreHooks, "write" | "present"> = {
    present: async (who, isHere) => markPresent(db, who, isHere),
    // there is no `await` in this, so nobody's link can change between asking who is writing and writing
    async write(me, write, skip, writer) {
      checkStillAllowed(writer, me);
      const outcome = executeWrite(db, tracker, me, write, appHooks, writer);
      if ("wrote" in outcome && outcome.wrote) {
        sayKept(writer);
        notify(outcome.wrote, skip);
      } else if (appHooks.arounds.length) notify(tracker.takeChanges()); // a hook may have written, though the write changed nothing
      return outcome;
    },
  };
  appHooksOf.set(store, appHooks);
  registerHooks(
    store,
    createHooks(
      () => db,
      () => tracker,
      secret,
      writing,
    ),
  );
  return store;
}
