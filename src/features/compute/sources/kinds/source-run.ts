// One source while it runs: how every kind sets its cell, says why it can't go on, and stops.
import type { Json } from "../../cells/shinko/formula.ts";
import type { SetBy, SourceCells, SourceServices } from "../source-types.ts";
import type { Timers } from "../timers.ts";

/** What a member's sources run on. */
export type SourceContext = { cells: SourceCells; timers: Timers; services: SourceServices };

/** The longest chain of sources, each setting what the next one reads, that one change may lead to. A source past it is fed
 * by what it sets, by way of others, and stops until it is changed. */
export const LONGEST_CHAIN = 10;
export const FEEDS_ITSELF = `it feeds itself, round about, ${LONGEST_CHAIN} times`;

/** A source as it runs. Every kind works through this, and nothing one does is kept once it has stopped. */
export type SourceRun = {
  id: string;
  /** Whether it goes on as it was, as the server has started again. */
  resumed: boolean;
  /** Whether its member asked for it to run at once, whatever its schedule. */
  asked: boolean;
  isRunning: () => boolean;
  /** What is called as it stops. */
  onStop: (() => unknown)[];
  /** Say why it can't go on, or, with no why, that it does. `waiting` says that it has asked and has no answer yet. */
  report: (why?: string, waiting?: boolean) => void;
  fail: (e: Error) => void;
  /** Set its cell, `depth` sources along the chain that led here. Past the longest, it stops. Answers whether that is dealt
   * with, as it isn't where the source's entry has changed. */
  set: (value: Json, depth?: number) => Promise<boolean>;
};

type SourceStart = { id: string; entry: string; into: string; resumed: boolean; asked: boolean };

/** Begin a source: what its kind runs it with, and what stops it. */
export function startSourceRun(cells: SourceCells, { id, entry, into, resumed, asked }: SourceStart) {
  cells.chainDepth(id); // counts from here: what other sources set before it started is no chain of its own
  let running = true;
  const stop = () => {
    running = false;
    for (const end of run.onStop.splice(0)) void end();
  };
  const report: SourceRun["report"] = (why, waiting) => {
    if (running) reportQuietly(cells, id, why, into, waiting);
  };
  const run: SourceRun = {
    id,
    resumed,
    asked,
    isRunning: () => running,
    onStop: [],
    report,
    fail: (e) => report(e.message),
    async set(value, depth = 0) {
      if (!running) return false;
      if (depth >= LONGEST_CHAIN) {
        report(`${FEEDS_ITSELF}: it stops until it is changed`);
        stop();
        return true;
      }
      const isSet = await cells.set(into, value, mediaTypeOf(value), setBy(id, entry, depth));
      if (isSet) report();
      return isSet;
    },
  };
  return { run, stop };
}

/** Who sets a cell, one source further along the chain than what led to it. */
export const setBy = (id: string, entry: string, depth: number): SetBy => ({ id, entry, depth: depth + 1 });

export const mediaTypeOf = (value: Json) => (typeof value === "string" ? "text/plain" : "application/json");

/** Say why a source can't run (`SourceCommit.report`). Where the store can't keep that, the store says so itself. */
export const reportQuietly = (cells: SourceCells, id: string, why?: string, into?: string, waiting?: boolean) =>
  void cells.report(id, why, into, waiting).catch(ignoreFailure);

export const ignoreFailure = () => undefined;
