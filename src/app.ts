// An app's start, in the order it must be: `database(file)` opens its store as lightsail keeps one; the app's own
// steps bring a store from before forward (`lightsail/forward`); then `app(db, sql)` puts the members around its
// SQL and lightsail on them, links sealed with the same secret by both. Unless a test says otherwise, they are told
// the process's settings: ROOT_TOKEN, LINK_KEY and NODE_ENV (`.env.example`).
//
//   const db = database(file);
//   const { s } = app(db, sql);
import { Database } from "bun:sqlite";

import { lightsail } from "./lightsail.ts";
import { members, type Options, type SQL } from "./members.ts";

/** On your own machine (NODE_ENV isn't `production`): a page is read again at each ask, and the first member's link
 * is `foo` unless ROOT_TOKEN says. */
export const dev = process.env.NODE_ENV !== "production";
/** The first member's link: ROOT_TOKEN, said anywhere but your own machine. */
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");
/** What links are sealed with in the store, if it is said: LINK_KEY. Unsaid, they are kept as they are. */
export const SECRET = process.env.LINK_KEY ?? "";

/** A store, opened as lightsail keeps one: a row may not point at one that isn't there, and a file is written so
 * that readers needn't wait. */
export function database(file: string) {
  const db = new Database(file);
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  return db;
}

/** The members around the app's SQL, and lightsail on them, sealing links with the same secret. `remake` makes
 * its docs and rules again, on the store or a copy (`lightsail/assemblies` takes it). */
export function app(db: Database, sql: SQL, { root = ROOT, secret = SECRET, said }: Partial<Options> = {}) {
  const remake = members(db, sql, { root, secret, said });
  return { s: lightsail(db, secret), remake };
}
