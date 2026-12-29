// The docs open now. After a write this works out which of them it may have changed, and asks the database for those parts
// again to find what is new in each. (`docs/spec.md`, runtime 9.)
import { couldChange, type Invalidation } from "../../store/invalidation.ts";
import { type AskAgain, docKey } from "../../store/store.ts";
import { isStoreGone } from "../../store/write.ts";
import { readWhole, type TextsRead } from "../read/parts.ts";
import type { Reader } from "../read/query.ts";
import type { OnStore } from "../store-kind.ts";
import type { Said, Told } from "./compare.ts";
import { accept, changesInParts, changesInWhole, type OpenDoc } from "./open-doc.ts";

/** Remember these docs as they are now. Answers a function that puts them back. */
export const restorer = (docs: OpenDoc[]) => {
  const before = docs.map(({ stale, parts, rev, nested }) => ({ stale: new Set(stale), parts, rev, nested }));
  return () => docs.forEach((o, i) => Object.assign(o, before[i]));
};

/** What is new in some docs, and the moment they were read at, where the store says one (`moments`). */
export type News = { told: Told[]; readAt?: string | void };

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

  /** Ask the database again for these docs, all as it is at one moment, and answer what is new in them. If a view fails, it may be
   * for one person alone, so each of its docs is asked by itself. The log says so once, those that fail are asked again once
   * something that the view reads is written, and the others go on. Where what failed may pass, all are asked again at the next
   * write. */
  async function askAgain(docs: OpenDoc[]): Promise<News> {
    const told: Told[] = [];
    // each question is made only once the one before it is answered, so that it can put things back as that one left them
    function* questions() {
      for (const [view, its] of byView(docs)) {
        let error: Error | undefined;
        yield askView(view, its, told, (e) => {
          error = e;
          if (!saidToFail.has(view)) console.error(`${view} couldn't be asked:`, e.message);
          saidToFail.add(view);
        });
        // what passes, such as a limit on time, may be over by the next write, whatever that is to. All its docs wait for that, as each
        // asked by itself may take as long again, and hold up this write
        if (!error || store.passing?.(error)) continue;
        if (its.length === 1) failed.add(its[0]!);
        else for (const o of its) yield askView(view, [o], told, (e) => void (store.passing?.(e) || failed.add(o)));
      }
    }
    const readAt = await store.askAgain(questions());
    return { told, readAt };
  }

  /** The question to ask of one view, for all its docs: first the parts marked in any of them, and then the whole of those docs
   * that need it. What is new is added to `told`. */
  function askView(view: string, docs: OpenDoc[], told: Told[], onFailed: (e: Error) => void): AskAgain {
    const putBack = restorer(docs);
    const toldBefore = told.length;
    let dirty: number[] = [];
    return {
      view,
      docs,
      chooseParts(parts) {
        rememberCount(view, parts);
        dirty = [...parts.keys()].filter((i) => docs.some((o) => o.stale.has(i)));
        return dirty;
      },
      onParts(parts, texts) {
        const asked = { count: parts.length, sorted: !!parts[0]?.sort, dirty };
        return docs.filter((o) => {
          o.stale = new Set();
          const changes = changesInParts(o, asked, texts.get(docKey(o.who, o.doc)), textsRead, workedOut);
          if (changes) told.push(...accept(o, changes));
          return !changes;
        });
      },
      onWhole(parts, texts, rest) {
        const sorted = !!parts[0]?.sort;
        for (const o of rest as OpenDoc[]) {
          const now = readWhole(o.doc, parts.length, sorted, texts.get(docKey(o.who, o.doc)), textsRead);
          told.push(...accept(o, changesInWhole(o, now, sorted)));
        }
      },
      onFailed(e) {
        putBack();
        told.length = toldBefore;
        onFailed(e);
      },
    };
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
