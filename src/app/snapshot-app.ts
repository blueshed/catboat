// Starts an app whose store is a snapshot in a bucket (`catboat/snapshot`): SQLite in memory, saved whole at each commit. One
// server has it at a time, by a lease, and can lose that lease. So the app answers `503` until it has started, once it has
// lost the lease, and as it stops.
import type { Database } from "bun:sqlite";

import { fileTables } from "../features/files/files.ts";
import { catboat } from "../features/people/catboat.ts";
import { hostName } from "../features/people/links/links.ts";
import { signedInBy } from "../features/people/sign-in/sign-in.ts";
import { type Catboat } from "../runtime/loop.ts";
import { snapshotDocStore } from "../store/snapshot/doc-store.ts";
import { type ObjectStore, openSnapshotStore, type SnapshotOptions } from "../store/snapshot/snapshot.ts";
import { has } from "../store/sqlite/migrations.ts";
import { type Migrations, type SQL } from "../store/store.ts";
import { type AppOptions, checkStart, type Parts, partsGiven, prepareParts, serveParts } from "./parts.ts";
import { chosen, SECRET } from "./settings.ts";

export type SnapshotAppOptions = AppOptions & {
  /** Snapshot store options (`storeKey`, `leaseKey`, `leaseTtlMs`, `onFence`, etc.). */
  snapshot?: SnapshotOptions;
  /** Optional `migrations()` / table creation step run inside the startup commit before readiness flips on. */
  prepare?: (db: Database) => void;
  /** Register `SIGTERM`/`SIGINT` handlers to drain, close sockets (`1001`), and release the lease (default: `true`). */
  signals?: boolean;
};

/** Start an app on a store in a bucket. Everything that the start makes in the store is saved in one commit. `stop` closes the
 * pages, waits for what they wrote to be saved, and gives up the lease. */
export async function snapshotApp(objects: ObjectStore, sql: SQL | Migrations, options: SnapshotAppOptions = {}) {
  const { secret = SECRET, signIn = chosen(), session, guestLinks, publicFiles, prepare, signals = true } = options;
  const settled = { ...options, secret, signIn };
  hostName(); // one that can't be stops the start here, before the bucket is touched
  let isReady = false;
  let server: Catboat | undefined;

  const snapshot = await openSnapshotStore(objects, {
    revision: process.env.K_REVISION,
    ...options.snapshot,
    configure: (db) => {
      db.run(`pragma foreign_keys = on; pragma legacy_alter_table = off`);
      options.snapshot?.configure?.(db);
    },
    onFence: (reason) => {
      isReady = false;
      server?.closeAll(1001, "Store lease lost: reconnect.");
      options.snapshot?.onFence?.(reason);
    },
  });
  const store = snapshotDocStore(snapshot, { secret });

  async function start() {
    const provider = signIn && signedInBy(store, signIn, session);
    let parts!: Parts;
    await store.mutate((db) => {
      checkStart(db, settled);
      prepare?.(db);
      // before the app's migrations, which may put a trigger on one
      if (options.files) fileTables(db);
      parts = prepareParts(db, sql, settled);
      // who was here when the last server was lost
      if (has(db, "catboat_present")) db.run(`delete from catboat_present`);
    });
    const s = catboat(store, secret, provider, undefined, { guestLinks, publicFiles, unavailable: () => !isReady });
    server = s;
    isReady = true;
    serveParts(s, parts);
    return { s, parts };
  }

  let started: Awaited<ReturnType<typeof start>>;
  try {
    started = await start();
  } catch (e) {
    isReady = false;
    await Promise.allSettled([server?.drain()]); // whatever else fails, the lease is given up
    await snapshot.release();
    throw e;
  }
  const { s, parts } = started;

  let stopping: Promise<void> | undefined;
  const stop = () => (stopping ??= stopOnce());
  async function stopOnce() {
    stopHearing();
    isReady = false;
    s.closeAll(1001, "Server shutting down: reconnect.");
    await s.drain().finally(() => snapshot.release());
  }
  const stopHearing = signals ? onStopSignal(stop) : () => {};

  return { s, store, snapshot, stop, ...partsGiven(parts) };
}

/** Do `stop` when the process is told to end, by a deploy (SIGTERM) or by ctrl-c (SIGINT), and then let it end, unless the app
 * hears that signal itself. Answers how to stop hearing them. */
function onStopSignal(stop: () => Promise<void>) {
  const signals = ["SIGTERM", "SIGINT"] as const;
  const onSignal = (signal: NodeJS.Signals) => {
    void stop().finally(() => {
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    });
  };
  for (const signal of signals) process.on(signal, onSignal);
  return () => {
    for (const signal of signals) process.off(signal, onSignal);
  };
}
