// How long a chain of sources is, each setting what the next one reads. A source that is fed by what it sets, by way of others,
// would otherwise run for ever. The rule, and where each part of it is:
//
//   1. a source that sets a cell is one further along the chain than what led to it (`setBy`, `../kinds/source-run.ts`)
//   2. here it is remembered how far along each cell was set, and so what the next source to read it is led by
//   3. each kind of source asks that as it hears of a change (`takeChainDepth`), and sets its own cell with it
//   4. past `LONGEST_CHAIN` a source stops, until it is changed. A post stops before it is sent (`../kinds/post.ts`)
import { overlaps, type resolve } from "../../cells/cells.ts";

/** Remembers, for each cell, the last source that changed it, whether by setting it or by way of the formulas that read what
 * it set, and how long the chain was that led there. */
export function trackChainDepth() {
  const byMember = new Map<number, Map<string, { depth: number; order: number }>>();
  let sets = 0;

  return {
    /** A source, `depth` along its chain, has changed cells, each given as `<member>/<path>`. */
    recordSet(depth: number, changed: Set<string>) {
      sets++;
      for (const key of changed) {
        const slash = key.indexOf("/");
        const member = Number(key.slice(0, slash));
        const cells = byMember.get(member) ?? new Map<string, { depth: number; order: number }>();
        byMember.set(member, cells.set(key.slice(slash + 1), { depth, order: sets }));
      }
    },
    /** How many times sources have set cells so far: what `deepestSince` counts from. */
    setCount: () => sets,
    /** The longest chain, after the first `since` sets, that changed what `target` reads; or, with none, any cell. */
    deepestSince(since: number, target?: ReturnType<typeof resolve>) {
      let deepest = 0;
      if (since === sets) return deepest;
      for (const [member, cells] of byMember) {
        if (target && target.member !== "*" && target.member !== member) continue;
        for (const [path, { depth, order }] of cells)
          if (order > since && depth > deepest && (!target || overlaps(path, target.path))) deepest = depth;
      }
      return deepest;
    },
  };
}
export type ChainDepth = ReturnType<typeof trackChainDepth>;
