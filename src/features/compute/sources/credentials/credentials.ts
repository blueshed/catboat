// A member's credentials, and what their sources reach with them.
//
// A credential is what a service asks for, such as an API key. Its member gives it a name, and says the host it goes to and
// where it goes there: in a header, or in a query parameter. Its value is kept sealed (`src/store/sqlite/who/seal.ts`), and is
// never told again, to a page, a cell or an agent. The server adds it to what a source sends, to that host alone and over
// https. A source that posts may use it only where its member has said so (`posts`), as a post sends what a cell holds and
// may be charged for.
import type { Database } from "bun:sqlite";

import { readBounded } from "../../../../runtime/bounded-body.ts";
import { MAX_VALUE } from "../../cells/cells.ts";
import type { Json } from "../../cells/shinko/formula.ts";
import type { PostBody } from "../source-types.ts";
import { type Credential, whyWithheld } from "./credential-entry.ts";
import { askServer, NET, type Net } from "./safe-fetch.ts";

/** What a source says where a service refused the credential itself. A source that says so is run again once the credential
 * is changed (`credentialWritten`). */
export const REFUSED = "it refused the credential";
const REFUSED_STATUS = new Set([401, 403]);

/** A credential as it may be told: all but its value. */
export type ListedCredential = { name: string; host: string; header?: string; query?: string; posts: boolean };

type CredentialRow = Omit<Credential, "posts"> & { posts: number };

/** `checking` is an address that the credential is asked to be checked at, and `checked` how one last answered it. */
export const credentialTables = (db: Database) =>
  db.run(`create table if not exists catboat_compute_credential (who text not null, name text not null,
    host text not null, header text, query text, value text not null, checking text, checked text,
    posts integer not null default 0, primary key (who, name))`);

/** Each member's credentials: what they have, and what the server does with one. They are given, changed and forgotten through
 * the `credentials` doc (`src/features/compute/compute.sql`). */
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
