// Opens a doc for a page. The doc is first put in the page's HTML as it is served (`fill`), then opened by the page's websocket
// (`open`). From then on the page is told of each change, until it closes the doc. (`docs/spec.md`, runtime 1.)
import { docKey, viewOf, type Who } from "../../store/store.ts";
import type { Thing } from "../read/json.ts";
import { type Whole } from "../read/parts.ts";
import type { Reader } from "../read/query.ts";
import type { OnStore } from "../store-kind.ts";
import type { OpenDocs } from "../tell/delta.ts";
import { openDoc } from "../tell/open-doc.ts";
import type { Publisher } from "../tell/publish.ts";
import type { Teller } from "../tell/tell.ts";
import type { Socket } from "../who/auth.ts";
import { isGone, type Pages } from "../who/pages.ts";

/** How long (ms) a doc put in a page's HTML is remembered, for the page's websocket to open. */
const REMEMBER_FILLED = 60_000;

/** A doc just opened: its top-level things, and its `rev`. */
export type Opened = { top: Thing[]; rev: string };
type OnOpened = (doc: Opened) => void;

export type Subscriber = ReturnType<typeof createSubscriber>;

export function createSubscriber(
  { local }: OnStore,
  { partsOf, readDoc }: Reader,
  openDocs: OpenDocs,
  { isStillIn }: Pick<Pages, "isStillIn">,
  { deliverRead }: Pick<Publisher, "deliverRead">,
  teller: Pick<Teller, "catchUp" | "closeShutOutPages" | "inTurn" | "isBusy" | "startTicking">,
) {
  const { byKey, writeCount, textsRead } = openDocs;

  /** Docs put in pages' HTML, so that a page's websocket can open one without reading it again if nothing was written since. */
  const filled = new Map<string, { writes: number; at: number; doc: Whole }>();
  const takeFilled = (key: string) => {
    const fill = filled.get(key);
    filled.delete(key);
    const isCurrent = fill !== undefined && fill.writes === writeCount() && (!local || local.touched.isUnchanged());
    return isCurrent ? fill.doc : undefined;
  };

  /** Read a doc to put in a page's HTML. */
  async function fill(who: Who, name: string): Promise<Whole> {
    const writes = writeCount();
    const doc = await readDoc(who, name, textsRead);
    const at = performance.now();
    for (const [key, old] of filled) if (at - old.at > REMEMBER_FILLED) filled.delete(key);
    filled.set(docKey(who, name), { writes, at, doc });
    return doc;
  }

  /** Open a doc for somebody, and call `onOpened` before anything more can be told of it. Answers undefined if the page that
   * asked (`ws`) has gone. */
  async function open(who: Who, doc: string, ws?: Socket, onOpened?: OnOpened): Promise<Opened | undefined> {
    const key = docKey(who, doc);
    const hasLeft = () => ws && isGone(ws);
    // whose the page is was asked before the doc was read, and it may have been written since they were shut out
    const isShutOut = async () => ws && !(await isStillIn(ws));

    function keepOpen(read: Whole): Opened {
      const [o, top] = openDoc(who, doc, read, byKey.get(key));
      byKey.set(key, o);
      teller.startTicking();
      const opened = { top, rev: read.rev };
      onOpened?.(opened);
      return opened;
    }

    if (hasLeft()) return;
    await teller.catchUp();
    const writes = writeCount();
    const read = takeFilled(key) ?? (await readDoc(who, doc, textsRead));
    if (await isShutOut()) return;
    const already = byKey.get(key);
    const isInStep = !already || (!teller.isBusy() && already.rev === read.rev);
    if (writeCount() === writes && isInStep) return keepOpen(read);

    // something was written while it was read, or another page of theirs has it open and hasn't been told all of it. So wait
    // for a turn, read it again, and tell that page what is new, or one of the two would be left out of date
    return teller.inTurn(async () => {
      if (hasLeft()) return;
      if (byKey.has(key)) await teller.closeShutOutPages();
      const latest = await readDoc(who, doc);
      const [part] = await partsOf(viewOf(doc));
      if (await isShutOut()) return;
      const other = byKey.get(key);
      if (other) await deliverRead(other, latest, !!part?.sort);
      if (hasLeft()) return;
      return keepOpen(latest);
    });
  }

  function close(who: Who, docs: string[]) {
    for (const doc of docs) {
      const key = docKey(who, doc);
      const o = byKey.get(key);
      if (o && --o.pages <= 0) byKey.delete(key);
    }
  }

  return { fill, open, close };
}
