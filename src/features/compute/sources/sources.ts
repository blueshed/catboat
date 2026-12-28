// A member's sources: what a formula can't reach, which the server brings in for them. Each is an entry in a cell of its own,
// under `sources/`, and sets another cell (`into`) that formulas read as any other. docs/guide.md (Sources) says how each
// behaves.
//
//   { kind: "cron", every: 60000, into: "~/now" }       the time, every so many milliseconds
//   { kind: "cron", at: "0 9 * * 1", into: "~/week" }   the time, as a schedule says, in UTC
//   { kind: "bag", from: "~/now", into: "~/seen", keep: 10 }   the last values another cell had
//   { kind: "fetch", url, every: 60000, into: "~/aapl", credential: "finnhub" }   what an address answers
//   { kind: "doc", doc: "list/1", into: "~/list" }      a doc's things, as the member's agent reads them
//   { kind: "post", url, from: "~/ask", into: "~/answer", credential: "anthropic", headers: { … } }
//                                                       what a service answers a cell's value, each time it changes
import { runBag } from "./kinds/bag.ts";
import { runDoc } from "./kinds/doc.ts";
import { postRunner } from "./kinds/post.ts";
import { ignoreFailure, reportQuietly, type SourceContext, startSourceRun } from "./kinds/source-run.ts";
import { runCron, runFetch } from "./kinds/timed.ts";
import { readEntries, type Source, type SourceEntry } from "./source-entry.ts";
import type { SourceCells, SourceServices } from "./source-types.ts";
import type { Timers } from "./timers.ts";

/** Run a member's sources, each from when it is written until it is changed or taken away, while the rest go on as they
 * were. Gives what stops them all. */
export function runMemberSources(cells: SourceCells, timers: Timers, services: SourceServices) {
  const context: SourceContext = { cells, timers, services };
  const runPost = postRunner(context);
  /** Each source that is running: its entry as it began, and what stops it. */
  const running = new Map<string, { entry: string; stop: () => void }>();
  /** How many times each source had been asked to run at once, when last looked at. */
  const runsSeen = new Map<string, number>();
  let resumed = services.resumed;

  function start(id: string, entry: string, source: Source, asked: boolean) {
    const { run, stop } = startSourceRun(cells, { id, entry, into: source.into, resumed, asked });
    if (source.kind === "cron") runCron(context, run, source);
    else if (source.kind === "fetch") runFetch(context, run, source);
    else if (source.kind === "post") runPost(run, source, entry);
    else if (source.kind === "doc") runDoc(context, run, source);
    else runBag(context, run, source);
    return stop;
  }

  /** Stop each source that is gone, changed, asked to run again, or may no longer run. */
  function stopOutdated(entries: SourceEntry[]) {
    const byId = new Map(entries.map((one) => [one.id, one]));
    for (const [id, { entry, stop }] of running) {
      const now = byId.get(id);
      if (now && now.why === undefined && now.entry === entry && now.runsAsked === runsSeen.get(id)) continue;
      stop();
      running.delete(id);
    }
  }

  function update() {
    const entries = readEntries(cells);
    stopOutdated(entries);
    for (const one of entries) {
      const { id, entry, runsAsked } = one;
      const asked = runsAsked > (runsSeen.get(id) ?? runsAsked);
      runsSeen.set(id, runsAsked);
      if (running.has(id)) continue;
      if (one.why !== undefined) {
        reportQuietly(cells, id, one.why, one.alsoOn);
        continue;
      }
      // starting takes away why it couldn't run. Two cases don't: a server that starts again has mended nothing until the
      // source works, and a post keeps why it has no answer until it is sent again
      if (!resumed && one.source.kind !== "post") reportQuietly(cells, id, undefined, one.source.into);
      try {
        running.set(id, { entry, stop: start(id, entry, one.source, asked) });
      } catch (e) {
        // whatever one source's cells hold, the rest run and the server starts. This one counts as running, so that it is
        // tried again when it changes, and not at every commit, of which its own report would be one
        running.set(id, { entry, stop: ignoreFailure });
        reportQuietly(cells, id, (e as Error).message, one.source.into);
      }
    }
    resumed = false;
  }

  // registered before any source listens, so a source changed in a commit is stopped before it hears of that commit
  const stopListening = cells.onChange(update);
  update();
  return () => {
    stopListening();
    for (const { stop } of running.values()) stop();
    running.clear();
  };
}
