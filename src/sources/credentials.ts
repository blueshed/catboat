// A member's credentials, and what their sources reach with them.
//
// A credential is what a service asks for, such as an API key. Its member gives it a name, and says the host it goes to and
// where it goes there: in a header, or in a query parameter. Its value is kept sealed (`src/sqlite/seal.ts`), and is
// never told again, to a page, a cell or an agent. The server adds it to what a source sends, to that host alone and over
// https. A source that posts may use it only where its member has said so (`posts`), as a post sends what a cell holds and
// may be charged for.
import type { Database } from "bun:sqlite";

import { MAX_VALUE } from "../cells/cells.ts";
import type { Json } from "../cells/formula.ts";
import { type Credential, type Ground, type PostBody, readCredential, whyWithheld } from "../cells/source-entry.ts";
import { readBounded } from "../core/bounded-body.ts";
import type { Who } from "../core/store.ts";
import { No, type Write } from "../core/write.ts";
import { askServer, NET, type Net } from "./safe-fetch.ts";

/** What a source says where a service refused the credential itself. A source that says so is run again once the credential
 * is changed (`credentialWritten`). */
export const REFUSED = "it refused the credential";
const REFUSED_STATUS = new Set([401, 403]);

/** A credential as it may be told: all but its value. */
type ListedCredential = { name: string; host: string; header?: string; query?: string; posts: boolean };

type CredentialRow = Omit<Credential, "posts"> & { posts: number };

/** `checking` is an address that the credential is asked to be checked at, and `checked` how one last answered it. */
export const credentialTables = (db: Database) =>
  db.run(`create table if not exists catboat_compute_credential (who text not null, name text not null,
    host text not null, header text, query text, value text not null, checking text, checked text,
    posts integer not null default 0, primary key (who, name))`);

/** Each member's credentials: what they have, and what the server does with one. They are given, changed and forgotten through
 * the `credentials` doc (`src/compute/compute.sql`). */
export function credentials(db: () => Database, net: Net = NET) {
  const list = (who: string): ListedCredential[] =>
    db()
      .query<Omit<CredentialRow, "value">, [string]>(
        `select name, host, header, query, posts from catboat_compute_credential where who = ? order by name`,
      )
      .all(who)
      .map(({ name, host, header, query, posts }) => ({
        name,
        host,
        ...(header ? { header } : { query: query! }),
        posts: !!posts,
      }));

  /** A member's credential by its name, with its value opened, if they have one. */
  function find(who: string, name: string): Credential | null {
    const row = db()
      .query<CredentialRow, [string, string]>(
        `select name, host, header, query, decrypt(value) value, posts from catboat_compute_credential
         where who = ? and name = ?`,
      )
      .get(who, name);
    return row && { ...row, posts: !!row.posts };
  }

  function requireNamed(who: string, name: string): Credential {
    const credential = find(who, name);
    if (!credential) throw new Error(noneCalled(name));
    return credential;
  }

  /** Why `who` can't post to `url` with their credential `name`, if they can't, before anything is sent. */
  function whyNotPost(who: string, name: string, url: string) {
    const credential = find(who, name);
    return credential ? whyWithheld(credential, new URL(url), true) : noneCalled(name);
  }

  /** What `url` answers, as JSON or else as text: fetched for `who`, or posted `body`, with their credential `name` if one is
   * named. */
  async function request(who: string, url: string, name?: string, body?: PostBody): Promise<Json> {
    const credential = name === undefined ? undefined : requireNamed(who, name);
    const { host, answer, mayHaveArrived } = await askServer(net, url, credential, body);
    if (!answer.ok) {
      const refused = credential && REFUSED_STATUS.has(answer.status) ? `: ${REFUSED}` : "";
      throw new Error(`${host} answered ${answer.status}${refused}`);
    }
    // read as it arrives, and stopped once it is more than a value may hold
    const bytes = answer.body
      ? await readBounded(answer.body, MAX_VALUE).catch(() => {
          throw new Error(`${host} stopped as it answered${mayHaveArrived}`);
        })
      : Buffer.alloc(0);
    if (!bytes) throw new Error(`${host} answered more than a value may hold`);
    const text = bytes.toString("utf8");
    try {
      return JSON.parse(text) as Json;
    } catch {
      return text;
    }
  }

  /** How `url` answers a credential, so that a mistake is found before a source runs on it. It gives the status alone, as what
   * the address says may repeat the credential. */
  async function check(who: string, name: string, url: unknown) {
    const { host, answer } = await askServer(net, url, requireNamed(who, name));
    await answer.body?.cancel();
    const status = `${host} answered ${answer.status}${answer.statusText ? ` ${answer.statusText}` : ""}`;
    if (answer.ok) return status;
    if (REFUSED_STATUS.has(answer.status)) throw new Error(`${status}: ${REFUSED}`);
    throw new Error(`${status}, which doesn't say whether the credential is right: try an address its service answers`);
  }

  return { list, find, whyNotPost, request, check };
}

const noneCalled = (name: string) => `no credential called ${name}`;

// Checks a write to a member's `credentials` doc before it is made: that it is theirs to make, and can be what it says.

/** Whose a write is, and whether an agent of theirs makes it, as the store's `asks` says. */
export type Asking = { member: number; agent: number };

/** Refuse a write that isn't the member's own, or whose credential can't be (`readCredential`). An agent of theirs may only
 * ask that one be checked (`{ check: address }`). */
export function credentialWritten(db: Database, asks: Asking | undefined, me: Who, write: Write) {
  const { kind, key, patch } = write;
  const fields = write.fields as Record<string, unknown> | null | undefined;
  if (!asks || String(me).startsWith("compute/")) throw new No("compute is a member's");
  // the checks below read the fields, and a patch has none
  if (patch != null) throw new No("a credential is changed by its fields, not by a patch");
  if (kind !== "a-credential" || fields == null) return;
  if (Object.keys(fields).join() === "check") return requireCheck(key, fields.check);
  // the checks below are of the credential kept by `key`
  if (key != null && fields.name !== undefined && fields.name !== key)
    throw new No("a credential keeps its name: forget it, and give one by the other");
  if (asks.agent) throw new No("a credential is given at your own page, never by an agent");

  const name = requireCredential(db, String(asks.member), key, fields);
  runRefusedFetches(db, asks.member, name);
}

function requireCheck(key: Write["key"], address: unknown) {
  if (key == null) throw new No("a check is asked of a credential kept, by its name");
  if (typeof address !== "string") throw new No("check is an address, as https://api.example.com/");
}

/** Hold the credential to what one may be, as the write leaves it; gives its name. */
function requireCredential(db: Database, who: string, key: Write["key"], fields: Record<string, unknown>) {
  const memberCredentials = credentials(() => db);
  const kept = memberCredentials.list(who);
  const before = key == null ? undefined : kept.find((one) => one.name === key);
  if (key != null && !before) throw new No(`no credential called ${key}`);
  // as the doc applies the write: a field given as null is taken away
  const after = Object.fromEntries(Object.entries({ ...before, ...fields }).filter(([, value]) => value != null));
  const { name = key, check: _, ...given } = after;
  if (key == null && kept.some((one) => one.name === name))
    throw new No(`there is a credential called ${String(name)}: change it`);
  try {
    const { value } = readCredential(name, given, (called) => memberCredentials.find(who, called));
    if (value === null) throw new Error(`${String(name)} can't be opened with this server's LINK_KEY: give it again`);
  } catch (e) {
    throw new No((e as Error).message);
  }
  return String(name);
}

/** Run again each fetch whose service refused the credential as it was. A post is its member's to run, as it may be charged
 * for. */
const runRefusedFetches = (db: Database, member: number, credential: string) =>
  db.run(
    `update catboat_cell set asked = asked + 1 where member = ? and path glob 'sources/*' and formula is null
       and value ->> 'kind' = 'fetch' and value ->> 'credential' = ? and instr(error, ?)`,
    [member, credential, REFUSED],
  );

// Checks the credentials that members ask to have checked: asks an address with each, and keeps how it answered.

type AskedCheck = Record<"who" | "name" | "url" | "host" | "value", string> & Record<"header" | "query", string | null>;
type CheckOn = { credentials: ReturnType<typeof credentials>; mutate: Ground["mutate"]; isStopped: () => boolean };

/** Gives what looks for checks that have been asked for, and makes them. */
export function credentialChecker(db: Ground["db"], { credentials, mutate, isStopped }: CheckOn) {
  /** The checks not answered yet, as `<who>/<name>`. */
  const underway = new Set<string>();

  function checkAll() {
    if (isStopped()) return;
    const asked = db().query<AskedCheck, []>(
      `select who, name, checking url, host, header, query, value from catboat_compute_credential
       where checking is not null`,
    );
    for (const one of asked.all()) {
      const key = `${one.who}/${one.name}`;
      if (underway.has(key)) continue;
      underway.add(key);
      void check(one).finally(() => {
        underway.delete(key);
        checkAll();
      });
    }
  }

  async function check(asked: AskedCheck) {
    const answer = await credentials.check(asked.who, asked.name, asked.url).then(
      (said) => ({ said }),
      (e: Error) => ({ said: e.message, fails: true }),
    );
    await keepAnswer(asked, answer).catch(() => undefined); // where the store can't keep it, the store says so itself
  }

  /** Kept only where the credential is still the one that was checked: one changed meanwhile is checked again. */
  const keepAnswer = async (
    { who, name, url, host, header, query, value }: AskedCheck,
    answer: { said: string; fails?: boolean },
  ) =>
    mutate((on) =>
      on.run(
        `update catboat_compute_credential set checked = ?, checking = null
         where who = ? and name = ? and checking = ? and host = ? and header is ? and query is ? and value = ?`,
        [JSON.stringify(answer), who, name, url, host, header, query, value],
      ),
    );

  return checkAll;
}
