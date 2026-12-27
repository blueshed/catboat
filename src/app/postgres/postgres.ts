// An app on PostgreSQL (`src/app/app.ts` is SQLite's): one database, and as many servers on it as are wanted
// (`docs/guide.md`, PostgreSQL).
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
import { catboat, type CatboatOptions } from "../../features/people/catboat.ts";
import type { Agent } from "../../features/people/members/members.ts";
import {
  agentDoorPg,
  postgresMembers,
  type PostgresMembersOptions,
} from "../../features/people/members/postgres/members.ts";
import { sessionLimits, type SessionOptions, signedInBy, type SignIn } from "../../features/people/sign-in/sign-in.ts";
import { type Catboat } from "../../runtime/loop.ts";
import { type PgAppSql } from "../../store/postgres/migrations.ts";
export { postgresFiles, postgresFileTables } from "../../features/files/postgres/files.ts";
export { postgresTrail } from "../../features/history/trail/postgres/trail.ts";
export { postgresUndo } from "../../features/history/undo/postgres/undo.ts";
import { openPostgresDocStore } from "../../store/postgres/postgres.ts";
import type { DocStore, Migrations } from "../../store/store.ts";
import { chosen, ROOT, SECRET } from "../app.ts";

export type PostgresAppOptions = Partial<Omit<PostgresMembersOptions, "migrations">> & {
  channel?: string;
  instance?: string;
  heartbeatMs?: number;
  signIn?: SignIn;
  session?: SessionOptions;
  trail?: boolean | TrailOptions;
  undo?: boolean | UndoOptions;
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

/** Start a CatBoat app backed by Postgres (`Bun.SQL`), given its migrations, each run once, as `app()` is, or SQL run at
 * every start: runs `postgresMembers()`, opens `PostgresDocStore` with
 * session-mode `LISTEN`/`NOTIFY`, wires a sign-in, optional `assemblies`, `trail`, `compute`, `undo`, `files`, and
 * `/mcp/:token`, and returns `{ s, store, remake, stop, compute, door?, trail?, undo? }`. */
export async function postgresApp(
  sql: SQL,
  appSql: PgAppSql | Migrations,
  {
    schema = "public",
    root = ROOT,
    secret = SECRET,
    owner,
    channel = `catboat_${schema}`,
    instance,
    heartbeatMs,
    signIn = chosen(),
    session,
    trail: trailOpt,
    undo: undoOpt,
    files: filesOpt,
    mcp,
    compute: computeOpt,
    assemblies: grows,
    agent,
    guestLinks,
    publicFiles,
  }: PostgresAppOptions,
) {
  // validate and build sign-in routes once before anything in the store is changed
  const storeAuth: { auth?: DocStore["auth"] } = {};
  const provider =
    signIn &&
    signedInBy(
      {
        get auth() {
          return storeAuth.auth!;
        },
      },
      signIn,
      session,
    );
  const [every, migrations] = typeof appSql === "object" ? ["", appSql] : [appSql, {}];
  const grown = grows
    ? postgresAssemblies(sql, every, { ...(grows === true ? {} : grows), schema, secret })
    : undefined;
  let sqlChain = grown?.sql ?? every;
  const computeMod = computeOpt ? postgresCompute(sqlChain, secret, computeOpt === true ? {} : computeOpt) : undefined;
  if (computeMod) sqlChain = computeMod.sql;
  const trailMod = trailOpt ? postgresTrail(sqlChain, trailOpt === true ? {} : trailOpt) : undefined;
  if (trailMod) sqlChain = trailMod.sql;
  const undoMod = undoOpt ? postgresUndo(sqlChain, undoOpt === true ? {} : undoOpt) : undefined;
  if (undoMod) sqlChain = undoMod.sql;
  const finalSql = filesOpt
    ? async (tx: TransactionSQL) => {
        await postgresFileTables(tx);
        return typeof sqlChain === "function" ? await sqlChain(tx) : sqlChain;
      }
    : sqlChain;

  const remake = await postgresMembers(sql, finalSql, {
    schema,
    root,
    secret,
    owner,
    channel,
    migrations,
    beforeMigrate: grown?.promote,
    accounts: !!signIn,
  });
  const store = await openPostgresDocStore(sql, { schema, secret, channel, instance, heartbeatMs });
  storeAuth.auth = store.auth;
  if (signIn) {
    const { maxAgeMs, idleMs } = sessionLimits(session);
    await store.auth.markAccounts(Date.now(), maxAgeMs, idleMs);
  }
  const catOpts: CatboatOptions = { guestLinks, publicFiles };
  const s: Catboat = catboat(store, secret, provider, undefined, catOpts);
  trailMod?.serve(s, store);
  const compute = !!computeMod?.on();
  if (compute) await computeMod!.serve(s, store);
  undoMod?.serve(s, store);
  if (filesOpt) Object.assign(s.routes, postgresFiles(s, store, filesOpt.store, filesOpt));
  if (mcp) {
    const filePaths = filesOpt ? postgresFilePaths(store) : undefined;
    const told = briefing(mcp === true && grown ? postgresAssemblies.told : mcp, compute);
    Object.assign(s.routes, {
      "/mcp/:token": makeMcp(s, told, filePaths, filesOpt?.store, grown?.preview, compute),
    });
  }
  if (grown) Object.assign(s.routes, grown.serve(s, store, remake, compute));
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
    /** Whether compute is on: where it was asked for, but beside an assembly with a doc of compute's name. */
    compute,
    ...(door && { door }),
    ...(trailMod ? { trail: trailMod } : {}),
    ...(undoMod ? { undo: undoMod } : {}),
  };
}

export { postgresAssemblies, type PostgresAssembliesOptions } from "../../building/postgres/assemblies.ts";
export { postgresMembers, type PostgresMembersOptions } from "../../features/people/members/postgres/members.ts";
export {
  sqliteToPostgres,
  type SqliteToPostgresOptions,
  type SqliteToPostgresResult,
} from "../to-postgres/to-postgres.ts";
export {
  openPostgresDocStore,
  type PostgresDocStore,
  type PostgresDocStoreOptions,
} from "../../store/postgres/postgres.ts";
