// A source's entry: what its member writes in a cell under `sources/`, read as one of the five kinds (`sources/sources.ts`), or why it
// can't run as it is written.
import type { Database } from "bun:sqlite";

import { CELL_NAME, CELL_NAME_WORDS, ROOTED_PATH } from "./cells.ts";
import type { Json } from "./formula.ts";

/** The most sources a member runs, in the order of their names. `compute/compute.sql` and `compute/compute.pg.rules.sql` write the
 * number too, and refuse one more as it is written. */
export const MAX_SOURCES = 20;
const SECOND = 1000;
export const DAY = 86_400_000;
const MAX_KEEP = 500;
const MAX_HEADERS = 8;

export type CronSource = { kind: "cron"; every?: number; at?: string; into: string };
export type FetchSource = {
  kind: "fetch";
  url: string;
  every?: number;
  at?: string;
  into: string;
  credential?: string;
};
export type PostSource = {
  kind: "post";
  url: string;
  from: string;
  into: string;
  credential: string;
  headers?: Record<string, string>;
};
export type BagSource = { kind: "bag"; from: string; into: string; keep: number };
export type DocSource = { kind: "doc"; doc: string; into: string };
export type Source = CronSource | FetchSource | PostSource | BagSource | DocSource;

type Entry = Record<string, Json> & { into: string };

/** Whether a value is an object with fields: no list, and not null. */
export const isObject = (value: unknown): value is Record<string, Json> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Why each kind of entry can't run, if it can't. */
const PROBLEMS: Record<Source["kind"], (entry: Entry) => string | undefined> = {
  cron: cronProblem,
  fetch: fetchProblem,
  post: postProblem,
  bag: bagProblem,
  doc: docProblem,
};

/** The source an entry says, or why it can't run. A needs file's sources are held to this too. */
export function sourceOf(entry: Json): Source | string {
  if (!isObject(entry)) return "a source is { kind: cron, bag, fetch, doc or post, … }";
  const { kind, into } = entry;
  if (typeof into !== "string" || !/^~\/(?!sources(\/|$))/.test(into))
    return "into is a path of your own, ~/…, not under ~/sources";
  if (!CELL_NAME.test(into.slice(2))) return `into is ~/ and ${CELL_NAME_WORDS}`;
  if (typeof kind !== "string" || !Object.hasOwn(PROBLEMS, kind))
    return 'kind is "cron", "bag", "fetch", "doc" or "post"';
  return PROBLEMS[kind as Source["kind"]](entry as Entry) ?? (entry as Source);
}

function cronProblem(entry: Entry) {
  if (!hasOneSchedule(entry) || Object.keys(entry).length !== 3) return "a cron is { kind, every or at, into }";
  return scheduleProblem(entry);
}

function fetchProblem(entry: Entry) {
  const { url, credential } = entry;
  if (!hasOneSchedule(entry) || Object.keys(entry).length !== (credential === undefined ? 4 : 5))
    return "a fetch is { kind, url, every or at, into, credential? }";
  const why = scheduleProblem(entry);
  if (why) return why;
  if (typeof url !== "string" || !/^https?:$/.test(URL.parse(url)?.protocol ?? ""))
    return "url is an http or https address";
  if (credential !== undefined && typeof credential !== "string") return "credential is a credential's name";
  return secretInUrl(url);
}

function postProblem(entry: Entry) {
  const { url, credential, headers } = entry;
  if (Object.keys(entry).length !== (headers === undefined ? 5 : 6))
    return "a post is { kind, url, from, into, credential, headers? }";
  if (typeof url !== "string" || URL.parse(url)?.protocol !== "https:") return "url is an https address";
  if (typeof credential !== "string") return "credential is a credential's name: a post asks as you";
  if (headers !== undefined && !arePostHeaders(headers))
    return `headers are at most ${MAX_HEADERS} names, each said once whatever its case, and their words, as { "anthropic-version": "2026-10-21" }, none of host, content-type, content-length, cookie, connection or transfer-encoding`;
  return secretInUrl(url) ?? fromProblem(entry, "a post sends another cell, not its own into");
}

function bagProblem(entry: Entry) {
  const { keep } = entry;
  if (Object.keys(entry).length !== 4) return "a bag is { kind, from, into, keep }";
  const why = fromProblem(entry, "a bag keeps what another cell was, not its own into");
  if (why) return why;
  if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 1 || keep > MAX_KEEP) return "keep is 1 to 500";
}

function docProblem(entry: Entry) {
  const { doc } = entry;
  if (Object.keys(entry).length !== 3 || typeof doc !== "string") return "a doc source is { kind, doc, into }";
  // the `cells` doc holds the very cell that this would feed
  if (/^cells(\/|$)/.test(doc)) return "a doc source reads a doc of the app's: a formula reads cells";
}

const hasOneSchedule = ({ every, at }: Entry) => (every === undefined) !== (at === undefined);

/** Why a source can't run by its `every` or its `at`, whichever it has. */
function scheduleProblem({ every, at }: Entry) {
  if (every !== undefined)
    return typeof every !== "number" || every < SECOND || every > DAY
      ? "every is milliseconds, 1000 (a second) to 86400000 (a day)"
      : undefined;
  const why = 'at is a schedule, as cron says it: "0 9 * * 1"';
  if (typeof at !== "string") return why;
  try {
    return nextTime(at, new Date(0)) ? undefined : "the schedule never comes";
  } catch (e) {
    return `${why}. ${(e as Error).message}`;
  }
}

/** The next minute after `from` that a schedule names, or null where none ever comes. Text that is no schedule throws. */
export const nextTime = (at: string, from: Date) => Bun.cron.parse(at, from, { tz: "UTC" });

/** Why a source can't read its `from`. `ownInto` is said where that is its `into`, or a cell above or below it. */
function fromProblem({ from, into }: Entry, ownInto: string) {
  if (typeof from !== "string" || !CELL_NAME.test(ROOTED_PATH.exec(from)?.[2] ?? ""))
    return "from is a path, as ~/now or /2/guests";
  return from === into || from.startsWith(`${into}/`) || into.startsWith(`${from}/`) ? ownInto : undefined;
}

/** An address with a name or a password in it is refused, as whoever the source is shared with could read it. */
function secretInUrl(url: string) {
  const { username, password } = new URL(url);
  return username || password
    ? "url carries no name or password: a secret is a credential's, given as each member's own"
    : undefined;
}

/** Whether these are headers that a post may give: none that the server writes itself, and no cookie, as a secret is a
 * credential's to carry. */
function arePostHeaders(headers: Json) {
  if (!isObject(headers)) return false;
  const names = Object.keys(headers);
  return (
    names.length <= MAX_HEADERS &&
    new Set(names.map((name) => name.toLowerCase())).size === names.length &&
    names.every((name) => /^[A-Za-z0-9-]{1,64}$/.test(name) && !/^cookie$/i.test(name) && !SERVER_HEADERS.test(name)) &&
    Object.values(headers).every((value) => typeof value === "string" && /^[\x20-\x7e]{0,200}$/.test(value))
  );
}

/** One cell under `sources/`: its entry as JSON text, the source that says, and why that can't run, if it can't. `alsoOn` is
 * the cell it would feed, where that says why too. */
export type SourceEntry = { id: string; entry: string; runsAsked: number } & (
  { source: Source; why: undefined } | { source: Source | undefined; why: string; alsoOn?: string }
);

/** Every source a member has, in the order of their names. The first `MAX_SOURCES` may run, and where two name the same
 * `into`, only the first feeds it. */
export function readEntries(on: StoredCells): SourceEntry[] {
  const fed = new Set<string>();
  return on.entries().map(([id, value, runsAsked], n) => {
    const kept = { id, entry: JSON.stringify(value), runsAsked };
    const source = sourceOf(value);
    if (typeof source === "string") return { ...kept, source: undefined, why: source };
    const { into } = source;
    if (fed.has(into)) return { ...kept, source, why: `${into} is fed by another source` };
    fed.add(into);
    // only this refusal is said on `into` as well: were the one above, two sources of one cell would write over each
    // other's words there for ever
    if (n >= MAX_SOURCES) return { ...kept, source, why: `at most ${MAX_SOURCES} sources run`, alsoOn: into };
    return { ...kept, source, why: undefined };
  });
}

// A credential as a member gives it, or as a needs file says it is needed: its name, where it goes, and whether it may post.
// One that can't be is refused with why.

/** A credential as it is kept, with its value opened: null where this server can't open it. */
export type Credential = CredentialPlace & { value: string | null; posts: boolean };
/** Where a credential goes: to its host, in a header there or in a query parameter. */
type CredentialPlace = { name: string; host: string; header: string | null; query: string | null };

const NAME = /^[\w-]{1,40}$/;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const LONGEST_VALUE = 4096;

/** The headers that the server writes itself, of what it sends and to whom. No credential goes in one, and no post gives
 * one. */
const SERVER_HEADERS = /^(host|content-type|content-length|connection|transfer-encoding)$/i;

const isHost = (host: string) => URL.canParse(`https://${host}`) && new URL(`https://${host}`).hostname === host;

/** Read where a credential goes, or throw why it can't go there. */
export function credentialPlace(name: unknown, { host, header, query }: Record<string, unknown>): CredentialPlace {
  if (typeof name !== "string" || !NAME.test(name)) throw new Error("a credential's name is letters, digits, - or _");
  if (typeof host !== "string" || !isHost(host)) throw new Error("host is a host's name, as api.example.com");
  if ((header === undefined) === (query === undefined)) throw new Error("a credential goes in a header or a query");
  if (header !== undefined && (typeof header !== "string" || !HEADER_NAME.test(header)))
    throw new Error("header is a header's name, as Authorization");
  if (typeof header === "string" && SERVER_HEADERS.test(header))
    throw new Error(`${header} is said by the server, of what it sends: a credential goes in another header`);
  if (query !== undefined && (typeof query !== "string" || !query)) throw new Error("query is a parameter's name");
  return { name, host, header: header ?? null, query: query ?? null };
}

/** Read a credential as it is given, or throw why it can't be. With no value it keeps the value of the one that `findKept`
 * has by that name, and only its place changes. A new host needs the value given again, so that a value goes only where it
 * was given for. */
export function readCredential(
  name: unknown,
  given: unknown,
  findKept?: (name: string) => Credential | null,
): Credential {
  const { value, posts = false, ...where } = (given ?? {}) as Record<string, unknown>;
  if (Object.keys(where).some((key) => !["host", "header", "query"].includes(key)))
    throw new Error("a credential is { host, header or query, value, posts? }");
  if (typeof posts !== "boolean") throw new Error("posts is true or false: whether it may post");
  const place = credentialPlace(name, where);
  if (value === undefined || value === "") return { ...place, posts, value: keptValue(place, findKept?.(place.name)) };
  if (typeof value !== "string") throw new Error("value is the credential, in words");
  if (value.length > LONGEST_VALUE) throw new Error(`value is longer than ${LONGEST_VALUE} characters`);
  return { ...place, posts, value };
}

function keptValue({ name, host }: CredentialPlace, kept?: Credential | null) {
  if (!kept) throw new Error("value is empty: give the credential, as its service gave it");
  if (kept.host !== host) throw new Error(`${name}'s value was given for ${kept.host}: give it again for ${host}`);
  return kept.value;
}

/** Why a credential isn't sent to `url`, if it isn't: its member hasn't said it may post, or it is kept for another host, or
 * the address isn't https, or this server can't open it. */
export function whyWithheld({ name, host, posts, value }: Credential, url: URL, isPost: boolean) {
  if (isPost && !posts) return `${name} may not post: say it may, in Credentials at your page`;
  if (url.protocol !== "https:" || url.hostname !== host) return `${name} goes only to https://${host}`;
  if (value === null) return `${name} can't be opened with this server's LINK_KEY: give it again`;
}

// What a running source works with: its member's cells, and what the server does for it. `sources/member-cells.ts` and
// `sources/run-sources.ts` give these on a store; a test gives its own.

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

// What the members' sources run on, as each store gives it: SQLite's is made in `compute()`, and PostgreSQL's in
// `src/compute/source-leader.pg.ts`.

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
