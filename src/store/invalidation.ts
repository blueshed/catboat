// What a write changed, as a store says it and the runtime loop asks of it: which docs may read otherwise now.
import type { DocViewPart } from "./store.ts";

/** What was written: the tables it changed; or `whole`, anything may read otherwise (the store's shape changed, or another
 * connection wrote); or `blind`, a table changed that no trigger here can watch. `clock`: a minute has gone by. */
export type Invalidation = { whole: boolean; blind: boolean; tables: string[]; clock?: boolean };
export const NOTHING: Invalidation = { whole: false, blind: false, tables: [] };
export const EVERYTHING: Invalidation = { ...NOTHING, whole: true };

/** Whether anything was. */
export const anything = (i: Invalidation) => i.whole || i.blind || !!i.clock || i.tables.length > 0;

/** What was written, of two. */
export const merged = (a: Invalidation, b: Invalidation): Invalidation => ({
  whole: a.whole || b.whole,
  blind: a.blind || b.blind,
  clock: a.clock || b.clock,
  tables: [...new Set([...a.tables, ...b.tables])],
});

/** Whether a part of a doc's view could read otherwise after it. */
export const couldChange = ({ whole, clock, tables }: Invalidation, part: Pick<DocViewPart, "reads" | "clock">) =>
  whole || !part.reads || (!!clock && part.clock) || tables.some((t) => part.reads!.has(t));
