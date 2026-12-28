// Decides when pages are told of what was written. After each write, whoever wrote it is told first. While any doc is open,
// it also looks every second for what another program wrote to the database, and every minute at docs that show the time.
// (`docs/spec.md`, runtime 8 to 10.)
//
//   tellWrite      a write through the loop, by an agent or by code, which is waiting to hear what it changed
//   tellWrites     writes that pages sent, told together: a page hears only that its write is done
//   tell           what else was written, by whoever waits until it is told
//   tellSoon       a write that nobody here waits for: another server's, or one by code. Those of one moment are told together
//   catchUp        what code or another program wrote straight to the database, looked for every second
//   tellTheRest    the docs that a write left for later, because so many were open
//   tellLater      what couldn't be told: it is kept in `untold`, and told at the next second
import { EVERYTHING, type Invalidation, merge, NOTHING } from "../../store/invalidation.ts";
import { type Watcher, type Who } from "../../store/store.ts";
import { isStoreGone } from "../../store/write.ts";
import type { OnStore } from "../store-kind.ts";
import type { Pages } from "../who/pages.ts";
import type { Told } from "./compare.ts";
import type { OpenDocs } from "./delta.ts";
import type { OpenDoc } from "./open-doc.ts";
import type { Publisher } from "./publish.ts";
import { turns } from "./turns.ts";

/** A write is answered once this many other docs have been told of it. If there are more, they are told after it, for a few ms at
 * a time so that other work gets its turn. */
const TOLD_BEFORE_ANSWER = 32;
const TELL_FOR = 10;
const MINUTE = 60_000;

export type Teller = ReturnType<typeof createTeller>;

export function createTeller(
  { docStore, sqlite, local, unavailable }: OnStore,
  openDocs: OpenDocs,
  { closeShutOut }: Pick<Pages, "closeShutOut">,
  { deliver, kept, takeTold }: Pick<Publisher, "deliver" | "kept" | "takeTold">,
) {
  // one write is told at a time, so that no doc is read for one while it is being told of another
  const { inTurn, isBusy, done } = turns();

  /** What was written to a store of this process's own and hasn't been told: by code, or by another connection. */
  const takeWritten = () => local?.touched.takeChanges() ?? NOTHING;

  /** Tell every page what was written, in turn. */
  const tell = (what: Invalidation, writer?: Who) => inTurn(() => tellOrLater(what, writer == null ? [] : [writer]));

  /** Make a write, and tell every page of it. Answers what was told from the moment it was kept, whichever telling told it, as one
   * that was asked for before may read what it changed, and tell that first. On a store of this process's own no other can, as
   * the write is made in the same turn. Elsewhere it may take long, and the others are told while it is made. */
  async function tellWrite(make: (kept: () => void) => Promise<Invalidation>, writer: Who): Promise<Told[]> {
    try {
      const what = local ? undefined : await make(kept);
      return await inTurn(async () => {
        await tellOrLater(what ?? (await make(kept)), [writer]);
        return takeTold();
      });
    } catch (e) {
      takeTold(); // it wasn't kept after all, and nobody is to be answered
      throw e;
    }
  }

  /** Make some writes, and tell every page of them once. `make` answers what they changed, and who wrote those that were kept. As
   * `tellWrite` does, it makes them in the turn they are told in where no other process writes, and before it elsewhere. */
  async function tellWrites(make: () => Promise<{ what: Invalidation; writers: Who[] }>): Promise<void> {
    const made = local ? undefined : await make();
    await inTurn(async () => {
      const { what, writers } = made ?? (await make());
      if (writers.length) await tellOrLater(what, writers);
    });
  }

  /** It never fails: the write is already kept, so what can't be told now is told a second later. */
  const tellOrLater = (what: Invalidation, writers: Who[]) => tellNow(what, writers).catch((e) => tellLater(e, what));

  async function tellNow(what: Invalidation, writers: Who[]) {
    const anyLeft = await closeShutOut(what);
    await openDocs.markStale(anyLeft ? merge(what, takeWritten()) : what);
    const wrote = new Set(writers.map(String));
    const isWriters = (o: OpenDoc) => wrote.has(String(o.who));
    const behind = openDocs.behind();
    const others = behind.filter((o) => !isWriters(o));
    await deliver(behind.filter(isWriters));
    if (sqlite && others.length > TOLD_BEFORE_ANSWER) tellTheRest();
    else await deliver(others);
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
    if (openDocs.byKey.size && local && !local.touched.isUnchanged()) await tell(takeWritten());
  };

  /** Close the pages that may hear no more. An app can show who is here, so the docs that do are told. */
  async function closeShutOutPages() {
    if (!(await closeShutOut())) return;
    await openDocs.markStale(takeWritten());
    tellTheRest();
  }

  let isRestDue = false;
  /** Tell the docs that a write left behind because it had many to tell. */
  function tellTheRest() {
    if (isRestDue) return;
    isRestDue = true;
    setTimeout(() => {
      isRestDue = false;
      void safely(() => inTurn(tellSome));
    });
  }
  async function tellSome() {
    const until = performance.now() + TELL_FOR;
    await closeShutOutPages();
    const behind = openDocs.askable();
    for (const docs of Map.groupBy(behind, (o) => o.view).values()) {
      await deliver(docs);
      if (performance.now() > until) break;
    }
    // go on until none is left. Telling these can leave more behind, where a view turns out to have changed
    if (behind.length) tellTheRest();
  }

  const watcher: Watcher = (tables, what) =>
    tellSoon(what ?? (tables.includes("*") ? EVERYTHING : { ...NOTHING, tables }));
  const unwatch = docStore.watch(watcher, () => tellSoon(EVERYTHING));

  let ticker: Timer | undefined;
  let lastMinute = 0;
  function stopTicking() {
    clearInterval(ticker);
    ticker = undefined;
  }
  function tick() {
    if (!openDocs.byKey.size || unavailable()) return stopTicking();
    const clock = Date.now() - lastMinute >= MINUTE;
    if (clock) lastMinute = Date.now();
    void safely(async () => {
      if (!clock && !untold && !local?.touched.othersWrote()) return;
      const what = merge(untold ?? NOTHING, takeWritten());
      untold = undefined;
      tellSoon({ ...what, clock });
    });
  }

  return {
    tell,
    tellWrite,
    tellWrites,
    catchUp,
    closeShutOutPages,
    inTurn,
    isBusy,
    /** Tell what code wrote straight to the database, which no watcher hears of. Settles once it is told. */
    changed: () => safely(async () => tell(local ? takeWritten() : EVERYTHING)),
    /** Hears from the store of every write but those made through a doc, which `tellWrite` and `tellWrites` make. */
    watcher,
    /** Look every second for what else was written, until no doc is open. */
    startTicking() {
      if (ticker) return;
      lastMinute = Date.now();
      ticker = setInterval(tick, 1000);
      ticker.unref();
    },
    /** Stop, once what is being told has been. */
    async stop() {
      stopTicking();
      unwatch();
      while (gathered || isBusy()) await done();
    },
  };
}
