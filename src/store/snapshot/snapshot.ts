// A SQLite database kept as one object in a bucket, for an app whose server has no disk of its own (Cloud Run). It is loaded into
// memory as the server starts, and uploaded whole at each commit.
//
// Two rules keep it safe:
//
// - One process at a time has the store, by a lease (`lease.ts`). Each upload names the generation of the object it replaces, so
//   one that arrives late, from a process that had the store before, is refused. A process that loses the lease is fenced: it
//   reads and writes no more.
// - Nothing is read from a commit until it is kept. A change is made on a copy, the copy is uploaded, and then the copy takes the
//   place of the database. If an upload's answer is lost, the store finds out whether it was kept before it says anything.
import { Database } from "bun:sqlite";

import { FencedError } from "../write.ts";
export { FencedError, isStoreGone } from "../write.ts";
import { takeLease } from "./lease.ts";
import { ConflictError, type ObjectStore, RejectedError } from "./objects.ts";

export type { GcsCredentials, GcsOptions } from "./google/google.ts";
export { gcsFileStore } from "./google/google-files.ts";
export { gcsObjectStore } from "./google/google-objects.ts";
export { ConflictError, type ObjectMeta, type ObjectStore, RejectedError } from "./objects.ts";

/** A commit wasn't kept, and can't be any more. The store is as it was before it. */
export class AbortedError extends Error {
  constructor(message = "snapshot commit aborted before acceptance") {
    super(message);
    this.name = "AbortedError";
  }
}

export type SnapshotOptions = {
  /** The name of the database's object (default: `"store.sqlite"`). */
  storeKey?: string;
  /** The name of the lease's object (default: `"store.lease"`). */
  leaseKey?: string;
  /** A name for this process that no other has (default: a random one). */
  owner?: string;
  /** How long a lease lasts, in ms (default: 30_000). */
  leaseTtlMs?: number;
  /** How often it is renewed, in ms (default: a third of `leaseTtlMs`). */
  renewEveryMs?: number;
  /** How much of the lease must be left to write under it, in ms. With less, the store is fenced (default: 5_000, or a third of
   * `leaseTtlMs` if that is less). */
  leaseMarginMs?: number;
  /** How many more times to try an upload whose answer was lost (default: 2). */
  maxRetries?: number;
  /** How long to wait before the first of those, in ms. It doubles each time (default: 100). */
  retryDelayMs?: number;
  /** Called once, if the store is lost. The app should then close its websockets and say that it isn't ready. */
  onFence?: (reason: Error) => void;
  /** Another clock, for a test. */
  now?: () => number;
  /** Another wait, for a test. */
  sleep?: (ms: number) => Promise<void>;
  /** Sets up each database as it is opened (`pragma foreign_keys = on`). */
  configure?: (db: Database) => void;
  /** Which version of the app this is (Cloud Run's `K_REVISION`). If another version has the lease as this one starts, this one
   * asks for it and waits. If the same version has it, this one is refused. */
  revision?: string;
  /** How long to wait for it, in ms (default: `leaseTtlMs + 5_000`). */
  handoffTimeoutMs?: number;
  /** How often to look meanwhile, in ms (default: 250). */
  handoffPollMs?: number;
};

/** Open a database from its bytes, or an empty one. */
function openDatabase(bytes: Uint8Array | undefined, configure?: (db: Database) => void): Database {
  const db = bytes ? Database.deserialize(bytes) : new Database(":memory:");
  try {
    configure?.(db);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

export type SnapshotStore = {
  /** The database as it was last committed. Each commit puts another in its place and closes this one, so ask for it each time.
   * Throws `FencedError` once the store is lost. */
  readonly db: Database;
  /** Whether the store is no longer this process's. */
  readonly fenced: boolean;
  /** Make a change, all of it or none. It is made on a copy, and is done once the copy is uploaded and is `db`. Commits are made one
   * at a time, in order. `onKept` is called as it is done, before anything can read `db`, and only where the change
   * altered something. The change is kept already, so if `onKept` throws, this is rejected for a change that isn't undone. */
  commit<T>(mutate: (db: Database) => T, onKept?: () => void): Promise<T>;
  /** Finish the commits that are waiting, take no more, and give the lease back. */
  release(): Promise<void>;
};

/** Take the lease and load the database. */
export async function openSnapshotStore(objects: ObjectStore, opts: SnapshotOptions = {}): Promise<SnapshotStore> {
  const {
    storeKey = "store.sqlite",
    leaseKey = "store.lease",
    owner = crypto.randomUUID(),
    leaseTtlMs = 30_000,
    renewEveryMs = Math.max(50, Math.floor(leaseTtlMs / 3)),
    leaseMarginMs = Math.min(5_000, Math.floor(leaseTtlMs / 3)),
    maxRetries = 2,
    retryDelayMs = 100,
    now = Date.now,
    sleep = Bun.sleep,
    configure,
    revision,
    handoffTimeoutMs = leaseTtlMs + 5_000,
    handoffPollMs = 250,
  } = opts;

  let storeGeneration = "0";
  let closing = false;
  /** The last commit asked for. The next one, and `release`, wait for it. */
  let lastCommit: Promise<unknown> = Promise.resolve();

  const putStore = async (bytes: Uint8Array, opId: string) => {
    const put = { ifGenerationMatch: storeGeneration, contentType: "application/x-sqlite3", opId };
    storeGeneration = (await objects.put(storeKey, bytes, put)).generation;
  };

  /** Load the database, and upload it again as it was. That makes a new generation of it, so an upload from the process before this
   * one, if it is still on its way, is refused. */
  const load = async () => {
    const kept = await objects.get(storeKey);
    // these two bytes say that a database is in WAL mode, which SQLite won't open in memory
    kept?.bytes.fill(1, 18, 20);
    storeGeneration = kept?.generation ?? "0";
    const db = openDatabase(kept?.bytes, configure);
    try {
      await putStore(kept?.bytes ?? db.serialize(), `acquire-${owner}-${crypto.randomUUID()}`);
      return db;
    } catch (e) {
      db.close();
      throw e instanceof ConflictError ? new FencedError("snapshot modified during takeover") : e;
    }
  };

  const lease = await takeLease(
    objects,
    {
      leaseKey,
      owner,
      leaseTtlMs,
      renewEveryMs,
      leaseMarginMs,
      revision,
      handoffTimeoutMs,
      handoffPollMs,
      onFence: opts.onFence,
      now,
      sleep,
    },
    () => lastCommit,
  );
  let active = await load().catch(async (e) => {
    await lease.giveBack();
    throw e;
  });
  lease.startRenewing();

  /** Look whether an upload whose answer was lost is the object that is there now. If it isn't, another process has the store. */
  const checkLanded = async (opId: string) => {
    const head = await objects.head(storeKey).catch((e: Error) => {
      throw lease.fence(`snapshot outcome unknown: ${e.message}`);
    });
    if (head?.opId !== opId) throw lease.fence("snapshot updated by another writer");
    storeGeneration = head.generation;
  };

  /** Upload the database as it is `after` a commit, in place of what it was `before`. */
  const upload = async (before: Uint8Array, after: Uint8Array) => {
    const opId = `${owner}-${crypto.randomUUID()}`;
    for (let retries = 0; retries <= maxRetries; retries++) {
      if (retries) await sleep(retryDelayMs * 2 ** (retries - 1));
      if (!lease.hasMargin()) break;
      try {
        return await putStore(after, opId);
      } catch (e) {
        if (e instanceof ConflictError) return checkLanded(opId);
        if (e instanceof RejectedError) {
          if (!retries) throw e;
          break; // this one was refused, but one tried before it may still arrive
        }
      }
    }
    if (!lease.hasMargin()) throw lease.fence("lease margin exhausted while snapshot outcome was unknown");
    // Give up: upload what was there before. That makes a new generation, so whichever try is still on its way is refused
    try {
      await putStore(before, `abort-${opId}`);
    } catch (e) {
      if (e instanceof ConflictError) return checkLanded(opId);
      throw lease.fence(`snapshot outcome unknown: ${(e as Error).message}`);
    }
    throw new AbortedError();
  };

  const commitNow = async <T>(mutate: (db: Database) => T, onKept?: () => void): Promise<T> => {
    if (!lease.hasMargin()) throw lease.fence("insufficient lease margin to start commit");
    const before = active.serialize();
    let copy = openDatabase(before, configure);
    try {
      const result = mutate(copy);
      if (typeof (result as { then?: unknown } | null | undefined)?.then === "function")
        throw new Error("snapshot commit mutate() must be synchronous");
      if (copy.inTransaction) throw new Error("snapshot commit mutate() left an open transaction");
      const after = copy.serialize();
      if (!before.equals(after)) {
        await upload(before, after);
        [active, copy] = [copy, active]; // the old one is closed below
        onKept?.();
      }
      return result;
    } finally {
      copy.close();
    }
  };

  return {
    get db() {
      if (lease.fenced) throw new FencedError();
      return active;
    },
    get fenced() {
      return lease.fenced;
    },
    commit<T>(mutate: (db: Database) => T, onKept?: () => void): Promise<T> {
      if (closing || lease.fenced) return Promise.reject(new FencedError());
      const next = lastCommit.then(() => commitNow(mutate, onKept));
      lastCommit = next.catch(() => {});
      return next;
    },
    async release() {
      if (closing) return;
      closing = true;
      await lease.release();
      active.close();
    },
  };
}
