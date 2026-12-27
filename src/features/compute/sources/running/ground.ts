// What the members' sources run on, as a store gives it: SQLite's is `compute()`'s, PostgreSQL's `src/features/compute/postgres/compute.ts`'s.
import type { Database } from "bun:sqlite";

import type { Json } from "../../cells/shinko/formula.ts";

/** What the members' sources run on: the store's own database; or, on PostgreSQL, this server's copy of what compute
 * keeps there (`src/features/compute/postgres/compute.ts`). */
export type Ground = {
  /** What compute keeps, as it is committed. */
  db: () => Database;
  /** Do work in a commit of its own, told as a write is, and in `db` once it resolves. */
  mutate: (work: (on: Database) => void) => Promise<unknown>;
  /** Hear each commit, once `db` has it, with the tables it changed (`*`, any). */
  watch: (hear: (tables: string[]) => void) => () => void;
  /** Whether another server has taken the store, or its members' sources, from this one. */
  fenced: () => boolean;
  /** Where commits may be heard together, what a bag's `from` has been since the bag was last told; and that what it was
   * told is kept, said in the commit that keeps it. */
  bags?: { been: (member: number, id: string) => Json[]; kept: (on: Database, member: number, id: string) => void };
  /** A doc's things as `who` reads it, and what its view reads. */
  read: (who: string, doc: string) => Read | Promise<Read>;
};
export type Read = { things: Json } & ReturnType<typeof readsOf>;

/** What the view of a doc reads, by its parts: the tables, but where it reads what isn't known, or the clock; and
 * whether it may read cells. */
export function readsOf(doc: string, parts: { reads: ReadonlySet<string> | null; clock: boolean }[]) {
  if (!parts.length) throw new Error(`no doc called ${doc}`);
  return {
    reads: parts.every((p) => p.reads && !p.clock) ? new Set(parts.flatMap((p) => [...p.reads!])) : undefined,
    cells: parts.some((p) => !p.reads || p.reads.has("catboat_cell")),
  };
}
