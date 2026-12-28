// A source that keeps the last values another cell had (`bag`): one for each commit that changed it.
import type { Json } from "../../cells/shinko/formula.ts";
import type { BagSource } from "../source-entry.ts";
import type { SourceContext, SourceRun } from "./source-run.ts";

/** Values are taken at each commit, as it is made, so that none is missed; and written once for commits that come together.
 * A bag that goes on as it was, or is asked to run, begins with what it kept. */
export function runBag({ cells }: SourceContext, run: SourceRun, { from, into, keep }: BagSource) {
  const before = cells.get(into);
  let kept: Json[] = (run.resumed || run.asked) && Array.isArray(before) ? before.slice(-keep) : [];
  let lastTaken = JSON.stringify(kept.at(-1));
  let isWritten = true;
  /** The longest chain of sources behind what is still to be written. */
  let depth = 0;

  const takeValues = () => {
    const chain = cells.takeChainDepth(run.id, from);
    for (const value of cells.valuesSince(run.id, from)) {
      const text = JSON.stringify(value);
      if (text === lastTaken) continue;
      lastTaken = text;
      if (value === undefined) continue; // the cell was taken away
      kept = [...kept, value].slice(-keep);
      isWritten = false;
      depth = Math.max(depth, chain);
    }
  };
  const write = () => {
    if (isWritten) return;
    const chain = depth;
    isWritten = true;
    depth = 0;
    void run.set(kept, chain).catch(run.fail);
  };

  takeValues();
  isWritten = JSON.stringify(kept) === JSON.stringify(before);
  write();
  run.onStop.push(cells.onEachCommit(takeValues), cells.onChange(write));
}
