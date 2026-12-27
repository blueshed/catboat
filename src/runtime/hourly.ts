// Work a server does every hour, for as long as the app is up.
import { logged } from "../store/write.ts";
import type { Catboat } from "./loop.ts";

const HOUR = 60 * 60_000;

/** Do `work` now, and every hour until the app stops, which waits for one under way. `what` says it, where it fails: a
 * timer's error is nobody's to catch, and would end the server. */
export function hourly(s: Catboat, what: string, work: () => Promise<unknown>) {
  let underWay: Promise<unknown> | undefined;
  const go = () => {
    if (s.unavailable()) return;
    underWay = work().catch((e) => {
      // a store another server has taken over is that server's to see to
      if (!s.unavailable()) logged(`${what} failed, to be tried again:`, e);
    });
  };
  go();
  const timer = setInterval(go, HOUR);
  timer.unref();
  s.onStop(async () => {
    clearInterval(timer);
    await underWay;
  });
}
