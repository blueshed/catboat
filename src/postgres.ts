// An app on PostgreSQL (`src/app.ts` is SQLite's): one database, and as many servers on it as are wanted
// (`docs/guide.md`, PostgreSQL).
import type { SQL, TransactionSQL } from "bun";

import { chosen, ROOT, SECRET } from "./app.ts";
import { type Catboat, catboat, type CatboatOptions, type Provider } from "./catboat.ts";
import type { ComputeOptions } from "./compute.ts";
import type { FilesOptions, Store } from "./files.ts";
import { type Briefing, briefing, mcp as makeMcp, type Preview } from "./mcp.ts";
import { postgresCompute } from "./postgres-compute.ts";
import {
  postgresFilePaths,
  postgresFiles,
  postgresFileTables,
  postgresTrail,
  postgresUndo,
} from "./postgres-extras.ts";
import { postgresMembers, type PostgresMembersOptions } from "./postgres-members.ts";
import { openPostgresDocStore } from "./postgres-store.ts";
import { sessionLimits, type SessionOptions, sessions, type SignIn } from "./sign-in.ts";
import type { TrailOptions } from "./trail.ts";
import type { UndoOptions } from "./undo.ts";

export type PostgresAppOptions = Partial<PostgresMembersOptions> & {
  channel?: string;
  instance?: string;
  heartbeatMs?: number;
  signIn?: SignIn;
  session?: SessionOptions;
  trail?: boolean | TrailOptions;
  undo?: boolean | UndoOptions;
  files?: { store: Store } & FilesOptions;
  /** What an agent is told, or a function that gives it, told whether the app has compute. */
  mcp?: false | Briefing;
  /** Each member's cells, credentials and sources (`src/postgres-compute.ts`): `true`, or the clock and net they run on. */
  compute?: boolean | ComputeOptions;
  preview?: Preview;
  guestLinks?: boolean;
  publicFiles?: boolean;
};

/** Start a CatBoat app backed by Postgres (`Bun.SQL`): runs `postgresMembers()`, opens `PostgresDocStore` with
 * session-mode `LISTEN`/`NOTIFY`, wires `sessions()`, optional `trail`, `compute`, `undo`, `files`, and
 * `/mcp/:token`, and returns `{ s, store, remake, stop, compute, trail?, undo? }`. */
export async function postgresApp(
  sql: SQL,
  appSql: string | ((tx: TransactionSQL) => string | Promise<string>),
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
    preview,
    guestLinks,
    publicFiles,
  }: PostgresAppOptions,
) {
  let sqlChain: string | ((tx: TransactionSQL) => string | Promise<string>) = appSql;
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

  const remake = await postgresMembers(sql, finalSql, { schema, root, secret, owner, channel });
  const store = await openPostgresDocStore(sql, { schema, secret, channel, instance, heartbeatMs });
  let provider: Provider | undefined;
  if (signIn) {
    const { maxAgeMs, idleMs } = sessionLimits(session);
    await store.auth.markAccounts(Date.now(), maxAgeMs, idleMs);
    provider = sessions(store, signIn, session);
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
    Object.assign(s.routes, { "/mcp/:token": makeMcp(s, briefing(mcp, compute), filePaths, filesOpt?.store, preview) });
  }
  const stop = async () => {
    s.closeAll(1001, "Server shutting down: reconnect.");
    await s.drain();
  };
  return {
    s,
    store,
    remake,
    stop,
    /** Whether compute is on: where it was asked for, but for an app with a doc of its own that it yields to. */
    compute,
    ...(trailMod ? { trail: trailMod } : {}),
    ...(undoMod ? { undo: undoMod } : {}),
  };
}

export {
  blankPostgres,
  type BlankPostgresOptions,
  postgresAssemblies,
  type PostgresAssembliesOptions,
} from "./postgres-assemblies.ts";
export { postgresFiles, postgresFileTables, postgresTrail, postgresUndo } from "./postgres-extras.ts";
export { postgresMembers, type PostgresMembersOptions } from "./postgres-members.ts";
export { sqliteToPostgres, type SqliteToPostgresOptions, type SqliteToPostgresResult } from "./postgres-migrate.ts";
export { openPostgresDocStore, type PostgresDocStore, type PostgresDocStoreOptions } from "./postgres-store.ts";
