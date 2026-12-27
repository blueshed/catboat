// What a source says, and why it can't run where what it says is wrong. The kinds are in `src/features/compute/sources/sources.ts`.
import type { Json } from "../cells/shinko/formula.ts";
import { SERVER_SAYS } from "./credentials/credential-entry.ts";
import type { Kept } from "./source-types.ts";

/** The most sources a member runs, of those they say, in the order they are kept (as `src/features/compute/compute.sql` and
 * `src/features/compute/postgres/compute.pg.rules.sql` have it, where one more is refused as it is written). */
export const MAX_SOURCES = 20;
const SECOND = 1000;
export const DAY = 86_400_000;
const MAX_KEEP = 500;
const MAX_HEADERS = 8;

export type Cron = { kind: "cron"; every?: number; at?: string; into: string };
export type Bag = { kind: "bag"; from: string; into: string; keep: number };
export type Fetch = { kind: "fetch"; url: string; every?: number; at?: string; into: string; credential?: string };
export type Doc = { kind: "doc"; doc: string; into: string };
export type Post = {
  kind: "post";
  url: string;
  from: string;
  into: string;
  credential: string;
  headers?: Record<string, string>;
};
export type Source = Cron | Bag | Fetch | Doc | Post;

/** What a cell's name is, in words, and as a pattern. A name written to the doc is held to it by the doc's own rules, in SQL
 * (`src/features/compute/compute.sql`, `src/features/compute/postgres/compute.pg.rules.sql`), whoever writes it: SQLite has no patterns such as this, and a rule there
 * reads clearer in its own words. This is for one that a source or a needs file says, before there is such a cell. A test
 * holds all three to the same names. */
export const PATH = "a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot";
export const CELL = /^(?! )(?!(.*\/)?\.\.?(\/|$))[^~*{}/\0]+(\/[^~*{}/\0]+)*(?<! )$/s;

/** A path from its root: `~/`, a member's own cells; `/2/`, member 2's; or with `*` for the member, everyone's. */
export const AT = /^(?:~|\/(\d+|\*))\/(.+)$/s;

/** Whether a value is an object with fields: no list, and not null. */
export const isObject = (v: unknown): v is Record<string, Json> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Why a source can't keep an address, if it can't: one with a name or password in it is read by anyone the source is
 * shared with. */
const secretIn = (url: string) => {
  const { username, password } = new URL(url);
  return username || password
    ? "url carries no name or password: a secret is a credential's, given as each member's own"
    : undefined;
};

/** The next minute a schedule says after `from`; null, it never comes. One that is no schedule is refused. */
export const next = (at: string, from: Date) => Bun.cron.parse(at, from, { tz: "UTC" });

/** The source an entry says, or why it can't run. One an assembly needs is held to it too (`src/features/compute/needs/needs.ts`). */
export function sourceOf(entry: Json): Source | string {
  if (!isObject(entry)) return "a source is { kind: cron, bag, fetch, doc or post, … }";
  const { kind, into } = entry;
  if (typeof into !== "string" || !/^~\/(?!sources(\/|$))/.test(into))
    return "into is a path of your own, ~/…, not under ~/sources";
  if (!CELL.test(into.slice(2))) return `into is ~/ and ${PATH}`;
  if (kind === "cron" || kind === "fetch") {
    const { every, at, url, credential } = entry;
    const size = kind === "cron" ? 3 : credential === undefined ? 4 : 5;
    if (Object.keys(entry).length !== size || (every === undefined) === (at === undefined))
      return kind === "cron"
        ? "a cron is { kind, every or at, into }"
        : "a fetch is { kind, url, every or at, into, credential? }";
    if (every !== undefined && (typeof every !== "number" || every < SECOND || every > DAY))
      return "every is milliseconds, 1000 (a second) to 86400000 (a day)";
    if (at !== undefined) {
      const why = 'at is a schedule, as cron says it: "0 9 * * 1"';
      if (typeof at !== "string") return why;
      try {
        if (!next(at, new Date(0))) return "the schedule never comes";
      } catch (e) {
        return `${why}. ${(e as Error).message}`;
      }
    }
    if (kind === "cron") return entry as Cron;
    if (typeof url !== "string" || !/^https?:$/.test(URL.parse(url)?.protocol ?? ""))
      return "url is an http or https address";
    if (credential !== undefined && typeof credential !== "string") return "credential is a credential's name";
    return secretIn(url) ?? (entry as Fetch);
  }
  /** Why `from` can't be read, said as `own` where it is `into`, or below or above it. */
  const fromOf = (from: Json, own: string) =>
    typeof from !== "string" || !CELL.test(AT.exec(from)?.[2] ?? "")
      ? "from is a path, as ~/now or /2/guests"
      : from === into || from.startsWith(`${into}/`) || into.startsWith(`${from}/`)
        ? own
        : undefined;
  if (kind === "bag") {
    const { from, keep } = entry;
    if (Object.keys(entry).length !== 4) return "a bag is { kind, from, into, keep }";
    const why = fromOf(from, "a bag keeps what another cell was, not its own into");
    if (why) return why;
    if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 1 || keep > MAX_KEEP) return "keep is 1 to 500";
    return entry as Bag;
  }
  if (kind === "post") {
    const { url, from, credential, headers } = entry;
    if (Object.keys(entry).length !== (headers === undefined ? 5 : 6))
      return "a post is { kind, url, from, into, credential, headers? }";
    if (typeof url !== "string" || URL.parse(url)?.protocol !== "https:") return "url is an https address";
    if (typeof credential !== "string") return "credential is a credential's name: a post asks as you";
    if (headers !== undefined && !areHeaders(headers))
      return `headers are at most ${MAX_HEADERS} names, each said once whatever its case, and their words, as { "anthropic-version": "2026-10-21" }, none of host, content-type, content-length, cookie, connection or transfer-encoding`;
    return secretIn(url) ?? fromOf(from, "a post sends another cell, not its own into") ?? (entry as Post);
  }
  if (kind === "doc") {
    if (Object.keys(entry).length !== 3 || typeof entry.doc !== "string") return "a doc source is { kind, doc, into }";
    // its own cell is among them
    if (/^cells(\/|$)/.test(entry.doc)) return "a doc source reads a doc of the app's: a formula reads cells";
    return entry as Doc;
  }
  return 'kind is "cron", "bag", "fetch", "doc" or "post"';
}

/** Whether these are headers a post may say: not what the server says, nor a cookie, which is a credential's to carry. */
const areHeaders = (headers: Json) =>
  isObject(headers) &&
  Object.keys(headers).length <= MAX_HEADERS &&
  new Set(Object.keys(headers).map((name) => name.toLowerCase())).size === Object.keys(headers).length &&
  Object.entries(headers).every(
    ([name, value]) =>
      /^[A-Za-z0-9-]{1,64}$/.test(name) &&
      !SERVER_SAYS.test(name) &&
      name.toLowerCase() !== "cookie" &&
      typeof value === "string" &&
      /^[\x20-\x7e]{0,200}$/.test(value),
  );

/** Each entry as it is now, the source it says, and why that can't run, if it can't: the first `MAX_SOURCES` may, in the
 * order they are kept, each `into` fed by the first that names it. */
export function entriesOf(on: Kept) {
  const fed = new Set<string>();
  return on.entries().map(([id, entry, asked], i) => {
    const said = { id, said: JSON.stringify(entry), asked, into: undefined };
    const source = sourceOf(entry);
    if (typeof source === "string") return { ...said, source: undefined, why: source };
    const one = { ...said, source };
    const { into } = source;
    if (fed.has(into)) return { ...one, why: `${into} is fed by another source` };
    fed.add(into);
    // one past the most feeds nothing, and says so on `into`; another of the same `into` says that instead, so the two
    // don't say it in turn for ever
    return i >= MAX_SOURCES ? { ...one, why: `at most ${MAX_SOURCES} sources run`, into } : { ...one, why: undefined };
  });
}
