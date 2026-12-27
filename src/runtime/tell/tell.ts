// When what was written is told (docs/spec.md, runtime 8 to 10): after each write, the writer first; and, while a doc is
// open, each second and each minute, for what was written by other means and what reads the clock.
import { EVERYTHING, type Invalidation, merged, NOTHING } from "../../store/invalidation.ts";
import { now, type Soon, soon, type Step } from "../../store/step.ts";
import { type Watcher, type Who } from "../../store/store.ts";
import { isStoreGone } from "../../store/write.ts";
import type { OnStore } from "../on-store.ts";
import type { Socket } from "../who/auth.ts";
import type { pagesOn } from "../who/pages.ts";
import type { Told } from "./compare.ts";
import type { openDocs } from "./delta.ts";
import type { OpenDoc } from "./open-doc.ts";
import type { publishing } from "./publish.ts";

/** How many other docs are told of a write before it is answered. More are told after, a view at a time, for a few ms
 * (`TURN`) before whatever else is waiting has its go. */
const AT_ONCE = 32;
const TURN = 10;
const MINUTE = 60_000;

/** Whose write is told: the writer, and the page they wrote by. */
type By = { writer?: Who; by?: Socket };

export function telling(
  { docStore, sqlite, local, unavailable }: OnStore,
  docs: ReturnType<typeof openDocs>,
  { check }: Pick<ReturnType<typeof pagesOn>, "check">,
  { deliver }: Pick<ReturnType<typeof publishing>, "deliver">,
) {
  /** What was written to a store in this process and not told yet: by code, or by another connection. */
  const written = () => local?.touched.take() ?? NOTHING;

  /** Tell every page what was written, whoever wrote it (`writer`, by their page `by`) first. */
  function* tell(what: Invalidation, { writer, by }: By = {}): Step<Told[]> {
    if (unavailable()) return [];
    const left = yield* check(what, by);
    yield* docs.mark(left ? merged(what, written()) : what);
    const isTheirs = (o: OpenDoc) => writer != null && String(o.who) === String(writer);
    const late = docs.behind();
    const others = late.filter((o) => !isTheirs(o));
    const told = yield* deliver(late.filter(isTheirs));
    if (sqlite && others.length > AT_ONCE) tellTheRest();
    else told.push(...(yield* deliver(others)));
    return told;
  }

  /** What couldn't be told, to be told again a second later. */
  let untold: Invalidation | undefined;
  /** Something failed that is nobody's to catch: a write already kept is answered done whatever telling it meets, and a
   * timer's error would end the process. */
  function notTold(e: unknown, what: Invalidation) {
    // a server stopped with docs still open has nothing more to ask
    if (isStoreGone(e)) return rest();
    console.error("what changed couldn't be told:", (e as Error).message);
    untold = merged(untold ?? NOTHING, what);
  }
  const orNotTold = (f: () => void) => {
    try {
      f();
    } catch (e) {
      notTold(e, NOTHING);
    }
  };

  let last: Promise<unknown> = Promise.resolve();
  let turns = 0;
  /** On PostgreSQL, what is told is worked out one at a time: nothing else is asked or told of an open doc meanwhile. */
  function inTurn<T>(f: () => Promise<T>): Promise<T> {
    turns++;
    const next = last.then(f).finally(() => turns--);
    last = next.catch(() => {});
    return next;
  }

  /** Tell what was written, now on SQLite and in turn on PostgreSQL. It doesn't fail (`notTold`). */
  function tellAll(what: Invalidation, to?: By): Soon<Told[]> {
    const none = (e: unknown): Told[] => (notTold(e, what), []);
    if (!sqlite) return inTurn(() => soon(tell(what, to))).catch(none);
    try {
      return now(tell(what, to));
    } catch (e) {
      return none(e);
    }
  }
  let waiting: Invalidation | undefined;
  /** The same, for what nobody waits for. On PostgreSQL, what comes in one go is told together. */
  function tellSoon(what: Invalidation) {
    if (sqlite) return void tellAll(what);
    if (!waiting)
      queueMicrotask(() => {
        void tellAll(waiting!);
        waiting = undefined;
      });
    waiting = merged(waiting ?? NOTHING, what);
  }

  let resting = true;
  /** Tell the docs left behind by a write that had many to tell, a view at a time. */
  function tellTheRest() {
    if (!resting) return;
    resting = false;
    setTimeout(() => {
      resting = true;
      const until = performance.now() + TURN;
      orNotTold(() => {
        // whoever has gone since changes who is present
        if (now(check())) now(docs.mark(written()));
        const late = docs.askable();
        for (const its of Map.groupBy(late, (o) => o.view).values()) {
          now(deliver(its));
          if (performance.now() > until) break;
        }
        // until none is: one asked may find its view has other parts now, which leaves more behind
        if (late.length) tellTheRest();
      });
    });
  }

  const watcher: Watcher = (tables, what) =>
    tellSoon(what ?? (tables.includes("*") ? EVERYTHING : { ...NOTHING, tables }));
  const unwatch = docStore.watch(watcher, () => tellSoon(EVERYTHING));

  let ticking: Timer | undefined;
  let minute = 0;
  function rest() {
    clearInterval(ticking);
    ticking = undefined;
  }
  /** While a doc is open: each second, tell what another connection wrote and what couldn't be told; each minute, ask again
   * what reads the clock. */
  function tick() {
    if (!docs.opened.size || unavailable()) return rest();
    const clock = Date.now() - minute >= MINUTE;
    if (clock) minute = Date.now();
    orNotTold(() => {
      if (!clock && !untold && !local?.touched.others()) return;
      const what = merged(untold ?? NOTHING, written());
      untold = undefined;
      tellSoon({ ...what, clock });
    });
  }

  return {
    written,
    tell,
    tellAll,
    tellTheRest,
    inTurn,
    /** Whether anything is being told, or waits its turn. */
    isBusy: () => turns > 0,
    /** Something was written that no watcher is told of: by code, straight to the database. */
    changed: () => orNotTold(() => tellSoon(local ? written() : EVERYTHING)),
    changedAsync: async () => void (await tellAll(local ? written() : EVERYTHING)),
    /** What the store tells of a write; and one of catboat's own is told by who made it instead (`tellAll`). */
    watcher,
    /** A doc is open: tell it what comes by other means too, until none is. */
    keepTime() {
      if (ticking) return;
      minute = Date.now();
      ticking = setInterval(tick, 1000);
      ticking.unref();
    },
    /** Stop, once what is being told is. */
    async stop() {
      rest();
      unwatch();
      await last;
    },
  };
}
