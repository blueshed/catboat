// The sources that a clock runs: the time itself (`cron`), and what an address answers (`fetch`).
import { type CronSource, type FetchSource, nextTime } from "../cells/source-entry.ts";
import type { SourceContext, SourceRun } from "./source-run.ts";

export const runCron = (context: SourceContext, run: SourceRun, source: CronSource) =>
  repeat(context, run, source, () => run.set(context.timers.now().toISOString()));

/** Fetch an address, again and again. A server that has started again waits out what is left of `every` since the last fetch,
 * where the cell still holds what that brought. */
export function runFetch(context: SourceContext, run: SourceRun, source: FetchSource) {
  const { cells, timers, services } = context;
  const { url, every, into, credential } = source;
  const lastFetched = run.resumed && cells.get(into) !== undefined ? cells.lastSet(run.id, into) : undefined;
  const firstWait =
    every === undefined || lastFetched === undefined ? 0 : Date.parse(lastFetched) + every - timers.now().getTime();
  repeat(context, run, source, async () => run.set(await services.request(url, credential)), firstWait);
}

/** Do `work` as the source's schedule says (`at`), or every so often (`every`), first after `firstWait` ms. Each wait begins
 * once the last work is done, so a slow answer never overlaps the next. A source asked to run begins at once. */
function repeat(
  { timers }: SourceContext,
  run: SourceRun,
  { every, at }: CronSource | FetchSource,
  work: () => Promise<unknown>,
  firstWait = 0,
) {
  let cancel = () => {};
  run.onStop.push(() => cancel());
  const doWork = () =>
    void work()
      .catch(run.fail)
      .then(() => run.isRunning() && waitForNext());
  const wait = (ms: number) => {
    cancel = timers.after(ms, doWork);
  };
  const waitForNext = () =>
    wait(at === undefined ? every! : nextTime(at, timers.now())!.getTime() - timers.now().getTime());

  if (at !== undefined && !run.asked) waitForNext();
  else if (firstWait > 0) wait(firstWait);
  else doWork();
}
