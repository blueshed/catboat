// Whoever watches a store on SQLite, told of each write once it is kept.
import { anything, type Invalidation } from "../../invalidation.ts";
import type { Watcher } from "../../store.ts";

/** Whoever watches a store. */
export function watchers() {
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
