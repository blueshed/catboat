// The delta (docs/spec.md, runtime 9): the docs that are open, which of them a write may have changed, and what is new in
// each, asked of the store again. How two readings of a doc are compared is in `src/runtime/tell/open-doc.ts`.
import { couldChange, type Invalidation } from "../../store/invalidation.ts";
import { type Again, docKey } from "../../store/store.ts";
import { readWhole, type Seen } from "../read/parts.ts";
import type { queryOn } from "../read/query.ts";
import type { OnStore } from "../store-kind.ts";
import type { Said, Told } from "./compare.ts";
import { type OpenDoc, partsNews, tellOf, wholeNews } from "./open-doc.ts";

/** What is kept of some open docs now, as a way to put it back. */
export const asTheyAre = (docs: OpenDoc[]) => {
  const was = docs.map(({ stale, parts, rev, kept }) => ({ stale: new Set(stale), parts, rev, kept }));
  return () => docs.forEach((o, i) => Object.assign(o, was[i]));
};

export function openDocs({ store }: OnStore, { partsOf, count, countOf }: ReturnType<typeof queryOn>) {
  /** Each open doc, by whose it is and its name (`docKey`). */
  const opened = new Map<string, OpenDoc>();
  const byView = (docs: Iterable<OpenDoc>) => Map.groupBy(docs, (o) => o.view);

  /** How many writes there have been, and what is known only until the next: the texts read, what was told of a change in
   * them, and the views that couldn't be asked. */
  let gen = 0;
  const seen: Seen = new Map();
  const worked = new Map<string, Said[]>();
  const failed = new Set<string>();

  /** Whether a write may have changed a doc since it was asked, or its view has more or fewer parts now. */
  const isBehind = (o: OpenDoc) => o.stale.size > 0 || (countOf(o.view) ?? o.parts.length) !== o.parts.length;
  const behind = () => [...opened.values()].filter(isBehind);

  /** Mark each part of an open doc that a write may have changed. */
  async function mark(what: Invalidation) {
    gen++;
    for (const known of [seen, worked, failed]) known.clear();
    if (what.whole) store.invalidateParts?.();
    for (const [view, docs] of byView(opened.values())) {
      const parts = await partsOf(view);
      const changed = parts.flatMap((part, i) => (couldChange(what, part) ? [i] : []));
      for (const o of docs) for (const i of changed) o.stale.add(i);
    }
  }

  /** One view's docs, to ask again: the parts marked in any of them, then whole those that need it. */
  function again(view: string, docs: OpenDoc[], told: Told[]): Again {
    const putBack = asTheyAre(docs);
    const had = told.length;
    let which: number[] = [];
    return {
      view,
      docs,
      parts(parts) {
        count(view, parts);
        return (which = [...parts.keys()].filter((i) => docs.some((o) => o.stale.has(i))));
      },
      heard(parts, texts) {
        const asked = { count: parts.length, sorted: !!parts[0]?.sort, dirty: which };
        return docs.filter((o) => {
          o.stale = new Set();
          const news = partsNews(o, asked, texts.get(docKey(o.who, o.doc)), seen, worked);
          if (news) told.push(...tellOf(o, news));
          return !news;
        });
      },
      heardWhole(parts, texts, rest) {
        const sorted = !!parts[0]?.sort;
        for (const o of rest as OpenDoc[]) {
          const now = readWhole(o.doc, parts.length, sorted, texts.get(docKey(o.who, o.doc)), seen);
          told.push(...tellOf(o, wholeNews(o, now, sorted)));
        }
      },
      failed(e) {
        putBack();
        told.length = had;
        failed.add(view);
        console.error(`${view} couldn't be asked:`, e.message);
      },
    };
  }

  /** What is new in some docs, asked again all as the store is at one moment. A view that can't be asked is logged, and its
   * docs left behind to be asked after the next write; the others go on. */
  async function askAgain(docs: OpenDoc[]): Promise<Told[]> {
    const told: Told[] = [];
    // each is made as it is asked, so what it puts back is what the one before it left
    await store.askAgain(
      byView(docs)
        .entries()
        .map(([view, its]) => again(view, its, told)),
    );
    return told;
  }

  return {
    opened,
    gen: () => gen,
    seen,
    isBehind,
    behind,
    /** Those behind whose view could be asked, as far as is known. */
    askable: () => behind().filter((o) => !failed.has(o.view)),
    mark,
    askAgain,
  };
}
