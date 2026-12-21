// A member's sources: what a formula can't do, run by the server for them and said as data, each in a cell of its own
// under `sources/` (`sources/<id>`; pips' cron and bag, as shinko's pips example has them, and a fetch and a doc). A
// formula is pure, so the time, what came before, what an address answers and what a doc holds come in here, into a
// cell, and formulas read them as any other cell:
//
//   { kind: "cron", every: 60000, into: "~/now" }      the time, as ISO text, into `into` at once and then every so
//                                                       many milliseconds (a second to a day)
//   { kind: "cron", at: "0 9 * * 1", into: "~/week" }  the time, at each minute the schedule says (`src/cron.ts`, in
//                                                       UTC)
//   { kind: "bag", from: "~/now", into: "~/seen", keep: 10 }
//                                                       `from`'s last `keep` values (1 to 500), the latest last, as a
//                                                       list in `into`: its value at each commit, begun with what
//                                                       `from` is, or, started again as it was, what it kept
//   { kind: "fetch", url, every: 60000, into: "~/aapl", credential: "finnhub" }
//                                                       what `url` answers (JSON, or its text), every so often or
//                                                       `at` a schedule, fetched by the server for the member, with
//                                                       their credential if one is named (`src/credentials.ts`); a
//                                                       server started again fetches once `every` has passed since
//                                                       it last set `into`, not at once, where no one has set it
//                                                       since; one that fails says why,
//                                                       keeps what it had, and tries again
//   { kind: "doc", doc: "list/1", into: "~/list" }     the doc's things as the member's agent reads it, through its
//                                                       own view, so no link; again each time a write changes how it
//                                                       reads
//
// `into` is the member's own (`~/…`), not under `~/sources`, and fed by one source; `from` is any path they can read.
// Each sets `into` with the type of what it holds (`text/plain` for the time and a fetch's words, `application/json`
// for the rest). One that can't run says why on its own cell (its `error`), and the rest run: at most 20, the first in
// the order they are kept, worked out again as they change. Each runs from when it is said until it is changed or taken
// away, the others running on as they were.
import { next, schedule } from "./cron.ts";
import type { Json } from "./shinko/formula.ts";

/** The most sources a member runs, of those they say, in the order they are kept. */
export const MAX_SOURCES = 20;
const SECOND = 1000;
const DAY = 86_400_000;
const MAX_KEEP = 500;

/** What tells the time, and waits: the platform's, or a test's, which moves time itself. */
export type Timers = { now: () => Date; after: (ms: number, run: () => void) => () => void };
/** The longest a timer waits at once: setTimeout takes a signed 32-bit count, and runs a longer one at once. */
export const LONGEST = 2 ** 31 - 1;
export const TIMERS: Timers = {
  now: () => new Date(),
  // a wait longer than a timer takes (a schedule a month off) is waited in steps
  after: (ms, run) => {
    let t: ReturnType<typeof setTimeout>;
    const wait = (left: number) =>
      (t = setTimeout(() => (left > LONGEST ? wait(left - LONGEST) : run()), Math.min(left, LONGEST)));
    wait(ms);
    return () => clearTimeout(t);
  },
};

type Cron = { kind: "cron"; every?: number; at?: string; into: string };
type Bag = { kind: "bag"; from: string; into: string; keep: number };
type Fetch = { kind: "fetch"; url: string; every?: number; at?: string; into: string; credential?: string };
type Doc = { kind: "doc"; doc: string; into: string };
type Source = Cron | Bag | Fetch | Doc;

/** What a doc source reads, as the member: a doc's things, through its own view. */
export type Docs = { read: (doc: string) => Json };

/** What a fetch source asks the server for: what `url` answers, fetched with the member's credential if named. */
export type Web = (url: string, credential?: string) => Promise<Json>;

/** A path of one's own, as a cell's name is (`src/compute.sql`): words, no ~, *, { or }, no part empty or a dot, and
 * not under `sources`. */
const OWN = /^~\/(?!sources(\/|$))(?!(.*\/)?\.\.?(\/|$))[^\s~*{}/]+(\/[^\s~*{}/]+)*$/;

/** An object's fields, or nothing for anything else. */
const fieldsOf = (v: Json) =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Json>) : undefined;

/** What an entry says, less the error said beside it, or why it can't run. A source an assembly needs is held to it
 * too (`src/needs.ts`). */
export function sourceOf(said: Json): Source | string {
  const entry = fieldsOf(said);
  if (!entry) return "a source is { kind: cron, bag, fetch or doc, … }";
  const { kind, into } = entry;
  if (typeof into !== "string" || !OWN.test(into)) return "into is a path of your own, ~/…, not under ~/sources";
  if (kind === "cron" || kind === "fetch") {
    const { every, at, url, credential } = entry;
    const size = kind === "cron" ? 3 : credential === undefined ? 4 : 5;
    if (Object.keys(entry).length !== size || (every === undefined) === (at === undefined))
      return kind === "cron"
        ? "a cron is { kind, every or at, into }"
        : "a fetch is { kind, url, every or at, into, credential? }";
    if (every !== undefined && (typeof every !== "number" || every < SECOND || every > DAY))
      return "every is milliseconds, 1000 (a second) to 86400000 (a day)";
    if (at !== undefined) {
      if (typeof at !== "string") return 'at is a schedule, as cron says it: "0 9 * * 1"';
      // one that never comes is said now: five years from any day hold every date a schedule can name
      try {
        next(schedule(at), new Date(0));
      } catch (e) {
        return (e as Error).message;
      }
    }
    if (kind === "cron") return entry as Cron;
    if (typeof url !== "string" || !/^https?:$/.test(URL.parse(url)?.protocol ?? ""))
      return "url is an http or https address";
    if (credential !== undefined && typeof credential !== "string") return "credential is a credential's name";
    return entry as Fetch;
  }
  if (kind === "bag") {
    const { from, keep } = entry;
    if (Object.keys(entry).length !== 4) return "a bag is { kind, from, into, keep }";
    if (typeof from !== "string" || !/^(~|\/(\d+|\*))\/[^\s]+$/.test(from))
      return "from is a path, as ~/now or /2/guests";
    if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 1 || keep > MAX_KEEP) return "keep is 1 to 500";
    if (from === into || from.startsWith(`${into}/`) || into.startsWith(`${from}/`))
      return "a bag keeps what another cell was, not its own into";
    return entry as Bag;
  }
  if (kind === "doc") {
    if (Object.keys(entry).length !== 3 || typeof entry.doc !== "string") return "a doc source is { kind, doc, into }";
    // the cells are what its own cell is among: a formula reads them
    if (/^cells(\/|$)/.test(entry.doc)) return "a doc source reads a doc of the app's: a formula reads cells";
    return entry as Doc;
  }
  return 'kind is "cron", "bag", "fetch" or "doc"';
}

/** Who sets a cell: the source by its id, as its entry said it (JSON text), and how many sets of sources, each heard
 * from the last, led to this one (1 for one a clock or a person's write began). */
export type By = { id: string; said: string; depth: number };

/** A member's cells, as their sources reach them: what each entry under `sources/` says, by its id; what a path holds
 * and when it was set; a cell set by a source, with its type if one is said, only while its entry says what it said;
 * why a source can't run, said on its own cell; each change to the store, heard once it is committed, with the
 * depth of the deepest source's set among what is heard (0 for none); and each commit told at once, one by one, for
 * what must see each (a bag), before those heard together. */
export type Cells = {
  entries(): [string, Json][];
  get(path: string): Json;
  /** When source `id` last set `path`, where none has set it since. */
  since(id: string, path: string): string | undefined;
  set(path: string, value: Json, type: string | undefined, by: By): Promise<unknown>;
  say(id: string, why: string | undefined): Promise<unknown>;
  heard(hear: (depth: number) => void): () => void;
  tap(see: () => void): () => void;
};

/** The most sets of sources, each heard from the last, that one change leads to: a source past it feeds itself, round
 * about, and stops until it is changed. */
export const DEEPEST = 10;

/** What each source sets its cell as: the time is words, and what a bag or a doc holds is JSON; a fetch's is JSON or
 * words, as it is answered. */
const TEXT = "text/plain";
const JSON_ = "application/json";

/** Run a member's sources, each from when it is said, until it is changed or taken away, and the rest as they were;
 * gives what stops them all. */
export function sources(
  cells: Cells,
  timers: Timers = TIMERS,
  { web, docs, resumed = true }: { web?: Web; docs?: Docs; resumed?: boolean } = {},
) {
  /** Each entry running, by its id: what it said, and what stops it. */
  const running = new Map<string, { said: string; stop: () => void }>();
  // a member's sources run as the server starts are resumed; those of a member who says their first, later, aren't
  let first = resumed;
  const time = () => timers.now().toISOString();
  /** Why an entry can't run, said on its cell, or taken away; what can't be said is the store's to say, not each
   * source's, and is let go. */
  const say = (id: string, why?: string) => void cells.say(id, why).catch(() => undefined);

  /** One entry's source, run: why it can't be, or what stops it. */
  function start(id: string, said: string, source: Source, starting: boolean): () => void {
    let live = true;
    const stops: (() => unknown)[] = [];
    const halt = () => {
      live = false;
      for (const stop of stops.splice(0)) void stop();
    };
    const says = (why?: string) => void (live && say(id, why));
    /** Run `work` every so often, at once or after `wait0` ms, or at each minute a schedule says, each time once the
     * last is done. */
    const repeat = ({ every, at }: { every?: number; at?: string }, work: () => Promise<unknown>, wait0?: number) => {
      const when = at === undefined ? undefined : schedule(at);
      const wait = () => (when ? next(when, timers.now()).getTime() - timers.now().getTime() : every!);
      const run = () => void work().then(() => live && stops.push(timers.after(wait(), run)));
      if (when) stops.push(timers.after(wait(), run));
      else if (wait0 === undefined) run();
      else stops.push(timers.after(wait0, run));
    };
    /** What a source sets, while it is still the one said, heard `depth` sets of sources after what began it: past the
     * deepest, it feeds itself and stops, and says so. */
    const set = (path: string, value: Json, type: string, depth = 0) => {
      if (!live) return Promise.resolve();
      if (depth >= DEEPEST) {
        says(`it feeds itself, round about, ${DEEPEST} times: it stops until it is changed`);
        halt();
        return Promise.resolve();
      }
      return cells.set(path, value, type, { id, said, depth: depth + 1 }).then(() => says());
    };
    const fails = (e: Error) => says(e.message);

    if (source.kind === "cron") repeat(source, () => set(source.into, time(), TEXT).catch(fails));
    else if (source.kind === "fetch") {
      if (!web) throw new Error("this server fetches nothing");
      // started again with the entry as it was, it waits out what is left of `every` since it last fetched, where its
      // cell still holds what it fetched then, set by no one since
      const at = Date.parse(cells.since(id, source.into) ?? "");
      const left =
        source.every !== undefined && starting && !Number.isNaN(at) && cells.get(source.into) !== undefined
          ? at + source.every - timers.now().getTime()
          : 0;
      repeat(
        source,
        () =>
          web(source.url, source.credential)
            .then((value) => set(source.into, value, typeof value === "string" ? TEXT : JSON_))
            .catch(fails),
        left > 0 ? left : undefined,
      );
    } else if (source.kind === "doc") {
      if (!docs) throw new Error("this server reads no docs");
      // what it has written is moved on once the write is kept: one refused is written again at the next commit
      let written: string | undefined;
      let writing: string | undefined;
      const look = (depth = 0) => {
        let now: string;
        try {
          now = JSON.stringify(docs.read(source.doc));
        } catch (e) {
          return fails(e as Error);
        }
        if (now === written || now === writing) return;
        writing = now;
        void set(source.into, JSON.parse(now) as Json, JSON_, depth)
          .then(() => (written = now), fails)
          .finally(() => writing === now && (writing = undefined));
      };
      look();
      stops.push(cells.heard(look));
    } else {
      const { from, into, keep } = source;
      // `from`'s values as it changes, the latest last, each commit's, seen as it is made; one taken away (no value) is
      // kept as nothing. Started again as it was, it goes on from what it kept
      const had = cells.get(into);
      let kept: Json[] = starting && Array.isArray(had) ? had.slice(-keep) : [];
      const first = cells.get(from);
      let seen = JSON.stringify(first);
      if (first !== undefined && seen !== JSON.stringify(kept.at(-1))) kept = [...kept, first].slice(-keep);
      let fresh = JSON.stringify(kept) !== JSON.stringify(had);
      const see = () => {
        const value = cells.get(from);
        const now = JSON.stringify(value);
        if (now === seen) return;
        seen = now;
        if (value === undefined) return;
        kept = [...kept, value].slice(-keep);
        fresh = true;
      };
      const write = (depth = 0) => {
        if (!fresh) return;
        fresh = false;
        void set(into, kept, JSON_, depth).catch(fails);
      };
      write();
      stops.push(cells.tap(see), cells.heard(write));
    }
    return halt;
  }

  /** Each entry as it is now, and which of them may run, worked out afresh: the first `MAX_SOURCES` in the order they
   * are kept, each `into` fed by the first that names it. One gone, changed or no longer let in is stopped; one new,
   * changed or let in now is started; the rest are left running. */
  function look() {
    const fed = new Set<string>();
    const now = cells.entries().map(([id, entry], i) => {
      let source = i < MAX_SOURCES ? sourceOf(entry) : `at most ${MAX_SOURCES} sources run`;
      if (typeof source !== "string")
        if (fed.has(source.into)) source = `${source.into} is fed by another source`;
        else fed.add(source.into);
      return { id, said: JSON.stringify(entry), source };
    });
    const may = new Map(now.map((e) => [e.id, e]));
    for (const [id, was] of running) {
      const is = may.get(id);
      if (!is || is.said !== was.said || typeof is.source === "string") {
        was.stop();
        running.delete(id);
      }
    }
    for (const { id, said, source } of now) {
      if (running.has(id)) continue;
      // why one can't run is said (once: what is said already isn't written again), and goes as it starts, before what
      // it says as it runs
      if (typeof source === "string") {
        say(id, source);
        continue;
      }
      try {
        say(id);
        running.set(id, { said, stop: start(id, said, source, first) });
      } catch (e) {
        say(id, (e as Error).message);
      }
    }
    first = false;
  }

  look();
  const unheard = cells.heard(look);
  return () => {
    unheard();
    for (const { stop } of running.values()) stop();
    running.clear();
  };
}
