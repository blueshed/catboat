// An app's start, in the order it must be: `database(file)` opens its store as catboat keeps one; then `app` runs the
// app's migrations, each once, and puts the members around them and catboat on them, links sealed with the same secret by
// both. Unless a test says otherwise, they are told the process's settings: ROOT_TOKEN, LINK_KEY and NODE_ENV
// (`.env.example`).
//
//   const db = database(file);
//   const { s } = app(db, { lists: migration });
//
// SQL given as a string, or as a function of the store, is run at every start; assembly `*.sql` files run once as migrations.
import { Database } from "bun:sqlite";
import { resolve } from "node:path";

import { assemblies as makeAssemblies } from "../building/assemblies.ts";
import { besides, compute as makeCompute, type ComputeOptions } from "../features/compute/compute.ts";
import { type Briefing, briefing, mcp as makeMcp } from "../features/door/mcp.ts";
import { files as makeFiles, type FilesOptions, fileTables, type Store } from "../features/files/files.ts";
import { trail as makeTrail, type TrailOptions } from "../features/history/trail/trail.ts";
import { undo as makeUndo, type UndoOptions } from "../features/history/undo/undo.ts";
import { catboat, refuseLinkModeOnAccountStore } from "../features/people/catboat.ts";
import { paths } from "../features/people/links/pass.ts";
import { type Agent, agentDoor, checkKeys, members, type Options } from "../features/people/members/members.ts";
import { sessionLimits, type SessionOptions, signedInBy, type SignIn } from "../features/people/sign-in/sign-in.ts";
import { type Catboat } from "../runtime/loop.ts";
import { snapshotDocStore } from "../store/snapshot/doc-store.ts";
import { type ObjectStore, openSnapshotStore, type SnapshotOptions } from "../store/snapshot/snapshot.ts";
import { sqliteDocStore } from "../store/sqlite/sqlite.ts";
import { markAccountsIn } from "../store/sqlite/who/accounts.ts";
import { type Migrations, type SQL } from "../store/store.ts";

/** On your own machine (NODE_ENV isn't `production`): a page is read again at each ask, and the first member's link
 * is `foo` unless ROOT_TOKEN says. */
export const dev = process.env.NODE_ENV !== "production";
/** The first member's link: ROOT_TOKEN, said anywhere but your own machine. */
export const ROOT = process.env.ROOT_TOKEN?.trim() || (dev ? "foo" : "");
/** What links are sealed with in the store, if it is said: LINK_KEY. Unsaid, they are kept as they are. */
export const SECRET = process.env.LINK_KEY ?? "";

/** A store, opened as catboat keeps one: by one server at a time (`<file>.lock`), a row may not point at one that
 * isn't there, a rename checks every view (on a Mac as on Linux), and a file is written so that readers needn't
 * wait. */
export function database(file: string) {
  if (file !== ":memory:") held(file);
  const db = new Database(file);
  db.run(
    `pragma foreign_keys = on; pragma legacy_alter_table = off; pragma journal_mode = wal; pragma busy_timeout = 5000`,
  );
  return db;
}

/** How someone signs in with a browser: AUTH. Unset, or `links`, by a person's link. Else AUTH names a module, a
 * package the app has installed or a file of its own (`./auth.ts`), whose default export makes a sign-in from the
 * settings, at once (`catboat/sign-in`): what waits on others is in its routes. A name that can't be loaded, or
 * makes none, stops the start, and nothing falls back to links. */
export function chosen(
  name = process.env.AUTH ?? "",
  settings: Record<string, string | undefined> = process.env,
): SignIn | undefined {
  if (name === "" || name === "links") return undefined;
  let made: unknown;
  try {
    const mod = require(Bun.resolveSync(name, process.cwd())) as { default?: unknown };
    made = mod.default;
  } catch (e) {
    throw new Error(`AUTH=${name} can't be loaded: ${(e as Error).message}`, { cause: e });
  }
  const signIn =
    typeof made === "function"
      ? (made as (settings: Record<string, string | undefined>) => SignIn | undefined)(settings)
      : undefined;
  if (typeof signIn?.routes !== "function")
    throw new Error(
      `AUTH=${name} makes no sign-in: its default export is a function of the settings that gives one at once`,
    );
  return signIn;
}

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

/** The app's SQL with what goes round it, in the order it must be: the assemblies, compute, the trail, undo, and the members
 * last; and then the mark of a store whose people sign in with accounts, and the first member's agent. */
function surround(db: Database, sql: SQL | Migrations, options: AppOptions) {
  const { root = ROOT, secret, owner, trail, undo, compute: asked, assemblies, agent, signIn, session } = options;
  const [every, appMigrations] = typeof sql === "object" ? ["", sql] : [sql, {}];
  const grown = assemblies ? makeAssemblies(db, every) : undefined;
  const migrations = { ...grown?.migrations, ...appMigrations };
  const { sql: own, compute } = besides(db, grown?.sql ?? every, migrations, asked);
  const audited = trail ? makeTrail(db, own, trail === true ? {} : trail) : undefined;
  const undone = undo ? makeUndo(db, audited?.sql ?? own, undo === true ? {} : undo) : undefined;
  const remake = members(db, undone?.sql ?? audited?.sql ?? own, { root, secret, owner, migrations });
  if (signIn) {
    const { maxAgeMs, idleMs } = sessionLimits(session);
    markAccountsIn(db, Date.now(), maxAgeMs, idleMs);
  }
  return { grown, audited, undone, compute, remake, door: agent && agentDoor(db, agent) };
}

/** What an app asks for besides, put on its server: `s.routes` has `/file/:name` and `/mcp/:token` with `files` and
 * `mcp`, and an assembly's modules; and `trail`, `undo` and the assemblies are told of every write. */
function wire(
  s: Catboat,
  { grown, audited, undone, compute, remake }: ReturnType<typeof surround>,
  { files, mcp }: AppOptions,
) {
  audited?.serve(s);
  if (compute) makeCompute(s, compute);
  undone?.serve(s);
  let fileStore: Store | undefined;
  if (files) {
    const { store, ...opts } = "file" in files ? { store: files } : files;
    fileStore = store;
    Object.assign(s.routes, makeFiles(s, store, opts));
  }
  if (mcp) {
    const told = briefing(mcp === true && grown ? makeAssemblies.told : mcp, !!compute);
    Object.assign(s.routes, {
      "/mcp/:token": makeMcp(s, told, fileStore ? paths(s) : undefined, fileStore, grown?.preview, !!compute),
    });
  }
  if (grown) Object.assign(s.routes, grown.serve(s, remake));
}

/** Refuse a start that can't be, before anything in the store is changed: with no `root`; with a `secret` that isn't the
 * store's; or with no `signIn` where its people have accounts. */
function checkStart(db: Database, { root = ROOT, secret, signIn }: AppOptions) {
  refuseLinkModeOnAccountStore(db, !!signIn);
  checkKeys(db, { root, secret });
}

/** An app on its store: its migrations run, each once, the members round them, and catboat on both, sealing links with one
 * secret. `s` reads and writes, with the routes and the websocket for `Bun.serve`. `remake` makes its docs and rules
 * again, on the store or a copy. `signIn` is how someone signs in with a browser in place
 * of a link, as AUTH says unless it is given: its sessions are kept in the store (`catboat/sign-in`). */
export function app(db: Database, sql: SQL | Migrations, options: AppOptions = {}) {
  const { secret = SECRET, signIn = chosen(), session, guestLinks, publicFiles } = options;
  const its = { ...options, secret, signIn };
  checkStart(db, its);
  const store = sqliteDocStore(db, { secret });
  const provider = signIn && signedInBy(store, signIn, session);
  const parts = surround(db, sql, its);
  const s = catboat(store, secret, provider, undefined, { guestLinks, publicFiles });
  wire(s, parts, options);
  return { s, ...answers(parts) };
}

/** What an app's start answers besides its server. */
const answers = ({ remake, compute, audited, undone, door }: ReturnType<typeof surround>) => ({
  remake,
  compute: !!compute,
  ...(door && { door }),
  ...(audited && { trail: audited }),
  ...(undone && { undo: undone }),
});

/** What stops a process: SIGTERM (a deploy) and SIGINT (ctrl-c). */
const SIGNALS = ["SIGTERM", "SIGINT"] as const;

export type SnapshotAppOptions = AppOptions & {
  /** Snapshot store options (`storeKey`, `leaseKey`, `leaseTtlMs`, `onFence`, etc.). */
  snapshot?: SnapshotOptions;
  /** Optional `migrations()` / table creation step run inside the startup commit before readiness flips on. */
  prepare?: (db: Database) => void;
  /** Register `SIGTERM`/`SIGINT` handlers to drain, close sockets (`1001`), and release the lease (default: `true`). */
  signals?: boolean;
};

/** Start an app backed by a fenced remote snapshot store (`catboat/snapshot`): completes `prepare()`,
 * `fileTables()`, `trail()`, and `members()` in one durable commit before readiness flips on, serves `503` and closes
 * sockets with `1001` on `onFence`, and drains + closes sockets before `release()` on `stop()` / `SIGTERM`. */
export async function snapshotApp(objects: ObjectStore, sql: SQL | Migrations, options: SnapshotAppOptions = {}) {
  const { secret = SECRET, signIn = chosen(), session, guestLinks, publicFiles, files, prepare } = options;
  const { snapshot: snapshotOpts, signals = true } = options;
  let ready = false;
  let draining = false;
  const holder: { server?: Catboat } = {};
  const snap = await openSnapshotStore(objects, {
    revision: process.env.K_REVISION,
    ...snapshotOpts,
    configure: (db) => {
      db.run(`pragma foreign_keys = on; pragma legacy_alter_table = off`);
      snapshotOpts?.configure?.(db);
    },
    onFence: (reason) => {
      ready = false;
      holder.server?.closeAll(1001, "Store lease lost: reconnect.");
      snapshotOpts?.onFence?.(reason);
    },
  });
  const store = snapshotDocStore(snap, { secret });
  const its = { ...options, secret, signIn };
  let parts!: ReturnType<typeof surround>;
  try {
    const provider = signIn && signedInBy(store, signIn, session);
    await store.mutate((db) => {
      checkStart(db, its);
      prepare?.(db);
      if (files) fileTables(db);
      parts = surround(db, sql, its);
      if (db.query(`select 1 from sqlite_master where type = 'table' and name = 'catboat_present'`).get())
        db.run(`delete from catboat_present`);
    });
    const s = catboat(store, secret, provider, undefined, {
      guestLinks,
      publicFiles,
      unavailable: () => !ready || draining,
    });
    holder.server = s;
    ready = true;
    wire(s, parts, options);
  } catch (e) {
    ready = false;
    await snap.release();
    throw e;
  }
  const s = holder.server;
  let stopping: Promise<void> | undefined;
  const onSignal = (signal: NodeJS.Signals) => {
    void stop().finally(() => {
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    });
  };
  if (signals) for (const sig of SIGNALS) process.on(sig, onSignal);
  const stop = () =>
    (stopping ??= (async () => {
      if (signals) for (const sig of SIGNALS) process.off(sig, onSignal);
      draining = true;
      ready = false;
      s.closeAll(1001, "Server shutting down: reconnect.");
      await s.drain();
      await snap.release();
    })());
  return {
    s,
    store,
    snapshot: snap,
    stop,
    ...answers(parts),
  };
}

/** The lock on each store this process has, kept where `bun --hot`, which reads this file again, leaves it. */
const kept = globalThis as { catboatHolds?: Map<string, Database> };
const holding = (kept.catboatHolds ??= new Map());

/** Two servers on one store would each step it forward and sweep its files, and a write through one would never
 * reach the pages open on the other: so the first has it, by a lock that SQLite takes on `<file>.lock`, and a second is
 * refused. The lock goes with its process, however that ends. */
function held(file: string) {
  const at = resolve(`${file}.lock`);
  if (holding.has(at)) return;
  const lock = new Database(at);
  try {
    lock.run(`begin immediate`);
  } catch (cause) {
    lock.close();
    throw new Error(`${file} is open in another server already: stop that one first`, { cause });
  }
  holding.set(at, lock);
}
