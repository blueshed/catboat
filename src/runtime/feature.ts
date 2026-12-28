// What a feature is (`docs/contracts.md`), and what it uses beside the loop's own hooks: a way to join each copy of the app too,
// and work done every hour while the app is up.
import type { MaybePromise } from "../store/store.ts";
import { logged } from "../store/write.ts";
import type { Catboat } from "./loop.ts";

/** What a feature answers, made from the app's SQL and that of the features before it. */
export type Feature<Sql, Store> = {
  /** That SQL with the feature's own around it. It is run at each start, at each approval, and on each copy. */
  sql?: Sql;
  /** Join the live app, by the loop's hooks, and answer the feature's routes if it has any. `store` is the app's. */
  serve?(s: Catboat, store: Store): MaybePromise<object | void>;
};

type Join = (copy: Catboat) => MaybePromise<void>;
const joins = new WeakMap<Catboat, Join[]>();

/** Have `join` done to each copy of the app `s`. A Preview runs the app on a copy of its store, and the app's formulas and undo
 * work there. Whoever makes the copy needn't know which features the app has: each says, as it joins the app. */
export const onCopy = (s: Catboat, join: Join) => void joins.set(s, [...(joins.get(s) ?? []), join]);

/** Have the features of the app `s` join a copy of it, in the order that they joined the app. */
export async function joinCopy(s: Catboat, copy: Catboat) {
  for (const join of joins.get(s) ?? []) await join(copy);
}

const HOUR = 60 * 60_000;

/** Do `work` now and every hour, until the app stops. Stopping waits for work that has begun. If it fails, the log says so,
 * calling it `what`, and it is tried again the next hour. */
export function hourly(s: Catboat, what: string, work: () => Promise<unknown>) {
  let running: Promise<unknown> | undefined;
  const run = () => {
    if (s.unavailable()) return;
    running = work().catch((e) => {
      // if another server has taken the store over, the work is that server's to do
      if (!s.unavailable()) logged(`${what} failed, to be tried again:`, e);
    });
  };
  run();
  const timer = setInterval(run, HOUR);
  timer.unref();
  s.onStop(async () => {
    clearInterval(timer);
    await running;
  });
}
