// A store kept as one object in a bucket (Google Cloud Storage), for an app with no disk of its own (Cloud Run): SQLite
// in memory, loaded as it starts and put back whole at each commit.
//
// Two things keep it safe:
// - One process at a time has it (`snapshot/lease.ts`). Every write to the store names the generation it replaces, so a late
//   one of a process before this can't land. A process that loses the lease is fenced: it serves and writes no more.
// - A commit is seen only once it is kept. A write is made on a copy, the copy is uploaded, and only then read from. An
//   upload whose outcome isn't known is never said to have failed, unless one of what was before has taken its place.
//
// So read `store.db` afresh each time: a commit puts another in its place and closes the last.
import { Database } from "bun:sqlite";

import { FencedError } from "./snapshot/fenced.ts";
import { takeLease } from "./snapshot/lease.ts";
import { ConflictError, type ObjectStore, RejectedError } from "./snapshot/objects.ts";

export { FencedError, isStoreGone } from "./snapshot/fenced.ts";
export type { GcsCredentials, GcsOptions } from "./snapshot/google.ts";
export { gcsFileStore } from "./snapshot/google-files.ts";
export { gcsObjectStore } from "./snapshot/google-objects.ts";
export { ConflictError, type ObjectMeta, type ObjectStore, RejectedError } from "./snapshot/objects.ts";

/** A commit that was not kept, and can't be any more: what was before it stands. */
export class AbortedError extends Error {
  constructor(message = "snapshot commit aborted before acceptance") {
    super(message);
    this.name = "AbortedError";
  }
}

export type SnapshotOptions = {
  /** The store's object (default: `"store.sqlite"`). */
  storeKey?: string;
  /** The lease's object (default: `"store.lease"`). */
  leaseKey?: string;
  /** This process's name, no other's (default: a random one). */
  owner?: string;
  /** How long a lease lasts, in ms (default: 30_000). */
  leaseTtlMs?: number;
  /** How often it is renewed, in ms (default: a third of `leaseTtlMs`). */
  renewEveryMs?: number;
  /** What must be left of the lease to write under it; with less, the store is fenced (default: 5_000 ms, or a third of
   * `leaseTtlMs` where that is less). */
  leaseMarginMs?: number;
  /** How many times more an upload is tried whose outcome isn't known (default: 2). */
  maxRetries?: number;
  /** The wait before the first of those, in ms, doubled each time (default: 100). */
  retryDelayMs?: number;
  /** Called once, as the store is lost: close the sockets, and say the app isn't ready. */
  onFence?: (reason: Error) => void;
  /** Another clock, for a test. */
  now?: () => number;
  /** Another wait, for a test. */
  sleep?: (ms: number) => Promise<void>;
  /** Sets up each database as it is opened (`pragma foreign_keys = on`). */
  configure?: (db: Database) => void;
  /** Which version of the app this is (Cloud Run's `K_REVISION`). One that starts while another version has the lease asks
   * for it and waits; one of the same version is refused. */
  revision?: string;
  /** How long it waits, in ms (default: `leaseTtlMs + 5_000`). */
  handoffTimeoutMs?: number;
  /** How often it looks meanwhile, in ms (default: 250). */
  handoffPollMs?: number;
};

/** A database of `bytes`, or an empty one, set up. */
function opened(bytes: Uint8Array | undefined, configure?: (db: Database) => void): Database {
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
  /** The database as last committed; throws `FencedError` once the store is lost. Read it afresh each time. */
  readonly db: Database;
  /** Whether the store is lost, or was let go. */
  readonly fenced: boolean;
  /** Make a change, all at once, on a copy; it resolves once the copy is uploaded and is `db`. One waits for another. */
  commit<T>(mutate: (db: Database) => T): Promise<T>;
  /** Take no more commits, wait for the one under way, and let the lease go. */
  release(): Promise<void>;
};

/** Take the lease, load the store, and keep both. */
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

  let storeGen = "0";
  let closing = false;
  /** The last commit asked for: letting go waits for it. */
  let tail: Promise<unknown> = Promise.resolve();

  const putStore = async (bytes: Uint8Array, opId: string) => {
    const put = { ifGenerationMatch: storeGen, contentType: "application/x-sqlite3", opId };
    storeGen = (await objects.put(storeKey, bytes, put)).generation;
  };

  /** Load the store, and put it back as it was: a write of the process before this one that is still on its way now
   * finds another generation than it names. */
  const load = async () => {
    const kept = await objects.get(storeKey);
    // a file in WAL mode says so in its header, which SQLite refuses in memory
    kept?.bytes.fill(1, 18, 20);
    storeGen = kept?.generation ?? "0";
    const db = opened(kept?.bytes, configure);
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
    () => tail,
  );
  let active = await load().catch(async (e) => {
    await lease.giveBack();
    throw e;
  });
  lease.keep();

  /** Whether the store there now is of the write `opId`, whose answer was lost: where it isn't, another has it. */
  const landed = async (opId: string) => {
    const head = await objects.head(storeKey).catch((e: Error) => {
      throw lease.fence(`snapshot outcome unknown: ${e.message}`);
    });
    if (head?.opId !== opId) throw lease.fence("snapshot updated by another writer");
    storeGen = head.generation;
  };

  /** Upload `after` in place of `before`. */
  const keep = async (before: Uint8Array, after: Uint8Array) => {
    const opId = `${owner}-${crypto.randomUUID()}`;
    for (let retries = 0; retries <= maxRetries; retries++) {
      if (retries) await sleep(retryDelayMs * 2 ** (retries - 1));
      if (!lease.hasMargin()) break;
      try {
        return await putStore(after, opId);
      } catch (e) {
        if (e instanceof ConflictError) return landed(opId);
        if (e instanceof RejectedError) {
          if (!retries) throw e;
          break; // this one was refused, but one before it may still land
        }
      }
    }
    if (!lease.hasMargin()) throw lease.fence("lease margin exhausted while snapshot outcome was unknown");
    // what was before, put again: whatever is still on its way then finds another generation than it names
    try {
      await putStore(before, `abort-${opId}`);
    } catch (e) {
      if (e instanceof ConflictError) return landed(opId);
      throw lease.fence(`snapshot outcome unknown: ${(e as Error).message}`);
    }
    throw new AbortedError();
  };

  const change = async <T>(mutate: (db: Database) => T): Promise<T> => {
    if (!lease.hasMargin()) throw lease.fence("insufficient lease margin to start commit");
    const before = active.serialize();
    let copy = opened(before, configure);
    try {
      const result = mutate(copy);
      if (typeof (result as { then?: unknown } | null | undefined)?.then === "function")
        throw new Error("snapshot commit mutate() must be synchronous");
      if (copy.inTransaction) throw new Error("snapshot commit mutate() left an open transaction");
      const after = copy.serialize();
      if (!before.equals(after)) {
        await keep(before, after);
        [active, copy] = [copy, active]; // so what is closed is what was before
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
    commit<T>(mutate: (db: Database) => T): Promise<T> {
      if (closing || lease.fenced) return Promise.reject(new FencedError());
      const next = tail.then(() => change(mutate));
      tail = next.catch(() => {});
      return next;
    },
    async release() {
      if (closing) return;
      closing = true;
      await lease.letGo();
      active.close();
    },
  };
}
