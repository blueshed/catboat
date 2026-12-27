// The publish (docs/spec.md, runtime 10): what is new in each open doc, sent to every page that has it open.
import type { Server } from "bun";

import { docKey } from "../../store/store.ts";
import { type Whole } from "../read/parts.ts";
import type { Socket } from "../who/auth.ts";
import type { Told } from "./compare.ts";
import { asTheyAre, type openDocs } from "./delta.ts";
import { type OpenDoc, tellOf, wholeNews } from "./open-doc.ts";

/** `relay` is given what is told in place of the pages. */
export function publishing(
  { opened, askAgain }: ReturnType<typeof openDocs>,
  relay?: (told: Told) => void | Promise<void>,
) {
  let server: Pick<Server<Socket["data"]>, "publish"> | undefined;

  async function publish(told: Told[]) {
    if (relay) for (const t of told) await relay(t);
    else for (const { who, doc, ...t } of told) server?.publish(docKey(who, doc), JSON.stringify({ doc, ...t }));
    return told;
  }

  /** Tell the pages with these docs open what `ask` finds new in them. If that fails, each doc is put back as it was, still
   * behind: a page told a thing twice puts it where it stands. */
  async function deliver(
    docs: OpenDoc[],
    ask: (docs: OpenDoc[]) => Told[] | Promise<Told[]> = askAgain,
  ): Promise<Told[]> {
    if (!docs.length) return [];
    const putBack = asTheyAre(docs);
    try {
      const told = await ask(docs);
      // one closed meanwhile and opened again has been sent whole since
      const isClosed = (o: OpenDoc) => opened.get(docKey(o.who, o.doc)) !== o;
      const gone = new Set(docs.filter(isClosed).map((o) => docKey(o.who, o.doc)));
      return await publish(told.filter((t) => !gone.has(docKey(t.who, t.doc))));
    } catch (e) {
      putBack();
      throw e;
    }
  }

  return {
    deliver,
    /** The same of one doc, from what was just read of it whole. */
    deliverRead: (o: OpenDoc, now: Whole, sorted: boolean) => deliver([o], () => tellOf(o, wholeNews(o, now, sorted))),
    /** The server whose pages these are: known once the first of them comes in. */
    by: (s: typeof server) => void (server = s),
  };
}
