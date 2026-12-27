// How many sets of sources, each changing what the next reads, led to a cell: so a source fed by what it sets is found.
import { meet, type resolve } from "../../cells/cells.ts";

/** The sets of sources there have been, by the cells each has changed, itself or by the formulas that read it: how many
 * sets, each changing what the next reads, led to the last that changed a cell (`depth`), so a source fed by what it
 * sets is found. */
export function depths() {
  const cells = new Map<number, Map<string, { depth: number; nth: number }>>();
  let count = 0;
  return {
    /** A set, `depth` deep, has changed cells, each said as `<member>/<path>`. */
    changed(depth: number, keys: Set<string>) {
      count++;
      for (const key of keys) {
        const at = key.indexOf("/");
        const member = Number(key.slice(0, at));
        (cells.get(member) ?? cells.set(member, new Map()).get(member)!).set(key.slice(at + 1), { depth, nth: count });
      }
    },
    /** How many sets there have been. */
    count: () => count,
    /** How deep the deepest was of those after the first `since` that changed what a path reads, or, with none, any cell. */
    after(since: number, to?: ReturnType<typeof resolve>) {
      let deepest = 0;
      if (since === count) return deepest;
      for (const [member, changed] of cells)
        if (!to || to.member === "*" || to.member === member)
          for (const [path, { depth, nth }] of changed)
            if (nth > since && depth > deepest && (!to || meet(path, to.path))) deepest = depth;
      return deepest;
    },
  };
}
