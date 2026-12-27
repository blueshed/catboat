// A source that keeps the last values another cell had (`bag`).
import type { Json } from "../../cells/shinko/formula.ts";
import type { Bag } from "../source-entry.ts";
import type { On, Run } from "./source-run.ts";

/** A bag: `from`'s last values, one for each commit that changed it, seen as it is made. Going on as it was, or asked to
 * run, it begins with what it kept. */
export function keeps({ cells }: On, run: Run, { from, into, keep }: Bag) {
  const had = cells.get(into);
  let kept: Json[] = (run.resumed || run.asked) && Array.isArray(had) ? had.slice(-keep) : [];
  let seen = JSON.stringify(kept.at(-1));
  /** Whether there is more to write, and how deep the deepest set was that brought it. */
  let fresh = false;
  let deep = 0;
  const see = () => {
    const depth = cells.depth(run.id, from);
    for (const value of cells.been(run.id, from)) {
      const now = JSON.stringify(value);
      if (now === seen) continue;
      seen = now;
      if (value === undefined) continue; // taken away
      kept = [...kept, value].slice(-keep);
      fresh = true;
      deep = Math.max(deep, depth);
    }
  };
  const write = () => {
    if (!fresh) return;
    const depth = deep;
    [fresh, deep] = [false, 0];
    void run.set(kept, depth).catch(run.fails);
  };
  see();
  fresh = JSON.stringify(kept) !== JSON.stringify(had);
  write();
  run.stops.push(cells.tap(see), cells.heard(write));
}
