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
import { members, type Options, type SQL } from "./members.ts";
import { sessions, type SignIn } from "./sign-in.ts";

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
    made = require(Bun.resolveSync(name, process.cwd())).default;
  } catch (e) {
    throw new Error(`AUTH=${name} can't be loaded: ${(e as Error).message}`);
  }
  const signIn = typeof made === "function" ? made(settings) : undefined;
  if (typeof signIn?.routes !== "function")
    throw new Error(
      `AUTH=${name} makes no sign-in: its default export is a function of the settings that gives one at once`,
    );
  return signIn;
}

/** The members around the app's SQL, and catboat on them, sealing links with the same secret. `remake` makes
 * its docs and rules again, on the store or a copy (`catboat/assemblies` takes it). A `signIn` is how someone signs
 * in with a browser in place of a link, as AUTH says unless it is given: its routes are in `s.routes`, and the
 * sessions it starts are kept in the store (`catboat/sign-in`). */
export function app(
  db: Database,
  sql: SQL,
  { root = ROOT, secret = SECRET, said, signIn = chosen() }: Partial<Options> & { signIn?: SignIn } = {},
) {
  const remake = members(db, sql, { root, secret, said });
  return { s: catboat(db, secret, signIn && sessions(db, signIn)), remake };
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
  // a process that ends takes its own away, so none is left for a process given its number later (review 024)
  process.once("exit", () => existsSync(at) && readFileSync(at, "utf8") === mine && rmSync(at));
  // and one ended by a signal does too: it exits, as it would have
  if (!signalled) for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, ended);
  signalled = true;
}

/** Whether the process has been told to exit when it is told to stop (`ended`): once, however many stores it holds. */
let signalled = false;
/** A process told to stop (SIGTERM: a deploy, `bun --watch`; SIGINT: ctrl-c) is ended by Bun without exiting, and
 * nothing it would do as it exits is done: so it exits, and takes away the `.pid` of each store it holds (todo 246). */
const ended = () => process.exit(0);

/** Whether a process lives: asked by a signal that does nothing (0). Not ours to signal is alive too. */
function alive(pid: number) {
  if (!(pid > 0)) return false;
  try {
    return process.kill(pid, 0);
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
}
