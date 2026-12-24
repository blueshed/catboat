import type { Database } from "bun:sqlite";

import type { BunRequest, Server } from "bun";
import type { Catboat } from "catboat";
import { app, type AppOptions, database, dev, snapshotApp } from "catboat/app";
import { assemblies, preflightRetainedUpgrade } from "catboat/assemblies";
import { fileTables, folder, type Store } from "catboat/files";
import { forward } from "catboat/forward";
import type { SignIn } from "catboat/sign-in";
import type { ObjectStore, SnapshotOptions } from "catboat/snapshot";

import page from "./index.html";

// The blank page's own SQL: who's in, and the assemblies, and nothing more. What else is said, and what a write
// means, is written into it by them. And this app's rule for them: the first member approves.
const sql = `create view approvers (member) as select 1;`;

export type BlankOptions = {
  port?: number;
  root?: string;
  secret?: string;
  store?: Store;
  writer?: string;
  trail?: boolean;
  undo?: boolean;
  max?: number;
  signIn?: SignIn;
  /** What compute runs its sources on: the platform clock and net, or a test's own (`src/compute.ts`); or `false`, none.
   * Unless said, compute is on, but for an app with a doc of its own that compute says too, which starts without it. */
  compute?: AppOptions["compute"];
};

export type BlankSnapshotOptions = BlankOptions & {
  /** Snapshot store options (`storeKey`, `leaseKey`, `revision`, `onFence`, etc.). */
  snapshot?: SnapshotOptions;
  /** Register `SIGTERM`/`SIGINT` handlers to drain and release the snapshot lease (default: `true`). */
  signals?: boolean;
};

/** Default data directory: beside this module from source, or `process.cwd()` inside a compiled binary (`/$bunfs`). */
export const defaultDir = (dir = import.meta.dir) => (dir.startsWith("/$bunfs") ? process.cwd() : dir);

/** Default file store: S3/R2 when `S3_BUCKET` is set (Bun reads `S3_*`), else a local folder. */
export const defaultStore = (env: Record<string, string | undefined> = process.env, dir = defaultDir()): Store =>
  env.S3_BUCKET?.trim() ? Bun.s3 : folder(env.FILES ?? `${dir}/files`);

/** Ensure member 1 has a Writer agent link (using `WRITER_TOKEN` when set, else creating one once) and return its path. */
function seedWriter(db: Database, token?: string): string {
  // Said, it is the writer's link as the first member's own is: one said before goes, and an end given it is
  // taken away, so it opens at every start (review 024)
  if (token) {
    db.run(`delete from catboat_link where member = 1 and label = 'Writer' and decrypt(token) is not ?`, [token]);
    if (!db.query(`select 1 from catboat_link where decrypt(token) = ?`).get(token))
      db.run(`insert into catboat_link (token, member, label) values (encrypt(?), 1, 'Writer')`, [token]);
    db.run(`update catboat_link set until = null where decrypt(token) = ?`, [token]);
    return `/mcp/${token}`;
  }
  const existing = db
    .query<{ token: string }, []>(
      `select decrypt(token) token from catboat_link where member = 1 and label is not null
       and (until is null or until > strftime('%Y-%m-%dT%H:%M:%SZ')) order by id limit 1`,
    )
    .get()?.token;
  if (existing) return `/mcp/${existing}`;
  const made = db
    .query<{ token: string }, []>(
      `insert into catboat_link (token, member, label) values (encrypt(lower(hex(randomblob(16)))), 1, 'Writer')
       returning decrypt(token) token`,
    )
    .get()!.token;
  return `/mcp/${made}`;
}

function serveBlank(
  s: Catboat,
  tries: ReturnType<ReturnType<typeof assemblies>["serve"]>,
  port: number,
  compute: boolean,
) {
  const without = compute ? "" : "[data-compute]";
  // a page of its own, by its path (`<customer-page>` at `/customer`): guest, its link in the address, or the
  // cookie with none. Its name is an element's: another (`/favicon.ico`) is no page (review 019)
  const pages = s.page("/:page", page, { fresh: dev, guest: true, without });
  type Serve = (req: BunRequest<"/:page">, at: Server<unknown>) => Response | Promise<Response>;
  const named = pages["/:page"] as Serve;
  const only: Serve = (req, at) =>
    /^[a-z][a-z0-9-]*$/.test(req.params.page)
      ? named(req, at)
      : new Response("There is no such page.", { status: 404 });
  return Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev, without }),
      ...pages,
      "/:page": only,
      ...s.routes,
      ...tries,
    },
    websocket: s.websocket,
  });
}

/** The blank page: a page with nothing on it, and a store with nothing but who's in. What the page is, what is
 * kept and what a write means, are written. `max` is the most bytes one file may be, as `files` has it unless said; a
 * `signIn` is how someone signs in with a browser in place of a link, as `catboat/app` has it unless said. */
export function blank(file = process.env.BLANK ?? `${defaultDir()}/blank.sqlite`, options?: BlankOptions) {
  const {
    port = Number(process.env.PORT ?? 3433),
    root,
    secret,
    store = defaultStore(),
    writer: token = process.env.WRITER_TOKEN,
    trail = process.env.TRAIL === "1",
    undo = true,
    max,
    signIn,
    compute: asked = { yields: true },
  } = options ?? {};
  const db = database(file);
  preflightRetainedUpgrade(db);
  fileTables(db);
  const a = assemblies(db, sql);
  // a store from before blank borrowed nothing had lists' SQL beneath it, and was brought forward with it as an
  // assembly of its own: run on every store there was, live's since 9 Dec, its code is gone, and its name kept so it
  // isn't run again
  forward(db)("lists' SQL is a change of its own", () => {});
  const { s, remake, compute } = app(db, a.sql, {
    root,
    secret,
    signIn,
    trail: trail ? { keep: { rows: 1000, days: 90 } } : false,
    undo,
    files: { store, max },
    mcp: assemblies.told,
    compute: asked,
    preview: a.preview,
  });
  const tries = a.serve(s, remake);
  const writer = seedWriter(db, token);
  const server = serveBlank(s, tries, port, compute);
  return { db, server, s, writer };
}

/** The blank page backed by a fenced remote snapshot store (e.g. Cloud Run + GCS via `gcsObjectStore` / `gcsFileStore`,
 * todo 321), preserving the exact same page, door, assemblies, and undo behaviour without a local volume. */
export async function blankSnapshot(objects: ObjectStore, options?: BlankSnapshotOptions) {
  const {
    port = Number(process.env.PORT ?? 3433),
    root,
    secret,
    store = defaultStore(),
    writer: token = process.env.WRITER_TOKEN,
    trail = process.env.TRAIL === "1",
    undo = true,
    max,
    signIn,
    compute: asked = { yields: true },
    snapshot,
    signals,
  } = options ?? {};
  let a: ReturnType<typeof assemblies> | undefined;
  const composed = (db: Database) => (a ??= assemblies(db, sql)).sql(db);
  const started = await snapshotApp(objects, composed, {
    root,
    secret,
    signIn,
    trail: trail ? { keep: { rows: 1000, days: 90 } } : false,
    undo,
    files: { store, max },
    mcp: assemblies.told,
    compute: asked,
    preview: (agent, id) => a?.preview(agent, id),
    snapshot,
    signals,
    prepare: (db) => {
      preflightRetainedUpgrade(db);
      fileTables(db);
      forward(db)("lists' SQL is a change of its own", () => {});
    },
  });
  const tries = a!.serve(started.s, started.remake);
  const writer = await started.store.mutate((db) => seedWriter(db, token));
  const server = serveBlank(started.s, tries, port, started.compute);
  started.s.onStop(() => server.stop());
  return {
    server,
    s: started.s,
    store: started.store,
    snapshot: started.snapshot,
    writer,
    stop: started.stop,
  };
}
