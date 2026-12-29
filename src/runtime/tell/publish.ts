// Sends what is new in a doc to every page that has it open. (`docs/spec.md`, runtime 10.)
import type { Server } from "bun";

import { docKey } from "../../store/store.ts";
import { type Whole } from "../read/parts.ts";
import type { Socket } from "../who/auth.ts";
import type { Pages } from "../who/pages.ts";
import type { Told } from "./compare.ts";
import { type News, type OpenDocs, restorer } from "./delta.ts";
import { accept, changesInWhole, type OpenDoc } from "./open-doc.ts";

export type Publisher = ReturnType<typeof createPublisher>;

/** `relay` is sent everything in place of the pages, if there is one. */
export function createPublisher(
  { byKey, askAgain }: Pick<OpenDocs, "byKey" | "askAgain">,
  { closeShutOutSince }: Pick<Pages, "closeShutOutSince">,
  relay?: (told: Told) => void | Promise<void>,
) {
  let server: Pick<Server<Socket["data"]>, "publish"> | undefined;

  async function publish(told: Told[]) {
    for (const change of told) {
      if (relay) await relay(change);
      else {
        const { who, doc, ...said } = change;
        server?.publish(docKey(who, doc), JSON.stringify({ doc, ...said }));
      }
    }
  }

  /** Send what is new in these docs, as `findNews` finds it, and answer it. A page that has been shut out by then is closed first, as
   * what was found may have been written since. If that fails, each doc is put back as it was, so that its pages
   * are told the next time. Being told a thing twice does a page no harm. */
  async function deliver(
    docs: OpenDoc[],
    findNews: (docs: OpenDoc[]) => News | Promise<News> = askAgain,
  ): Promise<Told[]> {
    if (!docs.length) return [];
    const putBack = restorer(docs);
    try {
      const { told: found, readAt } = await findNews(docs);
      if (found.length) await closeShutOutSince(readAt || undefined);
      // a doc closed meanwhile has nobody to tell, and one opened again since has been sent whole
      const isStillOpen = (o: OpenDoc) => byKey.get(docKey(o.who, o.doc)) === o;
      const closed = new Set(docs.filter((o) => !isStillOpen(o)).map((o) => docKey(o.who, o.doc)));
      const news = found.filter(({ who, doc }) => !closed.has(docKey(who, doc)));
      await publish(news);
      return news;
    } catch (e) {
      putBack();
      throw e;
    }
  }

  return {
    deliver,
    /** Send what is new in one doc that has just been read whole. */
    deliverRead: (o: OpenDoc, now: Whole, sorted: boolean) =>
      deliver([o], () => ({ told: accept(o, changesInWhole(o, now, sorted)) })),
    /** The server whose pages these are, known once the first page comes in. */
    setServer: (s: typeof server) => void (server = s),
  };
}
