// Puts together what an app on SQLite asks for: people always, and any of the features in `features.ts`. Both `app()` and
// `snapshotApp()` do it in these three steps:
//
//   checkStart   refuse a start that can't be, before the store is changed
//   prepareParts make each feature's tables, and run all the SQL of a start
//   serveParts   put each feature's routes on the server, and have it told of writes
import type { Database } from "bun:sqlite";

import { assemblies } from "../building/assemblies.ts";
import { besides, compute, type ComputeOptions } from "../features/compute/compute.ts";
import type { Briefing } from "../features/door/mcp.ts";
import { files, type FilesOptions, fileTables, paths, type Store } from "../features/files/files.ts";
import { trail, type TrailOptions } from "../features/history/trail/trail.ts";
import { undo, type UndoOptions } from "../features/history/undo/undo.ts";
import { refuseLinkModeOnAccountStore } from "../features/people/catboat.ts";
import { type Agent, agentDoor, checkKeys, members, type Options } from "../features/people/members/members.ts";
import { sessionLimits, type SessionOptions, type SignIn } from "../features/people/sign-in/sign-in.ts";
import { type Catboat } from "../runtime/loop.ts";
import { markAccountsIn } from "../store/sqlite/who/accounts.ts";
import { type Migrations, type SQL } from "../store/store.ts";
import { makeFeatures } from "./features.ts";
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

export type Parts = ReturnType<typeof prepareParts>;

/** Make each feature's tables, put its SQL around the app's, and have members run it all. */
export function prepareParts(db: Database, appSql: SQL | Migrations, options: AppOptions) {
  const { root = ROOT, secret, owner, agent, signIn, session } = options;
  const [everyStart, appMigrations] = typeof appSql === "object" ? ["", appSql] : [appSql, {}];
  // with the assemblies' own, once they are made, which is before anything here reads it
  let migrations = appMigrations;

  const features = makeFeatures(everyStart, options, {
    assemblies(sql) {
      const made = assemblies(db, sql);
      migrations = { ...made.migrations, ...appMigrations };
      // `remake` is made below, before anything is served
      return { ...made, serve: (s: Catboat) => made.serve(s, remake) };
    },
    told: assemblies.told,
    compute(sql, asked) {
      const beside = besides(db, sql, migrations, asked);
      return {
        sql: beside.sql,
        on: () => !!beside.compute,
        serve: (s: Catboat) => void (beside.compute && compute(s, beside.compute)),
      };
    },
    trail: (sql, asked) => trail(db, sql, asked),
    undo: (sql, asked) => undo(db, sql, asked),
    files: (sql, store, asked) => ({
      sql(on) {
        fileTables(on);
        return typeof sql === "string" ? sql : sql(on);
      },
      serve: (s) => files(s, store, asked),
    }),
    paths,
  });
  const remake = members(db, features.sql, { root, secret, owner, migrations });

  if (signIn) {
    const { maxAgeMs, idleMs } = sessionLimits(session);
    markAccountsIn(db, Date.now(), maxAgeMs, idleMs);
  }
  return { features, remake, door: agent && agentDoor(db, agent) };
}

export function serveParts(s: Catboat, { features }: Parts) {
  // on SQLite each answers at once
  for (const feature of features.served) Object.assign(s.routes, feature.serve?.(s, s.store) as object | undefined);
}

/** What a start gives an app of its parts, beside the server. */
export const partsGiven = ({ features, remake, door }: Parts) => ({
  remake,
  ...features.given(),
  ...(door && { door }),
});
