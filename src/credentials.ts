// A member's credentials, and what their fetch sources reach with them. A credential is what a service asks for (an
// API key, a bearer token), kept by its name for the member who gave it: the host it goes to, and where it goes there
// (a header, or a query parameter), with its value encrypted as sign-in tokens are (`src/seal.ts`). It is given at the
// member's own page and never said again, to a page, a cell or an agent: what is told of one is its name, its host and
// where it goes. Where it goes is changed with its value left out, which keeps the one given, for the same host. A fetch source names it, and the server puts it in the request, to that host alone and over https.
// A fetch reaches only a public address: never the server's own, or its network's.
import type { Database } from "bun:sqlite";

import type { Json } from "./shinko/core.ts";

/** What a fetch reaches the web with: the platform's, or a test's. */
export type Net = {
  fetch: (
    url: URL,
    init: { headers: Record<string, string>; redirect: "error"; signal: AbortSignal },
  ) => Promise<Response>;
  lookup: (host: string) => Promise<{ address: string }[]>;
};
export const NET: Net = { fetch: (url, init) => fetch(url, init), lookup: (host) => Bun.dns.lookup(host) };

const MAX_BODY = 1 << 20;
const WAIT = 10_000;

/** One credential as it may be told: never its value. */
export type Told = { name: string; host: string; header?: string; query?: string };

export function credentialTables(db: Database) {
  db.run(`create table if not exists catboat_compute_credential (who text not null, name text not null,
    host text not null, header text, query text, value text not null, primary key (who, name))`);
}

const NAME = /^[\w-]{1,40}$/;
const HEADER = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

type Kept = { name: string; host: string; header: string | null; query: string | null; value: string | null };

/** A credential as it is given, or why it can't be: kept, or only tried. A value left out is the one kept by that name
 * (`was`), changed only in where it goes: one sent to another host is given again, so it goes only where it was given
 * for. */
function given(name: unknown, said: unknown, was?: (name: string) => Kept | null): Kept {
  if (typeof name !== "string" || !NAME.test(name)) throw new Error("a credential's name is letters, digits, - or _");
  const { host, header, query, value, ...more } = (said ?? {}) as Record<string, unknown>;
  if (Object.keys(more).length) throw new Error("a credential is { host, header or query, value }");
  if (typeof host !== "string" || !isHost(host)) throw new Error("host is a host's name, as api.example.com");
  if ((header === undefined) === (query === undefined)) throw new Error("a credential goes in a header or a query");
  if (header !== undefined && (typeof header !== "string" || !HEADER.test(header)))
    throw new Error("header is a header's name, as Authorization");
  if (query !== undefined && (typeof query !== "string" || !query)) throw new Error("query is a parameter's name");
  const place = { name, host, header: header ?? null, query: query ?? null };
  if (value === undefined || value === "") {
    const kept = was?.(name);
    if (!kept) throw new Error("value is empty: give the credential, as its service gave it");
    if (kept.host !== host) throw new Error(`${name}'s value was given for ${kept.host}: give it again for ${host}`);
    return { ...place, value: kept.value };
  }
  if (typeof value !== "string") throw new Error("value is the credential, in words");
  if (value.length > 4096) throw new Error("value is longer than 4096 characters");
  return { ...place, value };
}

/** A member's credentials: keep one, tell what they have, forget one, fetch with one, and check one. */
export function credentials(db: Database, net: Net = NET) {
  /** Keep one, or change where a kept one goes, its value left out. */
  function keep(who: string, name: unknown, said: unknown) {
    const { host, header, query, value } = given(name, said, (n) => keptAs(who, n));
    if (value === null) throw new Error(`${String(name)} can't be opened with this server's LINK_KEY: give it again`);
    db.run(
      `insert or replace into catboat_compute_credential (who, name, host, header, query, value)
        values (?, ?, ?, ?, ?, encrypt(?))`,
      [who, name as string, host, header, query, value],
    );
  }

  const told = (who: string): Told[] =>
    db
      .query<{ name: string; host: string; header: string | null; query: string | null }, [string]>(
        `select name, host, header, query from catboat_compute_credential where who = ? order by name`,
      )
      .all(who)
      .map(({ name, host, header, query }) => ({ name, host, ...(header ? { header } : { query: query! }) }));

  const forget = (who: string, name: unknown) =>
    void db.run(`delete from catboat_compute_credential where who = ? and name = ?`, [who, String(name)]);

  /** A credential of `who`'s, by its name, its value opened, if they have one. */
  const keptAs = (who: string, name: string) =>
    db
      .query<Kept, [string, string]>(
        `select name, host, header, query, decrypt(value) value from catboat_compute_credential where who = ? and name = ?`,
      )
      .get(who, name);

  /** A credential of `who`'s, by its name, its value opened. */
  function opened(who: string, name: string): Kept {
    const kept = keptAs(who, name);
    if (!kept) throw new Error(`no credential called ${name}`);
    return kept;
  }

  /** What `url` answers, asked with a credential where one is given: to a public address alone, its credential
   * to its own host over https, and what goes wrong said by its host alone (the address may carry the credential). */
  async function asked(url: unknown, kept?: Kept) {
    const at = typeof url === "string" && URL.canParse(url) ? new URL(url) : undefined;
    if (!at || (at.protocol !== "https:" && at.protocol !== "http:"))
      throw new Error("url is an http or https address");
    const headers: Record<string, string> = {};
    if (kept) {
      if (at.protocol !== "https:" || at.hostname !== kept.host)
        throw new Error(`${kept.name} goes only to https://${kept.host}`);
      if (kept.value === null)
        throw new Error(`${kept.name} can't be opened with this server's LINK_KEY: give it again`);
      if (kept.header) headers[kept.header] = kept.value;
      else at.searchParams.set(kept.query!, kept.value);
    }
    const host = at.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(host) ? [host] : (await net.lookup(host).catch(() => [])).map((a) => a.address);
    if (!addresses.length) throw new Error(`${at.hostname} can't be found`);
    if (!addresses.every(isPublic)) throw new Error(`${at.hostname} is not a public address`);
    const answer = await net
      .fetch(at, { headers, redirect: "error", signal: AbortSignal.timeout(WAIT) })
      .catch((e: Error) => {
        throw new Error(
          e.name === "TimeoutError" ? `${at.host} didn't answer in ${WAIT / 1000} s` : `${at.host} couldn't be reached`,
        );
      });
    return { at, answer };
  }

  /** What `url` answers, as JSON (or its text), fetched for `who`, with their credential `name` if one is named. */
  async function fetched(who: string, url: string, name?: string): Promise<Json> {
    const { at, answer } = await asked(url, name === undefined ? undefined : opened(who, name));
    if (!answer.ok) throw new Error(`${at.host} answered ${answer.status}`);
    const text = await answer.text();
    if (text.length > MAX_BODY) throw new Error(`${at.host} answered more than a value may hold`);
    try {
      return JSON.parse(text) as Json;
    } catch {
      return text;
    }
  }

  /** How `url` answers a credential, kept (by its name) or only given, to find a mistake before a source runs on
   * it: its status alone, never what it says, which may say the credential again. */
  async function check(who: string, credential: unknown, url: unknown) {
    let kept: Kept;
    if (typeof credential === "string") kept = opened(who, credential);
    else {
      const { name, ...said } = (credential ?? {}) as Record<string, unknown>;
      kept = given(name, said, (n) => keptAs(who, n));
    }
    const { at, answer } = await asked(url, kept);
    await answer.body?.cancel();
    // answered otherwise than yes, it didn't work, and is said as a refusal is, as a fetch's is
    const said = `${at.host} answered ${answer.status}${answer.statusText ? ` ${answer.statusText}` : ""}`;
    if (!answer.ok) throw new Error(said);
    return said;
  }

  return { keep, told, forget, fetched, check };
}

const isHost = (host: string) => URL.canParse(`https://${host}`) && new URL(`https://${host}`).hostname === host;
const isIP = (host: string) => /^[\d.]+$/.test(host) || host.includes(":");

/** Whether an address is out on the internet: not this machine, its network, a link's own or one for many. */
export function isPublic(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublic(mapped[1]!);
  if (address.includes(":")) {
    const first = parseInt(address.split(":")[0] || "0", 16);
    // :: and ::1, unique local fc00::/7, link-local fe80::/10, multicast ff00::/8
    return !(
      address === "::" ||
      address === "::1" ||
      (first & 0xfe00) === 0xfc00 ||
      (first & 0xffc0) === 0xfe80 ||
      (first & 0xff00) === 0xff00
    );
  }
  const [a, b] = address.split(".").map(Number) as [number, number];
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b < 128) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 168)
  );
}
