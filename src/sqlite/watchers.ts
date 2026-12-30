// Tells everyone watching a store on SQLite of each write, once it is kept.
import { type Invalidation, isAny } from "../core/invalidation.ts";
import type { Watcher } from "../core/store.ts";

export function createWatchers() {
  const all = new Set<Watcher>();
  return {
    /** Answers a function that stops watching. */
    watch: (watcher: Watcher) => {
      all.add(watcher);
      return () => void all.delete(watcher);
    },
    notify: (what: Invalidation, skip?: Watcher) => {
      if (!isAny(what)) return;
      const tables = what.whole || what.blind ? ["*"] : what.tables;
      for (const watcher of [...all]) {
        // one told before it may have stopped this one
        if (!all.has(watcher) || watcher === skip) continue;
        void Promise.try(watcher, tables, what).catch((e: Error) => console.error("store watcher failed:", e.message));
      }
    },
  };
}
