// A member's credentials, and what their sources reach with them. A credential is what a service asks for (an API key, a
// bearer token), kept by its name for the member who gave it: the host it goes to, and where it goes there (a header, or a
// query parameter), with its value sealed (`src/seal.ts`) and never said again, to a page, a cell or an agent. The server
// puts it in what a source asks, to that host alone and over https; and in what one posts only where the member said, as
// they gave it, that it may (`posts`), as a post sends what a cell holds, and may be charged for.
//
// A source reaches only a public address: never the server's own, or its network's; and the address it found public, not
// one its name answers when asked again.
import type { Database } from "bun:sqlite";
import { BlockList, isIP } from "node:net";

import { readBounded } from "./files.ts";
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

/** The most a cell holds, as JSON in bytes (as `src/compute.sql` has it), and so the most read of an answer. */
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
 * is run again once its credential is changed (`credentialWritten`). */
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
export const credentialTables = (db: Database) =>
  db.run(`create table if not exists catboat_compute_credential (who text not null, name text not null,
    host text not null, header text, query text, value text not null, checking text, checked text,
    posts integer not null default 0, primary key (who, name))`);

const NAME = /^[\w-]{1,40}$/;
const HEADER = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** Headers the server says itself, of what it sends and to whom: no credential goes in one, and no post says one. */
export const SERVER_SAYS = /^(host|content-type|content-length|connection|transfer-encoding)$/i;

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

/** A member's credentials: tell what they have, open one, fetch or post with one, and check one. They are kept, changed and
 * forgotten through the `credentials` doc (`src/compute.sql`). */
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

  /** Ask `url`, with a credential where one is given, which goes to its own host alone, over https; or post it `sent`. */
  async function asked(url: unknown, kept?: Kept, sent?: Sent) {
    const at = typeof url === "string" && URL.canParse(url) ? new URL(url) : undefined;
    if (!at || (at.protocol !== "https:" && at.protocol !== "http:"))
      throw new Error("url is an http or https address");
    // some servers refuse what `fetch` says of itself (Bun's name and version)
    const headers: Record<string, string> = { "User-Agent": "catboat" };
    // a header is one by its name whatever its case: what is put later stands, and the credential's is the credential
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
    const named = !isIP(host);
    const addresses = named ? (await net.lookup(host).catch(() => [])).map((a) => a.address) : [host];
    if (!addresses.length) throw new Again(`${at.hostname} can't be found`);
    if (!addresses.every(isPublic)) throw new Error(`${at.hostname} is not a public address`);
    if (named) put("Host", at.host);
    // a post that was sent and not answered may have been done: it is never one to ask again unsaid
    const had = sent ? ": it may have had what was posted, and charged for it" : "";
    return {
      at,
      had,
      answer: await reached(at, addresses, { headers, had, body: sent?.body, name: named ? host : undefined }),
    };
  }

  /** What `at` answers at the first of its `addresses` that is reached (a host may say an IPv6 one first that this machine
   * can't reach), all within one wait. The address asked is one of those checked, as a name looked up again could answer a
   * private one: its `name` is what the certificate is checked against. What goes wrong is said by its host alone, as an
   * error may say the address, and that the credential. */
  async function reached(
    at: URL,
    addresses: string[],
    { headers, had, body, name }: { headers: Record<string, string>; had: string; body?: string; name?: string },
  ) {
    const wait = body === undefined ? WAIT : POST_WAIT;
    const signal = AbortSignal.timeout(wait);
    for (const address of addresses) {
      const to = new URL(at);
      if (name) to.hostname = address.includes(":") ? `[${address}]` : address;
      const answer = await net
        .fetch(to, {
          ...(body !== undefined && { method: "POST" as const, body }),
          headers,
          ...(name && { tls: { serverName: name } }),
          redirect: "error",
          signal,
        })
        .catch((e: Error & { code?: string }) => e);
      if (!(answer instanceof Error)) return answer;
      if (answer.name === "TimeoutError") throw new Error(`${at.host} didn't answer in ${wait / 1000} s${had}`);
      // the next is tried only where this one couldn't be connected to: one that was may have had what was sent (a post,
      // once an address), and answered otherwise than yes (a redirect, a certificate)
      if (!UNCONNECTED.has(answer.code ?? "")) throw new Error(`${at.host} couldn't be reached${had}`);
    }
    throw new Again(`${at.host} couldn't be reached`);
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
    // read as it comes, and stopped once it is more than a value may hold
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

  /** How `url` answers a credential, so a mistake is found before a source runs on it: its status alone, never what it
   * says, which may say the credential again. */
  async function check(who: string, name: string, url: unknown) {
    const { at, answer } = await asked(url, opened(who, name));
    await answer.body?.cancel();
    const said = `${at.host} answered ${answer.status}${answer.statusText ? ` ${answer.statusText}` : ""}`;
    if (answer.ok) return said;
    if (REFUSES.has(answer.status)) throw new Error(`${said}: ${REFUSED}`);
    throw new Error(`${said}, which doesn't say whether the credential is right: try an address its service answers`);
  }

  return { told, kept: keptAs, mayNot, fetched, check };
}

const none = (name: string) => `no credential called ${name}`;

const isHost = (host: string) => URL.canParse(`https://${host}`) && new URL(`https://${host}`).hostname === host;

/** What isn't out on the internet: this machine, its network, a link's own, those for many, and those kept for a
 * network's own use or for examples in writing. */
const INSIDE = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["168.63.129.16", 32], // the machine an Azure server runs on, to that server
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  INSIDE.addSubnet(address, bits, "ipv4");
  INSIDE.addSubnet(`64:ff9b::${address}`, 96 + bits, "ipv6"); // the same, reached by NAT64
}
for (const [address, bits] of [
  ["::", 96], // this machine, and an IPv4 address as it was once carried
  ["::ffff:0:0:0", 96], // one translated
  ["64:ff9b:1::", 48], // NAT64 within a network
  ["100::", 64], // discarded
  ["2001::", 32], // Teredo
  ["2001:db8::", 32], // examples in writing
  ["2002::", 16], // 6to4, which is retired
  ["fc00::", 7], // a network's own
  ["fe80::", 10], // a link's own
  ["fec0::", 10], // a site's own
  ["ff00::", 8], // for many
] as const)
  INSIDE.addSubnet(address, bits, "ipv6");

/** Whether an address is out on the internet. An IPv4 one mapped in an IPv6 one (`::ffff:…`) is judged as itself. */
export function isPublic(address: string) {
  const kind = isIP(address);
  return kind !== 0 && !INSIDE.check(address, kind === 6 ? "ipv6" : "ipv4");
}
