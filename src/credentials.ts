// A member's credentials, and what their fetch sources reach with them. A credential is what a service asks for (an
// API key, a bearer token), kept by its name for the member who gave it: the host it goes to, and where it goes there
// (a header, or a query parameter), with its value sealed as sign-in tokens are (`src/seal.ts`: encrypted with the
// store's secret, kept as given without one). It is given at the member's own page and never said again, to a page, a
// cell or an agent: what is told of one is its name, its host and where it goes. Where it goes is changed with its
// value left out, which keeps the one given, for the same host. A fetch source names it, and the server puts it in the
// request, to that host alone and over https. A post source sends what a cell holds, and may be charged for, so it
// takes a credential only where the member said, as they gave it, that it may post (`posts`).
// A fetch reaches only a public address: never the server's own, or its network's; and the address it found public,
// not one its name answers when asked again.
import type { Database } from "bun:sqlite";

import { readBounded } from "./files.ts";
import { forward, has } from "./forward.ts";
import type { Json } from "./shinko/formula.ts";
import type { Sent } from "./sources.ts";

/** What a fetch reaches the web with: the platform's, or a test's. */
export type Net = {
  fetch: (
    url: URL,
    init: {
      method?: "POST";
      body?: string;
      headers: Record<string, string>;
      tls?: { serverName: string };
      redirect: "error";
      signal: AbortSignal;
    },
  ) => Promise<Response>;
  lookup: (host: string) => Promise<{ address: string }[]>;
};
export const NET: Net = { fetch: (url, init) => fetch(url, init), lookup: (host) => Bun.dns.lookup(host) };

/** The most a cell holds, as JSON in bytes, and so the most read of an answer (a member's own write is held to it by
 * `compute.sql`). */
export const MAX_VALUE = 5 << 20;
/** How long a fetch waits for its answer, and a post, whose service may think before it says anything. */
const WAIT = 10_000;
export const POST_WAIT = 120_000;
/** The statuses a service answers when it is too busy to do what it was asked, and did none of it. */
const BUSY = new Set([429, 503, 529]);

/** Why what was asked wasn't done, where none of it was (the service was too busy, or never reached): it may be asked
 * again, once `after` milliseconds have passed where the service said how long. */
export class Again extends Error {
  constructor(
    why: string,
    readonly after = 0,
  ) {
    super(why);
  }
}
/** What is said where a service wouldn't take the credential itself, and the statuses it says so by: a source that says it
 * is asked again once its credential is changed (`src/compute.ts`). */
export const REFUSED = "it refused the credential";
const REFUSES = new Set([401, 403]);
/** What Bun says of an address it couldn't connect to, before anything was sent: another of the host's is tried. */
const UNCONNECTED = new Set(["ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "EADDRNOTAVAIL", "FailedToOpenSocket"]);

/** How long a service says to wait (its `Retry-After`, in seconds or as a date), in milliseconds; 0, where it doesn't. */
function waitOf(said: string | null) {
  const ms = /^\d+$/.test(said ?? "") ? Number(said) * 1000 : Date.parse(said ?? "") - Date.now();
  return ms > 0 ? ms : 0;
}

/** One credential as it may be told: never its value. */
export type Told = { name: string; host: string; header?: string; query?: string; posts: boolean };

/** The credentials' table: each kept by its member and name, and an address it is asked to be checked at (`checking`)
 * and how one last answered it (`checked`). */
export function credentialTables(db: Database, step = forward(db)) {
  db.run(`create table if not exists catboat_compute_credential (who text not null, name text not null,
    host text not null, header text, query text, value text not null, checking text, checked text,
    posts integer not null default 0, primary key (who, name))`);
  step("compute's credentials are checked, and may post", () => {
    if (!has(db, "catboat_compute_credential", "checked"))
      db.run(`alter table catboat_compute_credential add column checking text;
        alter table catboat_compute_credential add column checked text`);
    if (!has(db, "catboat_compute_credential", "posts"))
      db.run(`alter table catboat_compute_credential add column posts integer not null default 0`);
  });
}

const NAME = /^[\w-]{1,40}$/;
const HEADER = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** Headers the server says itself, of what it sends and to whom: no credential goes in one. */
const SERVER_SAYS = /^(host|content-type|content-length|connection|transfer-encoding)$/i;

type Kept = {
  name: string;
  host: string;
  header: string | null;
  query: string | null;
  value: string | null;
  posts: boolean;
};
/** Why a credential isn't posted with, where its member hasn't said it may be. */
const heldBack = ({ name, posts }: Kept) =>
  posts ? undefined : `${name} may not post: say it may, in Credentials at your page`;

/** Where a credential goes, by its name: its host, and a header or a query parameter there; or why it can't go. What a
 * member gives is held to it, and so is what an assembly says it needs (`src/needs.ts`). */
export function placed(name: unknown, { host, header, query }: Record<string, unknown>) {
  if (typeof name !== "string" || !NAME.test(name)) throw new Error("a credential's name is letters, digits, - or _");
  if (typeof host !== "string" || !isHost(host)) throw new Error("host is a host's name, as api.example.com");
  if ((header === undefined) === (query === undefined)) throw new Error("a credential goes in a header or a query");
  if (header !== undefined && (typeof header !== "string" || !HEADER.test(header)))
    throw new Error("header is a header's name, as Authorization");
  if (typeof header === "string" && SERVER_SAYS.test(header))
    throw new Error(`${header} is said by the server, of what it sends: a credential goes in another header`);
  if (query !== undefined && (typeof query !== "string" || !query)) throw new Error("query is a parameter's name");
  return { name, host, header: header ?? null, query: query ?? null };
}

/** A credential as it is given, or why it can't be: kept, or only tried. A value left out is the one kept by that name
 * (`was`), changed only in where it goes: one sent to another host is given again, so it goes only where it was given
 * for. */
export function given(name: unknown, said: unknown, was?: (name: string) => Kept | null): Kept {
  const { value, posts = false, ...where } = (said ?? {}) as Record<string, unknown>;
  if (Object.keys(where).some((k) => !["host", "header", "query"].includes(k)))
    throw new Error("a credential is { host, header or query, value, posts? }");
  if (typeof posts !== "boolean") throw new Error("posts is true or false: whether it may post");
  const place = { ...placed(name, where), posts };
  if (value === undefined || value === "") {
    const kept = was?.(place.name);
    if (!kept) throw new Error("value is empty: give the credential, as its service gave it");
    if (kept.host !== place.host)
      throw new Error(`${place.name}'s value was given for ${kept.host}: give it again for ${place.host}`);
    return { ...place, value: kept.value };
  }
  if (typeof value !== "string") throw new Error("value is the credential, in words");
  if (value.length > 4096) throw new Error("value is longer than 4096 characters");
  return { ...place, value };
}

/** A member's credentials: tell what they have, open one, fetch or post with one, and check one. (One is kept, changed and
 * forgotten through the `credentials` doc, `src/compute.sql`.) */
export function credentials(db: () => Database, net: Net = NET) {
  const told = (who: string): Told[] =>
    db()
      .query<{ name: string; host: string; header: string | null; query: string | null; posts: number }, [string]>(
        `select name, host, header, query, posts from catboat_compute_credential where who = ? order by name`,
      )
      .all(who)
      .map(({ name, host, header, query, posts }) => ({
        name,
        host,
        ...(header ? { header } : { query: query! }),
        posts: !!posts,
      }));

  /** A credential of `who`'s, by its name, its value opened, if they have one. */
  const keptAs = (who: string, name: string): Kept | null => {
    const kept = db()
      .query<Omit<Kept, "posts"> & { posts: number }, [string, string]>(
        `select name, host, header, query, decrypt(value) value, posts from catboat_compute_credential
         where who = ? and name = ?`,
      )
      .get(who, name);
    return kept && { ...kept, posts: !!kept.posts };
  };

  /** A credential of `who`'s, by its name, its value opened. */
  function opened(who: string, name: string): Kept {
    const kept = keptAs(who, name);
    if (!kept) throw new Error(none(name));
    return kept;
  }

  /** Why `who` can't post with their credential `name`, before anything is sent; nothing where they can. */
  function mayNot(who: string, name: string) {
    const kept = keptAs(who, name);
    return kept ? heldBack(kept) : none(name);
  }

  /** What `url` answers, asked with a credential where one is given, or posted `sent`: to a public address alone, its
   * credential to its own host over https, and what goes wrong said by its host alone (the address may carry the
   * credential). */
  async function asked(url: unknown, kept?: Kept, sent?: Sent) {
    const at = typeof url === "string" && URL.canParse(url) ? new URL(url) : undefined;
    if (!at || (at.protocol !== "https:" && at.protocol !== "http:"))
      throw new Error("url is an http or https address");
    // what a post says beside its body, then what the server says of it: the credential's own header is the credential.
    // A header is one by its name whatever its case, so each put replaces one said before in another. It says it is
    // catboat asking: some servers refuse what `fetch` says of itself (Bun's name and version)
    const headers: Record<string, string> = { "User-Agent": "catboat" };
    const put = (name: string, value: string) => {
      for (const had of Object.keys(headers)) if (had.toLowerCase() === name.toLowerCase()) delete headers[had];
      headers[name] = value;
    };
    for (const [name, value] of Object.entries(sent?.headers ?? {})) put(name, value);
    if (sent) put("Content-Type", "application/json");
    if (kept) {
      const held = sent && heldBack(kept);
      if (held) throw new Error(held);
      if (at.protocol !== "https:" || at.hostname !== kept.host)
        throw new Error(`${kept.name} goes only to https://${kept.host}`);
      if (kept.value === null)
        throw new Error(`${kept.name} can't be opened with this server's LINK_KEY: give it again`);
      if (kept.header) put(kept.header, kept.value);
      else at.searchParams.set(kept.query!, kept.value);
    }
    const host = at.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(host) ? [host] : (await net.lookup(host).catch(() => [])).map((a) => a.address);
    if (!addresses.length) throw new Again(`${at.hostname} can't be found`);
    if (!addresses.every(isPublic)) throw new Error(`${at.hostname} is not a public address`);
    // the address checked is the one reached: a name looked up again could answer another, private one. Its name goes
    // as the Host, and is what the certificate is checked against. Each address is tried in turn until one is reached
    // (a host may say an IPv6 address first that this machine can't reach), all within the one wait
    const tls = isIP(host) ? undefined : { serverName: host };
    if (tls) put("Host", at.host);
    const wait = sent ? POST_WAIT : WAIT;
    const signal = AbortSignal.timeout(wait);
    // a post that was sent and not answered may have been done: it is never one to ask again unsaid
    const had = sent ? ": it may have had what was posted, and charged for it" : "";
    for (let n = 0; ; n++) {
      const to = new URL(at);
      const address = addresses[n]!;
      if (tls) to.hostname = address.includes(":") ? `[${address}]` : address;
      // what went wrong is said by its host alone: the error may say the address, and the address the credential
      const answer = await net
        .fetch(to, {
          ...(sent && { method: "POST" as const, body: sent.body }),
          headers,
          ...(tls && { tls }),
          redirect: "error",
          signal,
        })
        .catch((e: Error) => e);
      if (!(answer instanceof Error)) return { at, answer, had };
      if (answer.name === "TimeoutError") throw new Error(`${at.host} didn't answer in ${wait / 1000} s${had}`);
      // the next address is tried only where this one couldn't be connected to: one that was may have had what was
      // sent (a post, once an address), and answered otherwise than yes (a redirect, a certificate)
      const unconnected = UNCONNECTED.has((answer as Error & { code?: string }).code ?? "");
      if (!unconnected) throw new Error(`${at.host} couldn't be reached${had}`);
      if (n === addresses.length - 1) throw new Again(`${at.host} couldn't be reached`);
    }
  }

  /** What `url` answers, as JSON (or its text), fetched for `who`, or posted `sent`, with their credential `name` if
   * one is named. */
  async function fetched(who: string, url: string, name?: string, sent?: Sent): Promise<Json> {
    const { at, answer, had } = await asked(url, name === undefined ? undefined : opened(who, name), sent);
    if (!answer.ok) {
      const refused = name !== undefined && REFUSES.has(answer.status);
      const said = `${at.host} answered ${answer.status}${refused ? `: ${REFUSED}` : ""}`;
      if (!BUSY.has(answer.status)) throw new Error(said);
      throw new Again(said, waitOf(answer.headers.get("Retry-After")));
    }
    // read as it comes, and stopped once it is more than a value may hold, counted in bytes
    const bytes = answer.body
      ? await readBounded(answer.body, MAX_VALUE).catch(() => {
          throw new Error(`${at.host} stopped as it answered${had}`);
        })
      : Buffer.alloc(0);
    if (!bytes) throw new Error(`${at.host} answered more than a value may hold`);
    const text = bytes.toString("utf8");
    try {
      return JSON.parse(text) as Json;
    } catch {
      return text;
    }
  }

  /** How `url` answers a credential kept by its name, to find a mistake before a source runs on it: its status
   * alone, never what it says, which may say the credential again. */
  async function check(who: string, name: string, url: unknown) {
    const { at, answer } = await asked(url, opened(who, name));
    await answer.body?.cancel();
    // answered otherwise than yes, it didn't work, and is said as a refusal is, as a fetch's is: of the credential, or
    // of the address alone (a page that isn't there), which says nothing of the credential
    const said = `${at.host} answered ${answer.status}${answer.statusText ? ` ${answer.statusText}` : ""}`;
    if (answer.ok) return said;
    if (REFUSES.has(answer.status)) throw new Error(`${said}: ${REFUSED}`);
    throw new Error(`${said}, which doesn't say whether the credential is right: try an address its service answers`);
  }

  return { told, kept: keptAs, mayNot, fetched, check };
}

const none = (name: string) => `no credential called ${name}`;

const isHost = (host: string) => URL.canParse(`https://${host}`) && new URL(`https://${host}`).hostname === host;
const isIP = (host: string) => /^[\d.]+$/.test(host) || host.includes(":");

/** Whether an address is out on the internet: not this machine, its network, a link's own or one for many. An IPv6
 * address that carries an IPv4 one (mapped, compatible, translated, NAT64, 6to4), in hex or dotted, is judged by it. */
export function isPublic(address: string): boolean {
  if (!address.includes(":")) return isPublic4(address.split(".").map(Number));
  const g = groups(address);
  if (!g) return false;
  const four = (i: number) => [g[i]! >> 8, g[i]! & 0xff, g[i + 1]! >> 8, g[i + 1]! & 0xff];
  const zeros = (n: number) => g.slice(0, n).every((x) => x === 0);
  // ::a.b.c.d, ::ffff:a.b.c.d and ::ffff:0:a.b.c.d (with :: and ::1 among them), 64:ff9b::a.b.c.d
  if (zeros(5) && (g[5] === 0 || g[5] === 0xffff)) return isPublic4(four(6));
  if (zeros(4) && g[4] === 0xffff && g[5] === 0) return isPublic4(four(6));
  if (g[0] === 0x64 && g[1] === 0xff9b) return g.slice(2, 6).every((x) => x === 0) && isPublic4(four(6));
  if (g[0] === 0x2002) return isPublic4(four(1));
  // unique local fc00::/7, link-local fe80::/10, site-local fec0::/10, multicast ff00::/8, Teredo 2001::/32,
  // documentation 2001:db8::/32, discard 100::/64
  return !(
    (g[0]! & 0xfe00) === 0xfc00 ||
    (g[0]! & 0xffc0) === 0xfe80 ||
    (g[0]! & 0xffc0) === 0xfec0 ||
    (g[0]! & 0xff00) === 0xff00 ||
    (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) ||
    (g[0] === 0x100 && g[1] === 0 && g[2] === 0 && g[3] === 0)
  );
}

/** An IPv6 address's eight groups, a dotted IPv4 tail as two; undefined if it isn't one. */
function groups(address: string): number[] | undefined {
  let text = address.toLowerCase();
  const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number) as [number, number, number, number];
    if ([a, b, c, d].some((n) => n > 255)) return undefined;
    text = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const part = (s: string) => (s ? s.split(":") : []);
  const [head, tail] = [part(halves[0]!), part(halves[1] ?? "")];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
  const all = [...head, ...Array<string>(halves.length === 1 ? 0 : missing).fill("0"), ...tail];
  if (!all.every((h) => /^[0-9a-f]{1,4}$/.test(h))) return undefined;
  return all.map((h) => parseInt(h, 16));
}

/** Whether an IPv4 address, as its four numbers, is out on the internet. 192.0.0.0/24 and 198.18.0.0/15 are for a
 * network's own use, 192.0.2.0/24, 198.51.100.0/24 and 203.0.113.0/24 for examples in writing, and 168.63.129.16 is the
 * machine an Azure server runs on, to that server. */
function isPublic4([a, b, c, d]: number[]): boolean {
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a! >= 224 ||
    (a === 100 && b! >= 64 && b! < 128) ||
    (a === 169 && b === 254) ||
    (a === 172 && b! >= 16 && b! < 32) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    (a === 168 && b === 63 && c === 129 && d === 16)
  );
}
