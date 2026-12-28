// Which process has a store kept in a bucket (`src/store/snapshot/lease.ts`), tried without the store: taking the lease, being
// asked for it, and losing it.
import { expect, test } from "bun:test";

import { FencedError } from "catboat/snapshot";

import { type LeaseOptions, takeLease } from "../../../../src/store/snapshot/lease.ts";
import { until } from "../../../until.ts";
import { memoryObjects } from "./memory-objects.ts";

const options = (owner: string, more: Partial<LeaseOptions> = {}): LeaseOptions => ({
  leaseKey: "lease",
  owner,
  leaseTtlMs: 30_000,
  renewEveryMs: 10_000,
  leaseMarginMs: 5_000,
  handoffTimeoutMs: 1_000,
  handoffPollMs: 1,
  now: Date.now,
  sleep: Bun.sleep,
  ...more,
});
const idle = () => Promise.resolve();

test("one process has the lease until it lets go, or its time is over", async () => {
  const { store, map } = memoryObjects();
  let time = 1_000;
  const now = () => time;
  const a = await takeLease(store, options("a", { now }), idle);
  expect(a.hasMargin()).toBe(true);
  await expect(takeLease(store, options("b", { now }), idle)).rejects.toThrow("held by a until 31000");
  // too little of it is left to write under
  time += 25_000;
  expect(a.hasMargin()).toBe(false);
  time += 5_000;
  const b = await takeLease(store, options("b", { now }), idle);
  await b.release();
  expect(b.fenced).toBe(true);
  expect(map.has("lease")).toBe(false);
});

test("asked for by another version, it is let go once the commit under way is over", async () => {
  const { store } = memoryObjects();
  const commit = Promise.withResolvers<void>();
  const lost: string[] = [];
  const a = await takeLease(
    store,
    options("a", { revision: "1", renewEveryMs: 5, onFence: (e) => void lost.push(e.message) }),
    () => commit.promise,
  );
  a.startRenewing();
  let taken = false;
  const next = takeLease(store, options("b", { revision: "2" }), idle).then((b) => ((taken = true), b));
  await until(() => a.fenced, "the first is fenced");
  expect(lost).toHaveLength(1);
  expect(a.hasMargin()).toBe(false);
  expect(taken).toBe(false);
  commit.resolve();
  const b = await next;
  expect(b.fenced).toBe(false);
  await b.release();
});

test("one that is fenced says so once, and leaves the lease to whoever has it", async () => {
  const { store, map } = memoryObjects();
  let told = 0;
  const a = await takeLease(store, options("a", { onFence: () => void told++ }), idle);
  expect(a.fence("the first reason")).toBeInstanceOf(FencedError);
  a.fence("another");
  expect(told).toBe(1);
  await a.release();
  expect(map.has("lease")).toBe(true);
});
