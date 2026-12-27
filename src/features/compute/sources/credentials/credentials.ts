// A member's credentials, and what their sources reach with them. A credential is what a service asks for (an API key, a
// bearer token), kept by its name for the member who gave it: the host it goes to, and where it goes there (a header, or a
// query parameter), with its value sealed (`src/store/sqlite/who/seal.ts`) and never said again, to a page, a cell or an agent. The server
// puts it in what a source asks, to that host alone and over https; and in what one posts only where the member said, as
// they gave it, that it may (`posts`), as a post sends what a cell holds, and may be charged for.
import type { Database } from "bun:sqlite";

import { readBounded } from "../../../../runtime/bounded-body.ts";
import { MAX_VALUE } from "../../cells/cells.ts";
import type { Json } from "../../cells/shinko/formula.ts";
import type { Sent } from "../source-types.ts";
import { heldBack, type Kept } from "./credential-entry.ts";
import { ask, NET, type Net } from "./safe-fetch.ts";

/** What is said where a service wouldn't take the credential itself, and the statuses it says so by: a source that says it
 * is run again once its credential is changed (`credentialWritten`). */
export const REFUSED = "it refused the credential";
const REFUSES = new Set([401, 403]);
/** One credential as it may be told: never its value. */
export type Told = { name: string; host: string; header?: string; query?: string; posts: boolean };

/** The credentials' table: each kept by its member and name, and an address it is asked to be checked at (`checking`)
 * and how one last answered it (`checked`). */
export const credentialTables = (db: Database) =>
  db.run(`create table if not exists catboat_compute_credential (who text not null, name text not null,
    host text not null, header text, query text, value text not null, checking text, checked text,
    posts integer not null default 0, primary key (who, name))`);

const none = (name: string) => `no credential called ${name}`;

/** A member's credentials: tell what they have, open one, fetch or post with one, and check one. They are kept, changed and
 * forgotten through the `credentials` doc (`src/features/compute/compute.sql`). */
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

  /** Why `who` can't post to `url` with their credential `name`, before anything is sent; nothing where they can. */
  function mayNot(who: string, name: string, url: string) {
    const kept = keptAs(who, name);
    return kept ? heldBack(kept, new URL(url), true) : none(name);
  }

  /** What `url` answers, as JSON (or its text), fetched for `who`, or posted `sent`, with their credential `name` if
   * one is named. */
  async function fetched(who: string, url: string, name?: string, sent?: Sent): Promise<Json> {
    const { at, answer, had } = await ask(net, url, name === undefined ? undefined : opened(who, name), sent);
    if (!answer.ok) {
      const refused = name !== undefined && REFUSES.has(answer.status);
      throw new Error(`${at.host} answered ${answer.status}${refused ? `: ${REFUSED}` : ""}`);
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
    const { at, answer } = await ask(net, url, opened(who, name));
    await answer.body?.cancel();
    const said = `${at.host} answered ${answer.status}${answer.statusText ? ` ${answer.statusText}` : ""}`;
    if (answer.ok) return said;
    if (REFUSES.has(answer.status)) throw new Error(`${said}: ${REFUSED}`);
    throw new Error(`${said}, which doesn't say whether the credential is right: try an address its service answers`);
  }

  return { told, kept: keptAs, mayNot, fetched, check };
}
