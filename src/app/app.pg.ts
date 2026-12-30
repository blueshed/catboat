// Starts an app on PostgreSQL, as `src/app/app.ts` starts one on SQLite: one database, with as many servers on it as are wanted
// (`docs/guide.md`, PostgreSQL). It also exports, for an app that puts itself together, PostgreSQL's half of each part.
import type { SQL } from "bun";

import type { PostgresAssembliesOptions } from "../assemblies/assemblies.pg.ts";
import { makeFeatures } from "../core/feature.ts";
import { type Catboat } from "../core/loop.ts";
import type { Migrations } from "../core/store.ts";
import type { FilesOptions, Store } from "../files/files.ts";
import {
  agentDoorPg,
  postgresMembers,
  type PostgresMembersOptions,
  type PostgresRemake,
} from "../members/members.pg.ts";
import type { Options } from "../members/members.ts";
import { catboat } from "../people/catboat.ts";
import { hostName } from "../people/links.ts";
import { sessionLimits, signedInBy } from "../people/sign-in.ts";
import type { PgAppSql } from "../postgres/migrations.ts";
import { openPostgresDocStore, type PostgresDocStore } from "../postgres/postgres.ts";
import { runTrialStdin } from "../trials/trial.ts";
import { FEATURES_PG } from "./features.pg.ts";
import { featuresGiven } from "./given.ts";
import type { AppOptions } from "./parts.ts";
import { chosen, ROOT, SECRET } from "./settings.ts";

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
    /** Whether the app grows while it runs, an assembly at a time (`src/assemblies/assemblies.pg.ts`): `true`, or how one is tried. */
    assemblies?: boolean | PostgresAssembliesOptions;
  };

/** Start an app on PostgreSQL. Its SQL is given as `app()` takes it: migrations, each run once, or SQL run at every start. The
 * answer is `app()`'s too, with the `store`, and `stop`, which closes the pages and waits for what they wrote. */
export async function postgresApp(sql: SQL, appSql: PgAppSql | Migrations, options: PostgresAppOptions) {
  // An app compiled to one file tries an assembly's files by running itself again with this set (`src/trials/trial.ts`). That process
  // ends here, before the database is asked anything. It can't be as this file is imported: CommonJS can't wait there.
  if (process.env.CATBOAT_TRIAL === "1") await runTrialStdin(process.exit.bind(process));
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
  const features = makeFeatures(FEATURES_PG, everyStart, {
    connection: sql,
    schema,
    secret,
    asked: options,
    remake: (): PostgresRemake => remake,
  });
  const remake: PostgresRemake = await postgresMembers(sql, features.sql, {
    schema,
    root,
    secret,
    owner,
    channel,
    migrations,
    beforeMigrate: features.made.assemblies?.promote,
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
    ...featuresGiven(features.made),
    ...(door && { door }),
  };
}

export { postgresAssemblies, type PostgresAssembliesOptions } from "../assemblies/assemblies.pg.ts";
export { postgresFiles, postgresFileTables } from "../files/files.pg.ts";
export { postgresTrail } from "../trail/trail.pg.ts";
export { postgresUndo } from "../undo/undo.pg.ts";
export { postgresMembers, type PostgresMembersOptions } from "../members/members.pg.ts";
export { openPostgresDocStore, type PostgresDocStore, type PostgresDocStoreOptions } from "../postgres/postgres.ts";
export {
  sqliteToPostgres,
  type SqliteToPostgresOptions,
  type SqliteToPostgresResult,
} from "../to-postgres/to-postgres.ts";
