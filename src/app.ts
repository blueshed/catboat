// An app's start, in the order it must be: `database(file)` opens its store as catboat keeps one; the app's own
// steps bring a store from before forward (`catboat/forward`); then `app(db, sql)` puts the members around its
// SQL and catboat on them, links sealed with the same secret by both. Unless a test says otherwise, they are told
// the process's settings: ROOT_TOKEN, LINK_KEY and NODE_ENV (`.env.example`).
//
//   const db = database(file);
//   const { s } = app(db, sql);
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";

import { type Catboat, catboat, refuseLinkModeOnAccountStore } from "./catboat.ts";
import { besides, compute as makeCompute, type ComputeOptions } from "./compute.ts";
import { files as makeFiles, type FilesOptions, fileTables, paths, type Store } from "./files.ts";
import { type Instructions, mcp as makeMcp, type Preview } from "./mcp.ts";
import { members, type Options, type SQL } from "./members.ts";
import { sessionLimits, type SessionOptions, sessions, type SignIn } from "./sign-in.ts";
import { type ObjectStore, openSnapshotStore, type SnapshotOptions } from "./snapshot.ts";
import { markAccountsIn, snapshotDocStore, sqliteDocStore } from "./store.ts";
import { trail as makeTrail, type TrailOptions } from "./trail.ts";
import { undo as makeUndo, type UndoOptions } from "./undo.ts";

/** On your own machine (NODE_ENV isn't `production`): a page is read again at each ask, and the first member's link
 * is `foo` unless ROOT_TOKEN says. */
export const dev = process.env.NODE_ENV !== "production";
/** The first member's link: ROOT_TOKEN, said anywhere but your own machine. */
export const ROOT = process.env.ROOT_TOKEN?.trim() || (dev ? "foo" : "");
/** What links are sealed with in the store, if it is said: LINK_KEY. Unsaid, they are kept as they are. */
export const SECRET = process.env.LINK_KEY ?? "";

/** A store, opened as catboat keeps one: by one server at a time (`<file>.pid`), a row may not point at one that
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
  /** MCP endpoint instructions (`true` for default instructions, a string, or `{ instructions, named }`; or a function
   * that gives them, told whether the app has compute, as `assemblies.told`). Adds `/mcp/:token` to `s.routes`. */
  mcp?: boolean | Instructions | ((compute: boolean) => Instructions);
  /** Each member's cells, values and formulas over other cells, as the `cells` and `credentials` docs, and their
   * sources run by the server (`catboat/compute`): `true`, or the clock and the net they run on. */
  compute?: boolean | ComputeOptions;
  /** Optional lookup exposing a member's active Preview copy to their agent over MCP (`trial`). */
  preview?: Preview;
  /** Allow guest `?link=` pages, sockets, and files (defaults to `GUEST_LINKS`). */
  guestLinks?: boolean;
  /** Allow serving files held by `who = 'anyone'` docs without auth (defaults to `PUBLIC_FILES`). */
  publicFiles?: boolean;
  /** Overall and idle session lifetime limits passed to `sessions()` when `signIn` is enabled. */
  session?: SessionOptions;
};

/** The members around the app's SQL, and catboat on them, encrypting links with the same secret. `remake` makes
 * its docs and rules again, on the store or a copy (`catboat/assemblies` takes it). `signIn` is how someone signs
 * in with a browser in place of a link, as AUTH says unless it is given: its routes are in `s.routes`, and the
 * sessions it starts are kept in the store (`catboat/sign-in`). Optional `trail`, `files`, and `mcp` are wired in one
 * place (`s.routes` includes `/file/:name` and `/mcp/:token`, and `trail` records every write automatically; todo 267). */
function wire(
  s: Catboat,
  audited: ReturnType<typeof makeTrail> | undefined,
  undone: ReturnType<typeof makeUndo> | undefined,
  files: AppOptions["files"],
  mcp: AppOptions["mcp"],
  preview: Preview | undefined,
  compute: ComputeOptions | undefined,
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
    const words = mcp === true ? "" : typeof mcp === "function" ? mcp(!!compute) : mcp;
    Object.assign(s.routes, {
      "/mcp/:token": makeMcp(s, words, fileStore ? paths(s) : undefined, fileStore, preview),
    });
  }
}

export function app(
  db: Database,
  sql: SQL,
  {
    root = ROOT,
    secret = SECRET,
    owner,
    signIn = chosen(),
    trail,
    undo,
    files,
    mcp,
    compute: asked,
    preview,
    guestLinks,
    publicFiles,
    session,
  }: AppOptions = {},
) {
  refuseLinkModeOnAccountStore(db, !!signIn);
  const { sql: own, compute } = besides(db, sql, asked);
  const audited = trail ? makeTrail(db, own, trail === true ? {} : trail) : undefined;
  const undone = undo ? makeUndo(db, audited ? audited.sql : own, undo === true ? {} : undo) : undefined;
  const remake = members(db, undone ? undone.sql : audited ? audited.sql : own, { root, secret, owner });
  const store = sqliteDocStore(db, { secret });
  const s = catboat(store, secret, signIn && sessions(store, signIn, session), undefined, { guestLinks, publicFiles });
  wire(s, audited, undone, files, mcp, preview, compute);
  return { s, remake, compute: !!compute, ...(audited && { trail: audited }), ...(undone && { undo: undone }) };
}

export type SnapshotAppOptions = AppOptions & {
  /** Snapshot store options (`storeKey`, `leaseKey`, `leaseTtlMs`, `onFence`, etc.). */
  snapshot?: SnapshotOptions;
  /** Optional `forward()` / table creation step run inside the startup commit before readiness flips on. */
  prepare?: (db: Database) => void;
  /** Register `SIGTERM`/`SIGINT` handlers to drain, close sockets (`1001`), and release the lease (default: `true`). */
  signals?: boolean;
};

/** Start an app backed by a fenced remote snapshot store (`catboat/snapshot`, todo 297): completes `prepare()`,
 * `fileTables()`, `trail()`, and `members()` in one durable commit before readiness flips on, serves `503` and closes
 * sockets with `1001` on `onFence`, and drains + closes sockets before `release()` on `stop()` / `SIGTERM`. */
export async function snapshotApp(
  objects: ObjectStore,
  sql: SQL,
  {
    root = ROOT,
    secret = SECRET,
    owner,
    signIn = chosen(),
    trail,
    undo,
    files,
    mcp,
    compute: asked,
    preview,
    guestLinks,
    publicFiles,
    session,
    snapshot: snapshotOpts,
    prepare,
    signals = true,
  }: SnapshotAppOptions = {},
) {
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
  let audited: ReturnType<typeof makeTrail> | undefined;
  let undone: ReturnType<typeof makeUndo> | undefined;
  let compute: ComputeOptions | undefined;
  let remake!: ReturnType<typeof members>;
  try {
    await store.mutate((db) => {
      refuseLinkModeOnAccountStore(db, !!signIn);
      prepare?.(db);
      if (files) fileTables(db);
      const beside = besides(db, sql, asked);
      const own = beside.sql;
      compute = beside.compute;
      audited = trail ? makeTrail(db, own, trail === true ? {} : trail) : undefined;
      undone = undo ? makeUndo(db, audited ? audited.sql : own, undo === true ? {} : undo) : undefined;
      remake = members(db, undone ? undone.sql : audited ? audited.sql : own, { root, secret, owner });
      if (db.query(`select 1 from sqlite_master where type = 'table' and name = 'catboat_present'`).get())
        db.run(`delete from catboat_present`);
      if (signIn) {
        const { maxAgeMs, idleMs } = sessionLimits(session);
        markAccountsIn(db, Date.now(), maxAgeMs, idleMs);
      }
      return undefined as never;
    });
    const s = catboat(store, secret, signIn && sessions(store, signIn, session), undefined, {
      guestLinks,
      publicFiles,
      unavailable: () => !ready || draining,
    });
    holder.server = s;
    ready = true;
    wire(s, audited, undone, files, mcp, preview, compute);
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
    compute: !!compute,
    store,
    snapshot: snap,
    remake,
    stop,
    ...(audited && { trail: audited }),
    ...(undone && { undo: undone }),
  };
}

/** Two servers on one store would each step it forward and sweep its files, and a write through one would never
 * reach the pages open on the other: so the store says which process has it, on which machine (`<file>.pid`), and
 * a second is refused while that one lives. One that has gone, or is another machine's (a container before this
 * one), is taken over. */
function held(file: string) {
  const at = `${file}.pid`;
  const [pid, host] = existsSync(at) ? readFileSync(at, "utf8").trim().split(" ") : [];
  if (host === hostname() && Number(pid) !== process.pid && alive(Number(pid)))
    throw new Error(`${file} is open in another server already (process ${pid}): stop it, or take away ${at}`);
  const mine = `${process.pid} ${hostname()}\n`;
  writeFileSync(at, mine);
  holding.set(at, mine);
  // a process that ends takes its own away, so none is left for a process given its number later (review 024), and
  // one told to stop does too: each listened for once, however many stores it holds
  if (!process.listeners("exit").includes(letGo)) process.on("exit", letGo);
  for (const signal of SIGNALS) if (!process.listeners(signal).includes(stopped)) process.on(signal, stopped);
}

/** Each store's `.pid` this process holds, and what it wrote there. */
const holding = new Map<string, string>();
/** What stops a process: SIGTERM (a deploy, `bun --watch`) and SIGINT (ctrl-c). */
const SIGNALS = ["SIGTERM", "SIGINT"] as const;
/** Each `.pid` this process holds taken away, where it is still its own: one another process has written since is
 * left. */
function letGo() {
  for (const [at, mine] of holding) if (existsSync(at) && readFileSync(at, "utf8") === mine) rmSync(at);
  holding.clear();
}
/** A process told to stop is ended by Bun without exiting, and nothing it would do as it exits is done: so it lets
 * its stores go as it is told (todo 246). What follows is the app's, if it listens too: it may have its own to finish,
 * and exits when it has. If it doesn't, the signal is given again, unheard, and ends the process as it would have: as
 * one a signal ends, not one that exited well (review 050, finding 6). */
function stopped(signal: NodeJS.Signals) {
  letGo();
  if (process.listenerCount(signal) > 1) return;
  for (const s of SIGNALS) process.off(s, stopped);
  process.kill(process.pid, signal);
}

/** Whether a process lives: asked by a signal that does nothing (0). Not ours to signal is alive too. */
function alive(pid: number) {
  if (!(pid > 0)) return false;
  try {
    return process.kill(pid, 0);
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
}
