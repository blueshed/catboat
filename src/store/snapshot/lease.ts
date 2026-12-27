// Which process has a store in a bucket: the one that says so in an object, the lease, and says it again before its time is
// over. Each write to it names the generation it replaces, so only one process can take it. One that loses it, or can't renew
// it in time, is fenced, for good.
import { FencedError } from "../fenced.ts";
import { ConflictError, type ObjectStore } from "./objects.ts";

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

/** Who has the store, until when, and who asks for it. */
type Lease = { owner: string; expiresAt: number; revision?: string; handoffTo?: string };

/** A lease as it was kept: one that can't be read is nobody's. */
function leaseIn(bytes: Uint8Array): Lease | null {
  try {
    const lease = JSON.parse(new TextDecoder().decode(bytes)) as Lease;
    return typeof lease.owner === "string" && typeof lease.expiresAt === "number" ? lease : null;
  } catch {
    return null;
  }
}

/** Take the lease, or throw `FencedError`. `committed` resolves once the commit under way is over: a lease asked for by
 * another is let go only then. */
export async function takeLease(objects: ObjectStore, opts: LeaseOptions, committed: () => Promise<unknown>) {
  const { leaseKey, owner, leaseTtlMs, renewEveryMs, leaseMarginMs, revision, now, sleep } = opts;
  const { handoffTimeoutMs, handoffPollMs } = opts;

  let leaseGen = "0";
  let leaseExpiresAt = 0;
  let fenced = false;
  let ending = false;
  let renewal: Promise<void> | undefined;
  let renewing: Timer | undefined;
  let deadline: Timer | undefined;

  const putLease = (lease: Lease, ifGenerationMatch: string) =>
    objects.put(leaseKey, Buffer.from(JSON.stringify(lease)), { ifGenerationMatch, contentType: "application/json" });

  /** Say the lease is this process's from now on, where `generation` of it is still there. */
  const hold = async (generation: string) => {
    const expiresAt = now() + leaseTtlMs;
    leaseGen = (await putLease({ owner, expiresAt, revision }, generation)).generation;
    leaseExpiresAt = expiresAt;
  };

  /** Take the lease where nobody has it, or its time is over. From a process of another version it is asked for, and
   * waited for: it finishes its commit, and lets go. */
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
          if (!(e instanceof ConflictError)) throw e; // renewed meanwhile: asked again at the next look
        });
      await sleep(handoffPollMs);
    }
  };

  /** Let go of a lease another has asked for: asking made another generation of it than the one held here. */
  const handOver = async () => {
    try {
      const kept = await objects.get(leaseKey);
      const lease = kept && leaseIn(kept.bytes);
      if (lease?.owner === owner && lease.handoffTo) await objects.delete(leaseKey, kept!.generation);
    } catch {
      // it lapses by itself, a little later
    }
  };

  const stopTimers = () => {
    clearInterval(renewing);
    clearTimeout(deadline);
  };

  /** Lose the store, and give the error that says why. */
  const fence = (why: string) => {
    const reason = new FencedError(why);
    if (!fenced) {
      fenced = true;
      stopTimers();
      opts.onFence?.(reason);
    }
    return reason;
  };

  /** Fence before the lease is over, though a renewal never answers. */
  const armDeadline = () => {
    clearTimeout(deadline);
    const left = Math.max(0, leaseExpiresAt - leaseMarginMs - now());
    deadline = setTimeout(() => fence("lease renewal missed deadline"), left);
    deadline.unref();
  };

  const hasMargin = () => !fenced && leaseExpiresAt - now() > leaseMarginMs;

  /** One that fails is tried again at the next, until the deadline; one that finds another generation has lost the lease,
   * or is asked for it. */
  const renew = async () => {
    try {
      await hold(leaseGen);
      if (!fenced && !ending) armDeadline();
    } catch (e) {
      if (fenced || ending || !(e instanceof ConflictError)) return;
      fence(`lease renewal failed: ${e.message}`);
      await committed();
      await handOver();
    }
  };
  await acquire();

  return {
    get fenced() {
      return fenced;
    },
    fence,
    /** Whether enough of the lease is left to write under it. */
    hasMargin,
    /** Renew it from now on, and fence where that can't be done in time. */
    keep: () => {
      renewing = setInterval(() => {
        renewal ??= renew().finally(() => (renewal = undefined));
      }, renewEveryMs);
      renewing.unref();
      armDeadline();
    },
    /** Give it back at once: the store couldn't be loaded. */
    giveBack: () => objects.delete(leaseKey, leaseGen).catch(() => {}),
    /** Renew it no more, and once the last commit is over, let it go. */
    letGo: async () => {
      ending = true;
      stopTimers();
      await committed();
      await renewal;
      const held = !fenced;
      fenced = true;
      if (held)
        await objects.delete(leaseKey, leaseGen).catch((e) => (e instanceof ConflictError ? handOver() : undefined));
    },
  };
}
