// What a write changed. A store says it, and the runtime loop works out from it which open docs may now be different.
import type { DocViewPart } from "./store.ts";

export type Invalidation = {
  /** The tables that were written. */
  tables: string[];
  /** Anything may be different: the store's shape changed, or another connection wrote to it. */
  whole: boolean;
  /** A table was written that no trigger can watch, so which one isn't known. */
  blind: boolean;
  /** A minute has gone by, for docs that read the clock. */
  clock?: boolean;
};
export const NOTHING: Invalidation = { whole: false, blind: false, tables: [] };
export const EVERYTHING: Invalidation = { ...NOTHING, whole: true };

export const isAny = (i: Invalidation) => i.whole || i.blind || !!i.clock || i.tables.length > 0;

/** What a watcher was told of: PostgreSQL's says only which tables, and `*` for any. */
export const written = (tables: string[], what?: Invalidation): Invalidation =>
  what ?? (tables.includes("*") ? EVERYTHING : { ...NOTHING, tables });

export const merge = (a: Invalidation, b: Invalidation): Invalidation => ({
  whole: a.whole || b.whole,
  blind: a.blind || b.blind,
  clock: a.clock || b.clock,
  tables: [...new Set([...a.tables, ...b.tables])],
});

/** Whether a part of a doc's view may be different after it. */
export const couldChange = ({ whole, clock, tables }: Invalidation, part: Pick<DocViewPart, "reads" | "clock">) =>
  whole || !part.reads || (!!clock && part.clock) || tables.some((t) => part.reads!.has(t));
