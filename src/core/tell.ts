// Decides when pages are told of what was written. After each write, whoever wrote it is told first. While any doc is open,
// it also looks every second for what another program wrote to the database, and every minute at docs that show the time.
// (`docs/spec.md`, runtime 8 to 10.)
//
//   tellWrites     writes through the loop, whose writers are waiting: one by an agent or by code, or those that pages sent together
//   tell           what else was written, by whoever waits until it is told
//   tellSoon       a write that nobody here waits for: another server's, or one by code. Those of one moment are told together
//   catchUp        what code or another program wrote straight to the database, looked for every second
//   tellTheRest    the docs that a write left for later, because so many were open
//   tellLater      what couldn't be told: it is kept in `untold`, and told at the next second
import type { Server } from "bun";

import type { Told } from "./compare.ts";
import { type News, newsOf, type OpenDoc, type OpenDocs, textsOf } from "./delta.ts";
import { type Step, waitFor } from "./in-write.ts";
import type { Whole } from "./read.ts";
import {
  docKey,
  EVERYTHING,
  type Invalidation,
  isAny,
  merge,
  type Moment,
  NOTHING,
  type OnStore,
  type Watcher,
  type Who,
  written,
} from "./store.ts";
import type { Pages, Socket } from "./who.ts";
import { isStoreGone } from "./write.ts";

/** A write is answered once this many other docs have been told of it. If there are more, they are told after it, for a few ms at
 * a time so that other work gets its turn. */
const TOLD_BEFORE_ANSWER = 32;
const TELL_FOR = 10;
const MINUTE = 60_000;

export type Teller = ReturnType<typeof createTeller>;

export function createTeller(
  { docStore, sqlite, local, unavailable }: OnStore,
  openDocs: OpenDocs,
  { note }: { note: (what: Invalidation) => void },
  { deliver }: Pick<Publisher, "deliver">,
) {
  // one write is told at a time, so that no doc is read for one while it is being told of another
  const { inTurn, isBusy, done } = turns();

  /** What was written to a store of this process's own and hasn't been told: by code, or by another connection. */
  const takeWritten = () => local?.touched.takeChanges() ?? NOTHING;

  /** Tell every page what was written, in turn, and what code wrote straight to the database by then. That is taken only as it is
   * told: taken before, a telling still at work would find nothing written since it checked its pages. */
  const tell = (what: Invalidation) => inTurn(async () => void (await tellOrLater(merge(what, takeWritten()), [])));

  /** Tell every doc that is behind, and what couldn't be told before, in one turn. */
  const tellAll = () =>
    safely(() =>
      inTurn(async () => {
        const what = merge(untold ?? NOTHING, takeWritten());
        untold = undefined;
        if (isAny(what)) await tellOrLater(what, []);
        await deliver(openDocs.askable());
      }),
    );

  /** Make some writes, and tell every page of them once. `make` answers what they changed, and who asked for them. One who was refused
   * is told what there is to tell first too, as that may be why.
   * Answers what was told. On a store of this process's own they are made in the turn they are told in, so nothing is told
   * between. Elsewhere making them may take long, and the others are told meanwhile. */
  async function tellWrites(make: () => Promise<{ what: Invalidation; writers: Who[] }>): Promise<Told[]> {
    const made = local ? undefined : await make();
    return inTurn(async () => {
      const { what, writers } = made ?? (await make());
      return isAny(what) || openDocs.askable().length ? tellOrLater(what, writers) : [];
    });
  }

  /** It never fails: the write is already kept, so what can't be told now is told a second later. */
  const tellOrLater = (what: Invalidation, writers: Who[]) =>
    tellNow(what, writers).catch((e): Told[] => (tellLater(e, what), []));

  async function tellNow(what: Invalidation, writers: Who[]): Promise<Told[]> {
    note(what);
    await openDocs.markStale(what);
    const wrote = new Set(writers.map(String));
    const isWriters = (o: OpenDoc) => wrote.has(String(o.who));
    const behind = openDocs.askable();
    const others = behind.filter((o) => !isWriters(o));
    const theirs = behind.filter(isWriters);
    const isAll = !sqlite || others.length <= TOLD_BEFORE_ANSWER;
    if (!isAll) tellTheRest();
    const told = await deliver(isAll ? [...theirs, ...others] : theirs);
    // a page that was closed as that was told may have been somebody's last: that they left is told before the write is answered
    const left = takeWritten();
    return isAny(left) ? [...told, ...(await tellNow(left, []))] : told;
  }

  /** What was written and couldn't be told. The next tick tells it. */
  let untold: Invalidation | undefined;
  function tellLater(e: unknown, what: Invalidation) {
    if (isStoreGone(e)) return stopTicking();
    console.error("what changed couldn't be told:", (e as Error).message);
    untold = merge(untold ?? NOTHING, what);
  }
  /** Do some work whose failure nobody would catch, such as a timer's, which would end the process. */
  const safely = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (e) {
      tellLater(e, NOTHING);
    }
  };

  /** What `tellSoon` has been given in this moment, to be told as one. */
  let gathered: Invalidation | undefined;
  /** Tell what was written, when nobody waits for it. What is written in one go is told together. */
  function tellSoon(what: Invalidation) {
    if (!gathered)
      queueMicrotask(() => {
        void tell(gathered!);
        gathered = undefined;
      });
    gathered = merge(gathered ?? NOTHING, what);
  }

  /** Tell the docs open now what code wrote straight to the database, if it wrote anything. */
  const catchUp = async () => {
    if (openDocs.byKey.size && local && !local.touched.isUnchanged()) await tell(NOTHING);
  };

  /** Settles once the docs left behind are waiting for their turn, if there are any. */
  let restDue: Promise<void> | undefined;
  /** Tell the docs that a write left behind because it had many to tell. */
  function tellTheRest() {
    restDue ??= new Promise((resolve) =>
      setTimeout(() => {
        restDue = undefined;
        void safely(() => inTurn(tellSome));
        resolve();
      }),
    );
  }
  async function tellSome() {
    const behind = openDocs.askable();
    await deliver(behind, (at, docs) => openDocs.askAgain(at, docs, TELL_FOR));
    // go on until none is left. Telling these can leave more behind, where a view turns out to have changed
    if (behind.length) tellTheRest();
  }

  const watcher: Watcher = (tables, what) => tellSoon(written(tables, what));
  const unwatch = docStore.watch(watcher, () => tellSoon(EVERYTHING));

  let ticker: Timer | undefined;
  let lastMinute = 0;
  function stopTicking() {
    clearInterval(ticker);
    ticker = undefined;
  }
  function tick() {
    openDocs.readings.forget();
    if (!openDocs.byKey.size || unavailable()) {
      openDocs.readings.forget(); // and the last of them, as nothing will do it later
      return stopTicking();
    }
    const clock = Date.now() - lastMinute >= MINUTE;
    if (clock) lastMinute = Date.now();
    void safely(async () => {
      if (!clock && !untold && !local?.touched.othersWrote()) return;
      const what = untold ?? NOTHING;
      untold = undefined;
      tellSoon({ ...what, clock });
    });
  }

  return {
    tell,
    tellWrites,
    tellSoon,
    tellAll,
    catchUp,
    inTurn,
    isBusy,
    /** Tell what code wrote straight to the database, which no watcher hears of. Settles once it is told. */
    changed: () => safely(() => tell(local ? NOTHING : EVERYTHING)),
    /** Hears from the store of every write but those made through a doc, which `tellWrites` makes. */
    watcher,
    /** Look every second for what else was written, until no doc is open. */
    startTicking() {
      if (ticker) return;
      lastMinute = Date.now();
      ticker = setInterval(tick, 1000);
      ticker.unref();
    },
    /** Stop, once every doc that is behind has been told. */
    async stop() {
      stopTicking();
      unwatch();
      await tellAll();
      while (gathered || restDue || isBusy()) {
        await restDue;
        await done();
      }
    },
  };
}

// Turns: pieces of work done one at a time, in the order they were asked for.

export function turns() {
  let last: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  return {
    /** Do `work` once everything before it is done. If one piece fails, the next still runs. */
    inTurn: <T>(work: () => Promise<T>): Promise<T> => {
      waiting++;
      const mine = last.then(work).finally(() => waiting--);
      last = mine.catch(() => {});
      return mine;
    },
    /** Whether any work is being done, or is waiting. */
    isBusy: () => waiting > 0,
    /** Settles once nothing is being done or waiting, what was asked for meanwhile included. */
    done: async () => {
      while (waiting) await last;
    },
  };
}

// Sends what is new in a doc to every page that has it open. (`docs/spec.md`, runtime 10.)

export type Publisher = ReturnType<typeof createPublisher>;

/** `relay` is sent everything in place of the pages, if there is one. */
export function createPublisher(
  { store }: OnStore,
  { byKey, askAgain, readings }: Pick<OpenDocs, "byKey" | "askAgain" | "readings">,
  { askAfterAll, maySomeBeShut }: Pick<Pages, "askAfterAll" | "maySomeBeShut">,
  relay?: (told: Told) => void | Promise<void>,
) {
  let server: Pick<Server<Socket["data"]>, "publish"> | undefined;

  function publish({ told, keep }: News) {
    for (const { who, doc, ...said } of told) server?.publish(docKey(who, doc), JSON.stringify({ doc, ...said }));
    keep();
  }

  /** Send what is new in these docs, as `findNews` finds it, and answer it. The pages are asked after at the moment the docs are read, and
   * any that is shut out by then is closed before the others are sent what was read. If that fails, no doc is changed, so its pages are
   * told the next time. */
  async function deliver(
    docs: OpenDoc[],
    findNews: (at: Moment, docs: OpenDoc[]) => Step<News[]> = askAgain,
  ): Promise<Told[]> {
    if (!docs.length && !(await maySomeBeShut())) return [];
    const findShutOut = askAfterAll();
    const news = await store.atOneMoment(
      function* (at) {
        return { found: yield* findNews(at, docs), closeShutOut: yield* findShutOut(at) };
      },
      ({ found, closeShutOut }) => {
        closeShutOut();
        // a doc closed meanwhile has nobody to tell, and one opened again since has been sent whole
        const news = found.filter(({ o }) => byKey.get(docKey(o.who, o.doc)) === o);
        if (!relay) news.forEach(publish);
        return news;
      },
    );
    if (relay)
      for (const { told, keep } of news) {
        for (const change of told) await relay(change);
        keep();
      }
    return news.flatMap(({ told }) => told);
  }

  return {
    deliver,
    /** Send what is new in one doc that has just been read whole. */
    deliverRead: (o: OpenDoc, now: Whole) => deliver([o], () => waitFor([newsOf(o, { said: textsOf(now) }, readings)])),
    /** The server whose pages these are, known once the first page comes in. */
    setServer: (s: typeof server) => void (server = s),
  };
}
