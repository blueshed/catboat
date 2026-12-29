// Starts an app: its store is opened, its migrations are run, each once, and what it asks for is put on a server for
// `Bun.serve`.
//
//   const db = database(file);
//   const { s } = app(db, { lists: migration });
//
// The app's SQL is given as migrations, by name. Given as a string instead, or as a function of the store, it is run at every
// start. `parts.ts` puts the features together, `settings.ts` has what is taken from the process, `snapshot-app.ts` starts an
// app whose store is kept in a bucket, and `postgres/postgres.ts` one on PostgreSQL.
import { type Database } from "bun:sqlite";

import { catboat } from "../features/people/catboat.ts";
import { hostName } from "../features/people/links/links.ts";
import { signedInBy } from "../features/people/sign-in/sign-in.ts";
import { sqliteDocStore } from "../store/sqlite/sqlite.ts";
import { type Migrations, type SQL } from "../store/store.ts";
import { type AppOptions, checkStart, partsGiven, prepareParts, serveParts } from "./parts.ts";
import { chosen, SECRET } from "./settings.ts";

export { database } from "./database.ts";
export type { AppOptions } from "./parts.ts";
export { chosen, dev, ROOT, SECRET } from "./settings.ts";
export { snapshotApp, type SnapshotAppOptions } from "./snapshot-app.ts";

/** Start an app on its store. `s` reads and writes, and has the routes and the websocket for `Bun.serve`. `remake` makes the
 * app's docs and rules again, on the store or on a copy of it. */
export function app(db: Database, sql: SQL | Migrations, options: AppOptions = {}) {
  const { secret = SECRET, signIn = chosen(), session, guestLinks, publicFiles } = options;
  const settled = { ...options, secret, signIn };
  hostName(); // one that can't be stops the start here, before the store is changed
  checkStart(db, settled);
  const store = sqliteDocStore(db, { secret });
  const provider = signIn && signedInBy(store, signIn, session);
  const parts = prepareParts(db, sql, settled);
  // `undefined`, as its changes go to its pages. A Preview has a function there, to take them
  const s = catboat(store, secret, provider, undefined, { guestLinks, publicFiles });
  try {
    serveParts(s, parts);
  } catch (e) {
    void Promise.allSettled([s.drain()]); // or what was served before it, such as compute's sources, would go on
    throw e;
  }
  return { s, ...partsGiven(parts) };
}
