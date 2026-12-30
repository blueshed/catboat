// Every feature that an app on SQLite can ask for, in the order that they are made in. Each is made from the SQL there is so far, and
// gives it back with its own around it. What each adds is in its folder's `feature.ts`. PostgreSQL's list is `features.pg.ts`, in
// the same order:
//
//   assemblies   first, as what is live of them is the app's own SQL, and all the rest is to work on their docs too
//   compute      next, as the trail and undo keep what is written to its docs
//   trail, undo  then, as they come after every doc there is
//   files        no view of theirs
//   mcp          the door: no SQL. It is given what the others have
//
// They are served in that order too, but for assemblies, which are last. So compute is before undo, which is then to keep what a
// write's formulas became.
//
// Members aren't one of them: they run it all, between their own views, which it may read, and their rules.
// `docs/contracts.md` says why it is so, and what was rejected.
import { assembliesFeature } from "../assemblies/feature.ts";
import { computeFeature } from "../compute/feature.ts";
import { filesFeature } from "../files/feature.ts";
import { mcpFeature } from "../mcp/feature.ts";
import { trailFeature } from "../trail/feature.ts";
import { undoFeature } from "../undo/feature.ts";

export const FEATURES = [
  assembliesFeature,
  computeFeature,
  trailFeature,
  undoFeature,
  filesFeature,
  mcpFeature,
] as const;

/** What a start answers of its features, on either database. `compute` is whether it is on: it may be off though the app asked for
 * it, where an assembly has a doc by one of its names. */
export const featuresGiven = <Trail, Undo>(made: { compute?: { on: () => boolean }; trail?: Trail; undo?: Undo }) => ({
  compute: !!made.compute?.on(),
  ...(made.trail && { trail: made.trail }),
  ...(made.undo && { undo: made.undo }),
});
