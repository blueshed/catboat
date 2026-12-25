// A member's sources (`src/sources.ts`) run on cells of their own, kept here in memory, with a clock the test moves
// itself: a cron every so often and at a schedule, a bag of what a path was, a fetch and a doc (by what the server gives
// them to reach with), and an entry that can't run said on its own cell. `compute.test.ts` runs them on a store.
import { expect, onTestFinished, spyOn, test } from "bun:test";

import { Again } from "../../src/credentials.ts";
import type { Json } from "../../src/shinko/formula.ts";
import {
  type Cells,
  type Day,
  DEEPEST,
  type LastPost,
  LONGEST,
  MAX_SOURCES,
  POST_GAP,
  POSTS_A_DAY,
  type Reach,
  sources,
  TIMERS,
  type Timers,
} from "../../src/sources.ts";
import { until } from "../until.ts";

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

type Web = Reach["web"];
/** What the server does for sources that run on as they were, where a test says no more of it. */
const reach = (said: Partial<Reach> = {}): Reach => ({
  web: () => Promise.reject(new Error("nothing answers")),
  mayNot: () => undefined,
  doc: (doc) => Promise.reject(new Error(`no doc called ${doc}`)),
  resumed: true,
  ...said,
});

/** A member's cells in memory, each change heard once it is in, as the store's commits are; and their sources run. */
function member(timers: Timers, said: Partial<Reach> = {}) {
  const values = new Map<string, Json>();
  const at = new Map<string, string>();
  /** Which source last set each cell, where no one has set it since. */
  const setBy = new Map<string, string>();
  const types = new Map<string, string | undefined>();
  const errors = new Map<string, string>();
  const hears = new Set<() => void>();
  const taps = new Set<() => void>();
  /** The cells worked out from others, and how: in the change that changed those, as the store's are. */
  const formulas = new Map<string, () => Json>();
  /** How deep the last source's set to change each cell was, and which of them all; and the last each source asked of. */
  const sets = new Map<string, { depth: number; nth: number }>();
  const asked = new Map<string, number>();
  let nth = 0;
  const fault = { on: false, say: false };
  // each change is told at once to what taps, and heard after, as the store's commits are
  const told = (set?: { cell: string; depth: number }) => {
    if (set) sets.set(set.cell, { depth: set.depth, nth: ++nth });
    for (const [p, work] of formulas) {
      const value = work();
      if (JSON.stringify(value) === JSON.stringify(values.get(p))) continue;
      values.set(p, value);
      if (set) sets.set(p, { depth: set.depth, nth });
    }
    for (const see of [...taps]) see();
    queueMicrotask(() => [...hears].forEach((hear) => hear()));
  };
  const path = (p: string) => p.replace(/^~\//, "");
  /** Each post source's last post, and each credential's day, kept as the store keeps them. */
  const kept = new Map<string, LastPost>();
  const days = new Map<string, Day>();
  /** How often each source has been asked to run at once. */
  const runs = new Map<string, number>();
  /** Why each cell isn't kept up, as the source that feeds it says. */
  const behind = new Map<string, string>();
  const cells: Cells = {
    posts: (id) => kept.get(id),
    day: (credential) => days.get(credential),
    posted: (id, posts, credential, day) => {
      if (fault.on) return Promise.reject(new Error("the disk is full"));
      kept.set(id, posts);
      days.set(credential, day);
      return Promise.resolve();
    },
    entries: () =>
      [...values]
        .filter(([p]) => p.startsWith("sources/") && !p.slice("sources/".length).includes("/"))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([p, v]) => [p.slice("sources/".length), v, runs.get(p.slice("sources/".length)) ?? 0]),
    get: (p) => values.get(path(p)),
    been: (_, p) => [values.get(path(p))],
    since: (id, p) => (setBy.get(path(p)) === id ? at.get(path(p)) : undefined),
    set: (p, value, type, by) => {
      if (fault.on) return Promise.reject(new Error("the disk is full"));
      // as the store checks it: set only while its entry says what it said as it began
      if (JSON.stringify(values.get(`sources/${by.id}`)) !== by.said) return Promise.resolve(false);
      values.set(path(p), value);
      at.set(path(p), timers.now().toISOString());
      setBy.set(path(p), by.id);
      types.set(path(p), type);
      behind.delete(p);
      told({ cell: path(p), depth: by.depth });
      return Promise.resolve(true);
    },
    depth: (id, p) => {
      const since = asked.get(id) ?? 0;
      asked.set(id, nth);
      const deep = [...sets].filter(([cell, set]) => set.nth > since && (p === undefined || cell === path(p)));
      return Math.max(0, ...deep.map(([, { depth }]) => depth));
    },
    say: (id, why, into, late) => {
      if (fault.say) return Promise.reject(new Error("the disk is full"));
      if (why === undefined) errors.delete(id);
      else errors.set(id, why);
      const said = late ? "asked, and not answered yet" : why;
      if (into !== undefined && said === undefined) behind.delete(into);
      else if (into !== undefined) behind.set(into, said!);
      return Promise.resolve();
    },
    heard: (hear) => (hears.add(hear), () => void hears.delete(hear)),
    tap: (see) => (taps.add(see), () => void taps.delete(see)),
  };
  /** What the member writes, and reads. */
  const me = {
    set: (p: string, value: Json) => (values.set(path(p), value), setBy.delete(path(p)), told()),
    rm: (p: string) => (values.delete(path(p)), setBy.delete(path(p)), told()),
    get: (p: string) => values.get(path(p)),
    type: (p: string) => types.get(path(p)),
    why: (id: string) => errors.get(id),
    /** Ask a source to run at once. */
    run: (id: string) => (runs.set(id, (runs.get(id) ?? 0) + 1), told()),
    /** A formula: `p` worked out from other cells. */
    formula: (p: string, work: () => Json) => (formulas.set(path(p), work), told()),
  };
  const stop = sources(cells, timers, reach(said));
  return { me, stop, fault, hears, at, cells, kept, days, behind };
}

const settled = () => Bun.sleep(5);

test("a cron every so often sets the time at once and each time again, as words", async () => {
  const { timers, move } = clock();
  const { me } = member(timers);
  me.set("~/sources/tick", { kind: "cron", every: 60_000, into: "~/now" });
  await settled();
  expect([me.get("~/now"), me.type("~/now")]).toEqual(["2026-12-21T08:59:30.000Z", "text/plain"]);
  await move(60_000);
  expect(me.get("~/now")).toBe("2026-12-21T09:00:30.000Z");
});

test("a cron keeps one wait however often it has run, and taken away, cancels that one", async () => {
  const { timers, move } = clock();
  let cancelled = 0;
  const counted: Timers = {
    ...timers,
    after: (ms, run) => {
      const cancel = timers.after(ms, run);
      return () => (cancelled++, cancel());
    },
  };
  const { me } = member(counted);
  me.set("~/sources/tick", { kind: "cron", every: 1000, into: "~/now" });
  await settled();
  await move(5000);
  me.rm("~/sources/tick");
  await settled();
  expect(cancelled).toBe(1);
});

test("a cron at a schedule sets the time each minute it says, in UTC wherever the server is", async () => {
  const { TZ = "UTC" } = process.env;
  process.env.TZ = "America/New_York";
  onTestFinished(() => void (process.env.TZ = TZ));
  const { timers, move } = clock();
  const { me } = member(timers);
  me.set("~/sources/morning", { kind: "cron", at: "0 9 * * 1", into: "~/week" });
  await settled();
  expect(me.get("~/week")).toBeUndefined();
  await move(30_000);
  expect(me.get("~/week")).toBe("2026-12-21T09:00:00.000Z");
  await move(7 * 86_400_000);
  expect(me.get("~/week")).toBe("2026-12-28T09:00:00.000Z");
});

test("a bag keeps what a path was, the latest last, as many as it says, as JSON", async () => {
  const { timers, move } = clock();
  const { me } = member(timers);
  me.set("~/sources/tick", { kind: "cron", every: 1000, into: "~/now" });
  me.set("~/sources/seen", { kind: "bag", from: "~/now", into: "~/seen", keep: 3 });
  await settled();
  expect([me.get("~/seen"), me.type("~/seen")]).toEqual([["2026-12-21T08:59:30.000Z"], "application/json"]);
  await move(3000);
  expect(me.get("~/seen")).toEqual([
    "2026-12-21T08:59:31.000Z",
    "2026-12-21T08:59:32.000Z",
    "2026-12-21T08:59:33.000Z",
  ]);
  // what goes away is kept as it was: nothing is put in for it
  me.rm("~/sources/tick");
  me.rm("~/now");
  await settled();
  expect(me.get("~/seen")).toHaveLength(3);
});

test("a bag keeps each value from's commits had, though they are heard together", async () => {
  const { timers } = clock();
  const { me } = member(timers);
  me.set("~/x", 0);
  me.set("~/sources/seen", { kind: "bag", from: "~/x", into: "~/seen", keep: 5 });
  await settled();
  for (const n of [1, 2, 3]) me.set("~/x", n);
  await settled();
  expect(me.get("~/seen")).toEqual([0, 1, 2, 3]);
});

test("a bag started again as it was goes on from what it kept; one changed begins again", async () => {
  const { timers } = clock();
  const { me, stop, cells } = member(timers);
  me.set("~/x", 3);
  me.set("~/seen", [1, 2, 3]);
  me.set("~/sources/seen", { kind: "bag", from: "~/x", into: "~/seen", keep: 3 });
  stop();
  // the server starts again, with from as it was and then moved on
  const again = sources(cells, timers, reach());
  await settled();
  expect(me.get("~/seen")).toEqual([1, 2, 3]);
  me.set("~/x", 4);
  await settled();
  expect(me.get("~/seen")).toEqual([2, 3, 4]);
  again();
  // a member's first, said after the server started, begins from what from is
  const theirs = sources(cells, timers, reach({ resumed: false }));
  await settled();
  expect(me.get("~/seen")).toEqual([4]);
  theirs();
});

test("a bag of nothing yet begins empty", async () => {
  const { timers } = clock();
  const { me } = member(timers);
  me.set("~/sources/seen", { kind: "bag", from: "~/x", into: "~/seen", keep: 2 });
  await settled();
  expect(me.get("~/seen")).toEqual([]);
  me.set("~/x", 1);
  await settled();
  expect(me.get("~/seen")).toEqual([1]);
});

test("what changes in sources is run anew, the rest run on as they were, and what is taken away stops", async () => {
  const { timers, move, waiting } = clock();
  const { me, stop } = member(timers);
  me.set("~/sources/tick", { kind: "cron", every: 1000, into: "~/now" });
  me.set("~/sources/slow", { kind: "cron", every: 3000, into: "~/slow" });
  await settled();
  await move(2000);
  me.set("~/sources/tick", { kind: "cron", every: 60_000, into: "~/now" });
  await settled();
  // the one changed sets the time again at once; the other waits on, as it was
  expect(me.get("~/now")).toBe("2026-12-21T08:59:32.000Z");
  await move(1000);
  expect([me.get("~/now"), me.get("~/slow")]).toEqual(["2026-12-21T08:59:32.000Z", "2026-12-21T08:59:33.000Z"]);
  me.rm("~/sources/tick");
  me.rm("~/sources/slow");
  await settled();
  expect(waiting).toEqual([]);
  // and stopped, nothing more is run, whatever sources say
  stop();
  me.set("~/sources/again", { kind: "cron", every: 1000, into: "~/later" });
  await settled();
  expect(me.get("~/later")).toBeUndefined();
});

test("one that can't run says why, and the rest run; mended, the why goes", async () => {
  const { timers } = clock();
  const { me } = member(timers);
  const said: Record<string, Json> = {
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
  for (const [id, entry] of Object.entries(said)) me.set(`~/sources/${id}`, entry);
  await settled();
  expect(me.why("a")).toBe('kind is "cron", "bag", "fetch", "doc" or "post"');
  expect(me.why("b")).toBe("every is milliseconds, 1000 (a second) to 86400000 (a day)");
  expect(me.why("c")).toBe("a cron is { kind, every or at, into }");
  expect(me.why("d")).toBe(
    'at is a schedule, as cron says it: "0 9 * * 1". Invalid cron expression: value out of range for field',
  );
  expect(me.why("e")).toBe("the schedule never comes");
  expect(me.why("f")).toBe("into is a path of your own, ~/…, not under ~/sources");
  expect(me.why("g")).toBe("into is a path of your own, ~/…, not under ~/sources");
  expect(me.why("h")).toBe("keep is 1 to 500");
  expect(me.why("i")).toBe("a bag is { kind, from, into, keep }");
  expect(me.why("j")).toBeUndefined();
  expect(me.why("k")).toBe("~/ok is fed by another source");
  expect(me.why("l")).toBe('at is a schedule, as cron says it: "0 9 * * 1"');
  expect(me.why("m")).toBe("from is a path, as ~/now or /2/guests");
  expect(me.why("n")).toBe("a source is { kind: cron, bag, fetch, doc or post, … }");
  expect(me.get("~/ok")).toBe("2026-12-21T08:59:30.000Z");
  me.set("~/sources/a", { kind: "cron", every: 1000, into: "~/a" });
  await settled();
  expect(me.why("a")).toBeUndefined();
});

test("a source whose cell can't be set says why", async () => {
  const { timers, move } = clock();
  const { me, fault } = member(timers);
  me.set("~/sources/onto", { kind: "cron", every: 1000, into: "~/now" });
  me.set("~/sources/bagged", { kind: "bag", from: "~/x", into: "~/seen", keep: 2 });
  await settled();
  fault.on = true;
  await move(1000);
  me.set("~/x", 1);
  await settled();
  expect([me.why("onto"), me.why("bagged")]).toEqual(["the disk is full", "the disk is full"]);
});

test("a bag of what is not a path says why", async () => {
  const { timers } = clock();
  const { me } = member(timers);
  me.set("~/sources/theirs", { kind: "bag", from: "x", into: "~/theirs", keep: 2 });
  await settled();
  expect(me.why("theirs")).toBe("from is a path, as ~/now or /2/guests");
});

test("at most so many sources run; and the platform's clock tells the time and waits", async () => {
  const { timers, waiting } = clock();
  const { me } = member(timers);
  for (let i = 0; i <= MAX_SOURCES; i++)
    me.set(`~/sources/s${String(i).padStart(2, "0")}`, { kind: "cron", every: 1000, into: `~/n${i}` });
  await settled();
  expect(me.why(`s${MAX_SOURCES}`)).toBe("at most 20 sources run");
  expect(TIMERS.now()).toBeInstanceOf(Date);
  // which run is worked out again as they change: one said before them all puts out the last, which runs again once
  // a place is free
  const ticks = () => waiting.length;
  expect(ticks()).toBe(MAX_SOURCES);
  me.set("~/sources/a0", { kind: "cron", every: 1000, into: "~/first" });
  await settled();
  expect([ticks(), me.why("s19"), me.why(`s${MAX_SOURCES}`)]).toEqual([
    MAX_SOURCES,
    "at most 20 sources run",
    "at most 20 sources run",
  ]);
  me.rm("~/sources/a0");
  me.rm("~/sources/s00");
  await settled();
  expect([ticks(), me.why("s19"), me.why(`s${MAX_SOURCES}`)]).toEqual([MAX_SOURCES, undefined, undefined]);
  // one fed by another runs once the other no longer feeds it
  me.set("~/sources/s01", { kind: "cron", every: 1000, into: "~/n2" });
  await settled();
  expect([ticks(), me.why("s02")]).toEqual([MAX_SOURCES - 1, "~/n2 is fed by another source"]);
  me.rm("~/sources/s01");
  await settled();
  expect([ticks(), me.why("s02")]).toEqual([MAX_SOURCES - 1, undefined]);
  const ran: string[] = [];
  TIMERS.after(1, () => ran.push("stopped"))();
  TIMERS.after(2, () => ran.push("waited"));
  await until(() => ran.length);
  expect(ran).toEqual(["waited"]);
});

test("a fetch sets what its address answers, every so often or at a schedule, as JSON or words", async () => {
  const { timers, move } = clock();
  const asked: [string, string | undefined][] = [];
  const count = new Map<string, number>();
  const web: Web = (url, credential) => {
    asked.push([url, credential]);
    count.set(url, (count.get(url) ?? 99) + 1);
    return Promise.resolve(url.endsWith("words") ? "fine" : { c: count.get(url)! });
  };
  const { me } = member(timers, { web });
  me.set("~/sources/aapl", {
    kind: "fetch",
    url: "https://q.example/AAPL",
    every: 60_000,
    into: "~/aapl",
    credential: "q",
  });
  me.set("~/sources/close", { kind: "fetch", url: "https://q.example/close", at: "0 9 * * *", into: "~/close" });
  me.set("~/sources/words", { kind: "fetch", url: "https://q.example/words", every: 60_000, into: "~/words" });
  await settled();
  expect([me.get("~/aapl"), me.type("~/aapl"), me.get("~/close")]).toEqual([{ c: 100 }, "application/json", undefined]);
  expect([me.get("~/words"), me.type("~/words")]).toEqual(["fine", "text/plain"]);
  await move(60_000);
  expect([me.get("~/aapl"), me.get("~/close")]).toEqual([{ c: 101 }, { c: 100 }]);
  expect(asked.filter(([url]) => url.endsWith("AAPL"))).toEqual([
    ["https://q.example/AAPL", "q"],
    ["https://q.example/AAPL", "q"],
  ]);
});

test("a fetch started again with the server fetches once every has passed since its cell was set", async () => {
  const { timers, move } = clock();
  let n = 0;
  const web: Web = () => Promise.resolve(++n as Json);
  const { me, stop, at, cells } = member(timers, { web });
  me.set("~/sources/rate", { kind: "fetch", url: "https://q.example/", every: 3_600_000, into: "~/rate" });
  await settled();
  expect([me.get("~/rate"), at.get("rate")]).toEqual([1, "2026-12-21T08:59:30.000Z"]);
  // the server stops, and starts again twenty minutes on: nothing is fetched until the hour is up
  stop();
  await move(20 * 60_000);
  const again = sources(cells, timers, reach({ web }));
  await settled();
  expect([n, me.get("~/rate")]).toEqual([1, 1]);
  await move(40 * 60_000 - 1);
  expect(n).toBe(1);
  await move(1);
  expect([n, me.get("~/rate"), at.get("rate")]).toEqual([2, 2, "2026-12-21T09:59:30.000Z"]);
  // another source changed, this one waits on as it was; changed itself, it fetches at once
  me.set("~/sources/clock", { kind: "cron", every: 60_000, into: "~/now" });
  await settled();
  expect(n).toBe(2);
  me.set("~/sources/rate", { kind: "fetch", url: "https://q.example/2", every: 3_600_000, into: "~/rate" });
  await settled();
  expect(n).toBe(3);
  again();
  // stopped longer than its every, or with nothing kept where it goes, a start fetches at once
  await move(2 * 3_600_000);
  const late = sources(cells, timers, reach({ web }));
  await settled();
  expect(n).toBe(4);
  late();
  me.rm("~/rate");
  const emptied = sources(cells, timers, reach({ web }));
  await settled();
  expect([n, me.get("~/rate")]).toEqual([5, 5]);
  emptied();
  // set by hand since it last fetched, a start fetches at once: its every is from its own last set, not anyone's
  me.set("~/rate", 9);
  const edited = sources(cells, timers, reach({ web }));
  await settled();
  expect([n, me.get("~/rate")]).toEqual([6, 6]);
  edited();
  // a member's first sources, said after the server started, aren't resumed: each fetches at once
  const theirs = sources(cells, timers, reach({ web, resumed: false }));
  await settled();
  expect(n).toBe(7);
  theirs();
});

test("a source fed by what it sets stops, and says so; a doc source reads no cells, and a bag not its own into", async () => {
  const { timers } = clock();
  let sets = 0;
  // a doc that holds what the source sets, so each set reads anew
  const { me, cells } = member(timers, {
    doc: () => Promise.resolve({ things: { n: ++sets, at: me.get("~/loop") ?? null }, cells: true }),
  });
  me.set("~/sources/loop", { kind: "doc", doc: "mine", into: "~/loop" });
  await Bun.sleep(30);
  expect(sets).toBe(DEEPEST + 1);
  expect(me.why("loop")).toBe(`it feeds itself, round about, ${DEEPEST} times: it stops until it is changed`);
  expect(cells.get("~/loop")).toMatchObject({ n: DEEPEST });
  me.set("~/sources/cells", { kind: "doc", doc: "cells/2", into: "~/theirs" });
  me.set("~/sources/self", { kind: "bag", from: "~/seen", into: "~/seen", keep: 3 });
  me.set("~/sources/under", { kind: "bag", from: "~/seen/0", into: "~/seen", keep: 3 });
  me.set("~/sources/up", { kind: "cron", every: 1000, into: "~/../sources/x" });
  await settled();
  expect(me.why("cells")).toBe("a doc source reads a doc of the app's: a formula reads cells");
  for (const id of ["self", "under"]) expect(me.why(id)).toBe("a bag keeps what another cell was, not its own into");
  expect(me.why("up")).toBe("into is a path of your own, ~/…, not under ~/sources");
});

test("a fetch that fails says why, tries again, and takes the why away once it works", async () => {
  const { timers, move } = clock();
  let down = true;
  const web: Web = () => (down ? Promise.reject(new Error("q.example answered 503")) : Promise.resolve(7 as Json));
  const { me } = member(timers, { web });
  me.set("~/sources/q", { kind: "fetch", url: "https://q.example/", every: 1000, into: "~/q" });
  await settled();
  expect(me.why("q")).toBe("q.example answered 503");
  down = false;
  await move(1000);
  expect([me.get("~/q"), me.why("q")]).toEqual([7, undefined]);
});

test("a fetch or a doc said wrongly says why, and the rest run", async () => {
  const { timers } = clock();
  const { me } = member(timers);
  const said: Record<string, Json> = {
    b: { kind: "fetch", url: 5, every: 1000, into: "~/b" },
    c: { kind: "fetch", url: "https://q.example/", every: 1000, into: "~/c", credential: 5 },
    d: { kind: "fetch", url: "https://q.example/", into: "~/d" },
    f: { kind: "doc", into: "~/f" },
    g: { kind: "fetch", url: "https://q.example/", at: "61 * * * *", into: "~/g" },
    h: { kind: "fetch", url: "not-a-url", every: 1000, into: "~/h" },
    i: { kind: "fetch", url: "ftp://q.example/", every: 1000, into: "~/i" },
    j: { kind: "fetch", url: "https://me:secret@q.example/", every: 1000, into: "~/j" },
  };
  for (const [id, entry] of Object.entries(said)) me.set(`~/sources/${id}`, entry);
  await settled();
  expect(me.why("b")).toBe("url is an http or https address");
  expect([me.why("h"), me.why("i")]).toEqual(["url is an http or https address", "url is an http or https address"]);
  // a name or password in an address is kept in the source, and read by anyone it is shared with
  expect(me.why("j")).toBe("url carries no name or password: a secret is a credential's, given as each member's own");
  expect(me.why("c")).toBe("credential is a credential's name");
  expect(me.why("d")).toBe("a fetch is { kind, url, every or at, into, credential? }");
  expect(me.why("f")).toBe("a doc source is { kind, doc, into }");
  expect(me.why("g")).toBe(
    'at is a schedule, as cron says it: "0 9 * * 1". Invalid cron expression: value out of range for field',
  );
  // nor does one that can't be started, whatever is wrong with what it reads, stop another
  let deep: Json = 1;
  for (let n = 0; n < 200_000; n++) deep = [deep];
  me.set("~/deep", deep);
  me.set("~/sources/k", { kind: "bag", from: "~/deep", into: "~/k", keep: 1 });
  me.set("~/sources/l", { kind: "cron", every: 1000, into: "~/l" });
  await settled();
  expect([me.why("k"), me.why("l")]).toEqual(["Maximum call stack size exceeded.", undefined]);
  expect(me.get("~/l")).toBe("2026-12-21T08:59:30.000Z");
});

test("a fetch still out when its source changes sets nothing, and waits for nothing more", async () => {
  const { timers, move, waiting } = clock();
  let answer: (v: Json) => void = () => undefined;
  const web: Web = () => new Promise((resolve) => (answer = resolve));
  const { me } = member(timers, { web });
  me.set("~/sources/slow", { kind: "fetch", url: "https://q.example/", every: 1000, into: "~/slow" });
  await settled();
  me.rm("~/sources/slow");
  await settled();
  answer(1);
  await move(5000);
  expect([waiting.length, me.get("~/slow")]).toEqual([0, undefined]);
});

test("a fetch answered after its source changed or went sets nothing: what replaced it stands", async () => {
  const { timers, move } = clock();
  const answers: ((v: Json) => void)[] = [];
  const web: Web = () => new Promise((resolve) => answers.push(resolve));
  const { me } = member(timers, { web });
  me.set("~/sources/q", { kind: "fetch", url: "https://q.example/old", every: 1000, into: "~/q" });
  await settled();
  me.set("~/sources/q", { kind: "fetch", url: "https://q.example/new", every: 1000, into: "~/q" });
  await settled();
  answers[1]!(10);
  await settled();
  answers[0]!(5);
  await settled();
  expect(me.get("~/q")).toBe(10);
  // asked again, and taken away before it is answered
  await move(1000);
  expect(answers.length).toBe(3);
  me.rm("~/sources/q");
  await settled();
  answers[2]!(1);
  await settled();
  expect(me.get("~/q")).toBe(10);
});

test("a wait longer than a timer takes (a schedule a month off) is waited in steps, not run at once", () => {
  const waits: [() => void, number][] = [];
  const timeout = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
    waits.push([run, ms]);
    return { unref() {} };
  }) as unknown as typeof setTimeout);
  try {
    let ran = 0;
    TIMERS.after(LONGEST * 2 + 5, () => ran++);
    expect(waits.map(([, ms]) => ms)).toEqual([LONGEST]);
    waits[0]![0]();
    waits[1]![0]();
    expect([waits.map(([, ms]) => ms), ran]).toEqual([[LONGEST, LONGEST, 5], 0]);
    waits[2]![0]();
    expect(ran).toBe(1);
  } finally {
    timeout.mockRestore();
  }
});

test("a source isn't said to feed itself for how often what it reads is changed, only for changing that itself", async () => {
  const { timers } = clock();
  let things = 0;
  const { me, cells } = member(timers, { doc: () => Promise.resolve({ things, cells: false }) });
  // each set is slow to be kept, so what is written meanwhile is heard with it; two bags of cells of their own, and a doc
  const set = cells.set.bind(cells);
  cells.set = (...of) => Bun.sleep(1).then(() => set(...of));
  for (const n of ["a", "b"]) {
    me.set(`~/${n}`, 0);
    me.set(`~/sources/${n}`, { kind: "bag", from: `~/${n}`, into: `~/seen-${n}`, keep: 500 });
  }
  me.set("~/sources/doc", { kind: "doc", doc: "mine", into: "~/mine" });
  await settled();
  for (let i = 1; i <= 40; i++) {
    things = i;
    for (const n of ["a", "b"]) me.set(`~/${n}`, i);
    await Bun.sleep(1);
  }
  await Bun.sleep(20);
  expect(["a", "b", "doc"].map(me.why)).toEqual([undefined, undefined, undefined]);
  for (const n of ["a", "b"]) expect(me.get(`~/seen-${n}`)).toEqual(Array.from({ length: 41 }, (_, i) => i));
  expect(me.get("~/mine")).toBe(40);
  // one of what it sets does, however else that changes: it stops
  me.formula("~/round", () => [me.get("~/a") ?? null, (me.get("~/seen-round") as Json[] | undefined)?.length ?? 0]);
  me.set("~/sources/round", { kind: "bag", from: "~/round", into: "~/seen-round", keep: 500 });
  for (let i = 0; i < 40; i++) {
    me.set("~/a", -i);
    await Bun.sleep(1);
  }
  await Bun.sleep(40);
  expect(me.why("round")).toBe(`it feeds itself, round about, ${DEEPEST} times: it stops until it is changed`);
  expect(me.why("a")).toBeUndefined();
});

test("a doc source sets the doc's things, and again only when a write changes how it reads", async () => {
  const { timers } = clock();
  let things: Json = [{ kind: "item", key: 1, fields: { text: "milk" } }];
  let reads = 0;
  let read = (doc: string) => {
    reads++;
    return doc === "list/1"
      ? Promise.resolve({ things, cells: false })
      : Promise.reject(new Error(`no doc called ${doc}`));
  };
  const { me, stop, hears, fault } = member(timers, { doc: (doc) => read(doc) });
  me.set("~/sources/list", { kind: "doc", doc: "list/1", into: "~/list" });
  me.set("~/sources/gone", { kind: "doc", doc: "list/9", into: "~/gone" });
  await settled();
  expect([me.get("~/list"), me.type("~/list")]).toEqual([things, "application/json"]);
  expect(me.why("gone")).toBe("no doc called list/9");
  things = [...(things as Json[]), { kind: "item", key: 2, fields: { text: "eggs" } }];
  for (const hear of hears) hear();
  await settled();
  expect(me.get("~/list")).toHaveLength(2);
  // a write that changes nothing it reads sets nothing
  const before = reads;
  for (const hear of hears) hear();
  await settled();
  expect(reads).toBe(before + 2); // once by each doc source
  // one whose cell can't be set says why
  fault.on = true;
  things = [];
  for (const hear of hears) hear();
  await settled();
  expect(me.why("list")).toBe("the disk is full");
  // what wasn't kept is written at the next commit, though the doc is as it was then
  fault.on = false;
  for (const hear of hears) hear();
  await settled();
  expect([me.get("~/list"), me.why("list")]).toEqual([[], undefined]);
  // a doc that can no longer be read says why
  read = () => Promise.reject(new Error("the doc is gone"));
  for (const hear of hears) hear();
  await settled();
  expect(me.why("list")).toBe("the doc is gone");
  stop();
  expect(hears.size).toBe(0);
});

test("a post sends from's value as it changes, with its credential and headers, and keeps what is answered", async () => {
  const { timers, move } = clock();
  const posted: [string, string | undefined, Json][] = [];
  const web: Web = (url, credential, sent) => {
    posted.push([url, credential, sent]);
    const { messages } = JSON.parse(sent!.body) as { messages: { content: string }[] };
    return Promise.resolve({ content: [{ type: "text", text: `asked: ${messages[0]!.content}` }] });
  };
  const { me } = member(timers, { web });
  const ask = (q: string) => ({ model: "claude-opus-5-5", max_tokens: 200, messages: [{ role: "user", content: q }] });
  me.set("~/ask", ask("wind?"));
  me.set("~/sources/claude", {
    kind: "post",
    url: "https://api.anthropic.com/v1/messages",
    from: "~/ask",
    into: "~/answer",
    credential: "anthropic",
    headers: { "anthropic-version": "2026-10-21" },
  });
  await settled();
  expect(posted).toEqual([
    [
      "https://api.anthropic.com/v1/messages",
      "anthropic",
      { body: JSON.stringify(ask("wind?")), headers: { "anthropic-version": "2026-10-21" } },
    ],
  ]);
  expect([me.get("~/answer"), me.type("~/answer")]).toEqual([
    { content: [{ type: "text", text: "asked: wind?" }] },
    "application/json",
  ]);
  // nothing posted while from is as it was sent; changed within the minute, the latest is sent once the minute is up
  await move(30_000);
  me.set("~/ask", ask("tide?"));
  await settled();
  me.set("~/ask", ask("rain?"));
  await move(29_999);
  expect(posted.length).toBe(1);
  await move(1);
  expect([posted.length, me.get("~/answer")]).toEqual([2, { content: [{ type: "text", text: "asked: rain?" }] }]);
  // from taken away sends nothing; set as it was last sent, nothing either
  me.rm("~/ask");
  await move(60_000);
  me.set("~/ask", ask("rain?"));
  await move(60_000);
  expect(posted.length).toBe(2);
});

test("a post is bounded: 100 a day, then it says why and waits for the day; started again, it sends nothing new", async () => {
  const { timers, move } = clock();
  let n = 0;
  const web: Web = () => Promise.resolve(++n as Json);
  const { me, stop, cells } = member(timers, { web });
  me.set("~/ask", 0);
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  await settled();
  for (let i = 1; i < POSTS_A_DAY + 5; i++) {
    me.set("~/ask", i);
    await move(POST_GAP);
  }
  expect([n, me.why("p")]).toEqual([
    POSTS_A_DAY,
    `your sources posted with a ${POSTS_A_DAY} times today: they post with it again a day after the first of them`,
  ]);
  await move(86_400_000);
  expect([n, me.why("p"), me.get("~/answer")]).toEqual([POSTS_A_DAY + 1, undefined, POSTS_A_DAY + 1]);
  // the server stops and starts again: what from holds was answered, so nothing is posted until it changes
  stop();
  const again = sources(cells, timers, reach({ web }));
  await move(POST_GAP);
  expect(n).toBe(POSTS_A_DAY + 1);
  me.set("~/ask", "new");
  await settled();
  expect(n).toBe(POSTS_A_DAY + 2);
  again();
});

test("a post's minute and day are kept: a restart or an edit begins neither; the day's why goes with the day", async () => {
  const { timers, move } = clock();
  let n = 0;
  const web: Web = () => Promise.resolve(++n as Json);
  const { me, stop, cells } = member(timers, { web });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  me.set("~/ask", 0);
  me.set("~/sources/p", post);
  await settled();
  expect(n).toBe(1);
  // started again within the minute, a change waits out what is left of it
  stop();
  const again = sources(cells, timers, reach({ web }));
  me.set("~/ask", 1);
  await move(POST_GAP - 1);
  expect(n).toBe(1);
  await move(1);
  expect(n).toBe(2);
  // changed, as its headers are, it waits out the minute still
  me.set("~/sources/p", { ...post, headers: { "x-a": "b" } });
  me.set("~/ask", 2);
  await move(POST_GAP - 1);
  expect(n).toBe(2);
  await move(1);
  expect(n).toBe(3);
  for (let i = 3; n < POSTS_A_DAY; i++) {
    me.set("~/ask", i);
    await move(POST_GAP);
  }
  // the day's posts are spent, and a restart doesn't give them back
  again();
  const later = sources(cells, timers, reach({ web }));
  me.set("~/ask", "one more");
  await move(POST_GAP);
  expect([n, me.why("p")]).toEqual([
    POSTS_A_DAY,
    `your sources posted with a ${POSTS_A_DAY} times today: they post with it again a day after the first of them`,
  ]);
  // from put back as it was last sent: nothing is posted when the day is up, and the day's why goes
  me.set("~/ask", POSTS_A_DAY - 1);
  await move(86_400_000);
  expect([n, me.why("p")]).toEqual([POSTS_A_DAY, undefined]);
  later();
});

test("a post with nothing to ask waits for nothing", async () => {
  const { timers, waiting } = clock();
  const { me, days } = member(timers, { web: () => Promise.resolve("never asked") });
  days.set("a", { day: timers.now().getTime(), posts: POSTS_A_DAY });
  me.set("~/ask", "q");
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  await settled();
  expect(waiting.length).toBe(1);
  me.rm("~/ask");
  await settled();
  expect(waiting).toEqual([]);
});

test("a post fed by what it answers stops before it posts past the tenth, and says so", async () => {
  const { timers, move } = clock();
  let n = 0;
  const web: Web = (_url, _credential, sent) => (n++, Promise.resolve(JSON.parse(sent!.body) as Json));
  const { me } = member(timers, { web });
  // a formula that reads the answer into what is asked
  me.formula("~/ask", () => ((me.get("~/answer") as number | undefined) ?? 0) + 1);
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  for (let i = 0; i < 15; i++) await move(POST_GAP);
  expect([n, me.why("p")]).toEqual([
    DEEPEST,
    `it feeds itself, round about, ${DEEPEST} times: it stops until it is changed`,
  ]);
});

test("a post that fails says why, and sends again once from changes; one said wrongly says why", async () => {
  const { timers, move } = clock();
  const web: Web = () => Promise.reject(new Error("api.anthropic.com answered 401"));
  const { me, stop, cells } = member(timers, { web });
  me.set("~/ask", "q");
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  me.set("~/sources/p", post);
  await settled();
  expect(me.why("p")).toBe("api.anthropic.com answered 401");
  // a server started again leaves that said, whatever else is written
  stop();
  sources(cells, timers, reach({ web }));
  me.set("~/other", 1);
  await settled();
  expect(me.why("p")).toBe("api.anthropic.com answered 401");
  const said: Record<string, Json> = {
    a: { ...post, credential: undefined },
    b: { ...post, url: "http://a.example/" },
    c: { ...post, credential: 5 },
    d: { ...post, from: "~/answer" },
    e: { ...post, headers: { Cookie: "x" } },
    f: { ...post, headers: { "x-a": "line\nbreak" } },
    g: { ...post, headers: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`x-${i}`, "y"])) },
    h: { ...post, headers: [] },
    i: { ...post, into: "~/other", headers: { "anthropic-version": "2026-10-21" } },
    j: { ...post, into: "~/third", url: "https://me@a.example/" },
  };
  for (const [id, entry] of Object.entries(said)) me.set(`~/sources/${id}`, JSON.parse(JSON.stringify(entry)) as Json);
  await move(POST_GAP);
  const headers =
    'headers are at most 8 names and their words, as { "anthropic-version": "2026-10-21" }, none of host, content-type, content-length, cookie, connection or transfer-encoding';
  expect(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map((id) => me.why(id))).toEqual([
    "a post is { kind, url, from, into, credential, headers? }",
    "url is an https address",
    "credential is a credential's name: a post asks as you",
    "a post sends another cell, not its own into",
    headers,
    headers,
    headers,
    headers,
    "api.anthropic.com answered 401",
    "url carries no name or password: a secret is a credential's, given as each member's own",
  ]);
});

test("a post the service was too busy for is asked again, later each time, within its bounds, and no sooner than it says", async () => {
  const { timers, move } = clock();
  const answers: unknown[] = [];
  let n = 0;
  const web: Web = () => {
    const answer = answers.shift();
    n++;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  const { me, kept, days, behind, stop, cells } = member(timers, { web });
  answers.push(new Again("a.example answered 529"), new Again("a.example answered 529"), new Again("busy", 600_000));
  me.set("~/ask", "q");
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  await settled();
  // the cell it feeds waits for its answer still
  expect([n, me.why("p"), behind.get("~/answer")]).toEqual([
    1,
    "a.example answered 529: it is asked again at 2026-12-21T09:00:30.000Z",
    "asked, and not answered yet",
  ]);
  expect([kept.get("p")!.sent, kept.get("p")!.done, days.get("a")!.posts]).toEqual([undefined, true, 1]);
  await move(POST_GAP);
  expect([n, me.why("p")]).toEqual([2, "a.example answered 529: it is asked again at 2026-12-21T09:02:30.000Z"]);
  await move(2 * POST_GAP - 1);
  expect(n).toBe(2);
  await move(1);
  // it said to wait ten minutes, longer than the next of its own
  expect([n, me.why("p")]).toEqual([3, "busy: it is asked again at 2026-12-21T09:12:30.000Z"]);
  // and from there later each time: after the fourth, eight minutes
  answers.push(new Again("a.example answered 529"), "yes");
  await move(600_000);
  expect([n, me.why("p")]).toEqual([4, "a.example answered 529: it is asked again at 2026-12-21T09:20:30.000Z"]);
  await move(8 * POST_GAP);
  expect([n, me.get("~/answer"), me.why("p"), behind.size]).toEqual([5, "yes", undefined, 0]);
  // answered, it isn't asked again, nor by a server started again
  stop();
  const again = sources(cells, timers, reach({ web }));
  await move(10 * POST_GAP);
  expect(n).toBe(5);
  again();
});

test("a server started again waits out what a busy service asked for, and later each time from there; one changed, its minute", async () => {
  const { timers, move } = clock();
  let n = 0;
  const web: Web = () => (n++, Promise.reject(new Again("busy", n === 1 ? 600_000 : 0)));
  const { me, stop, cells } = member(timers, { web });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  me.set("~/ask", "q");
  me.set("~/sources/p", post);
  await settled();
  expect([n, me.why("p")]).toEqual([1, "busy: it is asked again at 2026-12-21T09:09:30.000Z"]);
  stop();
  const again = sources(cells, timers, reach({ web }));
  await move(600_000 - 1);
  expect(n).toBe(1);
  await move(1);
  // the second time it is too busy, it is two minutes, not one: it is counted on
  expect([n, me.why("p")]).toEqual([2, "busy: it is asked again at 2026-12-21T09:11:30.000Z"]);
  // another address is another service: it waits its minute alone
  me.set("~/sources/p", { ...post, url: "https://b.example/" });
  await move(POST_GAP);
  expect(n).toBe(3);
  again();
});

test("a wait keeps no process going whose server has stopped", async () => {
  const from = JSON.stringify(`${import.meta.dir}/../../src/sources.ts`);
  const p = Bun.spawn([process.execPath, "-e", `(await import(${from})).TIMERS.after(60_000, () => {})`], {
    timeout: 4000,
  });
  expect(await p.exited).toBe(0);
});

test("a source asked to run runs at once, once: a post asks the same again within its bounds, and a bag loses nothing", async () => {
  const { timers, move } = clock();
  let n = 0;
  const { me, days } = member(timers, { web: () => Promise.resolve(++n) });
  me.set("~/ask", "q");
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  me.set("~/sources/week", { kind: "cron", at: "0 9 1 1 *", into: "~/week" });
  await settled();
  expect([n, me.get("~/week")]).toEqual([1, undefined]);
  // the schedule is months away
  me.run("week");
  await settled();
  expect(me.get("~/week")).toBe("2026-12-21T08:59:30.000Z");
  // what was answered is asked again, once its minute is up, and counted
  me.run("p");
  await settled();
  expect(n).toBe(1);
  await move(POST_GAP);
  expect([n, me.get("~/answer"), days.get("a")!.posts]).toEqual([2, 2, 2]);
  await move(10 * POST_GAP);
  expect(n).toBe(2);
  me.set("~/sources/b", { kind: "bag", from: "~/ask", into: "~/asked", keep: 5 });
  await settled();
  me.set("~/ask", "r");
  await settled();
  me.run("b");
  await settled();
  expect(me.get("~/asked")).toEqual(["q", "r"]);
});

test("a post changed or asked to run while it is out sends nothing beside it: it waits for that answer, which counts as sent", async () => {
  const { timers, move } = clock();
  const out: { ok: (v: Json) => void; no: (e: Error) => void }[] = [];
  const web: Web = () => new Promise((ok, no) => void out.push({ ok, no }));
  const { me, kept } = member(timers, { web });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  me.set("~/ask", "q");
  me.set("~/sources/p", post);
  await settled();
  // past its minute, what it asks changed and changed back, asked to run and then changed while the first is out: nothing
  // is sent beside it
  await move(POST_GAP + 5_000);
  me.set("~/ask", "another");
  await settled();
  me.set("~/ask", "q");
  await settled();
  me.run("p");
  await settled();
  me.set("~/sources/p", { ...post, credential: "b" });
  await move(10 * POST_GAP);
  expect(out.length).toBe(1);
  // answered, the one running now keeps the answer, and it counts as sent
  out[0]!.ok("south");
  await move(10 * POST_GAP);
  expect([out.length, me.get("~/answer"), kept.get("p")!.done]).toEqual([1, "south", true]);
  // not answered, the one running now asks again, within its minute
  me.set("~/ask", "r");
  await settled();
  me.run("p");
  await settled();
  out[1]!.no(new Error("a.example answered 401: it refused the credential"));
  await settled();
  expect(out.length).toBe(2);
  await move(POST_GAP);
  expect(out.length).toBe(3);
  out[2]!.ok("west");
  await settled();
  expect(me.get("~/answer")).toBe("west");
  // changed to post elsewhere while it is out, what the old address answers is no answer to it: it asks the new one
  me.set("~/ask", "s");
  await move(POST_GAP);
  me.set("~/sources/p", { ...post, url: "https://b.example/" });
  await settled();
  out[3]!.ok("from the old address");
  await settled();
  expect([out.length, me.get("~/answer")]).toEqual([4, "west"]);
  await move(POST_GAP);
  out[4]!.ok("from the new");
  await settled();
  expect([out.length, me.get("~/answer")]).toEqual([5, "from the new"]);
  // its headers said in another order, or case, are the same: the answer to them is its answer
  me.set("~/sources/p", { ...post, headers: { "x-a": "1", "x-b": "2" } });
  me.set("~/ask", "t");
  await move(POST_GAP);
  me.set("~/sources/p", { ...post, headers: { "X-B": "2", "x-a": "1" } });
  await settled();
  out[5]!.ok("the same");
  await move(10 * POST_GAP);
  expect([out.length, me.get("~/answer")]).toEqual([6, "the same"]);
});

test("an answer that comes as its post's entry is changed is kept by the one after it, and not asked for again", async () => {
  const { timers, move } = clock();
  let asked = 0;
  const { me, cells, kept } = member(timers, { web: () => Promise.resolve(`answer ${++asked}`) });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  // changed as each answer is about to be kept: twice, so the one after it can't keep it either
  const changes: Json[] = [
    { ...post, headers: {} },
    { ...post, credential: "b" },
  ];
  const set = cells.set.bind(cells);
  cells.set = async (...of) => {
    const change = changes.shift();
    if (change) me.set("~/sources/p", change);
    return set(...of);
  };
  me.set("~/ask", "q");
  me.set("~/sources/p", post);
  await settled();
  await move(10 * POST_GAP);
  expect([asked, me.get("~/answer"), me.why("p"), kept.get("p")!.done]).toEqual([1, "answer 1", undefined, true]);
  // and goes on from there
  me.set("~/ask", "r");
  await move(POST_GAP);
  expect([asked, me.get("~/answer")]).toEqual([2, "answer 2"]);
  // changed to ask elsewhere, that answer is no answer to it: it asks there
  changes.push({ ...post, url: "https://b.example/" });
  me.set("~/ask", "s");
  await move(POST_GAP);
  expect([asked, me.get("~/answer")]).toEqual([3, "answer 2"]);
  await move(POST_GAP);
  expect([asked, me.get("~/answer")]).toEqual([4, "answer 4"]);
});

test("a post changed as what it asks is asks as it is now; one taken away is answered nothing, and added again asks anew", async () => {
  const { timers, move } = clock();
  const out: { url: string; body: string; answer: (v: Json) => void }[] = [];
  const web: Web = (url, _, sent) => new Promise((answer) => void out.push({ url, body: sent!.body, answer }));
  const { me, stop, cells } = member(timers, { web });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  me.set("~/ask", 1);
  me.set("~/sources/p", post);
  await settled();
  out[0]!.answer("one");
  await move(POST_GAP);
  stop();
  const again = sources(cells, timers, reach({ web }));
  // both changed before either is heard: nothing is sent to the address it had
  me.set("~/ask", 2);
  me.set("~/sources/p", { ...post, url: "https://b.example/" });
  await settled();
  expect(out.slice(1).map(({ url, body }) => [url, body])).toEqual([["https://b.example/", "2"]]);
  me.rm("~/sources/p");
  await settled();
  out[1]!.answer("two");
  await settled();
  me.set("~/sources/p", { ...post, url: "https://b.example/" });
  await move(POST_GAP);
  expect([me.get("~/answer"), out.length]).toEqual(["one", 3]);
  out[2]!.answer("two, asked again");
  await settled();
  expect(me.get("~/answer")).toBe("two, asked again");
  again();
});

test("an answer that can't be kept, to a post whose source was started again while it was out, says why", async () => {
  const { timers } = clock();
  let answer = (_: Json) => {};
  const { me, fault } = member(timers, { web: () => new Promise((ok) => (answer = ok)) });
  me.set("~/ask", "q");
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  await settled();
  me.run("p");
  await settled();
  fault.on = true;
  answer("south");
  await settled();
  expect([me.why("p"), me.get("~/answer")]).toEqual(["the disk is full", undefined]);
});

test("a post the store can't keep isn't sent, nor counted in its credential's day", async () => {
  const { timers } = clock();
  let n = 0;
  const { me, fault, days, kept } = member(timers, { web: () => Promise.resolve(++n) });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", credential: "a" };
  me.set("~/ask", "q");
  fault.on = true;
  me.set("~/sources/one", { ...post, into: "~/one" });
  await settled();
  fault.on = false;
  await settled();
  expect([n, me.why("one"), kept.has("one")]).toEqual([0, "the disk is full", false]);
  me.set("~/sources/two", { ...post, into: "~/two" });
  await settled();
  expect([n, days.get("a")!.posts]).toEqual([1, 1]);
});

test("a credential's hundred a day are all its sources', those due at once and those since taken away among them", async () => {
  const { timers, move } = clock();
  let n = 0;
  const { me, days } = member(timers, { web: () => Promise.resolve(++n) });
  days.set("a", { day: timers.now().getTime(), posts: POSTS_A_DAY - 1 });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", credential: "a" };
  me.set("~/ask", "q");
  me.set("~/sources/one", { ...post, into: "~/one" });
  me.set("~/sources/two", { ...post, into: "~/two" });
  await settled();
  const spent = `your sources posted with a ${POSTS_A_DAY} times today: they post with it again a day after the first of them`;
  expect([n, me.why("one"), me.why("two")]).toEqual([1, undefined, spent]);
  // the one that posted taken away, and another made: the day's are spent still, and with another credential they aren't
  me.rm("~/sources/one");
  me.set("~/sources/three", { ...post, into: "~/three" });
  me.set("~/sources/four", { ...post, into: "~/four", credential: "b" });
  await settled();
  expect([n, me.why("three"), me.get("~/four")]).toEqual([2, spent, 2]);
  // nothing left to ask, it says so no more; the day up, the rest ask with no one writing
  me.set("~/sources/two", { ...post, into: "~/two", from: "~/none" });
  await settled();
  expect(me.why("two")).toBeUndefined();
  await move(86_400_000);
  expect([n, me.why("three"), me.get("~/three")]).toEqual([3, undefined, 3]);
});

test("a post whose from goes back to what was answered, or goes, before its minute is up, is late no more", async () => {
  const { timers, move } = clock();
  let n = 0;
  const { me, behind } = member(timers, { web: () => Promise.resolve(++n) });
  const says = () => behind.get("~/answer");
  const late = "asked, and not answered yet";
  me.set("~/ask", "q");
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  await settled();
  me.set("~/ask", "r");
  await settled();
  expect([n, says()]).toEqual([1, late]);
  me.set("~/ask", "q");
  await settled();
  // late no more, its minute up or not
  expect(says()).toBeUndefined();
  await move(POST_GAP);
  expect([n, says()]).toEqual([1, undefined]);
  // its minute up, a change is posted at once; the next waits, and goes before it is asked
  me.set("~/ask", "s");
  await settled();
  expect([n, says()]).toEqual([2, undefined]);
  me.set("~/ask", "t");
  await settled();
  expect([n, says()]).toEqual([2, late]);
  me.rm("~/ask");
  await move(POST_GAP);
  expect([n, says()]).toEqual([2, undefined]);
});

test("a post sent and not answered isn't sent again by a server started again, which says so, until from changes", async () => {
  const { timers, move } = clock();
  let n = 0;
  const never: Web = () => (n++, new Promise(() => {}));
  const { me, stop, cells } = member(timers, { web: never });
  me.set("~/ask", "q");
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  await settled();
  expect([n, me.why("p")]).toEqual([1, undefined]);
  stop();
  const again = sources(cells, timers, reach({ web: () => Promise.resolve(++n) }));
  await move(10 * POST_GAP);
  expect([n, me.why("p")]).toEqual([
    1,
    "the server stopped before its answer came: it may have been charged for, and is asked again once from changes",
  ]);
  me.set("~/ask", "r");
  await settled();
  expect([n, me.why("p"), me.get("~/answer")]).toEqual([2, undefined, 2]);
  again();
});

test("a post with a credential that may not says why, sends and counts nothing, and goes once it may", async () => {
  const { timers } = clock();
  let n = 0;
  let held: string | undefined = "a may not post";
  const { me, kept, hears } = member(timers, { web: () => Promise.resolve(++n), mayNot: () => held });
  me.set("~/ask", "q");
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  await settled();
  expect([n, me.why("p"), kept.has("p")]).toEqual([0, "a may not post", false]);
  held = undefined;
  for (const hear of hears) hear();
  await settled();
  expect([n, me.why("p"), me.get("~/answer")]).toEqual([1, undefined, 1]);
  // held again, then with nothing to ask: it says why no more
  held = "a may not post";
  me.set("~/ask", "r");
  await settled();
  expect(me.why("p")).toBe("a may not post");
  me.set("~/ask", "q");
  await settled();
  expect([n, me.why("p")]).toEqual([1, undefined]);
});

test("a server started again says what a source last said until it works; and one past the twentieth says what it leaves unfed", async () => {
  const { timers, move } = clock();
  let up = false;
  const web: Web = () => (up ? Promise.resolve("here") : Promise.reject(new Error("a.example answered 500")));
  const { me, stop, cells, behind } = member(timers, { web });
  me.set("~/sources/f", { kind: "fetch", url: "https://a.example/", at: "0 10 * * *", into: "~/x" });
  await settled();
  await move(3_660_000);
  expect(me.why("f")).toBe("a.example answered 500");
  stop();
  const again = sources(cells, timers, reach({ web }));
  await settled();
  expect(me.why("f")).toBe("a.example answered 500");
  up = true;
  await move(86_400_000);
  expect([me.why("f"), me.get("~/x")]).toEqual([undefined, "here"]);
  for (let i = 0; i < MAX_SOURCES; i++)
    me.set(`~/sources/a${String(i).padStart(2, "0")}`, { kind: "cron", every: 60_000, into: `~/t${i}` });
  await settled();
  const most = `at most ${MAX_SOURCES} sources run`;
  expect([me.why("f"), behind.get("~/x")]).toEqual([most, most]);
  again();
});

test("what a source can't say is let go: the store says why, and nothing is left unhandled", async () => {
  const { timers } = clock();
  const { me, fault } = member(timers);
  fault.say = true;
  me.set("~/sources/bad", { kind: "clock", into: "~/x" });
  me.set("~/sources/tick", { kind: "cron", every: 1000, into: "~/now" });
  await settled();
  expect([me.why("bad"), me.get("~/now")]).toEqual([undefined, "2026-12-21T08:59:30.000Z"]);
});
