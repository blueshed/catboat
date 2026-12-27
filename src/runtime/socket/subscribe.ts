// The subscribe (docs/spec.md, runtime 1): a doc is read to fill a page with as it is served, and opened by the page's
// socket, from when each change in it is told; until the last page that has it closes it.
import { docKey, viewOf, type Who } from "../../store/store.ts";
import type { Thing } from "../read/json.ts";
import { type Whole } from "../read/parts.ts";
import type { queryOn } from "../read/query.ts";
import type { OnStore } from "../store-kind.ts";
import type { openDocs } from "../tell/delta.ts";
import { opening } from "../tell/open-doc.ts";
import type { publishing } from "../tell/publish.ts";
import type { telling } from "../tell/tell.ts";
import type { Socket } from "../who/auth.ts";
import { gone } from "../who/pages.ts";

/** How long a doc filled into a page as it was served is kept for its socket to open, in ms. */
const KEPT = 60_000;

/** A doc opened: its top-level things, as the page is to have them, and its `rev`. */
export type Opened = { top: Thing[]; rev: string };
type Then = (now: Opened) => void;

export function subscribing(
  { local }: OnStore,
  { partsOf, whole }: ReturnType<typeof queryOn>,
  docs: ReturnType<typeof openDocs>,
  { deliverRead }: Pick<ReturnType<typeof publishing>, "deliverRead">,
  teller: Pick<ReturnType<typeof telling>, "catchUp" | "shutOut" | "inTurn" | "isBusy" | "keepTime">,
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
  async function fill(me: Who, doc: string): Promise<Whole> {
    const asked = docs.gen();
    const read = await whole(me, doc, docs.seen);
    const at = performance.now();
    for (const [key, f] of filled) if (at - f.at > KEPT) filled.delete(key);
    filled.set(docKey(me, doc), { gen: asked, at, now: read });
    return read;
  }

  /** Keep a doc as open, from what was read of it. `then` is given it in the same moment, before more can be told
   * of it. */
  function keepOpen(me: Who, doc: string, read: Whole, then?: Then): Opened {
    const key = docKey(me, doc);
    const [o, top] = opening(me, doc, read, opened.get(key));
    opened.set(key, o);
    teller.keepTime();
    const now = { top, rev: read.rev };
    then?.(now);
    return now;
  }

  /** Open a doc for someone, its changes told from here on. Undefined: the page that asked (`ws`) has gone. */
  async function open(me: Who, doc: string, ws?: Socket, then?: Then): Promise<Opened | undefined> {
    const key = docKey(me, doc);
    const isGone = () => ws && gone(ws);
    if (isGone()) return;
    await teller.catchUp();
    const asked = docs.gen();
    const read = takeFill(key) ?? (await whole(me, doc, docs.seen));
    if (isGone()) return;
    const was = opened.get(key);
    if (docs.gen() === asked && !(was && (teller.isBusy() || was.rev !== read.rev)))
      return keepOpen(me, doc, read, then);
    // something was written as it was read, or another page has the doc open and is being told of it: so it is read again
    // in turn, and that page told what is new. Out of turn, one of the two would be left as it was
    return teller.inTurn(async () => {
      if (isGone()) return;
      if (opened.has(key)) await teller.shutOut();
      const read = await whole(me, doc);
      const [part] = await partsOf(viewOf(doc));
      if (isGone()) return;
      const was = opened.get(key);
      if (was) await deliverRead(was, read, !!part?.sort);
      return keepOpen(me, doc, read, then);
    });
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
