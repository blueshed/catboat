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

import { catboat } from "./catboat.ts";
import { files as makeFiles, type FilesOptions, paths, type Store } from "./files.ts";
import { type Instructions, mcp as makeMcp, type Preview } from "./mcp.ts";
import { members, type Options, type SQL } from "./members.ts";
import { sessions, type SignIn } from "./sign-in.ts";
import { trail as makeTrail, type TrailOptions } from "./trail.ts";

/** On your own machine (NODE_ENV isn't `production`): a page is read again at each ask, and the first member's link
 * is `foo` unless ROOT_TOKEN says. */
export const dev = process.env.NODE_ENV !== "production";
/** The first member's link: ROOT_TOKEN, said anywhere but your own machine. */
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");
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
  /** File storage: a `Store` (`folder(...)` or `Bun.s3`), or `{ store, max, guest, unheld, after }`. Routes are merged
   * into `s.routes`, and `file_path` is added to `/mcp/:token` when `mcp` is enabled. */
  files?: Store | ({ store: Store } & FilesOptions);
  /** MCP endpoint instructions (`true` for default instructions, a string, or `{ instructions, named }`). Adds
   * `/mcp/:token` to `s.routes`. */
  mcp?: boolean | Instructions;
  /** Optional lookup exposing a member's active Preview copy to their agent over MCP (`trial`). */
  preview?: Preview;
};

/** The members around the app's SQL, and catboat on them, encrypting links with the same secret. `remake` makes
 * its docs and rules again, on the store or a copy (`catboat/assemblies` takes it). `signIn` is how someone signs
 * in with a browser in place of a link, as AUTH says unless it is given: its routes are in `s.routes`, and the
 * sessions it starts are kept in the store (`catboat/sign-in`). Optional `trail`, `files`, and `mcp` are wired in one
 * place (`s.routes` includes `/file/:name` and `/mcp/:token`, and `trail` records every write automatically; todo 267). */
export function app(
  db: Database,
  sql: SQL,
  { root = ROOT, secret = SECRET, owner, signIn = chosen(), trail, files, mcp, preview }: AppOptions = {},
) {
  const audited = trail ? makeTrail(db, sql, trail === true ? {} : trail) : undefined;
  const remake = members(db, audited ? audited.sql : sql, { root, secret, owner });
  const s = catboat(db, secret, signIn && sessions(db, signIn));
  audited?.serve(s);
  let fileStore: Store | undefined;
  if (files) {
    const { store, ...opts } = "file" in files ? { store: files } : files;
    fileStore = store;
    Object.assign(s.routes, makeFiles(s, store, opts));
  }
  if (mcp) {
    const words = mcp === true ? "" : mcp;
    Object.assign(s.routes, { "/mcp/:token": makeMcp(s, words, fileStore ? paths(s) : undefined, fileStore, preview) });
  }
  return { s, remake, ...(audited && { trail: audited }) };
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
