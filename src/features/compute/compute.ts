// Compute: each member's cells, which hold values, and formulas over other cells. They are kept in the store, and read and
// written as docs (`compute.sql`). An app has it by `app(db, sql, { compute: true })`; docs/guide.md (Compute) says how it
// behaves. This file puts its parts together on SQLite:
//
//   cells/      a formula is written in shinko's language, and reads only the cells it names, so a member needs no approval
//               to write one. Every formula that a write reaches is worked out inside that write (`settle`).
//   sources/    what no formula reaches: the time, an address's answer, a doc. The server brings them in from when it
//               starts, whether or not a page is open (`runSources`), with the member's credentials.
//   needs/      what an assembly needs of each member's compute.
//   postgres/   the same on PostgreSQL, by the same code.
//   page/       the panels a member sees and sets all this in.
//
// A copy of the app, as a Preview has, works its formulas out too (`attachCompute`), and runs no source.
import type { Database } from "bun:sqlite";

import { onCopy } from "../../runtime/feature.ts";
import { type Catboat } from "../../runtime/loop.ts";
import { has, left, waiting } from "../../store/sqlite/migrations.ts";
import { viewsLeft } from "../../store/sqlite/sql.ts";
import { type ChangeTracker, trackChanges } from "../../store/sqlite/write/touched.ts";
import {
  madeAround,
  type Migrations,
  migrationsOn,
  type SQL,
  type SqliteDocStore,
  viewOf,
  type Who,
} from "../../store/store.ts";
import { settle } from "./cells/recalculate.ts";
import rules from "./compute.sql" with { type: "text" };
import needs from "./needs/needs.sql" with { type: "text" };
import { placeExamples } from "./needs/preview-needs.ts";
import { type Asking, credentialWritten } from "./sources/credentials/credential-write.ts";
import { credentialTables } from "./sources/credentials/credentials.ts";
import { type ComputeOptions, runSources } from "./sources/running/run-sources.ts";
import { readsOf } from "./sources/running/source-store.ts";

export { keepReads, absolute, settle } from "./cells/recalculate.ts";
export { FUNCTIONS } from "./cells/functions.ts";
export { lookup } from "./cells/lookup.ts";
export { resolve, rowOf } from "./cells/cells.ts";
export { type Asking, credentialWritten } from "./sources/credentials/credential-write.ts";
export { type Ground, readsOf } from "./sources/running/source-store.ts";
export { type ComputeOptions, runSources } from "./sources/running/run-sources.ts";

const holdsAssemblies = (db: Database) => has(db, "catboat_assembly_live");
const sqlText = (sql: SQL, db: Database) => (typeof sql === "string" ? sql : sql(db));

/** The app's SQL with compute's added, where the app asks for compute and it may start (`mayStart`). Its tables are made
 * here. `compute` is then what to run it with, and is undefined where it isn't to run. */
export function besides(db: Database, sql: SQL, once: Migrations, asked: boolean | ComputeOptions | undefined) {
  if (!asked) return { sql, compute: undefined };
  const options = asked === true ? {} : asked;
  const migrations = { ...migrationsOn(sql), ...once };
  const every = sqlSoFar(sql, db, migrations);
  if (!mayStart(viewsLeft([...left(db, migrations), every ?? ""]), holdsAssemblies(db)))
    return { sql, compute: undefined };
  computeTables(db);
  return { sql: computeSql(every === undefined ? checkedLater(sql) : sql), compute: options };
}

/** The app's SQL as the store is before its migrations. It is undefined where one is still to be run and the SQL can't be had
 * without it, as where the app's function reads a table that the migration makes. */
function sqlSoFar(sql: SQL, db: Database, migrations: Migrations) {
  try {
    return sqlText(sql, db);
  } catch (e) {
    if (!waiting(db, migrations).length) throw e;
  }
}

/** The app's SQL, refused as `mayStart` refuses it once it can be had. That is in the transaction that makes it, so the app's
 * tables are left as they were. */
const checkedLater = (sql: SQL) =>
  madeAround(sql, (db: Database) => {
    const every = sqlText(sql, db);
    mayStart(viewsLeft([every]), false);
    return every;
  });

/** Whether compute may start beside the app's own `views`. It may not where the app has a doc by the name of one of
 * compute's: `cells`, `credentials` and, where the store holds assemblies (`holds`), `needs`. An app written before compute
 * may have one. That is refused before anything is changed. But an app with assemblies starts without compute, and the log
 * says why, as its people wrote that doc in the running app and can rename it there. */
export function mayStart(views: Set<string>, holds: boolean): boolean {
  const doc = ["cells", "credentials", ...(holds ? ["needs"] : [])].find((name) => views.has(`doc_${name}`));
  if (!doc) return true;
  if (!holds)
    throw new Error(
      `the app has a doc of its own called ${doc}, which compute has too, so compute wasn't started: the ` +
        `store opens as before on the catboat it ran on. Rename the app's doc (its view doc_${doc}) there, or start it ` +
        `with compute off`,
    );
  console.warn(
    `Compute is off: the app has a doc of its own called ${doc}, which compute has too. Rename the app's doc (its ` +
      `view doc_${doc}), and the next start has compute.`,
  );
  return false;
}

/** Compute's tables, made where they aren't. */
export function computeTables(db: Database) {
  db.run(`create table if not exists catboat_cell (member integer not null, path text not null, value text,
      formula text, type text, error text, trouble text, shared text not null default '[]', at text,
      asked integer not null default 0, primary key (member, path)) without rowid;
    -- what each formula reads: one member's path, or, with no ref_member, everyone's
    create table if not exists catboat_cell_input (member integer not null, path text not null, ref_member integer,
      ref_path text not null);
    create index if not exists catboat_cell_input_ref on catboat_cell_input (ref_path);
    create index if not exists catboat_cell_input_of on catboat_cell_input (member, path);
    -- the cells that a write has changed, until what reads them is worked out
    create table if not exists catboat_cell_dirty (member integer not null, path text not null,
      primary key (member, path)) without rowid;
    -- when each source last set the cell it feeds
    create table if not exists catboat_source_set (member integer not null, source text not null, at text not null,
      primary key (member, source)) without rowid;
    -- each post source's last post: a hash of what it asked, and why it has no answer. It is kept though the source is
    -- changed or taken away, so that neither sends it again
    create table if not exists catboat_post (member integer not null, source text not null, asks text not null, why text,
      primary key (member, source)) without rowid;
    -- each credential's day of posting: when it began, and how many posts were sent since
    create table if not exists catboat_credential_posts (member integer not null, credential text not null,
      day text not null, posts integer not null, primary key (member, credential)) without rowid`);
  credentialTables(db);
}

/** The app's SQL with compute's docs and rules after it, and, where the store holds assemblies, the `needs` doc. */
export const computeSql = (sql: SQL) =>
  madeAround(sql, (db: Database): string =>
    [sqlText(sql, db), rules, ...(holdsAssemblies(db) ? [needs] : [])].join("\n;\n"),
  );

/** From now, each write on `s` works out the formulas it reaches, inside itself, and a write of a credential is checked
 * before it is made. So it is on each copy of the app, as a Preview's, where `first` puts in the cells what sources would bring. */
export function attachCompute(s: Catboat, first?: (db: Database) => void) {
  s.recorded((me, write, db) => {
    if (write.doc === "credentials") {
      const asking = db.query<Asking, [Who]>(`select member, agent from asks where who = ?`).get(me) ?? undefined;
      credentialWritten(db, asking, me, write);
    }
    return () => {
      first?.(db);
      settle(db);
    };
  });
  onCopy(s, (copy) => attachCompute(copy, placeExamples));
}

/** Compute on a live store: what `attachCompute` does, and each member's sources, run from now until `s` stops. */
export function compute(s: Catboat, options: ComputeOptions = {}) {
  attachCompute(s);
  const store = s.store as SqliteDocStore;
  const { stop } = runSources(
    {
      db: () => s.db,
      mutate: (work) => store.mutate(work as (on: Database) => never),
      watch: (hear) => s.store.watch(hear),
      fenced: () => !!store.fenced,
      async read(who, doc) {
        const reads = readsOf(doc, trackerOf(s.db).parts(viewOf(doc)));
        return { things: await s.read(who, doc), ...reads };
      },
    },
    options,
  );
  s.onStop(stop); // on a snapshot store, this is before its lease goes
  return { stop };
}

/** What each database's views read, worked out once for each, as a snapshot store has another once a snapshot is
 * committed. */
const trackers = new WeakMap<Database, ChangeTracker>();
function trackerOf(db: Database) {
  const tracker = trackers.get(db) ?? trackChanges(db, false);
  trackers.set(db, tracker);
  return tracker;
}
