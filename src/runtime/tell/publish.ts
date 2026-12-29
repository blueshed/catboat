// Sends what is new in a doc to every page that has it open. (`docs/spec.md`, runtime 10.)
import type { Server } from "bun";

import { type Step, waitFor } from "../../store/in-write.ts";
import { docKey, type Moment } from "../../store/store.ts";
import { type Whole } from "../read/parts.ts";
import type { OnStore } from "../store-kind.ts";
import type { Socket } from "../who/auth.ts";
import type { Pages } from "../who/pages.ts";
import type { Told } from "./compare.ts";
import { type OpenDocs } from "./delta.ts";
import { changesInWhole, type News, newsOf, type OpenDoc } from "./open-doc.ts";

export type Publisher = ReturnType<typeof createPublisher>;

/** `relay` is sent everything in place of the pages, if there is one. */
export function createPublisher(
  { store }: OnStore,
  { byKey, askAgain }: Pick<OpenDocs, "byKey" | "askAgain">,
  { askAfterAll, maySomeBeShut }: Pick<Pages, "askAfterAll" | "maySomeBeShut">,
  relay?: (told: Told) => void | Promise<void>,
) {
  let server: Pick<Server<Socket["data"]>, "publish"> | undefined;

  function publish({ told, keep }: News) {
    for (const { who, doc, ...said } of told) server?.publish(docKey(who, doc), JSON.stringify({ doc, ...said }));
    keep();
  }

  /** Send what is new in these docs, as `findNews` finds it, and answer it. The pages are asked after at the moment the docs are read, and
   * any that is shut out by then is closed before the others are sent what was read. If that fails, no doc is changed, so its pages are
   * told the next time. */
  async function deliver(
    docs: OpenDoc[],
    findNews: (at: Moment, docs: OpenDoc[]) => Step<News[]> = askAgain,
  ): Promise<Told[]> {
    if (!docs.length && !(await maySomeBeShut())) return [];
    const findShutOut = askAfterAll();
    const news = await store.atOneMoment(
      function* (at) {
        return { found: yield* findNews(at, docs), closeShutOut: yield* findShutOut(at) };
      },
      ({ found, closeShutOut }) => {
        closeShutOut();
        // a doc closed meanwhile has nobody to tell, and one opened again since has been sent whole
        const news = found.filter(({ o }) => byKey.get(docKey(o.who, o.doc)) === o);
        if (!relay) news.forEach(publish);
        return news;
      },
    );
    if (relay)
      for (const { told, keep } of news) {
        for (const change of told) await relay(change);
        keep();
      }
    return news.flatMap(({ told }) => told);
  }

  return {
    deliver,
    /** Send what is new in one doc that has just been read whole. */
    deliverRead: (o: OpenDoc, now: Whole, sorted: boolean) =>
      deliver([o], () => waitFor([newsOf(o, changesInWhole(o, now, sorted))])),
    /** The server whose pages these are, known once the first page comes in. */
    setServer: (s: typeof server) => void (server = s),
  };
}
