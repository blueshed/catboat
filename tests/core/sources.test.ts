// A member's sources (`src/sources.ts`) run on a shinko person of their own, with a clock the test moves itself:
// a cron every so often and at a schedule, a bag of what a path was, a fetch and a doc (by what the server gives them
// to reach with), and an entry that can't run said beside it.
import { expect, test } from "bun:test";

import type { Json } from "../../src/shinko/core.ts";
import { person } from "../../src/shinko/person.ts";
import { Peer } from "../../src/shinko/shinko.ts";
import { memoryStore } from "../../src/shinko/store.ts";
import { type Docs, MAX_SOURCES, sources, TIMERS, type Timers, type Web } from "../../src/sources.ts";

/** A clock that stands still until moved, and what waits on it, run in the order it comes due. */
function clock(at = "2026-12-21T08:59:30.000Z") {
  let now = new Date(at).getTime();
  const waiting: { due: number; run: () => void }[] = [];
  const timers: Timers = {
    now: () => new Date(now),
    after: (ms, run) => {
      const w = { due: now + ms, run };
      waiting.push(w);
      return () => waiting.splice(waiting.indexOf(w) >>> 0, waiting.includes(w) ? 1 : 0);
    },
  };
  /** Move on by `ms`, running each wait as it comes due; then let what it set be heard. */
  const move = async (ms: number) => {
    const until = now + ms;
    for (;;) {
      waiting.sort((a, b) => a.due - b.due);
      const w = waiting[0];
      if (!w || w.due > until) break;
      waiting.shift();
      now = w.due;
      w.run();
      await Bun.sleep(0);
    }
    now = until;
    await Bun.sleep(5);
  };
  return { timers, move, waiting };
}

async function member(timers: Timers, reach: { web?: Web; docs?: Docs } = {}) {
  const kept = memoryStore();
  const fault = { on: false };
  const store = {
    ...kept,
    append: (change: Parameters<typeof kept.append>[0]) =>
      fault.on ? Promise.reject(new Error("the disk is full")) : kept.append(change),
  };
  const peer = await Peer.open("1", async () => {}, store);
  const me = person(peer);
  const stop = await sources(me, timers, reach);
  return { me, stop, store, fault, peer };
}

const settled = () => Bun.sleep(5);

test("a cron every so often sets the time at once and each time again, and isn't kept", async () => {
  const { timers, move } = clock();
  const { me, store } = await member(timers);
  await me.def("~/seen", "{~/now}");
  await me.set("~/sources/tick", { kind: "cron", every: 60_000, into: "~/now" });
  await settled();
  expect(await me.get("~/now")).toBe("2026-12-21T08:59:30.000Z");
  expect(await me.get("~/seen")).toBe("2026-12-21T08:59:30.000Z");
  await move(60_000);
  expect(await me.get("~/now")).toBe("2026-12-21T09:00:30.000Z");
  // a fact of the moment: the time itself isn't in the store, only that it is fed (what a formula made of it is)
  const saved = JSON.stringify(store.peek());
  expect(saved).toContain('"/ephemeral/~1users~11~1now"');
  expect(saved).not.toContain('"path":"/users/1/now"');
});

test("a cron at a schedule sets the time each minute it says, in UTC, and is kept", async () => {
  const { timers, move } = clock();
  const { me, store } = await member(timers);
  await me.set("~/sources/morning", { kind: "cron", at: "0 9 * * 1", into: "~/week" });
  await settled();
  expect(await me.get("~/week")).toBeUndefined();
  await move(30_000);
  expect(await me.get("~/week")).toBe("2026-12-21T09:00:00.000Z");
  await move(7 * 86_400_000);
  expect(await me.get("~/week")).toBe("2026-12-28T09:00:00.000Z");
  expect(JSON.stringify(store.peek())).toContain("2026-12-28T09:00:00.000Z");
});

test("a bag keeps what a path was, the latest last, as many as it says", async () => {
  const { timers, move } = clock();
  const { me } = await member(timers);
  await me.set("~/sources/tick", { kind: "cron", every: 1000, into: "~/now" });
  await me.set("~/sources/seen", { kind: "bag", from: "~/now", into: "~/seen", keep: 3 });
  await settled();
  expect(await me.get("~/seen")).toEqual(["2026-12-21T08:59:30.000Z"]);
  await move(3000);
  expect(await me.get("~/seen")).toEqual([
    "2026-12-21T08:59:31.000Z",
    "2026-12-21T08:59:32.000Z",
    "2026-12-21T08:59:33.000Z",
  ]);
});

test("what changes in ~/sources is run anew, and what is taken away stops", async () => {
  const { timers, move, waiting } = clock();
  const { me, stop } = await member(timers);
  await me.set("~/sources/tick", { kind: "cron", every: 1000, into: "~/now" });
  await settled();
  await me.set("~/sources/tick", { kind: "cron", every: 60_000, into: "~/now" });
  await settled();
  await move(1000);
  expect(await me.get("~/now")).toBe("2026-12-21T08:59:30.000Z");
  await me.rm("~/sources/tick");
  await settled();
  expect(waiting).toEqual([]);
  // and stopped, nothing more is run, whatever ~/sources says
  await stop();
  await me.set("~/sources/again", { kind: "cron", every: 1000, into: "~/later" });
  await settled();
  expect(await me.get("~/later")).toBeUndefined();
});

test("one that can't run is said beside it, and the rest run; mended, the why goes", async () => {
  const { timers } = clock();
  const { me } = await member(timers);
  const why = async (id: string) => ((await me.get(`~/sources/${id}`)) as { error?: string }).error;
  const said: Record<string, unknown> = {
    a: { kind: "clock", into: "~/a" },
    b: { kind: "cron", every: 10, into: "~/b" },
    c: { kind: "cron", every: 1000, at: "* * * * *", into: "~/c" },
    d: { kind: "cron", at: "61 * * * *", into: "~/d" },
    e: { kind: "cron", at: "0 0 30 2 *", into: "~/e" },
    f: { kind: "cron", every: 1000, into: "/2/f" },
    g: { kind: "cron", every: 1000, into: "~/sources/g" },
    h: { kind: "bag", from: "~/x", into: "~/h", keep: 0 },
    i: { kind: "bag", from: "~/x", into: "~/i" },
    j: { kind: "cron", every: 1000, into: "~/ok" },
    k: { kind: "cron", every: 1000, into: "~/ok" },
    l: { kind: "cron", at: 9, into: "~/l" },
    m: { kind: "bag", from: 9, into: "~/m", keep: 1 },
    n: "now",
  };
  await me.set("~/sources", said);
  await me.set("~/sources/z", 5);
  await settled();
  expect(await why("a")).toBe('kind is "cron", "bag", "fetch" or "doc"');
  expect(await why("b")).toBe("every is milliseconds, 1000 (a second) to 86400000 (a day)");
  expect(await why("c")).toBe("a cron is { kind, every or at, into }");
  expect(await why("d")).toBe('the minute is 0 to 59: "61"');
  expect(await why("e")).toBe("the schedule never comes");
  expect(await why("f")).toBe("into is a path of your own, ~/…, not under ~/sources");
  expect(await why("g")).toBe("into is a path of your own, ~/…, not under ~/sources");
  expect(await why("h")).toBe("keep is 1 to 500");
  expect(await why("i")).toBe("a bag is { kind, from, into, keep }");
  expect(await why("j")).toBeUndefined();
  expect(await why("k")).toBe("~/ok is fed by another source");
  expect(await why("l")).toBe('at is a schedule, as cron says it: "0 9 * * 1"');
  expect(await why("m")).toBe("from is a path");
  // what isn't an object has nowhere beside it to say why, and runs nothing
  expect(await me.get("~/sources/n")).toBe("now");
  expect(await me.get("~/ok")).toBe("2026-12-21T08:59:30.000Z");
  await me.set("~/sources/a", { kind: "cron", every: 1000, into: "~/a" });
  await settled();
  expect(await why("a")).toBeUndefined();
});

test("a source that is refused as it runs says why", async () => {
  const { timers, move } = clock();
  const { me } = await member(timers);
  // under a value that isn't a branch, nothing can be set
  await me.set("~/flat", 1);
  await me.set("~/sources/onto", { kind: "cron", every: 1000, into: "~/flat/now" });
  await me.set("~/sources/later", { kind: "cron", at: "* * * * *", into: "~/flat/week" });
  await me.set("~/sources/bagged", { kind: "bag", from: "~/x", into: "~/flat/seen", keep: 2 });
  await move(60_000);
  await me.set("~/x", 1);
  await settled();
  const why = async (id: string) => ((await me.get(`~/sources/${id}`)) as { error?: string }).error;
  expect(await why("onto")).toBeString();
  expect(await why("later")).toBeString();
  expect(await why("bagged")).toBeString();
});

test("a bag of what is not a path says why", async () => {
  const { timers } = clock();
  const { me } = await member(timers);
  await me.set("~/sources/theirs", { kind: "bag", from: "x", into: "~/theirs", keep: 2 });
  await settled();
  expect(((await me.get("~/sources/theirs")) as { error?: string }).error).toBeString();
});

test("at most so many sources run; and the platform's clock tells the time and waits", async () => {
  const { timers } = clock();
  const { me } = await member(timers);
  const many = Object.fromEntries(
    Array.from({ length: MAX_SOURCES + 1 }, (_, i) => [`s${i}`, { kind: "cron", every: 1000, into: `~/n${i}` }]),
  );
  await me.set("~/sources", many);
  await settled();
  expect(((await me.get(`~/sources/s${MAX_SOURCES}`)) as { error?: string }).error).toBe("at most 20 sources run");
  expect(TIMERS.now()).toBeInstanceOf(Date);
  let ran = false;
  TIMERS.after(1, () => (ran = true));
  TIMERS.after(1, () => (ran = false))();
  await Bun.sleep(10);
  expect(ran).toBe(true);
});

test("an entry taken away isn't put back by what its source said as it went", async () => {
  const { timers, move } = clock();
  const { me } = await member(timers);
  await me.set("~/flat", 1);
  await me.set("~/sources/onto", { kind: "cron", every: 1000, into: "~/flat/now" });
  await settled();
  await me.rm("~/sources/onto");
  await move(1000);
  expect(await me.get("~/sources")).toEqual({});
});

test("a member whose store fails says nothing more, and nothing is left unhandled", async () => {
  const { timers, move } = clock();
  const { me, fault, peer } = await member(timers);
  await me.set("~/sources/tick", { kind: "cron", every: 1000, into: "~/now" });
  await settled();
  fault.on = true;
  await me.set("~/x", 1).catch(() => undefined);
  await move(1000);
  expect(peer.halted?.message).toContain("the disk is full");
});

test("a fetch sets what its address answers, every so often or at a schedule, and keeps it", async () => {
  const { timers, move } = clock();
  const asked: [string, string | undefined][] = [];
  const count = new Map<string, number>();
  const web: Web = (url, credential) => {
    asked.push([url, credential]);
    count.set(url, (count.get(url) ?? 99) + 1);
    return Promise.resolve({ c: count.get(url)! });
  };
  const { me, store } = await member(timers, { web });
  await me.def("~/price", "{~/aapl}.c");
  await me.set("~/sources", {
    aapl: { kind: "fetch", url: "https://q.example/AAPL", every: 60_000, into: "~/aapl", credential: "q" },
    close: { kind: "fetch", url: "https://q.example/close", at: "0 9 * * *", into: "~/close" },
  });
  await settled();
  expect(await me.get("~/price")).toBe(100);
  expect(await me.get("~/close")).toBeUndefined();
  await move(60_000);
  expect(await me.get("~/price")).toBe(101);
  expect(await me.get("~/close")).toEqual({ c: 100 });
  expect(asked.filter(([url]) => url.endsWith("AAPL"))).toEqual([
    ["https://q.example/AAPL", "q"],
    ["https://q.example/AAPL", "q"],
  ]);
  const saved = JSON.stringify(store.peek());
  expect(saved).not.toContain('"/ephemeral/~1users~11~1aapl"');
  expect(saved).toContain('"path":"/users/1/aapl"');
  expect(saved).toContain('"path":"/users/1/close"');
});

test("a fetch says when it fetched; started again it reads what it kept, and fetches once every has passed since", async () => {
  const { timers, move } = clock();
  let n = 0;
  const web: Web = () => Promise.resolve(++n as Json);
  const { me, stop } = await member(timers, { web });
  await me.set("~/sources/rate", { kind: "fetch", url: "https://q.example/", every: 3_600_000, into: "~/rate" });
  await settled();
  expect([await me.get("~/rate"), await me.get("~/sources/rate/fetched")]).toEqual([1, "2026-12-21T08:59:30.000Z"]);
  // the server stops, and starts again twenty minutes on: nothing is fetched until the hour is up
  await stop();
  await move(20 * 60_000);
  const again = await sources(me, timers, { web });
  await settled();
  expect([n, await me.get("~/rate")]).toEqual([1, 1]);
  await move(40 * 60_000 - 1);
  expect(n).toBe(1);
  await move(1);
  expect([n, await me.get("~/rate"), await me.get("~/sources/rate/fetched")]).toEqual([
    2,
    2,
    "2026-12-21T09:59:30.000Z",
  ]);
  // another source changed, this one waits on as it was; changed itself, it fetches at once
  await me.set("~/sources/clock", { kind: "cron", every: 60_000, into: "~/now" });
  await settled();
  expect(n).toBe(2);
  await me.set("~/sources/rate/url", "https://q.example/2");
  await settled();
  expect(n).toBe(3);
  await again();
  // stopped longer than its every, or with nothing kept where it goes, a start fetches at once
  await move(2 * 3_600_000);
  const late = await sources(me, timers, { web });
  await settled();
  expect(n).toBe(4);
  await late();
  await me.rm("~/rate");
  const emptied = await sources(me, timers, { web });
  await settled();
  expect([n, await me.get("~/rate")]).toEqual([5, 5]);
  await emptied();
});

test("a fetch that fails says why, tries again, and takes the why away once it works", async () => {
  const { timers, move } = clock();
  let down = true;
  const web: Web = () => (down ? Promise.reject(new Error("q.example answered 503")) : Promise.resolve(7 as Json));
  const { me } = await member(timers, { web });
  await me.set("~/sources/q", { kind: "fetch", url: "https://q.example/", every: 1000, into: "~/q" });
  await settled();
  expect(await me.get("~/sources/q/error")).toBe("q.example answered 503");
  down = false;
  await move(1000);
  expect(await me.get("~/q")).toBe(7);
  expect(await me.get("~/sources/q/error")).toBeUndefined();
});

test("a fetch asked of a server that fetches nothing, or said wrongly, says why", async () => {
  const { timers } = clock();
  const { me } = await member(timers);
  await me.set("~/sources", {
    a: { kind: "fetch", url: "https://q.example/", every: 1000, into: "~/a" },
    b: { kind: "fetch", url: 5, every: 1000, into: "~/b" },
    c: { kind: "fetch", url: "https://q.example/", every: 1000, into: "~/c", credential: 5 },
    d: { kind: "fetch", url: "https://q.example/", into: "~/d" },
    e: { kind: "doc", doc: "list/1", into: "~/e" },
    f: { kind: "doc", into: "~/f" },
  });
  await settled();
  const why = async (id: string) => ((await me.get(`~/sources/${id}`)) as { error?: string }).error;
  expect(await why("a")).toBe("this server fetches nothing");
  expect(await why("b")).toBe("url is an address, in words");
  expect(await why("c")).toBe("credential is a credential's name");
  expect(await why("d")).toBe("a fetch is { kind, url, every or at, into, credential? }");
  expect(await why("e")).toBe("this server reads no docs");
  expect(await why("f")).toBe("a doc source is { kind, doc, into }");
});

test("a fetch still out when its source changes sets nothing, and waits for nothing more", async () => {
  const { timers, move, waiting } = clock();
  let answer: (v: Json) => void = () => undefined;
  const web: Web = () => new Promise((resolve) => (answer = resolve));
  const { me } = await member(timers, { web });
  await me.set("~/sources/slow", { kind: "fetch", url: "https://q.example/", every: 1000, into: "~/slow" });
  await settled();
  await me.rm("~/sources/slow");
  await settled();
  answer(1);
  await move(5000);
  expect(waiting.length).toBe(0);
});

test("a doc source sets the doc's things, and again only when a write changes how it reads", async () => {
  const { timers } = clock();
  let things: Json = [{ kind: "item", key: 1, fields: { text: "milk" } }];
  let reads = 0;
  const hears = new Set<() => void>();
  const docs: Docs = {
    read: (doc) => {
      reads++;
      if (doc !== "list/1") throw new Error(`no doc called ${doc}`);
      return things;
    },
    heard: (hear) => (hears.add(hear), () => hears.delete(hear)),
  };
  const { me, stop } = await member(timers, { docs });
  await me.def("~/count", "{~/list}.length");
  await me.set("~/sources/list", { kind: "doc", doc: "list/1", into: "~/list" });
  await me.set("~/sources/gone", { kind: "doc", doc: "list/9", into: "~/gone" });
  await settled();
  expect(await me.get("~/count")).toBe(1);
  expect(await me.get("~/sources/gone/error")).toBe("no doc called list/9");
  things = [...(things as Json[]), { kind: "item", key: 2, fields: { text: "eggs" } }];
  for (const hear of hears) hear();
  await settled();
  expect(await me.get("~/count")).toBe(2);
  // a write that changes nothing it reads sets nothing
  const before = reads;
  for (const hear of hears) hear();
  await settled();
  expect(reads).toBe(before + 1);
  expect(await me.get("~/count")).toBe(2);
  // one whose cell can no longer be set says why
  await me.set("~/sources/flat", { kind: "doc", doc: "list/1", into: "~/flat/list" });
  await settled();
  await me.set("~/flat", 1);
  things = [];
  for (const hear of hears) hear();
  await settled();
  expect(await me.get("~/sources/flat/error")).toBeString();
  // a doc that can no longer be read says why
  docs.read = () => {
    throw new Error("the doc is gone");
  };
  for (const hear of hears) hear();
  await settled();
  expect(await me.get("~/sources/list/error")).toBe("the doc is gone");
  await stop();
  expect(hears.size).toBe(0);
});
