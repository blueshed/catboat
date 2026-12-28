// A source's entry: what its member writes in a cell under `sources/`, read as one of the five kinds (`sources.ts`), or why it
// can't run as it is written.
import { CELL_NAME, CELL_NAME_WORDS, ROOTED_PATH } from "../cells/cells.ts";
import type { Json } from "../cells/shinko/formula.ts";
import { SERVER_HEADERS } from "./credentials/credential-entry.ts";
import type { StoredCells } from "./source-types.ts";

/** The most sources a member runs, in the order of their names. `compute.sql` and `postgres/compute.pg.rules.sql` write the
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
