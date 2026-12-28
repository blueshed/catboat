import type { BunRequest, Server } from "bun";
import type { Catboat } from "catboat";
import { app, type AppOptions, chosen, database, dev, snapshotApp } from "catboat/app";
import { assemblies } from "catboat/assemblies";
import { folder, type Store } from "catboat/files";
import { briefing } from "catboat/mcp";
import type { SignIn } from "catboat/sign-in";
import type { ObjectStore, SnapshotOptions } from "catboat/snapshot";

import { withExamples } from "../assemblies/catalog.ts";
import page from "./index.html";

// The blank page's own migration: who's in, and the assemblies, and nothing more. What else is said, and what a write
// means, is written into it by them. And this app's rule for them: the first member approves (unless a later assembly
// replaces `approvers`).
export const migrations = { blank: `create view if not exists approvers (member) as select 1;` };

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
  /** Each member's cells and sources (`src/features/compute/compute.ts`), on unless this is `false`; or the clock and net they run on. */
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

/** What Blank is started with where its options don't say: its port, its writer's token, and what its app is given. */
export function settled({
  port = Number(process.env.PORT ?? 3433),
  root,
  secret,
  store = defaultStore(),
  writer = process.env.WRITER_TOKEN,
  trail = process.env.TRAIL === "1",
  undo = true,
  max,
  signIn = chosen(),
  compute = true,
}: BlankOptions) {
  const kept = trail ? { keep: { rows: 1000, days: 90 } } : (false as const);
  const agent = { name: "Writer", token: writer };
  const given = {
    root,
    secret,
    signIn,
    trail: kept,
    undo,
    files: { store, max },
    mcp: (hasCompute: boolean) =>
      withExamples(briefing(assemblies.told, hasCompute), { compute: hasCompute, postgres: false }),
    compute,
    assemblies: true,
    agent,
  };
  return { port, given };
}

/** Serve it: its page, and the pages that assemblies add. */
export function serveBlank(s: Catboat, port: number, compute: boolean) {
  const without = compute ? "" : "[data-compute]";
  // a page of its own, by its path (`<customer-page>` at `/customer`): guest, its link in the address, or the
  // cookie with none. Its name is an element's: another (`/favicon.ico`) is no page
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
    },
    websocket: s.websocket,
  });
}

/** The blank page: a page with nothing on it, and a store with nothing but who's in. What the page is, what is
 * kept and what a write means, are written. `max` is the most bytes one file may be, as `files` has it unless said; a
 * `signIn` is how someone signs in with a browser in place of a link, as `catboat/app` has it unless said. */
export function blank(file = process.env.BLANK ?? `${defaultDir()}/blank.sqlite`, options: BlankOptions = {}) {
  const { port, given } = settled(options);
  const db = database(file);
  const { s, compute, door } = app(db, migrations, given);
  const server = serveBlank(s, port, compute);
  return { db, server, s, writer: door! };
}

/** The blank page backed by a fenced remote snapshot store (e.g. Cloud Run + GCS via `gcsObjectStore` / `gcsFileStore`):
 * the same page, door, assemblies and undo, without a local volume. */
export async function blankSnapshot(objects: ObjectStore, options: BlankSnapshotOptions = {}) {
  const { port, given } = settled(options);
  const { snapshot, signals } = options;
  const { s, compute, door, ...its } = await snapshotApp(objects, migrations, { ...given, snapshot, signals });
  const server = serveBlank(s, port, compute);
  s.onStop(() => server.stop());
  return { server, s, writer: door!, store: its.store, snapshot: its.snapshot, stop: its.stop };
}
