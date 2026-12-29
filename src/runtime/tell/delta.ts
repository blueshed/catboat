// The docs open now. After a write this works out which of them it may have changed, and asks the database for those parts
// again to find what is new in each. (`docs/spec.md`, runtime 9.)
import { type Step, waitFor } from "../../store/in-write.ts";
import { couldChange, type Invalidation } from "../../store/invalidation.ts";
import { docKey, type Moment, type Texts } from "../../store/store.ts";
import { isStoreGone } from "../../store/write.ts";
import { readWhole, type TextsRead } from "../read/parts.ts";
import type { Reader } from "../read/query.ts";
import type { OnStore } from "../store-kind.ts";
import type { Said } from "./compare.ts";
import { changesInParts, changesInWhole, type News, newsOf, type OpenDoc } from "./open-doc.ts";

export type OpenDocs = ReturnType<typeof createOpenDocs>;

export function createOpenDocs({ store }: OnStore, { partsOf, rememberCount, knownCount }: Reader) {
  /** Every open doc, by whose it is and its name (`docKey`). */
  const byKey = new Map<string, OpenDoc>();
  const byView = (docs: Iterable<OpenDoc>) => Map.groupBy(docs, (o) => o.view);

  let writes = 0;
  // these hold only until the next write
  const textsRead: TextsRead = new Map();
  const workedOut = new Map<string, Said[] | null>();
  const saidToFail = new Set<string>();
  /** The docs whose view failed. Each is asked again once something that its view reads has been written, or views may
   * have changed. */
  const failed = new WeakSet<OpenDoc>();

  /** Whether a doc may have changed since it was asked: a write marked a part of it, or its view has more or fewer parts. */
  const isBehind = (o: OpenDoc) => o.stale.size > 0 || (knownCount(o.view) ?? o.parts.length) !== o.parts.length;
  const behind = () => [...byKey.values()].filter(isBehind);

  /** Mark each part of each open doc that a write may have changed. Where a view's parts can't be known, as a table it reads has gone,
   * all of its docs are marked: asked again, it fails alone, and the others are told. */
  async function markStale(what: Invalidation) {
    writes++;
    for (const known of [textsRead, workedOut, saidToFail]) known.clear();
    if (what.whole) store.invalidateParts?.();
    for (const [view, docs] of byView(byKey.values())) {
      const changed = await changedParts(view, what);
      // a view that has been dropped has no parts to have changed
      if (what.whole || !changed || changed.length) for (const o of docs) failed.delete(o);
      for (const o of docs) for (const i of changed ?? o.parts.keys()) o.stale.add(i);
    }
  }

  async function changedParts(view: string, what: Invalidation): Promise<number[] | undefined> {
    try {
      return (await partsOf(view)).flatMap((part, i) => (couldChange(what, part) ? [i] : []));
    } catch (e) {
      if (isStoreGone(e) || store.passing?.(e)) throw e;
    }
  }

  /** Ask again for these docs, and answer what is new in each. If a view fails, it may be for one person alone, so each of its docs is
   * asked by itself. The log says so once, those that fail are asked again once something that the view reads is written, and the
   * others go on. Where what failed may pass, all are asked again at the next write. No other view is begun once `ms` have gone. */
  function* askAgain(at: Moment, docs: OpenDoc[], ms = Infinity): Step<News[]> {
    const news: News[] = [];
    const until = performance.now() + ms;
    for (const [i, [view, its]] of [...byView(docs)].entries()) {
      if (i && performance.now() > until) break;
      const error = yield* askApart(at, view, its, news);
      // what passes, such as a limit on time, may be over by the next write, whatever that is to. All its docs wait for that, as each
      // asked by itself may take as long again, and hold up this write
      if (!error || store.passing?.(error)) continue;
      if (its.length === 1) failed.add(its[0]!);
      else
        for (const o of its) {
          const itsError = yield* askApart(at, view, [o], news);
          if (itsError && !store.passing?.(itsError)) failed.add(o);
        }
    }
    return news;
  }

  /** Add what is new in one view's docs to `news`. Answers why, if the view fails. */
  function* askApart(at: Moment, view: string, docs: OpenDoc[], news: News[]): Step<Error | undefined> {
    try {
      news.push(...(yield* waitFor(at.apart((at) => askView(at, view, docs)))));
    } catch (e) {
      if (!saidToFail.has(view)) console.error(`${view} couldn't be asked:`, (e as Error).message);
      saidToFail.add(view);
      return e as Error;
    }
  }

  /** Ask one view for all its docs: first the parts marked in any of them, and then the whole of those docs that need it. */
  function* askView(at: Moment, view: string, docs: OpenDoc[]): Step<News[]> {
    const parts = yield* waitFor(at.partsOf(view));
    rememberCount(view, parts);
    const asked = {
      count: parts.length,
      sorted: !!parts[0]?.sort,
      dirty: [...parts.keys()].filter((i) => docs.some((o) => o.stale.has(i))),
    };
    const textsOf = (texts: Texts, o: OpenDoc) => texts.get(docKey(o.who, o.doc));

    const texts = yield* waitFor(at.ask(view, asked.dirty, docs));
    const changes = docs.map((o) => changesInParts(o, asked, textsOf(texts, o), textsRead, workedOut));
    const rest = docs.filter((_, i) => !changes[i]);
    const whole = rest.length ? yield* waitFor(at.ask(view, [...parts.keys()], rest)) : texts;
    return docs.map((o, i) => {
      const inWhole = () =>
        changesInWhole(o, readWhole(o.doc, parts.length, asked.sorted, textsOf(whole, o), textsRead), asked.sorted);
      return newsOf(o, changes[i] ?? inWhole());
    });
  }

  return {
    byKey,
    writeCount: () => writes,
    textsRead,
    isBehind,
    behind,
    /** Those behind, but for any that would fail again. */
    askable: () => behind().filter((o) => !failed.has(o)),
    markStale,
    askAgain,
  };
}
