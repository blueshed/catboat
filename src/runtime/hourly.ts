// Work that a server does every hour while the app is up.
import { logged } from "../store/write.ts";
import type { Catboat } from "./loop.ts";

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
