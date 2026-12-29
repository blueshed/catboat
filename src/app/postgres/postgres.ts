// Starts an app on PostgreSQL, as `src/app/app.ts` starts one on SQLite: one database, with as many servers on it as are wanted
// (`docs/guide.md`, PostgreSQL). It also exports, for an app that puts itself together, PostgreSQL's half of each part.
import type { SQL, TransactionSQL } from "bun";

import { postgresAssemblies, type PostgresAssembliesOptions } from "../../building/postgres/assemblies.ts";
import { postgresCompute } from "../../features/compute/postgres/compute.ts";
import type { FilesOptions, Store } from "../../features/files/files.ts";
import { postgresFilePaths, postgresFiles, postgresFileTables } from "../../features/files/postgres/files.ts";
import { postgresTrail } from "../../features/history/trail/postgres/trail.ts";
import { postgresUndo } from "../../features/history/undo/postgres/undo.ts";
import { catboat } from "../../features/people/catboat.ts";
import { hostName } from "../../features/people/links/links.ts";
import type { Options } from "../../features/people/members/members.ts";
import {
  agentDoorPg,
  postgresMembers,
  type PostgresMembersOptions,
} from "../../features/people/members/postgres/members.ts";
import { sessionLimits, signedInBy } from "../../features/people/sign-in/sign-in.ts";
import { type Catboat } from "../../runtime/loop.ts";
import { evalAppSql, type PgAppSql } from "../../store/postgres/migrations.ts";
import { openPostgresDocStore, type PostgresDocStore } from "../../store/postgres/postgres.ts";
import { madeAround, type Migrations } from "../../store/store.ts";
import { makeFeatures } from "../features.ts";
import type { AppOptions } from "../parts.ts";
import { chosen, ROOT, SECRET } from "../settings.ts";

export type PostgresAppOptions = Partial<Omit<PostgresMembersOptions, "migrations">> &
  Omit<AppOptions, keyof Options | "files" | "assemblies"> & {
    /** The channel that servers hear each other's writes on (default: `catboat_<schema>`). */
    channel?: string;
    /** This server's name, by which its presence and its turns at work are told from the others' (default: one made at the start). */
    instance?: string;
    /** How often it says that it is still here. */
    heartbeatMs?: number;
    /** File storage: `{ store, max, guest, unheld, after }`. */
    files?: { store: Store } & FilesOptions;
    /** Whether the app grows while it runs, an assembly at a time (`src/building/postgres/assemblies.ts`): `true`, or how one is tried. */
    assemblies?: boolean | PostgresAssembliesOptions;
  };

/** Start an app on PostgreSQL. Its SQL is given as `app()` takes it: migrations, each run once, or SQL run at every start. The
 * answer is `app()`'s too, with the `store`, and `stop`, which closes the pages and waits for what they wrote. */
export async function postgresApp(sql: SQL, appSql: PgAppSql | Migrations, options: PostgresAppOptions) {
  const { schema = "public", root = ROOT, secret = SECRET, signIn = chosen(), session, owner, agent } = options;
  const { channel = `catboat_${schema}`, instance, heartbeatMs, guestLinks, publicFiles } = options;
  hostName(); // one that can't be stops the start here, before the store is changed or listened on

  // the sign-in is made first, so that one that can't be stops the start before the store is changed. It asks nothing of the
  // store until somebody signs in, and the store is open by then
  const accounts = {
    get auth() {
      return store.auth;
    },
  };
  const provider = signIn && signedInBy(accounts, signIn, session);

  const [everyStart, migrations] = typeof appSql === "object" ? ["", appSql] : [appSql, {}];
  // what assemblies do before the app's migrations, where the app has them
  let beforeMigrate: PostgresMembersOptions["beforeMigrate"];
  const features = makeFeatures(everyStart, options, {
    assemblies(sofar, hasCompute) {
      const asked = options.assemblies === true ? {} : options.assemblies;
      const made = postgresAssemblies(sql, sofar, { ...asked, schema, secret });
      beforeMigrate = made.promote;
      // `remake` is made below, before anything is served
      return { ...made, serve: (s: Catboat, on: PostgresDocStore) => made.serve(s, on, remake, hasCompute()) };
    },
    told: postgresAssemblies.told,
    compute: (sofar, asked) => postgresCompute(sofar, secret, asked),
    trail: postgresTrail,
    undo: postgresUndo,
    files: (sofar, blobs, asked) => ({
      sql: madeAround(sofar, async (tx: TransactionSQL) => {
        await postgresFileTables(tx);
        return evalAppSql(sofar, tx);
      }),
      serve: (s: Catboat, on: PostgresDocStore) => postgresFiles(s, on, blobs, asked),
    }),
    paths: () => postgresFilePaths(store),
  });
  const remake = await postgresMembers(sql, features.sql, {
    schema,
    root,
    secret,
    owner,
    channel,
    migrations,
    beforeMigrate,
    accounts: !!signIn,
  });
  const store: PostgresDocStore = await openPostgresDocStore(sql, { schema, secret, channel, instance, heartbeatMs });
  let isStopping = false;
  const unavailable = () => isStopping;
  const s: Catboat = catboat(store, secret, provider, undefined, { guestLinks, publicFiles, unavailable });
  const stop = async () => {
    isStopping = true;
    s.closeAll(1001, "Server shutting down: reconnect.");
    await s.drain();
  };

  async function start() {
    if (signIn) {
      const { maxAgeMs, idleMs } = sessionLimits(session);
      await store.auth.markAccounts(Date.now(), maxAgeMs, idleMs);
    }
    for (const feature of features.served) Object.assign(s.routes, await feature.serve?.(s, store));
    return agent && (await store.mutate((tx) => agentDoorPg(tx, secret, agent)));
  }
  // a start that fails leaves nothing going: not what it listens on, nor what was served before, such as compute's sources
  const door = await start().catch(async (e: unknown) => {
    await Promise.allSettled([stop()]);
    throw e;
  });
  return {
    s,
    store,
    remake,
    stop,
    ...features.given(),
    ...(door && { door }),
  };
}

export { postgresAssemblies, type PostgresAssembliesOptions } from "../../building/postgres/assemblies.ts";
export { postgresFiles, postgresFileTables } from "../../features/files/postgres/files.ts";
export { postgresTrail } from "../../features/history/trail/postgres/trail.ts";
export { postgresUndo } from "../../features/history/undo/postgres/undo.ts";
export { postgresMembers, type PostgresMembersOptions } from "../../features/people/members/postgres/members.ts";
export {
  openPostgresDocStore,
  type PostgresDocStore,
  type PostgresDocStoreOptions,
} from "../../store/postgres/postgres.ts";
export {
  sqliteToPostgres,
  type SqliteToPostgresOptions,
  type SqliteToPostgresResult,
} from "../to-postgres/to-postgres.ts";
