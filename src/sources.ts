// A member's sources: what a formula can't reach, run by the server for them and said as data, each in a cell of its own
// under `sources/`, and set into another (`into`), which formulas read as any cell. docs/guide.md (Sources) says how each
// behaves.
//
//   { kind: "cron", every: 60000, into: "~/now" }       the time, every so many milliseconds
//   { kind: "cron", at: "0 9 * * 1", into: "~/week" }   the time, as a schedule says, in UTC
//   { kind: "bag", from: "~/now", into: "~/seen", keep: 10 }   the last values another cell had
//   { kind: "fetch", url, every: 60000, into: "~/aapl", credential: "finnhub" }   what an address answers
//   { kind: "doc", doc: "list/1", into: "~/list" }      a doc's things, as the member's agent reads them
//   { kind: "post", url, from: "~/ask", into: "~/answer", credential: "anthropic", headers: { … } }
//                                                       what a service answers a cell's value, each time it changes
import { keeps } from "./sources/bag.ts";
import { reads } from "./sources/doc.ts";
import type { Cells, Reach } from "./sources/kept.ts";
import { postsOn } from "./sources/post.ts";
import { begin, say, unkept } from "./sources/run.ts";
import { entriesOf, type Source } from "./sources/said.ts";
import { fetches, tells } from "./sources/timed.ts";
import type { Timers } from "./sources/timers.ts";

/** Run a member's sources, each from when it is said until it is changed or taken away, the rest running on as they were;
 * gives what stops them all. */
export function sources(cells: Cells, timers: Timers, reach: Reach) {
  const on = { cells, timers, reach };
  const posts = postsOn(on);
  /** What stops each entry running, by its id, and what it said. */
  const running = new Map<string, { said: string; stop: () => void }>();
  /** How often each entry had been asked to run at once, when last looked at: one asked since is run. */
  const ran = new Map<string, number>();
  let first = reach.resumed;

  /** Run the source an entry says; gives what stops it. */
  function start(id: string, said: string, source: Source, asked: boolean) {
    const run = begin(cells, { id, said, into: source.into, resumed: first, asked });
    if (source.kind === "cron") tells(on, run, source);
    else if (source.kind === "fetch") fetches(on, run, source);
    else if (source.kind === "post") posts(run, source, said);
    else if (source.kind === "doc") reads(on, run, source);
    else keeps(on, run, source);
    return run.halt;
  }

  /** Run each entry that may as it is now: one gone, changed, asked to run or no longer let in is stopped; one new, changed,
   * asked to run or let in now is started; the rest are left running. */
  function look() {
    const now = entriesOf(cells);
    const may = new Map(now.map((e) => [e.id, e]));
    for (const [id, { said, stop }] of running) {
      const is = may.get(id);
      if (is && is.why === undefined && is.said === said && is.asked === ran.get(id)) continue;
      stop();
      running.delete(id);
    }
    for (const one of now) {
      const { id, said, asked } = one;
      const run = asked > (ran.get(id) ?? asked);
      ran.set(id, asked);
      if (running.has(id)) continue;
      if (one.why !== undefined) {
        say(cells, id, one.why, one.into);
        continue;
      }
      // why it couldn't run goes as it starts; but the server started again mends nothing, until the source works. A post
      // says its own, as why it has no answer stays till it is sent again
      if (!first && one.source.kind !== "post") say(cells, id, undefined, one.source.into);
      try {
        running.set(id, { said, stop: start(id, said, one.source, run) });
      } catch (e) {
        // whatever a member's cells hold, the rest run, and the server starts. It isn't tried again till it is changed:
        // tried at each commit, it would say so in another
        running.set(id, { said, stop: unkept });
        say(cells, id, (e as Error).message, one.source.into);
      }
    }
    first = false;
  }

  // it hears first, so a source changed in a commit is stopped before it hears of the rest of it
  const unheard = cells.heard(look);
  look();
  return () => {
    unheard();
    for (const { stop } of running.values()) stop();
    running.clear();
  };
}
