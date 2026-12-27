// A member's cells as their sources reach them, and what the server does for a source: `src/features/compute/sources/running/member-cells.ts` and
// `src/features/compute/sources/running/run-sources.ts` give these, and a test its own.
import type { Json } from "../cells/shinko/formula.ts";

/** Who sets a cell: the source by its id, as its entry said it (JSON text), and how many sets of sources, each changing
 * what the next one reads, led to this one (1 for one a clock or a person's write began). */
export type By = { id: string; said: string; depth: number };

/** A post source's last post, as the store keeps it: what it asked (a hash), which it asks again only as its member runs it;
 * and `why` it has no answer, which is `UNANSWERED` till one comes. */
export type LastPost = { asks: string; why?: string };
/** A credential's day: when it began, in ms, and how many posts were sent with it since, by any source of its member's. */
export type Day = { day: number; posts: number };

/** A member's cells, as they are read: as they are now, or in a commit. */
export type Kept = {
  /** What each cell under `sources/` says, by its id, and how often it has been asked to run at once. */
  entries(): [id: string, entry: Json, asked: number][];
  get(path: string): Json;
  post(id: string): LastPost | undefined;
  /** The day so far of a credential the member's sources post with. */
  day(credential: string): Day | undefined;
};
/** What a commit does to a member's cells. */
export type Commit = Kept & {
  /** Whether it was set: it isn't where the entry no longer says what it said. One refused changes nothing. */
  set(path: string, value: Json, type: string, by: By): boolean;
  /** Say why source `id` can't run, on its own cell, and on the one it feeds, `into`, that it isn't kept up; or, `late`, on
   * `into` that it was asked, and hasn't answered yet. With neither, take both away. */
  say(id: string, why: string | undefined, into?: string, late?: boolean): void;
  posted(id: string, post: LastPost): void;
  counted(credential: string, day: Day): void;
};
/** A member's cells, as their sources reach them. */
export type Cells = Kept & {
  /** Do `work` in one commit: all of it is kept, or none. */
  commit<T>(work: (on: Commit) => T): Promise<T>;
  /** As a commit does, in one of its own. */
  set(...of: Parameters<Commit["set"]>): Promise<boolean>;
  say(...of: Parameters<Commit["say"]>): Promise<unknown>;
  /** What `path` has been since bag `id` was last told, what it is now last. */
  been(id: string, path: string): Json[];
  /** When source `id` last set `path`, where none has set it since. */
  since(id: string, path: string): string | undefined;
  /** How deep the deepest set of a source's was that has changed what `path` reads, or, with none, any cell, since source
   * `id` last asked; 0 where none has: what else changes it begins anew. */
  depth(id: string, path?: string): number;
  /** Hear of commits, those that come together once. */
  heard(hear: () => void): () => void;
  /** See each commit as it is made. */
  tap(see: () => void): () => void;
};

/** What is posted: a body, as JSON text, and the headers said beside it. */
export type Sent = { body: string; headers?: Record<string, string> };
/** What the server does for a member's sources. */
export type Reach = {
  /** What `url` answers, fetched, or posted `sent`, with the member's credential if one is named. */
  web: (url: string, credential?: string, sent?: Sent) => Promise<Json>;
  /** Why the member may not post to `url` with a credential, if they may not. */
  mayNot: (credential: string, url: string) => string | undefined;
  /** What a credential holds now, which tells it from one given since by its name. */
  holds: (credential: string) => string;
  /** A doc's things, as the member's agent reads them, and whether its view may read cells. */
  doc: (doc: string) => Promise<{ things: Json; cells: boolean }>;
  /** Whether these ran before the server started: they go on as they were. A member's first, said later, begin. */
  resumed: boolean;
};
