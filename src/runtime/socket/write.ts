// The write (docs/spec.md, runtime 6 and 8): given to the doc's view, whose triggers answer it, and what it changed told
// before it is answered.
import { type Who, type Writer } from "../../store/store.ts";
import { FencedError, refusal, RevokedError, Unchanged, validateWrite, type Write } from "../../store/write.ts";
import type { OnStore } from "../store-kind.ts";
import type { Told } from "../tell/compare.ts";
import type { telling } from "../tell/tell.ts";
import { turns } from "../tell/turns.ts";
import type { Auth, Socket } from "../who/auth.ts";

export function writingTo(
  { store }: OnStore,
  { whoHas, current, renewed, wrote: used }: Pick<Auth, "whoHas" | "current" | "renewed" | "wrote">,
  { tellAll, watcher }: Pick<ReturnType<typeof telling>, "tellAll" | "watcher">,
) {
  /** Who a page is, asked as its write is kept, as it may have waited its turn; and what it goes on with, where its own
   * write replaced its link. */
  const page = (ws: Socket, me: Who): Writer => ({
    who: (tx) => current(ws, tx),
    async renew(tx) {
      if (String(await current(ws, tx)) !== String(me)) ws.data.next = (await renewed(me, tx)) ?? undefined;
    },
  });
  const agent = (link: string): Writer => ({ who: (tx) => whoHas(link, true, tx) });

  const { inTurn } = turns();

  /** Write to a doc: no key adds, no fields deletes, and else its fields change. Refused, it throws the app's words. It
   * answers what was told. `by` is the page that wrote; `link`, the link an agent came with. */
  return (me: Who, msg: Write, by?: Socket, link?: string): Promise<Told[]> =>
    // one at a time: each is kept and told before the next is made, so it answers what it told itself
    inTurn(() => write(me, msg, by, link));

  async function write(me: Who, msg: Write, by?: Socket, link?: string): Promise<Told[]> {
    validateWrite(msg);
    const writer = by ? page(by, me) : link != null ? agent(link) : undefined;
    let out;
    try {
      out = await store.write(me, msg, watcher, writer);
    } catch (e) {
      if (e instanceof FencedError || e instanceof RevokedError) throw e;
      throw new Error(refusal(e), { cause: e });
    }
    if ("no" in out) throw new Error(out.no);
    if (!out.wrote) throw new Unchanged();
    const told = await tellAll(out.wrote, { writer: me, by });
    if (by) used(by);
    return told;
  }
}
