// One source as it runs: what every kind does by the same rules, which are its cell, why it can't go on, and its end.
import type { Json } from "../../cells/shinko/formula.ts";
import type { Cells, Reach } from "../source-types.ts";
import type { Timers } from "../timers.ts";

/** What the sources of a member run on. */
export type On = { cells: Cells; timers: Timers; reach: Reach };

/** The most sets of sources, each changing what the next reads, that one change leads to: a source past it feeds itself,
 * round about, and stops until it is changed. */
export const DEEPEST = 10;

/** A source as it runs: what it does by its kind goes through this, and nothing it does is heard once it has stopped. */
export type Run = {
  id: string;
  /** Whether it goes on as it was, the server started again. */
  resumed: boolean;
  /** Whether it was asked to run at once, whatever its schedule. */
  asked: boolean;
  live: () => boolean;
  /** What is stopped with it. */
  stops: (() => unknown)[];
  /** Say why it can't go on, or, with no why, that it does; and, `late`, that it waits for an answer. */
  says: (why?: string, late?: boolean) => void;
  fails: (e: Error) => void;
  /** Stop it, as one fed by what it sets. */
  feeds: () => void;
  /** Set its cell, `depth` sets of sources after what began it; past the deepest, it stops. Answers whether that is done
   * with: not where its entry says otherwise now. */
  set: (value: Json, depth?: number) => Promise<boolean>;
};

export const FEEDS = `it feeds itself, round about, ${DEEPEST} times`;
/** What the store can't keep is the store's to say, not each source's. */
export const unkept = () => undefined;

/** Say why a source can't run (`Commit.say`). */
export const say = (cells: Cells, id: string, why?: string, into?: string, late?: boolean) =>
  void cells.say(id, why, into, late).catch(unkept);

/** What sets the cell that source `id` feeds, while its entry says what it `said`, `depth` sets of sources after what began
 * it. */
export const setting = (id: string, said: string, into: string, value: Json, depth: number) =>
  [into, value, typeof value === "string" ? "text/plain" : "application/json", { id, said, depth: depth + 1 }] as const;

/** A source begun, and what stops it. */
export function begin(
  cells: Cells,
  { id, said, into, resumed, asked }: { id: string; said: string; into: string; resumed: boolean; asked: boolean },
): Run & { halt: () => void } {
  cells.depth(id); // what was set before it starts led to nothing of its own
  let live = true;
  const halt = () => {
    live = false;
    for (const stop of run.stops.splice(0)) void stop();
  };
  const run: Run & { halt: () => void } = {
    halt,
    id,
    resumed,
    asked,
    live: () => live,
    stops: [],
    says: (why, late) => void (live && say(cells, id, why, into, late)),
    fails: (e) => run.says(e.message),
    feeds() {
      run.says(`${FEEDS}: it stops until it is changed`);
      halt();
    },
    async set(value, depth = 0) {
      if (!live) return false;
      if (depth >= DEEPEST) {
        run.feeds();
        return true;
      }
      const is = await cells.set(...setting(id, said, into, value, depth));
      if (is) run.says();
      return is;
    },
  };
  return run;
}
