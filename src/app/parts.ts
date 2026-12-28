// Puts together what an app on SQLite asks for: people always, and any of files, the trail, undo, compute, assemblies, and a
// door for agents. Both `app()` and `snapshotApp()` do it in these three steps:
//
//   checkStart   refuse a start that can't be, before the store is changed
//   prepareParts make each part's tables, and the SQL that a start runs, in the order that they need each other
//   serveParts   put each part's routes on the server, and have it told of writes
import type { Database } from "bun:sqlite";

import { assemblies as makeAssemblies } from "../building/assemblies.ts";
import { besides, compute as serveCompute, type ComputeOptions } from "../features/compute/compute.ts";
import { type Briefing, briefing, mcp as makeMcp } from "../features/door/mcp.ts";
import { files as makeFiles, type FilesOptions, paths, type Store } from "../features/files/files.ts";
import { trail as makeTrail, type TrailOptions } from "../features/history/trail/trail.ts";
import { undo as makeUndo, type UndoOptions } from "../features/history/undo/undo.ts";
import { refuseLinkModeOnAccountStore } from "../features/people/catboat.ts";
import { type Agent, agentDoor, checkKeys, members, type Options } from "../features/people/members/members.ts";
import { sessionLimits, type SessionOptions, type SignIn } from "../features/people/sign-in/sign-in.ts";
import { type Catboat } from "../runtime/loop.ts";
import { markAccountsIn } from "../store/sqlite/who/accounts.ts";
import { type Migrations, type SQL } from "../store/store.ts";
import { ROOT } from "./settings.ts";

export type AppOptions = Partial<Options> & {
  signIn?: SignIn;
  /** Audit trail: `true` for defaults, or options (`catboat/trail`). Wired automatically; no separate `serve(s)` needed. */
  trail?: boolean | TrailOptions;
  /** Per-member undo/redo ledger: `true` for defaults, or options (`catboat/undo`). Wired automatically. */
  undo?: boolean | UndoOptions;
  /** File storage: a `Store` (`folder(...)` or `Bun.s3`), or `{ store, max, guest, unheld, after }`. Routes are merged
   * into `s.routes`, and `file_path` is added to `/mcp/:token` when `mcp` is enabled. */
  files?: Store | ({ store: Store } & FilesOptions);
  /** MCP endpoint instructions (a string, or `{ instructions, named }`; a function that gives them, told whether the app has
   * compute; or `true` for the default, with assemblies how one is written). Adds `/mcp/:token` to `s.routes`. */
  mcp?: false | Briefing;
  /** Each member's cells, values and formulas over other cells, as the `cells` and `credentials` docs, and their
   * sources run by the server (`catboat/compute`): `true`, or the clock and the net they run on. */
  compute?: boolean | ComputeOptions;
  /** Whether the app grows while it runs, an assembly at a time (`catboat/assemblies`). Its pages read what is live of them
   * by `s.routes`. */
  assemblies?: boolean;
  /** An agent of the first member's: `app()` answers its door, `/mcp/<token>`, by the `token` said, or by one made once. */
  agent?: Agent;
  /** Allow guest `?link=` pages, sockets, and files (defaults to `GUEST_LINKS`). */
  guestLinks?: boolean;
  /** Allow serving files held by `who = 'anyone'` docs without auth (defaults to `PUBLIC_FILES`). */
  publicFiles?: boolean;
  /** Overall and idle session lifetime limits passed to `sessions()` when `signIn` is enabled. */
  session?: SessionOptions;
};

/** Refuse a start with no `root`, with a `secret` that isn't the one the store's links are encrypted with, or with no `signIn`
 * where its people have accounts. */
export function checkStart(db: Database, { root = ROOT, secret, signIn }: AppOptions) {
  refuseLinkModeOnAccountStore(db, !!signIn);
  checkKeys(db, { root, secret });
}

const optionsOf = <T>(asked: true | T) => (asked === true ? ({} as T) : asked);

export type Parts = ReturnType<typeof prepareParts>;

/** Make each part's tables, and put its SQL around the app's. Each takes the SQL there is so far, and gives it back with its own:
 *
 *   assemblies   first, as what is live of them is the app's own SQL, and all the rest is to work on their docs too
 *   compute      next, as the trail and undo keep what is written to its docs
 *   trail, undo  then, as they come after every doc there is
 *   members      last, as they run it all, between their own views, which it may read, and their rules */
export function prepareParts(db: Database, appSql: SQL | Migrations, options: AppOptions) {
  const { root = ROOT, secret, owner, agent, signIn, session } = options;
  const [everyStart, appMigrations] = typeof appSql === "object" ? ["", appSql] : [appSql, {}];

  const assemblies = options.assemblies ? makeAssemblies(db, everyStart) : undefined;
  const migrations = { ...assemblies?.migrations, ...appMigrations };
  const { sql, compute } = besides(db, assemblies?.sql ?? everyStart, migrations, options.compute);
  const trail = options.trail ? makeTrail(db, sql, optionsOf(options.trail)) : undefined;
  const undo = options.undo ? makeUndo(db, trail?.sql ?? sql, optionsOf(options.undo)) : undefined;
  const remake = members(db, undo?.sql ?? trail?.sql ?? sql, { root, secret, owner, migrations });

  if (signIn) {
    const { maxAgeMs, idleMs } = sessionLimits(session);
    markAccountsIn(db, Date.now(), maxAgeMs, idleMs);
  }
  return { assemblies, compute, trail, undo, remake, door: agent && agentDoor(db, agent) };
}

export function serveParts(s: Catboat, { assemblies, compute, trail, undo, remake }: Parts, options: AppOptions) {
  trail?.serve(s);
  // before undo, which is then to keep what a write's formulas became, too
  if (compute) serveCompute(s, compute);
  undo?.serve(s);
  const files = options.files && ("file" in options.files ? { store: options.files } : options.files);
  if (files) Object.assign(s.routes, makeFiles(s, files.store, files));
  if (options.mcp) {
    const told = briefing(options.mcp === true && assemblies ? makeAssemblies.told : options.mcp, !!compute);
    const filePaths = files ? paths(s) : undefined;
    Object.assign(s.routes, {
      "/mcp/:token": makeMcp(s, told, filePaths, files ? files.store : undefined, assemblies?.preview, !!compute),
    });
  }
  if (assemblies) Object.assign(s.routes, assemblies.serve(s, remake));
}

/** What a start gives an app of its parts, beside the server. */
export const partsGiven = ({ remake, compute, trail, undo, door }: Parts) => ({
  remake,
  compute: !!compute,
  ...(door && { door }),
  ...(trail && { trail }),
  ...(undo && { undo }),
});
