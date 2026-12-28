// What a running source works with: its member's cells, and what the server does for it. `running/member-cells.ts` and
// `running/run-sources.ts` give these on a store; a test gives its own.
import type { Json } from "../cells/shinko/formula.ts";

/** Which source sets a cell: its id, its entry as it was when the source began (JSON text), and how long the chain is that
 * led here, of sources each setting what the next one reads (1 for a source that a clock or a person's write began). */
export type SetBy = { id: string; entry: string; depth: number };

/** What a post whose answer never came is told, as is one whose server stopped before the answer. */
export const UNANSWERED = "its answer never came: it may have been charged for. Run it to ask again";
/** A post source's last post: a hash of what it asked, which it asks again only as its member runs it; and `why` it has no
 * answer, which is `UNANSWERED` until one comes. */
export type LastPost = { question: string; why?: string };
/** A credential's day of posting: when it began, in ms, and how many posts any source of its member's has sent since. */
export type CredentialDay = { began: number; posts: number };

/** What the store holds for a member's sources: as it is now, or as a commit has it. */
export type StoredCells = {
  /** What each cell under `sources/` holds, by its id, and how many times its member has asked for it to run at once. */
  entries(): [id: string, entry: Json, runsAsked: number][];
  get(path: string): Json;
  lastPost(id: string): LastPost | undefined;
  /** The day so far of a credential that the member's sources post with. */
  credentialDay(credential: string): CredentialDay | undefined;
};

/** The changes one commit can make to a member's cells. */
export type SourceCommit = StoredCells & {
  /** Set a cell; answers whether it was, as it isn't where the source's entry has changed. A value refused changes nothing. */
  set(path: string, value: Json, type: string, by: SetBy): boolean;
  /** Say why source `id` can't run: on its own cell, and on the one it feeds (`into`) that this is out of date. With
   * `waiting`, `into` says that the source has asked and has no answer yet. With neither, both are taken away. */
  report(id: string, why: string | undefined, into?: string, waiting?: boolean): void;
  recordPost(id: string, post: LastPost): void;
  recordDay(credential: string, day: CredentialDay): void;
};

/** A member's cells, as their sources read, write and follow them. */
export type SourceCells = StoredCells & {
  /** Do `work` in one commit: all of it is kept, or none. */
  commit<T>(work: (on: SourceCommit) => T): Promise<T>;
  /** Set a cell, or report on a source, in a commit of its own. */
  set(...of: Parameters<SourceCommit["set"]>): Promise<boolean>;
  report(...of: Parameters<SourceCommit["report"]>): Promise<unknown>;
  /** Each value `path` has had since bag `id` last asked, the last of them what it is now. */
  valuesSince(id: string, path: string): Json[];
  /** When source `id` last set `path`, if nothing else has set it since. */
  lastSet(id: string, path: string): string | undefined;
  /** Count source `id`'s chains from now. What other sources set before it started is no chain of its own. */
  startChain(id: string): void;
  /** How long the longest chain of sources is that has changed what `path` reads (or, with no path, any cell) since source
   * `id` last took this, or started; and count from now. It is 0 where no source has: a change that a person makes begins a
   * new chain. */
  takeChainDepth(id: string, path?: string): number;
  /** Hear that something was committed: once for commits that come together. Gives what stops it, as `onEachCommit` does. */
  onChange(hear: () => void): () => void;
  /** Hear each commit, as it is made. */
  onEachCommit(see: () => void): () => void;
};

/** What is posted: a body, as JSON text, and the headers its source gives. */
export type PostBody = { body: string; headers?: Record<string, string> };

/** What the server does for a member's sources. */
export type SourceServices = {
  /** What `url` answers: fetched, or posted `sent`, with the member's credential if one is named. */
  request: (url: string, credential?: string, sent?: PostBody) => Promise<Json>;
  /** Why the member may not post to `url` with a credential, if they may not. */
  whyNotPost: (credential: string, url: string) => string | undefined;
  /** What a credential is now, as text, which tells it from another given since by the same name. */
  credentialState: (credential: string) => string;
  /** A doc's things, as the member's agent reads them, and whether its view may read cells. */
  readDoc: (doc: string) => Promise<{ things: Json; cells: boolean }>;
  /** Whether the server has just started, and these sources ran before it did: they go on as they were. A member's first
   * source, added later, begins anew. */
  resumed: boolean;
};
