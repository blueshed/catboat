// The store the runtime loop asks (docs/spec.md, The runtime loop), and which kind it is.
import {
  type DocStore,
  hooksOf,
  isLocalDocStore,
  isSqliteDocStore,
  type LocalDocStore,
  type SqliteDocStore,
  type StoreHooks,
} from "../store/store.ts";

/** A store, as each step of the loop is given it. */
export type OnStore = {
  docStore: DocStore;
  /** What catboat asks of it. */
  store: StoreHooks;
  /** The same store, where it is on SQLite; and where it is in this process alone, so that what is written to it is known here
   * as it is written. */
  sqlite?: SqliteDocStore;
  local?: LocalDocStore;
  /** Whether it can't be asked just now: starting, stopping, or another server's. */
  unavailable: () => boolean;
};

export function onStore(docStore: DocStore, unavailable: () => boolean): OnStore {
  const store = hooksOf(docStore);
  if (!store)
    throw new Error("catboat() takes a store made by sqliteDocStore(), snapshotDocStore(), or openPostgresDocStore()");
  const sqlite = isSqliteDocStore(docStore) ? docStore : undefined;
  return {
    docStore,
    store,
    sqlite,
    local: isLocalDocStore(docStore) ? docStore : undefined,
    unavailable: () => unavailable() || (sqlite?.fenced ?? false),
  };
}
