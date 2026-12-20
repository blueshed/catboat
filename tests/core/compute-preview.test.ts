// Compute in Preview: a draft's page asks its trial's copy of the store, which has the member's cells as they were,
// and what it sets there goes with the copy (`catboat/assemblies`, `computeIn` in `catboat/compute`).
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { catboat } from "catboat";
import { assemblies } from "catboat/assemblies";
import { compute } from "catboat/compute";
import { members } from "catboat/members";

import { assembly, settled } from "./assemblies-harness.ts";

/** Blank as it is served, with compute or without: Sam is member 1, with one draft waiting, assembly 1. */
async function blank(computed: boolean) {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  if (computed) compute(t);
  w.serve(t, r);
  t.write(1, assembly({ "home-page.js": "/* guests */" }, "A page of guests"));
  await settled(on);
  const sent: Record<string, any>[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (text: string) => sent.push(JSON.parse(text)),
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  const say = (m: object) => t.websocket.message(ws, JSON.stringify(m));
  let n = 0;
  /** What the page is told of compute, `as` its own (`{}`) or its draft's (`{ try: 1 }`), once it is. */
  async function told(as: object, which: (m: any) => boolean) {
    for (let i = 0; i < 200; i++) {
      const found = sent.find((m) => m.compute && which(m.compute) && "try" in as === "try" in m);
      if (found) return found;
      await Bun.sleep(1);
    }
    throw new Error("nothing was said");
  }
  /** Ask a verb, and its answer: `as` is `{}` for the live page, `{ try: 1 }` for the draft's in Preview. */
  async function ask(as: object, verb: string, ...args: unknown[]) {
    const id = ++n;
    say({ ...as, compute: { id, verb, args } });
    const { compute: said } = await told(as, (m) => m.id === id);
    if (said.error) throw new Error(said.error);
    return said.ok;
  }
  return { sent, say, ask, told };
}

test("a draft in Preview has its own compute: the member's cells as they were, its changes kept in the copy alone", async () => {
  const { sent, say, ask, told } = await blank(true);
  await ask({}, "set", "~/guests", 3);
  // the first the frame asks makes the copy, and the frame is told it, as when it opens a doc
  say({ try: 1, compute: "hello" });
  expect((await told({ try: 1 }, (m) => "hello" in m)).compute).toEqual({ hello: "1" });
  expect(sent.find((m) => m.trial)).toMatchObject({ try: 1, pass: expect.any(String), expiresAt: expect.any(Number) });
  expect(await ask({ try: 1 }, "get", "~/guests")).toBe(3);
  await ask({ try: 1 }, "def", "~/seats", "{~/guests} * 2");
  // a watch in Preview is told as the copy changes
  say({ try: 1, compute: { id: 99, verb: "watch", args: ["~/seats"] } });
  await told({ try: 1 }, (m) => m.id === 99);
  await ask({ try: 1 }, "set", "~/guests", 5);
  expect((await told({ try: 1 }, (m) => m.watch === 99 && m.value === 10)).compute).toEqual({ watch: 99, value: 10 });
  // the live member's are as they were
  expect(await ask({}, "get", "~/guests")).toBe(3);
  expect(await ask({}, "get", "~/seats")).toBeUndefined();
  // shut, the copy's compute goes with it; the next Preview begins again from the live cells
  say({ try: 1, shut: 1 });
  expect(await ask({ try: 1 }, "get", "~/seats")).toBeUndefined();
  expect(await ask({ try: 1 }, "get", "~/guests")).toBe(3);
});

test("a draft in an app with no compute is told so, in Preview", async () => {
  const { ask } = await blank(false);
  await expect(ask({ try: 1 }, "get", "~/guests")).rejects.toThrow("this app keeps no compute");
});

test("a draft that isn't there to try is told so by its compute", async () => {
  const { ask } = await blank(true);
  await expect(ask({ try: 9 }, "get", "~/guests")).rejects.toThrow("that assembly isn't there to try");
});
