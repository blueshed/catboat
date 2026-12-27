// The store the runtime loop asks (docs/spec.md, The runtime loop), and how a step of the loop waits for its answer.
import { now, type Soon, soon, type Step } from "../store/step.ts";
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
  /** The same store, where it is on SQLite, which answers at once; and where it is in this process, and keeps a write at
   * once too. PostgreSQL does neither. */
  sqlite?: SqliteDocStore;
  local?: LocalDocStore;
  /** Run a step that asks the store: at once on SQLite. */
  run: <T>(step: Step<T>) => Soon<T>;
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
    run: (step) => (sqlite ? now(step) : soon(step)),
    unavailable: () => unavailable() || (sqlite?.fenced ?? false),
  };
}
