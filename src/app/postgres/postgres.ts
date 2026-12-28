// Starts an app on PostgreSQL, as `src/app/app.ts` starts one on SQLite: one database, with as many servers on it as are wanted
// (`docs/guide.md`, PostgreSQL). It also exports, for an app that puts itself together, PostgreSQL's half of each part.
import type { SQL, TransactionSQL } from "bun";

import { postgresAssemblies, type PostgresAssembliesOptions } from "../../building/postgres/assemblies.ts";
import type { ComputeOptions } from "../../features/compute/compute.ts";
import { postgresCompute } from "../../features/compute/postgres/compute.ts";
import { type Briefing, briefing, mcp as makeMcp } from "../../features/door/mcp.ts";
import type { FilesOptions, Store } from "../../features/files/files.ts";
import { postgresFilePaths, postgresFiles, postgresFileTables } from "../../features/files/postgres/files.ts";
import { postgresTrail } from "../../features/history/trail/postgres/trail.ts";
import type { TrailOptions } from "../../features/history/trail/trail.ts";
import { postgresUndo } from "../../features/history/undo/postgres/undo.ts";
import type { UndoOptions } from "../../features/history/undo/undo.ts";
import { catboat } from "../../features/people/catboat.ts";
import type { Agent } from "../../features/people/members/members.ts";
import {
  agentDoorPg,
  postgresMembers,
  type PostgresMembersOptions,
} from "../../features/people/members/postgres/members.ts";
import { sessionLimits, type SessionOptions, signedInBy, type SignIn } from "../../features/people/sign-in/sign-in.ts";
import { type Catboat } from "../../runtime/loop.ts";
import { type PgAppSql } from "../../store/postgres/migrations.ts";
import { openPostgresDocStore, type PostgresDocStore } from "../../store/postgres/postgres.ts";
import type { Migrations } from "../../store/store.ts";
import { chosen, ROOT, SECRET } from "../settings.ts";

export type PostgresAppOptions = Partial<Omit<PostgresMembersOptions, "migrations">> & {
  /** The channel that servers hear each other's writes on (default: `catboat_<schema>`). */
  channel?: string;
  /** This server's name, by which its presence and its turns at work are told from the others' (default: one made at the start). */
  instance?: string;
  /** How often it says that it is still here. */
  heartbeatMs?: number;
  signIn?: SignIn;
  session?: SessionOptions;
  trail?: boolean | TrailOptions;
  undo?: boolean | UndoOptions;
  /** File storage: `{ store, max, guest, unheld, after }`. */
  files?: { store: Store } & FilesOptions;
  /** What an agent is told, or a function that gives it, told whether the app has compute; or `true` for the default, with
   * assemblies how one is written. */
  mcp?: false | Briefing;
  /** Each member's cells, credentials and sources (`src/features/compute/postgres/compute.ts`): `true`, or the clock and net they run on. */
  compute?: boolean | ComputeOptions;
  /** Whether the app grows while it runs, an assembly at a time (`src/building/postgres/assemblies.ts`): `true`, or how one is tried. */
  assemblies?: boolean | PostgresAssembliesOptions;
  /** An agent of the first member's: `postgresApp()` answers its door, `/mcp/<token>`, by the `token` said, or by one made
   * once. */
  agent?: Agent;
  guestLinks?: boolean;
  publicFiles?: boolean;
};

const optionsOf = <T>(asked: true | T) => (asked === true ? ({} as T) : asked);

/** Start an app on PostgreSQL. Its SQL is given as `app()` takes it: migrations, each run once, or SQL run at every start. The
 * answer is `app()`'s too, with the `store`, and `stop`, which closes the pages and waits for what they wrote. */
export async function postgresApp(sql: SQL, appSql: PgAppSql | Migrations, options: PostgresAppOptions) {
  const { schema = "public", root = ROOT, secret = SECRET, signIn = chosen(), session, owner, agent } = options;
  const { channel = `catboat_${schema}`, instance, heartbeatMs, guestLinks, publicFiles } = options;

  // the sign-in is made first, so that one that can't be stops the start before the store is changed. It asks nothing of the
  // store until somebody signs in, and the store is open by then
  const accounts = {
    get auth() {
      return store.auth;
    },
  };
  const provider = signIn && signedInBy(accounts, signIn, session);

  const [everyStart, migrations] = typeof appSql === "object" ? ["", appSql] : [appSql, {}];
  const parts = prepareParts(sql, everyStart, { ...options, schema, secret });
  const remake = await postgresMembers(sql, parts.sql, {
    schema,
    root,
    secret,
    owner,
    channel,
    migrations,
    beforeMigrate: parts.assemblies?.promote,
    accounts: !!signIn,
  });
  const store: PostgresDocStore = await openPostgresDocStore(sql, { schema, secret, channel, instance, heartbeatMs });
  if (signIn) {
    const { maxAgeMs, idleMs } = sessionLimits(session);
    await store.auth.markAccounts(Date.now(), maxAgeMs, idleMs);
  }

  const s: Catboat = catboat(store, secret, provider, undefined, { guestLinks, publicFiles });
  const { trail, undo } = parts;
  const compute = !!parts.compute?.on();
  trail?.serve(s, store);
  // before undo, which is then to keep what a write's formulas became, too
  if (compute) await parts.compute!.serve(s, store);
  undo?.serve(s, store);
  const { files, mcp } = options;
  if (files) Object.assign(s.routes, postgresFiles(s, store, files.store, files));
  if (mcp) {
    const told = briefing(mcp === true && parts.assemblies ? postgresAssemblies.told : mcp, compute);
    const filePaths = files ? postgresFilePaths(store) : undefined;
    Object.assign(s.routes, {
      "/mcp/:token": makeMcp(s, told, filePaths, files?.store, parts.assemblies?.preview, compute),
    });
  }
  if (parts.assemblies) Object.assign(s.routes, parts.assemblies.serve(s, store, remake, compute));

  const door = agent && (await store.mutate((tx) => agentDoorPg(tx, secret, agent)));
  const stop = async () => {
    s.closeAll(1001, "Server shutting down: reconnect.");
    await s.drain();
  };
  return {
    s,
    store,
    remake,
    stop,
    /** Whether compute is on. It may be off though the app asked for it, where an assembly has a doc by one of its names. */
    compute,
    ...(door && { door }),
    ...(trail && { trail }),
    ...(undo && { undo }),
  };
}

/** What an app asks for, and all its SQL. Each part takes the SQL there is so far, and gives it back with its own around it. */
function prepareParts(
  sql: SQL,
  appSql: PgAppSql,
  { schema, secret, ...asked }: PostgresAppOptions & { schema: string; secret: string },
) {
  const assemblies = asked.assemblies
    ? postgresAssemblies(sql, appSql, { ...optionsOf(asked.assemblies), schema, secret })
    : undefined;
  const compute = asked.compute
    ? postgresCompute(assemblies?.sql ?? appSql, secret, optionsOf(asked.compute))
    : undefined;
  const trail = asked.trail
    ? postgresTrail(compute?.sql ?? assemblies?.sql ?? appSql, optionsOf(asked.trail))
    : undefined;
  const beforeUndo = trail?.sql ?? compute?.sql ?? assemblies?.sql ?? appSql;
  const undo = asked.undo ? postgresUndo(beforeUndo, optionsOf(asked.undo)) : undefined;
  const all = undo?.sql ?? beforeUndo;
  const withFiles = async (tx: TransactionSQL) => {
    await postgresFileTables(tx);
    return typeof all === "function" ? await all(tx) : all;
  };
  return { assemblies, compute, trail, undo, sql: asked.files ? withFiles : all };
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
