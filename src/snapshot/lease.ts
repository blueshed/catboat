// Sees to it that one process at a time has a store in a bucket. The one that has it says so in an object, the lease, with a time
// when that ends, and renews it before then. Each write to the lease names the generation it replaces, so if two processes try to
// take it, one is refused. A process that loses the lease, or can't renew it in time, is fenced: it may never use the store again.
import { FencedError } from "../core/write.ts";

export type LeaseOptions = {
  leaseKey: string;
  owner: string;
  leaseTtlMs: number;
  renewEveryMs: number;
  leaseMarginMs: number;
  revision?: string;
  handoffTimeoutMs: number;
  handoffPollMs: number;
  onFence?: (reason: Error) => void;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

/** Who has the store, until when, and who is waiting for it. */
type Lease = { owner: string; expiresAt: number; revision?: string; handoffTo?: string };

/** The lease as it is in the bucket. One that can't be read is nobody's. */
function leaseIn(bytes: Uint8Array): Lease | null {
  try {
    const lease = JSON.parse(new TextDecoder().decode(bytes)) as Lease;
    return typeof lease.owner === "string" && typeof lease.expiresAt === "number" ? lease : null;
  } catch {
    return null;
  }
}

/** Take the lease, or throw `FencedError`. `commitsDone` waits for the commits that are being made: the lease is never given up
 * during one. */
export async function takeLease(objects: ObjectStore, opts: LeaseOptions, commitsDone: () => Promise<unknown>) {
  const { leaseKey, owner, leaseTtlMs, renewEveryMs, leaseMarginMs, revision, now, sleep } = opts;
  const { handoffTimeoutMs, handoffPollMs } = opts;

  let leaseGeneration = "0";
  let leaseExpiresAt = 0;
  let fenced = false;
  let isEnding = false;
  let renewal: Promise<void> | undefined;
  let renewing: Timer | undefined;
  let deadline: Timer | undefined;

  const putLease = (lease: Lease, ifGenerationMatch: string) =>
    objects.put(leaseKey, Buffer.from(JSON.stringify(lease)), { ifGenerationMatch, contentType: "application/json" });

  /** Write that the lease is this process's from now on, if it is still of this `generation`. */
  const hold = async (generation: string) => {
    const expiresAt = now() + leaseTtlMs;
    leaseGeneration = (await putLease({ owner, expiresAt, revision }, generation)).generation;
    leaseExpiresAt = expiresAt;
  };

  /** Take the lease, if nobody has it or its time is over. If a process of another version of the app has it, ask for it, and wait
   * for that process to finish its commits and give it up. */
  const acquire = async () => {
    const giveUpAt = now() + handoffTimeoutMs;
    for (;;) {
      const kept = await objects.get(leaseKey);
      const lease = kept && leaseIn(kept.bytes);
      if (!lease || lease.expiresAt <= now())
        return hold(kept?.generation ?? "0").catch((e) => {
          throw e instanceof ConflictError
            ? new FencedError("store lease acquired concurrently by another instance")
            : e;
        });
      if (!revision || !lease.revision || lease.revision === revision)
        throw new FencedError(`store lease held by ${lease.owner} until ${lease.expiresAt}`);
      if (now() >= giveUpAt) throw new FencedError(`timed out waiting for lease handoff from ${lease.owner}`);
      if (lease.handoffTo !== owner)
        await putLease({ ...lease, handoffTo: owner }, kept.generation).catch((e) => {
          if (!(e instanceof ConflictError)) throw e; // it was renewed meanwhile, so ask again next time round
        });
      await sleep(handoffPollMs);
    }
  };

  /** Give up the lease to the process that asked for it. Asking made a new generation of it, so that is read first. */
  const handOver = async () => {
    try {
      const kept = await objects.get(leaseKey);
      const lease = kept && leaseIn(kept.bytes);
      if (lease?.owner === owner && lease.handoffTo) await objects.delete(leaseKey, kept!.generation);
    } catch {
      // it ends by itself, a little later
    }
  };

  const stopTimers = () => {
    clearInterval(renewing);
    clearTimeout(deadline);
  };

  /** Never use the store again. Answers the error that says why. */
  const fence = (why: string) => {
    const reason = new FencedError(why);
    if (!fenced) {
      fenced = true;
      stopTimers();
      opts.onFence?.(reason);
    }
    return reason;
  };

  /** Fence before the lease ends, in case no renewal is ever answered. */
  const armDeadline = () => {
    clearTimeout(deadline);
    const left = Math.max(0, leaseExpiresAt - leaseMarginMs - now());
    deadline = setTimeout(() => fence("lease renewal missed deadline"), left);
    deadline.unref();
  };

  const hasMargin = () => !fenced && leaseExpiresAt - now() > leaseMarginMs;

  /** If a renewal fails, the next may work, until the deadline. If the lease is of another generation, another process has taken it,
   * or has asked for it. */
  const renew = async () => {
    try {
      await hold(leaseGeneration);
      if (!fenced && !isEnding) armDeadline();
    } catch (e) {
      if (fenced || isEnding || !(e instanceof ConflictError)) return;
      fence(`lease renewal failed: ${e.message}`);
      await commitsDone();
      await handOver();
    }
  };
  await acquire();

  return {
    get fenced() {
      return fenced;
    },
    fence,
    /** Whether enough of the lease is left to make an upload. */
    hasMargin,
    /** Renew it from now on. */
    startRenewing: () => {
      renewing = setInterval(() => {
        renewal ??= renew().finally(() => (renewal = undefined));
      }, renewEveryMs);
      renewing.unref();
      armDeadline();
    },
    /** Give it back at once, as the database couldn't be loaded. */
    giveBack: () => objects.delete(leaseKey, leaseGeneration).catch(() => {}),
    /** Give it back once the last commit is done. */
    release: async () => {
      isEnding = true;
      stopTimers();
      await commitsDone();
      await renewal;
      const held = !fenced;
      fenced = true;
      if (held)
        await objects
          .delete(leaseKey, leaseGeneration)
          .catch((e) => (e instanceof ConflictError ? handOver() : undefined));
    },
  };
}

// What a snapshot store needs of a bucket, and the two ways a bucket can refuse. Google's is in `google.ts`.

/** An object's generation, which is another each time it is written, and which write made it. */
export type ObjectMeta = { generation: string; opId?: string };

/** A bucket. A write or a delete names the generation it expects to replace, and throws `ConflictError` if the object is of
 * another. */
export interface ObjectStore {
  head(key: string): Promise<ObjectMeta | null>;
  get(key: string): Promise<(ObjectMeta & { bytes: Uint8Array }) | null>;
  /** `ifGenerationMatch: "0"` writes only if there is no such object yet. */
  put(
    key: string,
    bytes: Uint8Array,
    opts: { ifGenerationMatch: string; contentType?: string; opId?: string },
  ): Promise<ObjectMeta>;
  delete(key: string, ifGenerationMatch: string): Promise<void>;
}

/** The object isn't of the generation that a write named (HTTP's 412). */
export class ConflictError extends Error {
  constructor(message = "precondition failed") {
    super(message);
    this.name = "ConflictError";
  }
}

/** The bucket refused a request outright (400, 401 or 403), so nothing was written. */
export class RejectedError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "RejectedError";
  }
}
