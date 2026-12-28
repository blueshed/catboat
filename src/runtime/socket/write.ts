// Writes to a doc: gives the write to the doc's view, whose triggers do the work, and tells everybody what it changed before
// answering. (`docs/spec.md`, runtime 6 and 8.)
import { waitFor } from "../../store/in-write.ts";
import { type Invalidation, merge, NOTHING } from "../../store/invalidation.ts";
import { type Who, type Writer } from "../../store/store.ts";
import { FencedError, refusal, RevokedError, Unchanged, validateWrite, type Write } from "../../store/write.ts";
import type { OnStore } from "../store-kind.ts";
import type { Told } from "../tell/compare.ts";
import type { Teller } from "../tell/tell.ts";
import { turns } from "../tell/turns.ts";
import type { Auth, Socket } from "../who/auth.ts";

/** Writes that pages sent are made for this long (ms), and then everybody is told of them, before more are made. */
const MAKE_FOR = 100;

export type DocWriter = ReturnType<typeof createDocWriter>;

type PageWrite = { who: Who; msg: Write; page: Socket; resolve: () => void; reject: (e: unknown) => void };

export function createDocWriter(
  { store }: OnStore,
  { whoHas, current, renewed, wrote }: Pick<Auth, "whoHas" | "current" | "renewed" | "wrote">,
  { tellWrite, tellWrites, watcher }: Pick<Teller, "tellWrite" | "tellWrites" | "watcher">,
) {
  // a write waits its turn, and its link may stop working meanwhile, so the store asks who is writing as it makes the write
  const fromPage = (page: Socket, who: Who): Writer => ({
    who: (tx) => current(page, tx),
    *renew(tx) {
      const theirs = yield* waitFor(renewed(who, tx));
      if (theirs == null || theirs === page.data.link) return;
      // somebody may have several links, and have come by another that still opens it
      if (String(yield* waitFor(current(page, tx))) !== String(who)) page.data.next = theirs;
    },
  });
  const fromAgent = (link: string): Writer => ({ who: (tx) => whoHas(link, true, tx) });

  const { inTurn, done } = turns();

  /** The pages' writes that wait for the same turn, until it comes or a write that isn't a page's is asked for. */
  let waiting: PageWrite[] | undefined;

  return { write: writeInTurn, writeFromPage, done };

  /** Write to a doc. With no key it adds a thing, with no fields it removes one, and otherwise it changes one. Answers what was
   * told, or throws the app's reason for refusing. `page` is the page that wrote, and `link` the agent's link, if either did. */
  function writeInTurn(who: Who, msg: Write, page?: Socket, link?: string): Promise<Told[]> {
    // it is made and told alone, so that it answers what it changed itself. A page's write from now on comes after it
    waiting = undefined;
    return inTurn(() => write(who, msg, page, link));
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
        try {
          validateWrite(msg);
          what = merge(what, await make(who, msg, fromPage(page, who)));
          writers.push(who);
          answers.push(resolve);
        } catch (e) {
          answers.push(() => reject(e));
        }
      } while (together.length && performance.now() < until);
      return { what, writers };
    });
    for (const answer of answers) answer();
  }

  async function write(who: Who, msg: Write, page?: Socket, link?: string): Promise<Told[]> {
    validateWrite(msg);
    const writer = page ? fromPage(page, who) : link != null ? fromAgent(link) : {};
    const told = await tellWrite((kept) => make(who, msg, { ...writer, kept }), who);
    if (page) wrote(page);
    return told;
  }

  /** Make a write in the store. Answers what it changed. */
  async function make(who: Who, msg: Write, writer: Writer): Promise<Invalidation> {
    let outcome;
    try {
      outcome = await store.write(who, msg, watcher, writer);
    } catch (e) {
      if (e instanceof FencedError || e instanceof RevokedError) throw e;
      throw new Error(refusal(e), { cause: e });
    }
    if ("no" in outcome) throw new Error(outcome.no);
    if (!outcome.wrote) throw new Unchanged();
    return outcome.wrote;
  }
}
