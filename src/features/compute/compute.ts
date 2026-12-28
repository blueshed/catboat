// Compute: each member's cells, which are values, and formulas over other cells, kept in the store and read and written
// as docs (`src/features/compute/compute.sql`). `app(db, sql, { compute: true })` wires it, and docs/guide.md (Compute) says how it works.
//
// - A formula is shinko's language (`src/features/compute/cells/shinko/formula.ts`): it reads only the cells it names, so a member writes one with
//   no approval. Every formula a write reaches is worked out inside that write (`settle`), so a cell and all that reads
//   it change together.
// - A member's sources (`src/features/compute/sources/sources.ts`) bring in what no formula reaches: the time, an address's answer, a doc. The
//   server runs them from when it starts, whether or not a page is open (`runSources`).
// - A Preview's copy of the store works its formulas out too (`attachCompute`), and runs no source.
// - PostgreSQL has the same, by this code (`src/features/compute/postgres/compute.ts`).
import type { Database } from "bun:sqlite";

import { type Catboat } from "../../runtime/loop.ts";
import { has, left } from "../../store/sqlite/migrations.ts";
import { viewsLeft } from "../../store/sqlite/sql.ts";
import { type ChangeTracker, trackChanges } from "../../store/sqlite/write/touched.ts";
import { type Migrations, type SQL, type SqliteDocStore, viewOf, type Who } from "../../store/store.ts";
import { settle } from "./cells/recalculate.ts";
import rules from "./compute.sql" with { type: "text" };
import needs from "./needs/needs.sql" with { type: "text" };
import { type Asking, credentialWritten } from "./sources/credentials/credential-write.ts";
import { credentialTables } from "./sources/credentials/credentials.ts";
import { type ComputeOptions, runSources } from "./sources/running/run-sources.ts";
import { readsOf } from "./sources/running/source-store.ts";

export { keepReads, absolute, FUNCTIONS, settle } from "./cells/recalculate.ts";
export { lookup, resolve, rowOf } from "./cells/cells.ts";
export { type Asking, credentialWritten } from "./sources/credentials/credential-write.ts";
export { type Ground, readsOf } from "./sources/running/source-store.ts";
export { type ComputeOptions, runSources } from "./sources/running/run-sources.ts";

const holdsAssemblies = (db: Database) => has(db, "catboat_assembly_live");

/** Compute put beside an app's SQL, where the app asks for it and it may start (`mayStart`): its tables made, and its own
 * SQL after the app's. */
export function besides(db: Database, sql: SQL, once: Migrations, asked: boolean | ComputeOptions | undefined) {
  if (!asked) return { sql, compute: undefined };
  const compute = asked === true ? {} : asked;
  const own = [...left(db, once), typeof sql === "string" ? sql : sql(db)];
  if (!mayStart(viewsLeft(own), holdsAssemblies(db))) return { sql, compute: undefined };
  computeTables(db);
  return { sql: computeSql(sql), compute };
}

/** Whether compute may start beside the app's `views`: not where the app has a doc of its own that compute has too
 * (`cells`, `credentials` and, where the store `holds` assemblies, `needs`), as one made before compute may. That is
 * refused, before anything is changed; but an app with assemblies, whose docs its people wrote, starts without compute, and
 * the log says why. */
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
    -- what each formula reads: a member's path, or, with no ref_member, everyone's
    create table if not exists catboat_cell_input (member integer not null, path text not null, ref_member integer,
      ref_path text not null);
    create index if not exists catboat_cell_input_ref on catboat_cell_input (ref_path);
    create index if not exists catboat_cell_input_of on catboat_cell_input (member, path);
    -- the cells a write has changed, until what reads them is worked out
    create table if not exists catboat_cell_dirty (member integer not null, path text not null,
      primary key (member, path)) without rowid;
    -- when each source last set the cell it feeds
    create table if not exists catboat_source_set (member integer not null, source text not null, at text not null,
      primary key (member, source)) without rowid;
    -- each post source's last post (LastPost, src/features/compute/sources/source-types.ts), kept though the source is changed or taken away, so neither
    -- sends it again
    create table if not exists catboat_post (member integer not null, source text not null, asks text not null, why text,
      primary key (member, source)) without rowid;
    -- each credential's day: when it began, and how many posts were sent with it since
    create table if not exists catboat_credential_posts (member integer not null, credential text not null,
      day text not null, posts integer not null, primary key (member, credential)) without rowid`);
  credentialTables(db);
}

/** The app's SQL with compute's docs and rules after it; and, where the store holds assemblies, what those need of each
 * member's compute (`src/features/compute/needs/needs.sql`). */
export const computeSql =
  (sql: SQL) =>
  (on: Database): string =>
    [typeof sql === "string" ? sql : sql(on), rules, ...(holdsAssemblies(on) ? [needs] : [])].join("\n;\n");

/** Each write on `s` works out the formulas it reaches, inside it, and a credential is checked as it is given. A Preview's
 * copy puts what its sources would bring in the cells `first`. */
export function attachCompute(s: Catboat, first?: (db: Database) => void) {
  s.recorded((me, write, db) => {
    if (write.doc === "credentials")
      credentialWritten(
        db,
        db.query<Asking, [Who]>(`select member, agent from asks where who = ?`).get(me) ?? undefined,
        me,
        write,
      );
    return () => {
      first?.(db);
      settle(db);
    };
  });
}

/** Compute on `s`'s live store: its writes worked out, and each member's sources run from as it starts. */
export function compute(s: Catboat, options: ComputeOptions = {}) {
  attachCompute(s);
  const store = s.store as SqliteDocStore;
  // the store's database is another once a snapshot is committed
  const trackers = new WeakMap<Database, ChangeTracker>();
  const tracker = () => trackers.get(s.db) ?? trackers.set(s.db, trackChanges(s.db, false)).get(s.db)!;
  const { stop } = runSources(
    {
      db: () => s.db,
      mutate: (work) => store.mutate(work as (on: Database) => never),
      watch: (hear) => s.store.watch(hear),
      fenced: () => !!store.fenced,
      async read(who, doc) {
        const reads = readsOf(doc, tracker().parts(viewOf(doc)));
        return { things: await s.read(who, doc), ...reads };
      },
    },
    options,
  );
  s.onStop(stop); // a stopped app's sources stop with it, on a snapshot store before its lease goes
  return { stop };
}
