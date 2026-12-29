// Writes to a doc: gives the write to the doc's view, whose triggers do the work, and tells everybody what it changed before
// answering. (`docs/spec.md`, runtime 6 and 8.)
import { AsyncLocalStorage } from "node:async_hooks";

import { waitFor } from "../../store/in-write.ts";
import { merge, NOTHING } from "../../store/invalidation.ts";
import { type DocAcross, docKey, type Who, type Writer } from "../../store/store.ts";
import {
  FencedError,
  OutOfReach,
  refusal,
  RevokedError,
  Unchanged,
  validateWrite,
  type Write,
} from "../../store/write.ts";
import type { OnStore } from "../store-kind.ts";
import type { Told } from "../tell/compare.ts";
import type { OpenDocs } from "../tell/delta.ts";
import { changesAcross } from "../tell/open-doc.ts";
import type { Teller } from "../tell/tell.ts";
import { turns } from "../tell/turns.ts";
import type { Auth, Socket } from "../who/auth.ts";
import type { Pages } from "../who/pages.ts";

/** Writes that pages sent are made for this long (ms), and then everybody is told of them, before more are made. */
const MAKE_FOR = 100;

export type DocWriter = ReturnType<typeof createDocWriter>;

type PageWrite = { who: Who; msg: Write; page: Socket; resolve: () => void; reject: (e: unknown) => void };

export function createDocWriter(
  { store, local }: OnStore,
  { whoHas, current, renewed, wrote }: Pick<Auth, "whoHas" | "current" | "renewed" | "wrote">,
  { whoIs }: Pick<Pages, "whoIs">,
  { byKey, isBehind }: Pick<OpenDocs, "byKey" | "isBehind">,
  { tellWrites, watcher }: Pick<Teller, "tellWrites" | "watcher">,
) {
  // a write waits its turn, and its link may stop working meanwhile, so the store asks who is writing as it makes the write
  async function fromPage(page: Socket, who: Who): Promise<Writer> {
    // its write before this one may have replaced its link, and not have been told
    if (page.data.next) await whoIs(page);
    return {
      who: (tx) => current(page, tx),
      *renew(tx) {
        const theirs = yield* waitFor(renewed(who, tx));
        if (theirs == null || theirs === page.data.link) return;
        // somebody may have several links, and have come by another that still opens it
        if (String(yield* waitFor(current(page, tx))) !== String(who)) page.data.next = theirs;
      },
    };
  }
  const fromAgent = (link: string): Writer => ({ who: (tx) => whoHas(link, true, tx) });

  const { inTurn, done: turnsDone } = turns();

  /** The pages' writes that wait for the same turn, until it comes or a write that isn't a page's is asked for. */
  let waiting: PageWrite[] | undefined;

  /** Settles once every write asked for so far is among those waiting for their turn. */
  let lastPlaced: Promise<void> = Promise.resolve();
  /** Whether what runs is an app's hearer of a write (`s.hear`). That write waits for it, so one of its own goes first. */
  const hearing = new AsyncLocalStorage<boolean>();
  let isStopped = false;

  return {
    write,
    writeFromPage,
    takePlace,
    whileHearing: <T>(hear: () => Promise<T>) => hearing.run(true, hear),
    /** Settles once every write asked for so far is made and told. */
    done: async () => {
      let placed;
      do await (placed = lastPlaced);
      while (placed !== lastPlaced);
      await turnsDone();
    },
    /** Make no more writes: the store is about to close. */
    stop: () => void (isStopped = true),
  };

  /** Give a write its place as it is asked for, though who asks may take long to know: so writes by pages, agents and code are made
   * in the order they were asked for. It goes on once `before` settles, and then says that it is `placed`. */
  function takePlace() {
    const { promise, resolve } = Promise.withResolvers<void>();
    const before = lastPlaced;
    lastPlaced = promise;
    return { before, placed: resolve };
  }

  /** Write to a doc. With no key it adds a thing, with no fields it removes one, and otherwise it changes one. Answers what it
   * changed in that doc, if `who` has it open, and what was told of the others as it was; or throws the app's reason for
   * refusing. `page` is the page that wrote, and `link` the agent's link, if either did. */
  async function write(who: Who, msg: Write, page?: Socket, link?: string): Promise<Told[]> {
    if (hearing.getStore()) return writeInTurn(who, msg, page, link);
    const { before, placed } = takePlace();
    await before;
    const writing = writeInTurn(who, msg, page, link);
    placed();
    return writing;
  }

  function writeInTurn(who: Who, msg: Write, page?: Socket, link?: string): Promise<Told[]> {
    // it is told alone, so that it answers what others were told of it. A page's write from now on comes after it
    waiting = undefined;
    return inTurn(() => writeAlone(who, msg, page, link));
  }

  /** Write to a doc for a page, which hears only that it is done, or why not. So the pages' writes that wait together are told
   * together. Settles once they are told. */
  async function writeFromPage(who: Who, msg: Write, page: Socket): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    if (!waiting) {
      const together: PageWrite[] = (waiting = []);
      void inTurn(async () => {
        if (waiting === together) waiting = undefined;
        while (together.length) await writeSome(together);
      });
    }
    waiting.push({ who, msg, page, resolve, reject });
    await promise;
    wrote(page);
  }

  /** Make the first of these writes, one after another, tell everybody of them once, and then answer each. One that is refused is
   * answered then too, as what it was refused for may be what one before it changed. */
  async function writeSome(together: PageWrite[]) {
    const answers: (() => void)[] = [];
    await tellWrites(async () => {
      const writers: Who[] = [];
      let what = NOTHING;
      const until = performance.now() + MAKE_FOR;
      do {
        const { who, msg, page, resolve, reject } = together.shift()!;
        writers.push(who);
        try {
          validateWrite(msg);
          what = merge(what, (await make(who, msg, await fromPage(page, who))).wrote);
          answers.push(resolve);
        } catch (e) {
          answers.push(() => reject(e));
        }
      } while (together.length && performance.now() < until);
      return { what, writers };
    });
    for (const answer of answers) answer();
  }

  async function writeAlone(who: Who, msg: Write, page?: Socket, link?: string): Promise<Told[]> {
    validateWrite(msg);
    const writer = page ? await fromPage(page, who) : link != null ? fromAgent(link) : {};
    let across: DocAcross | undefined;
    const told = await tellWrites(async () => {
      // the doc is read with the write where what is told of it may be more than this: another server, say, may change it again
      const open = byKey.get(docKey(who, msg.doc));
      const made = await make(who, msg, { ...writer, reads: open && (!local || isBehind(open)) });
      ({ across } = made);
      return { what: made.wrote, writers: [who] };
    });
    if (page) wrote(page);
    if (!across) return told;
    const own = docKey(across.who, across.doc);
    return [...changesAcross(across), ...told.filter((its) => docKey(its.who, its.doc) !== own)];
  }

  /** Make a write in the store. Answers what it changed. */
  async function make(who: Who, msg: Write, writer: Writer) {
    if (isStopped) throw new OutOfReach("the server has stopped, and nothing was written");
    let outcome;
    try {
      outcome = await store.write(who, msg, watcher, writer);
    } catch (e) {
      if (e instanceof FencedError || e instanceof RevokedError) throw e;
      throw new Error(refusal(e), { cause: e });
    }
    if ("no" in outcome) throw new Error(outcome.no);
    if (!outcome.wrote) throw new Unchanged();
    return { wrote: outcome.wrote, across: outcome.across };
  }
}
