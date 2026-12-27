// The delta (docs/spec.md, runtime 9): the docs that are open, which of them a write may have changed, and what is new in
// each, asked of the store again. How two readings of a doc are compared is in `src/runtime/tell/open-doc.ts`.
import { couldChange, type Invalidation } from "../../store/sqlite/write/touched.ts";
import { of, type Step } from "../../store/step.ts";
import type { StoreHooks } from "../../store/store.ts";
import type { Told } from "../catboat.ts";
import type { OnStore } from "../on-store.ts";
import type { queryOn } from "../read/query.ts";
import type { Said } from "./compare.ts";
import { docKey, type OpenDoc, partsNews, readWhole, type Seen, tellOf, wholeNews } from "./open-doc.ts";

type Apart = Parameters<Parameters<StoreHooks["snapshot"]>[0]>[0];

/** What is kept of some open docs now, as a way to put it back. */
export const asTheyAre = (docs: OpenDoc[]) => {
  const was = docs.map(({ gen, parts, rev, kept }) => ({ gen, parts, rev, kept }));
  return () => docs.forEach((o, i) => Object.assign(o, was[i]));
};

export function openDocs({ store, run }: OnStore, { partsOf, countOf }: ReturnType<typeof queryOn>) {
  /** Each open doc, by whose it is and its name (`docKey`). */
  const opened = new Map<string, OpenDoc>();
  /** Counted up at each write. A view's parts are stamped with it as a write may have changed them, and a doc keeps the
   * one it was last asked at: it is behind, if a part of its view has a later one. */
  let gen = 0;
  const stamps = new Map<string, number[]>();
  const isBehind = (o: OpenDoc) =>
    (stamps.get(o.view) ?? []).some((g) => g > o.gen) || (countOf(o.view) ?? o.parts.length) !== o.parts.length;
  /** The `gen` a view last couldn't be asked at. It isn't tried again until something more is written. */
  const failed = new Map<string, number>();
  const behind = () => [...opened.values()].filter(isBehind);

  /** Texts read at one `gen`, and what was told of a change in them, shared by every doc that reads the same. */
  const fresh = (): { gen: number; seen: Seen; worked: Map<string, Said[]> } => ({
    gen,
    seen: new Map(),
    worked: new Map(),
  });
  let reading = fresh();
  const readings = () => (reading.gen === gen ? reading : (reading = fresh()));

  /** Stamp each part of an open view that could read otherwise now. */
  function* mark(what: Invalidation): Step<void> {
    if (what.whole) store.invalidateParts?.();
    gen++;
    for (const view of new Set(Array.from(opened.values(), (o) => o.view))) {
      const parts = yield* partsOf(view);
      const stamp = stamps.get(view) ?? stamps.set(view, []).get(view)!;
      stamp.length = Math.min(stamp.length, parts.length);
      for (const [i, part] of parts.entries()) if (couldChange(what, part)) stamp[i] = gen;
    }
  }

  /** Ask one view's docs again: the parts stamped since each was asked, then whole those that need it. */
  function* askView(view: string, docs: OpenDoc[], told: Told[], tx?: unknown): Step<void> {
    const parts = yield* partsOf(view, tx);
    const { seen, worked } = readings();
    const stamp = stamps.get(view) ?? [];
    const dirty = [...parts.keys()].filter((i) => docs.some((o) => (stamp[i] ?? 0) > o.gen));
    for (const o of docs) o.gen = gen;
    const sorted = !!parts[0]?.sort;
    const texts = yield* of(store.ask(view, dirty, docs, tx));
    const rest = docs.filter((o) => {
      const asked = { count: parts.length, sorted, dirty };
      const news = partsNews(o, asked, texts.get(docKey(o.who, o.doc)), seen, worked);
      if (news) told.push(...tellOf(o, news));
      return !news;
    });
    if (!rest.length) return;
    const all = yield* of(store.ask(view, [...parts.keys()], rest, tx));
    for (const o of rest) {
      const now = readWhole(o.doc, parts.length, sorted, all.get(docKey(o.who, o.doc)), seen);
      told.push(...tellOf(o, wholeNews(o, now, sorted)));
    }
  }

  /** What is new in some docs, asked again all as the store is at one moment. A view that can't be asked is logged, and its
   * docs left behind to be asked after the next write; the others go on. */
  function* askAgain(docs: OpenDoc[]): Step<Told[]> {
    const told: Told[] = [];
    function* each(apart: Apart): Step<void> {
      for (const [view, its] of Map.groupBy(docs, (o) => o.view)) {
        const putBack = asTheyAre(its);
        const had = told.length;
        try {
          yield* of(apart((tx) => run(askView(view, its, told, tx))));
        } catch (e) {
          putBack();
          told.length = had;
          failed.set(view, gen);
          console.error(`${view} couldn't be asked:`, (e as Error).message);
        }
      }
    }
    yield* of(store.snapshot((apart) => run(each(apart))));
    return told;
  }

  return {
    opened,
    /** How many writes there have been. */
    gen: () => gen,
    isBehind,
    behind,
    /** Those behind whose view could be asked, as far as is known. */
    askable: () => behind().filter((o) => failed.get(o.view) !== gen),
    /** The texts read since the last write. */
    seen: () => readings().seen,
    mark,
    askAgain,
  };
}
