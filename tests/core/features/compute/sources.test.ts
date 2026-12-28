// A member's sources (`src/features/compute/sources/sources.ts`) run on cells of their own, kept here in memory, with a clock the test moves
// itself: a cron every so often and at a schedule, a bag of what a path was, a fetch and a doc (by what the server gives
// them to reach with), and an entry that can't run said on its own cell. `compute.test.ts` runs them on a store.
import { expect, onTestFinished, spyOn, test } from "bun:test";

import { CELL_NAME_WORDS } from "../../../../src/features/compute/cells/cells.ts";
import type { Json } from "../../../../src/features/compute/cells/shinko/formula.ts";
import { POSTS_A_DAY } from "../../../../src/features/compute/sources/kinds/post.ts";
import { LONGEST_CHAIN } from "../../../../src/features/compute/sources/kinds/source-run.ts";
import { MAX_SOURCES } from "../../../../src/features/compute/sources/source-entry.ts";
import type {
  CredentialDay,
  LastPost,
  SourceCells,
  SourceServices,
} from "../../../../src/features/compute/sources/source-types.ts";
import { runMemberSources } from "../../../../src/features/compute/sources/sources.ts";
import { LONGEST_TIMEOUT, TIMERS, type Timers } from "../../../../src/features/compute/sources/timers.ts";
import { until } from "../../../until.ts";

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

type Web = SourceServices["request"];
/** What the server does for sources that run on as they were, where a test says no more of it. */
const reach = (said: Partial<SourceServices> = {}): SourceServices => ({
  request: () => Promise.reject(new Error("nothing answers")),
  whyNotPost: () => undefined,
  credentialState: () => "",
  readDoc: (doc) => Promise.reject(new Error(`no doc called ${doc}`)),
  resumed: true,
  ...said,
});

/** A member's cells in memory, each change heard once it is in, as the store's commits are; and their sources run. */
function member(timers: Timers, said: Partial<SourceServices> = {}) {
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
  /** What the store refuses: every commit, what a source says, or a value. */
  const fault = { on: false, say: false, set: false };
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
  const days = new Map<string, CredentialDay>();
  /** How often each source has been asked to run at once. */
  const runs = new Map<string, number>();
  /** Why each cell isn't kept up, as the source that feeds it says. */
  const behind = new Map<string, string>();
  const say = (id: string, why?: string, into?: string, late?: boolean) => {
    if (why === undefined) errors.delete(id);
    else errors.set(id, why);
    const said = late ? "asked, and not answered yet" : why;
    if (into !== undefined && said === undefined) behind.delete(into);
    else if (into !== undefined && (values.get(`sources/${id}`) as { into?: Json } | undefined)?.into === into)
      behind.set(into, said!);
  };
  const cells: SourceCells = {
    lastPost: (id) => kept.get(id),
    credentialDay: (credential) => days.get(credential),
    commit: async (work) => {
      await Promise.resolve();
      if (fault.on) throw new Error("the disk is full");
      let set: { cell: string; depth: number } | undefined;
      const done = work({
        ...cells,
        set: (p, value, type, by) => {
          if (fault.set) throw new Error("a value is at most 5 MiB, as JSON");
          // as the store checks it: set only while its entry says what it said as it began
          if (JSON.stringify(values.get(`sources/${by.id}`)) !== by.entry) return false;
          values.set(path(p), value);
          at.set(path(p), timers.now().toISOString());
          setBy.set(path(p), by.id);
          types.set(path(p), type);
          behind.delete(p);
          set = { cell: path(p), depth: by.depth };
          return true;
        },
        report: say,
        recordPost: (id, post) => void kept.set(id, post),
        recordDay: (credential, day) => void days.set(credential, day),
      });
      told(set);
      return done;
    },
    entries: () =>
      [...values]
        .filter(([p]) => p.startsWith("sources/") && !p.slice("sources/".length).includes("/"))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([p, v]) => [p.slice("sources/".length), v, runs.get(p.slice("sources/".length)) ?? 0]),
    get: (p) => values.get(path(p)),
    valuesSince: (_, p) => [values.get(path(p))],
    lastSet: (id, p) => (setBy.get(path(p)) === id ? at.get(path(p)) : undefined),
    set: (...of) => cells.commit((on) => on.set(...of)),
    startChain: (id) => void asked.set(id, nth),
    takeChainDepth: (id, p) => {
      const since = asked.get(id) ?? 0;
      asked.set(id, nth);
      const deep = [...sets].filter(([cell, set]) => set.nth > since && (p === undefined || cell === path(p)));
      return Math.max(0, ...deep.map(([, { depth }]) => depth));
    },
    report: async (...of) => {
      await Promise.resolve();
      if (fault.on || fault.say) throw new Error("the disk is full");
      // as the store's, written and heard only where it says something else
      const was = JSON.stringify([...errors, ...behind]);
      say(...of);
      if (JSON.stringify([...errors, ...behind]) !== was) told();
    },
    onChange: (hear) => (hears.add(hear), () => void hears.delete(hear)),
    onEachCommit: (see) => (taps.add(see), () => void taps.delete(see)),
  };
  /** What the member writes, and reads. */
  const me = {
    set: (p: string, value: Json) => {
      values.set(path(p), value);
      setBy.delete(path(p));
      told();
    },
    rm: (p: string) => (values.delete(path(p)), setBy.delete(path(p)), told()),
    get: (p: string) => values.get(path(p)),
    type: (p: string) => types.get(path(p)),
    why: (id: string) => errors.get(id),
    /** Ask a source to run at once. */
    run: (id: string) => (runs.set(id, (runs.get(id) ?? 0) + 1), told()),
    /** A formula: `p` worked out from other cells. */
    formula: (p: string, work: () => Json) => (formulas.set(path(p), work), told()),
  };
  const stop = runMemberSources(cells, timers, reach(said));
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
  const again = runMemberSources(cells, timers, reach());
  await settled();
  expect(me.get("~/seen")).toEqual([1, 2, 3]);
  me.set("~/x", 4);
  await settled();
  expect(me.get("~/seen")).toEqual([2, 3, 4]);
  again();
  // a member's first, said after the server started, begins from what from is
  const theirs = runMemberSources(cells, timers, reach({ resumed: false }));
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
  fault.set = true;
  await move(1000);
  me.set("~/x", 1);
  await settled();
  expect([me.why("onto"), me.why("bagged")]).toEqual([
    "a value is at most 5 MiB, as JSON",
    "a value is at most 5 MiB, as JSON",
  ]);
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
  const { me } = member(timers, { request: web });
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
  const { me, stop, at, cells } = member(timers, { request: web });
  me.set("~/sources/rate", { kind: "fetch", url: "https://q.example/", every: 3_600_000, into: "~/rate" });
  await settled();
  expect([me.get("~/rate"), at.get("rate")]).toEqual([1, "2026-12-21T08:59:30.000Z"]);
  // the server stops, and starts again twenty minutes on: nothing is fetched until the hour is up
  stop();
  await move(20 * 60_000);
  const again = runMemberSources(cells, timers, reach({ request: web }));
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
  const late = runMemberSources(cells, timers, reach({ request: web }));
  await settled();
  expect(n).toBe(4);
  late();
  me.rm("~/rate");
  const emptied = runMemberSources(cells, timers, reach({ request: web }));
  await settled();
  expect([n, me.get("~/rate")]).toEqual([5, 5]);
  emptied();
  // set by hand since it last fetched, a start fetches at once: its every is from its own last set, not anyone's
  me.set("~/rate", 9);
  const edited = runMemberSources(cells, timers, reach({ request: web }));
  await settled();
  expect([n, me.get("~/rate")]).toEqual([6, 6]);
  edited();
  // a member's first sources, said after the server started, aren't resumed: each fetches at once
  const theirs = runMemberSources(cells, timers, reach({ request: web, resumed: false }));
  await settled();
  expect(n).toBe(7);
  theirs();
});

test("a source fed by what it sets stops, and says so; a doc source reads no cells, and a bag not its own into", async () => {
  const { timers } = clock();
  let sets = 0;
  // a doc that holds what the source sets, so each set reads anew
  const { me, cells } = member(timers, {
    readDoc: () => Promise.resolve({ things: { n: ++sets, at: me.get("~/loop") ?? null }, cells: true }),
  });
  me.set("~/sources/loop", { kind: "doc", doc: "mine", into: "~/loop" });
  await Bun.sleep(30);
  expect(sets).toBe(LONGEST_CHAIN + 1);
  expect(me.why("loop")).toBe(`it feeds itself, round about, ${LONGEST_CHAIN} times: it stops until it is changed`);
  expect(cells.get("~/loop")).toMatchObject({ n: LONGEST_CHAIN });
  me.set("~/sources/cells", { kind: "doc", doc: "cells/2", into: "~/theirs" });
  me.set("~/sources/self", { kind: "bag", from: "~/seen", into: "~/seen", keep: 3 });
  me.set("~/sources/under", { kind: "bag", from: "~/seen/0", into: "~/seen", keep: 3 });
  me.set("~/sources/up", { kind: "cron", every: 1000, into: "~/../sources/x" });
  await settled();
  expect(me.why("cells")).toBe("a doc source reads a doc of the app's: a formula reads cells");
  for (const id of ["self", "under"]) expect(me.why(id)).toBe("a bag keeps what another cell was, not its own into");
  expect(me.why("up")).toBe(`into is ~/ and ${CELL_NAME_WORDS}`);
});

test("a source reads and fills a cell whose name has spaces in it, as a formula reads one", async () => {
  const { timers } = clock();
  const { me } = member(timers);
  me.set("~/max wind", 3);
  me.set("~/sources/seen", { kind: "bag", from: "~/max wind", into: "~/winds seen/so far", keep: 2 });
  me.set("~/sources/edge", { kind: "bag", from: "~/max wind ", into: "~/x", keep: 2 });
  me.set("~/sources/onto", { kind: "bag", from: "~/max wind", into: "~/x ", keep: 2 });
  await settled();
  expect(me.get("~/winds seen/so far")).toEqual([3]);
  expect([me.why("seen"), me.why("edge"), me.why("onto")]).toEqual([
    undefined,
    "from is a path, as ~/now or /2/guests",
    `into is ~/ and ${CELL_NAME_WORDS}`,
  ]);
});

test("a fetch that fails says why, tries again, and takes the why away once it works", async () => {
  const { timers, move } = clock();
  let down = true;
  const web: Web = () => (down ? Promise.reject(new Error("q.example answered 503")) : Promise.resolve(7 as Json));
  const { me } = member(timers, { request: web });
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
  const { me } = member(timers, { request: web });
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
  const { me } = member(timers, { request: web });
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
    TIMERS.after(LONGEST_TIMEOUT * 2 + 5, () => ran++);
    expect(waits.map(([, ms]) => ms)).toEqual([LONGEST_TIMEOUT]);
    waits[0]![0]();
    waits[1]![0]();
    expect([waits.map(([, ms]) => ms), ran]).toEqual([[LONGEST_TIMEOUT, LONGEST_TIMEOUT, 5], 0]);
    waits[2]![0]();
    expect(ran).toBe(1);
  } finally {
    timeout.mockRestore();
  }
});

test("a source isn't said to feed itself for how often what it reads is changed, only for changing that itself", async () => {
  const { timers } = clock();
  let things = 0;
  const { me, cells } = member(timers, { readDoc: () => Promise.resolve({ things, cells: false }) });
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
  expect(me.why("round")).toBe(`it feeds itself, round about, ${LONGEST_CHAIN} times: it stops until it is changed`);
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
  const { me, stop, hears, fault } = member(timers, { readDoc: (doc) => read(doc) });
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
  fault.set = true;
  things = [];
  for (const hear of hears) hear();
  await settled();
  expect(me.why("list")).toBe("a value is at most 5 MiB, as JSON");
  // what wasn't kept is written at the next commit, though the doc is as it was then
  fault.set = false;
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
  const { timers } = clock();
  const posted: [string, string | undefined, Json][] = [];
  const web: Web = (url, credential, sent) => {
    posted.push([url, credential, sent]);
    const { messages } = JSON.parse(sent!.body) as { messages: { content: string }[] };
    return Promise.resolve({ content: [{ type: "text", text: `asked: ${messages[0]!.content}` }] });
  };
  const { me } = member(timers, { request: web });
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
  me.set("~/ask", ask("tide?"));
  await settled();
  expect([posted.length, me.get("~/answer")]).toEqual([2, { content: [{ type: "text", text: "asked: tide?" }] }]);
  // from taken away sends nothing; set as it was last sent, nothing either
  me.rm("~/ask");
  await settled();
  me.set("~/ask", ask("tide?"));
  await settled();
  expect(posted.length).toBe(2);
});

/** A member's post source and what it asks, its service answering as each test tells it. */
function asking(said: Partial<SourceServices> = {}) {
  const time = clock();
  const out: { url: string; credential?: string; body: string; ok: (v: Json) => void; no: (e: Error) => void }[] = [];
  const web: Web = (url, credential, sent) =>
    new Promise((ok, no) => void out.push({ url, credential, body: sent!.body, ok, no }));
  const own = member(time.timers, { request: web, ...said });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  own.me.set("~/ask", "q");
  own.me.set("~/sources/p", post);
  /** The server started again on the same cells, its posts answered as before. */
  const again = () => (
    own.stop(),
    void onTestFinished(runMemberSources(own.cells, time.timers, reach({ request: web, ...said })))
  );
  return { ...time, ...own, out, post, again };
}
const LATE = "asked, and not answered yet";
const LET_GO = "it was changed before its answer came, so that was let go. Run it to ask again";
const UNANSWERED = "its answer never came: it may have been charged for. Run it to ask again";
const DAY = 86_400_000;

test("a post that fails says why, and is sent again only as it is run, or asks something else", async () => {
  const t = asking();
  await settled();
  let commits = 0;
  t.cells.onEachCommit(() => commits++);
  const busy = "a.example answered 529";
  t.out[0]!.no(new Error(busy));
  await settled();
  // how it ended and what its cells say of that are one commit
  expect([commits, t.me.why("p"), t.behind.get("~/answer")]).toEqual([1, busy, busy]);
  // not for the time that passes, nor a server started again, nor its entry changed, or taken away and added again
  await t.move(DAY);
  t.again();
  await settled();
  t.me.set("~/sources/p", { ...t.post, url: "https://b.example/", headers: { "x-a": "1" } });
  await settled();
  expect([t.out.length, t.me.why("p"), t.behind.get("~/answer")]).toEqual([1, busy, busy]);
  t.me.rm("~/sources/p");
  await settled();
  t.me.set("~/sources/p", { ...t.post, url: "https://b.example/" });
  await settled();
  expect([t.out.length, t.me.why("p")]).toEqual([1, busy]);
  t.me.run("p");
  await settled();
  expect([t.out.length, t.out[1]!.url, t.me.why("p"), t.behind.get("~/answer")]).toEqual([
    2,
    "https://b.example/",
    undefined,
    LATE,
  ]);
  t.out[1]!.ok("south");
  await settled();
  expect([t.me.get("~/answer"), t.me.why("p"), t.behind.size]).toEqual(["south", undefined, 0]);
  t.me.set("~/ask", "r");
  await settled();
  expect(t.out.map(({ body }) => body)).toEqual(['"q"', '"q"', '"r"']);
});

test("a post sends nothing beside one that is out: run then, that is the one, and what it asks since is sent after", async () => {
  const t = asking();
  await settled();
  expect([t.out.length, t.behind.get("~/answer")]).toEqual([1, LATE]);
  t.me.run("p");
  await settled();
  expect([t.out.length, t.behind.get("~/answer")]).toEqual([1, LATE]);
  t.out[0]!.ok("south");
  await settled();
  expect([t.out.length, t.me.get("~/answer")]).toEqual([1, "south"]);
  t.me.set("~/ask", "r");
  await settled();
  for (const ask of ["s", "t"]) t.me.set("~/ask", ask);
  await settled();
  expect(t.out.length).toBe(2);
  t.out[1]!.ok("dry");
  await settled();
  expect([t.out.map(({ body }) => body), t.me.get("~/answer"), t.behind.get("~/answer")]).toEqual([
    ['"q"', '"r"', '"t"'],
    "dry",
    LATE,
  ]);
});

test("an answer goes to the entry that asked it alone, with the credential it asked with", async () => {
  let held = "one";
  const changes: ((t: ReturnType<typeof asking>) => void)[] = [
    (t) => t.me.set("~/sources/p", { ...t.post, credential: "b" }),
    (t) => (t.me.rm("~/sources/p"), t.me.set("~/sources/p", { ...t.post, into: "~/shared" })),
    (t) => t.me.set("~/sources/a", { kind: "bag", from: "~/none", into: "~/answer", keep: 1 }),
    () => (held = "another by the same name"),
  ];
  for (const change of changes) {
    const t = asking({ credentialState: () => held });
    await settled();
    change(t);
    await settled();
    t.out[0]!.ok("private");
    await settled();
    t.me.rm("~/sources/a");
    await settled();
    expect([t.me.get("~/answer") ?? [], t.me.get("~/shared"), t.out.length, t.me.why("p")]).toEqual([
      [],
      undefined,
      1,
      LET_GO,
    ]);
    t.me.run("p");
    await settled();
    expect(t.out.length).toBe(2);
  }
  // taken away, it is let go, and nothing is said of it
  const t = asking();
  await settled();
  t.me.rm("~/sources/p");
  t.out[0]!.ok("private");
  await settled();
  expect([t.me.get("~/answer"), t.me.why("p")]).toEqual([undefined, undefined]);
});

test("a post whose server stopped before its answer came says so, and isn't sent again till it is run", async () => {
  const t = asking();
  await settled();
  t.again();
  await t.move(DAY);
  expect([t.out.length, t.me.why("p"), t.behind.get("~/answer")]).toEqual([1, UNANSWERED, UNANSWERED]);
  t.me.run("p");
  await settled();
  t.out[1]!.ok("south");
  await settled();
  expect([t.out.length, t.me.why("p"), t.me.get("~/answer")]).toEqual([2, undefined, "south"]);
});

test("a credential is posted with a hundred times a day, by all its member's sources; one past that is run by its member", async () => {
  const t = asking();
  await settled();
  t.out[0]!.ok(1);
  await settled();
  expect(t.days.get("a")!.posts).toBe(1);
  t.days.set("a", { ...t.days.get("a")!, posts: POSTS_A_DAY - 1 });
  t.me.set("~/sources/two", { ...t.post, into: "~/two" });
  t.me.set("~/sources/three", { ...t.post, into: "~/three" });
  await settled();
  const most = "your sources posted with a 100 times today, the most they may. Run it a day after the first";
  expect([t.out.length, t.days.get("a")!.posts, t.me.why("three"), t.me.why("two")]).toEqual([2, 100, undefined, most]);
  // neither a day gone by nor a server started again sends it
  await t.move(DAY);
  t.again();
  await settled();
  expect([t.out.length, t.me.why("two")]).toEqual([2, most]);
  t.me.run("two");
  await settled();
  expect([t.out.length, t.days.get("a")!.posts]).toEqual([3, 1]);
});

test("a post fed by what it answers stops before it posts past the tenth, however slow its answers, and says so", async () => {
  for (const slow of [false, true]) {
    const { timers } = clock();
    const answers: (() => void)[] = [];
    let n = 0;
    const web: Web = (_url, _credential, sent) =>
      new Promise((ok) => (n++, answers.push(() => ok(JSON.parse(sent!.body) as Json)), slow || answers.pop()!()));
    const { me, cells, stop } = member(timers, { request: web });
    // a formula that reads the answer into what is asked
    me.formula("~/ask", () => ((me.get("~/answer") as number | undefined) ?? 0) + 1);
    me.set("~/sources/p", {
      kind: "post",
      url: "https://a.example/",
      from: "~/ask",
      into: "~/answer",
      credential: "a",
    });
    for (let i = 0; i < 25; i++) {
      answers.pop()?.();
      await settled();
    }
    const stops = [LONGEST_CHAIN, `it feeds itself, round about, ${LONGEST_CHAIN} times. Run it to go on`];
    expect([n, me.why("p")]).toEqual(stops);
    // nor does a server started again begin it again
    stop();
    onTestFinished(runMemberSources(cells, timers, reach({ request: web })));
    await settled();
    expect([n, me.why("p")]).toEqual(stops);
  }
});

test("a post the store can't record isn't sent, nor counted, and goes once it can; an answer it can't keep is said", async () => {
  const { timers } = clock();
  let n = 0;
  const { me, fault, days, kept } = member(timers, { request: () => Promise.resolve(++n) });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", credential: "a" };
  me.set("~/ask", "q");
  fault.on = true;
  me.set("~/sources/one", { ...post, into: "~/one" });
  await settled();
  expect([n, kept.has("one"), days.size]).toEqual([0, false, 0]);
  fault.on = false;
  me.set("~/other", 1);
  await settled();
  expect([n, days.get("a")!.posts, me.why("one")]).toEqual([1, 1, undefined]);
  // one it won't have, and one it can't write
  const t = asking();
  await settled();
  t.fault.set = true;
  t.out[0]!.ok("south");
  await settled();
  expect([t.me.why("p"), t.me.get("~/answer")]).toEqual(["a value is at most 5 MiB, as JSON", undefined]);
  t.fault.set = false;
  t.me.run("p");
  await settled();
  t.fault.on = true;
  t.out[1]!.ok("south");
  await settled();
  t.fault.on = false;
  t.me.set("~/other", 1);
  await settled();
  expect([t.me.why("p"), t.me.get("~/answer"), t.out.length]).toEqual([UNANSWERED, undefined, 2]);
});

test("a post said wrongly says why", async () => {
  const { timers } = clock();
  const web: Web = () => Promise.reject(new Error("api.anthropic.com answered 401"));
  const { me } = member(timers, { request: web });
  me.set("~/ask", "q");
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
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
    k: { ...post, into: "~/fourth", headers: { "x-a": "one", "X-A": "two" } },
  };
  for (const [id, entry] of Object.entries(said)) me.set(`~/sources/${id}`, JSON.parse(JSON.stringify(entry)) as Json);
  await settled();
  const headers =
    'headers are at most 8 names, each said once whatever its case, and their words, as { "anthropic-version": "2026-10-21" }, none of host, content-type, content-length, cookie, connection or transfer-encoding';
  expect(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"].map((id) => me.why(id))).toEqual([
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
    headers,
  ]);
});

test("a post with a credential that may not says why, sends and counts nothing, and goes once it may", async () => {
  const { timers } = clock();
  let n = 0;
  let held: string | undefined = "a may not post";
  const { me, kept, hears } = member(timers, { request: () => Promise.resolve(++n), whyNotPost: () => held });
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

test("a source asked to run runs at once, once: a post asks the same again, and a bag loses nothing", async () => {
  const { timers, move } = clock();
  let n = 0;
  const { me, days } = member(timers, { request: () => Promise.resolve(++n) });
  me.set("~/ask", "q");
  me.set("~/sources/p", { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" });
  me.set("~/sources/week", { kind: "cron", at: "0 9 1 1 *", into: "~/week" });
  await settled();
  expect([n, me.get("~/week")]).toEqual([1, undefined]);
  // the schedule is months away
  me.run("week");
  await settled();
  expect(me.get("~/week")).toBe("2026-12-21T08:59:30.000Z");
  // what was answered is asked again, and counted
  me.run("p");
  await settled();
  expect([n, me.get("~/answer"), days.get("a")!.posts]).toEqual([2, 2, 2]);
  await move(3_600_000);
  expect(n).toBe(2);
  me.set("~/sources/b", { kind: "bag", from: "~/ask", into: "~/asked", keep: 5 });
  await settled();
  me.set("~/ask", "r");
  await settled();
  me.run("b");
  await settled();
  expect(me.get("~/asked")).toEqual(["q", "r"]);
});

test("a wait keeps no process going whose server has stopped", async () => {
  const from = JSON.stringify(`${import.meta.dir}/../../../../src/features/compute/sources/timers.ts`);
  const p = Bun.spawn([process.execPath, "-e", `(await import(${from})).TIMERS.after(60_000, () => {})`], {
    timeout: 4000,
  });
  expect(await p.exited).toBe(0);
});

test("a server started again says what a source last said until it works; and one past the twentieth says what it leaves unfed", async () => {
  const { timers, move } = clock();
  let up = false;
  const web: Web = () => (up ? Promise.resolve("here") : Promise.reject(new Error("a.example answered 500")));
  const { me, stop, cells, behind } = member(timers, { request: web });
  me.set("~/sources/f", { kind: "fetch", url: "https://a.example/", at: "0 10 * * *", into: "~/x" });
  await settled();
  await move(3_660_000);
  expect(me.why("f")).toBe("a.example answered 500");
  stop();
  const again = runMemberSources(cells, timers, reach({ request: web }));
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
