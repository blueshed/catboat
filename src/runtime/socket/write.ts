// Writes to a doc: gives the write to the doc's view, whose triggers do the work, and tells everybody what it changed before
// answering. (`docs/spec.md`, runtime 6 and 8.)
import { waitFor } from "../../store/in-write.ts";
import type { Invalidation } from "../../store/invalidation.ts";
import { type Who, type Writer } from "../../store/store.ts";
import { FencedError, refusal, RevokedError, Unchanged, validateWrite, type Write } from "../../store/write.ts";
import type { OnStore } from "../store-kind.ts";
import type { Told } from "../tell/compare.ts";
import type { Teller } from "../tell/tell.ts";
import { turns } from "../tell/turns.ts";
import type { Auth, Socket } from "../who/auth.ts";

export type DocWriter = ReturnType<typeof createDocWriter>;

export function createDocWriter(
  { store }: OnStore,
  { whoHas, current, renewed, wrote }: Pick<Auth, "whoHas" | "current" | "renewed" | "wrote">,
  { tellWrite, watcher }: Pick<Teller, "tellWrite" | "watcher">,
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

  return { write: writeInTurn, done };

  /** Write to a doc. With no key it adds a thing, with no fields it removes one, and otherwise it changes one. Answers what was
   * told, or throws the app's reason for refusing. `page` is the page that wrote, and `link` the agent's link, if either did. */
  function writeInTurn(who: Who, msg: Write, page?: Socket, link?: string): Promise<Told[]> {
    // one at a time, so that each answers what it changed itself
    return inTurn(() => write(who, msg, page, link));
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
