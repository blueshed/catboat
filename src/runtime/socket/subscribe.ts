// The subscribe (docs/spec.md, runtime 1): a doc is read to fill a page with as it is served, and opened by the page's
// socket, from when each change in it is told; until the last page that has it closes it.
import { of, soon, type Step } from "../../store/step.ts";
import { docKey, viewOf, type Who } from "../../store/store.ts";
import type { OnStore } from "../on-store.ts";
import type { Thing } from "../read/json.ts";
import { type Whole } from "../read/parts.ts";
import type { queryOn } from "../read/query.ts";
import type { openDocs } from "../tell/delta.ts";
import { opening } from "../tell/open-doc.ts";
import type { publishing } from "../tell/publish.ts";
import type { telling } from "../tell/tell.ts";
import type { Socket } from "../who/auth.ts";
import { gone, type pagesOn } from "../who/pages.ts";

/** How long a doc filled into a page as it was served is kept for its socket to open, in ms. */
const KEPT = 60_000;

/** A doc opened: its top-level things, as the page is to have them, and its `rev`. */
export type Opened = { top: Thing[]; rev: string };
type Then = (now: Opened) => void;

export function subscribing(
  { sqlite, local }: OnStore,
  { partsOf, whole }: ReturnType<typeof queryOn>,
  docs: ReturnType<typeof openDocs>,
  { check }: Pick<ReturnType<typeof pagesOn>, "check">,
  { deliver, deliverRead }: Pick<ReturnType<typeof publishing>, "deliver" | "deliverRead">,
  teller: Pick<ReturnType<typeof telling>, "written" | "tell" | "tellTheRest" | "inTurn" | "isBusy" | "keepTime">,
) {
  const { opened } = docs;

  /** Docs filled into pages, for their sockets to open without asking again, if nothing is written meanwhile. */
  const filled = new Map<string, { gen: number; at: number; now: Whole }>();
  const takeFill = (key: string) => {
    const fill = filled.get(key);
    filled.delete(key);
    return fill?.gen === docs.gen() && (!local || local.touched.still()) ? fill.now : undefined;
  };

  /** Read a doc to fill a page with. */
  function* fill(me: Who, doc: string): Step<Whole> {
    const asked = docs.gen();
    const read = yield* whole(me, doc, docs.seen());
    const at = performance.now();
    for (const [key, f] of filled) if (at - f.at > KEPT) filled.delete(key);
    filled.set(docKey(me, doc), { gen: asked, at, now: read });
    return read;
  }

  /** Keep a doc as open, from what was read of it at `gen`. `then` is given it in the same moment, before more can be told
   * of it. */
  function keepOpen(me: Who, doc: string, read: Whole, gen: number, then?: Then): Opened {
    const key = docKey(me, doc);
    const [o, top] = opening(me, doc, read, gen, opened.get(key));
    opened.set(key, o);
    teller.keepTime();
    const now = { top, rev: read.rev };
    then?.(now);
    return now;
  }

  /** Open a doc where the store answers at once, so nothing is written as it is read. */
  function* openNow(me: Who, doc: string, ws?: Socket, then?: Then): Step<Opened | undefined> {
    const key = docKey(me, doc);
    // what is kept of the doc is made anew below, so the other pages that have it are told first what they are behind on
    if (opened.size && local && !local.touched.still()) yield* teller.tell(teller.written());
    const was = opened.get(key);
    if (was && docs.isBehind(was)) {
      if (yield* check()) {
        yield* docs.mark(teller.written());
        teller.tellTheRest();
      }
      if (opened.get(key) === was) yield* deliver([was]);
    }
    if (ws && gone(ws)) return;
    return keepOpen(me, doc, takeFill(key) ?? (yield* whole(me, doc, docs.seen())), docs.gen(), then);
  }

  /** The same, where it answers later. */
  async function openLater(me: Who, doc: string, ws?: Socket, then?: Then): Promise<Opened | undefined> {
    const key = docKey(me, doc);
    const isGone = () => ws && gone(ws);
    if (isGone()) return;
    const fill = takeFill(key);
    const asked = docs.gen();
    const read = fill ?? (await soon(whole(me, doc, docs.seen())));
    if (isGone()) return;
    const was = opened.get(key);
    if (docs.gen() === asked && !(was && (teller.isBusy() || was.rev !== read.rev)))
      return keepOpen(me, doc, read, asked, then);
    // something was written as it was read, or another page has the doc open and is being told of it: so it is read again
    // in turn, and that page told what is new. Out of turn, one of the two would be left as it was
    return teller.inTurn(async () => {
      if (isGone()) return;
      const read = await soon(whole(me, doc));
      const [part] = await soon(partsOf(viewOf(doc)));
      if (opened.has(key)) await soon(check());
      if (isGone()) return;
      const was = opened.get(key);
      if (was) await soon(deliverRead(was, read, !!part?.sort));
      return keepOpen(me, doc, read, docs.gen(), then);
    });
  }

  /** Open a doc for someone, its changes told from here on. Undefined: the page that asked (`ws`) has gone. */
  function* open(me: Who, doc: string, ws?: Socket, then?: Then): Step<Opened | undefined> {
    return sqlite ? yield* openNow(me, doc, ws, then) : yield* of(openLater(me, doc, ws, then));
  }

  function close(me: Who, docs: string[]) {
    for (const doc of docs) {
      const key = docKey(me, doc);
      const o = opened.get(key);
      if (o && --o.n <= 0) opened.delete(key);
    }
  }

  return { fill, open, close };
}
