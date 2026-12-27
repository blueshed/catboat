// The write (docs/spec.md, runtime 6 and 8): given to the doc's view, whose triggers answer it, and what it changed told
// before it is answered.
import { of, type Step } from "../../store/step.ts";
import { type Who } from "../../store/store.ts";
import { FencedError, refusal, RevokedError, Unchanged, validateWrite, type Write } from "../../store/write.ts";
import type { OnStore } from "../on-store.ts";
import type { Told } from "../tell/compare.ts";
import type { telling } from "../tell/tell.ts";
import type { Auth, Socket } from "../who/auth.ts";

export function writingTo(
  { store, run }: OnStore,
  { whoHas, current, renewed, wrote: used }: Pick<Auth, "whoHas" | "current" | "renewed" | "wrote">,
  { tellAll, watcher }: Pick<ReturnType<typeof telling>, "tellAll" | "watcher">,
) {
  /** Whether the page that is writing still may, asked again as its write is kept: it may have waited its turn. */
  function* pageMay(ws: Socket, me: Who, tx?: unknown, wrote?: boolean): Step<boolean> {
    if (String(yield* current(ws, tx)) === String(me)) return true;
    // its own write replaced its link
    if (wrote) ws.data.next = (yield* renewed(me, tx)) ?? undefined;
    return false;
  }
  /** The same, of the agent that is writing. */
  function* agentMay(link: string, me: Who, tx?: unknown): Step<boolean> {
    return String(yield* whoHas(link, true, tx)) === String(me);
  }

  /** Write to a doc: no key adds, no fields deletes, and else its fields change. Refused, it throws the app's words. It
   * answers what was told. `by` is the page that wrote; `link`, the link an agent came with. */
  return function* write(me: Who, msg: Write, by?: Socket, link?: string): Step<Told[]> {
    validateWrite(msg);
    let may: Parameters<typeof store.write>[3];
    if (by) may = (tx, wrote) => run(pageMay(by, me, tx, wrote));
    else if (link != null) may = (tx) => run(agentMay(link, me, tx));
    let out;
    try {
      out = yield* of(store.write(me, msg, watcher, may));
    } catch (e) {
      if (e instanceof FencedError || e instanceof RevokedError) throw e;
      throw new Error(refusal(e), { cause: e });
    }
    if ("no" in out) throw new Error(out.no);
    if (!out.wrote) throw new Unchanged();
    const told = yield* of(tellAll(out.wrote, { writer: me, by }));
    if (by) used(by);
    return told;
  };
}
