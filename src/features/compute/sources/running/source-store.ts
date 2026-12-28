// What the members' sources run on, as each store gives it: SQLite's is made in `compute()`, and PostgreSQL's in
// `src/features/compute/postgres/source-leader.ts`.
import type { Database } from "bun:sqlite";

import type { Json } from "../../cells/shinko/formula.ts";

export type Ground = {
  /** What compute keeps, as it is committed: the store's own database, or, on PostgreSQL, this server's copy of those
   * tables. */
  db: () => Database;
  /** Do work in a commit of its own, which pages hear of as they do any write. It is in `db` once this resolves. */
  mutate: (work: (on: Database) => void) => Promise<unknown>;
  /** Hear each commit, once `db` has it, with the tables it changed (`*` for any). */
  watch: (hear: (tables: string[]) => void) => () => void;
  /** Whether another server has taken the store, or its members' sources, from this one. */
  fenced: () => boolean;
  /** For a store that may tell of several commits together: every value that a bag's `from` has had since the bag last asked
   * (`been`), and, in the commit that keeps them, that they are kept. */
  bags?: { been: (member: number, id: string) => Json[]; kept: (on: Database, member: number, id: string) => void };
  /** A doc's things as `who` reads it, and what its view reads. */
  read: (who: string, doc: string) => Read | Promise<Read>;
};
export type Read = { things: Json } & ReturnType<typeof readsOf>;

/** What a doc's view reads, from what each of its parts does: the tables, or nothing where one part reads what can't be
 * known, or the clock, so that the doc is read again after every commit; and whether it may read cells. */
export function readsOf(doc: string, parts: { reads: ReadonlySet<string> | null; clock: boolean }[]) {
  if (!parts.length) throw new Error(`no doc called ${doc}`);
  const isKnown = parts.every((part) => part.reads && !part.clock);
  return {
    reads: isKnown ? new Set(parts.flatMap((part) => [...part.reads!])) : undefined,
    cells: parts.some((part) => !part.reads || part.reads.has("catboat_cell")),
  };
}
