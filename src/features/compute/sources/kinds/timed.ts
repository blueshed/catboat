// The sources a clock runs: the time itself (`cron`), and what an address answers (`fetch`).
import { type Cron, type Fetch, next } from "../source-entry.ts";
import type { On, Run } from "./source-run.ts";

/** Do `work` every so often, at once or after `first` ms, or at each minute a schedule says, each time once the last is
 * done. */
function repeat({ timers }: On, run: Run, { every, at }: Cron | Fetch, work: () => Promise<unknown>, first = 0) {
  let cancel = () => undefined as unknown;
  run.stops.push(() => cancel());
  const wait = (ms = at === undefined ? every! : next(at, timers.now())!.getTime() - timers.now().getTime()) =>
    (cancel = timers.after(ms, once));
  const once = () =>
    void work()
      .catch(run.fails)
      .then(() => run.live() && wait());
  if (at !== undefined && !run.asked) wait();
  else if (first > 0) wait(first);
  else once();
}

/** A fetch: what its address answers. Going on as it was, it waits out what is left of `every` since it last fetched,
 * where its cell still holds what it fetched then, set by no one since. */
export function fetches(on: On, run: Run, source: Fetch) {
  const { cells, timers, reach } = on;
  const { url, every, into, credential } = source;
  const last = run.resumed && cells.get(into) !== undefined ? Date.parse(cells.since(run.id, into) ?? "") : Number.NaN;
  repeat(
    on,
    run,
    source,
    async () => run.set(await reach.web(url, credential)),
    every === undefined || Number.isNaN(last) ? 0 : last + every - timers.now().getTime(),
  );
}

/** A cron: the time. */
export const tells = (on: On, run: Run, source: Cron) =>
  repeat(on, run, source, () => run.set(on.timers.now().toISOString()));
