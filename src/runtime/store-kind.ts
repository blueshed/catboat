// The store that an app runs on, as each part of the runtime loop is given it.
import {
  type DocStore,
  hooksOf,
  isLocalDocStore,
  isSqliteDocStore,
  type LocalDocStore,
  type SqliteDocStore,
  type StoreHooks,
} from "../store/store.ts";

export type OnStore = {
  docStore: DocStore;
  /** What catboat asks of any store. */
  store: StoreHooks;
  /** The same store, if it is on SQLite. */
  sqlite?: SqliteDocStore;
  /** The same store, if only this process has it, so that everything written to it is known here at once. */
  local?: LocalDocStore;
  /** Whether it can't be asked just now: it is starting or stopping, or another server has it. */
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
