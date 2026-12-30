// The docs open now. After a write this works out which of them it may have changed, and asks the database for those parts
// again to find what is new in each. (`docs/spec.md`, runtime 9.)
import type { Fields } from "./attrs.ts";
import { difference, everyField, type Said, type Told } from "./compare.ts";
import { type Step, waitFor } from "./in-write.ts";
import { createReadings, type Reader, type Readings, type Thing, type Whole } from "./read.ts";
import {
  type At,
  both,
  couldChange,
  type DocAcross,
  docKey,
  type DocTexts,
  type Invalidation,
  type Moment,
  type OnStore,
  viewOf,
  type Who,
} from "./store.ts";
import { isStoreGone } from "./write.ts";

export type OpenDocs = ReturnType<typeof createOpenDocs>;

export function createOpenDocs({ store }: OnStore, { partsOf, rememberCount, knownCount }: Reader) {
  /** Every open doc, by whose it is and its name (`docKey`). */
  const byKey = new Map<string, OpenDoc>();
  const byView = (docs: Iterable<OpenDoc>) => Map.groupBy(docs, (o) => o.view);

  let writes = 0;
  const readings = createReadings();
  /** The views that the log says have failed since the last write. */
  const saidToFail = new Set<string>();
  /** The docs whose view failed. Each is asked again once something that its view reads has been written, or views may
   * have changed. */
  const failed = new WeakSet<OpenDoc>();

  /** Whether a doc may have changed since it was asked: a write marked a part of it, or its view has more or fewer parts. */
  const isBehind = (o: OpenDoc) => o.stale.size > 0 || (knownCount(o.view) ?? o.said.length) !== o.said.length;
  const behind = () => [...byKey.values()].filter(isBehind);

  /** Mark each part of each open doc that a write may have changed. Where a view's parts can't be known, as a table it reads has gone,
   * all of its docs are marked: asked again, it fails alone, and the others are told. */
  async function markStale(what: Invalidation) {
    writes++;
    readings.forget();
    saidToFail.clear();
    if (what.whole) store.invalidateParts?.();
    for (const [view, docs] of byView(byKey.values())) {
      const changed = await changedParts(view, what);
      // a view that has been dropped has no parts to have changed
      if (what.whole || !changed || changed.length) for (const o of docs) failed.delete(o);
      for (const o of docs) for (const i of changed ?? o.said.keys()) o.stale.add(i);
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

  /** Ask one view for all its docs: the parts marked in any of them, or all where the view has more or fewer than it had. */
  function* askView(at: Moment, view: string, docs: OpenDoc[]): Step<News[]> {
    const parts = yield* waitFor(at.partsOf(view));
    rememberCount(view, parts);
    // what the write that is being told has read already isn't read again
    const isAsLeft = ({ left }: OpenDoc) => !!left && !!at.isStill?.(parts, left.at);
    const asked = docs.filter((o) => !isAsLeft(o));
    const isStale = (o: OpenDoc, i: number) => o.stale.has(i) || o.said.length !== parts.length;
    const which = [...parts.keys()].filter((i) => asked.some((o) => isStale(o, i)));
    const others = parts.filter((_, i) => !which.includes(i));
    const texts = asked.length ? yield* waitFor(at.ask(view, which, asked)) : undefined;
    return docs.map((o) => {
      if (!asked.includes(o)) return newsOf(o, o.left!, readings);
      const its = texts!.get(docKey(o.who, o.doc));
      const said = [...parts.keys()].map((i) => (which.includes(i) ? (its?.get(i) ?? "[]") : o.said[i]!));
      // a part that isn't asked may have been written too, and that not be told yet
      const isAllNow = !others.length || at.isStill?.(others, o.at);
      return newsOf(o, { said, at: isAllNow ? at.at : undefined }, readings);
    });
  }

  return {
    byKey,
    writeCount: () => writes,
    readings,
    isBehind,
    behind,
    /** Those behind, but for any that would fail again. */
    askable: () => behind().filter((o) => !failed.has(o)),
    markStale,
    askAgain,
  };
}

// One person's open doc: what its page was last told of it, as the text that each part of its view answered, and what is new in it.
// Nothing here asks the database.

export type OpenDoc = {
  who: Who;
  doc: string;
  view: string;
  /** What its page was last told: the text of each part. */
  said: string[];
  /** When it said that, and nothing else. */
  at?: At;
  /** What it said just after the write that is being told, if that read it. */
  left?: DocTexts;
  rev: string;
  /** The parts that a write may have changed since. */
  stale: Set<number>;
  /** How many of this person's pages have it open. */
  pages: number;
};

/** What is new in one open doc, and how to keep it once its pages are sent it. */
export type News = { o: OpenDoc; told: Told[]; keep: () => void };

/** The text of each part of a doc. */
export const textsOf = (now: Whole) => now.parts.map((part) => part.text);

/** What a doc is opened from: what it says, and its top-level things. */
export type ToOpen = { said: string[]; rev: string; top: Thing[] };
export const toOpen = (read: Whole): ToOpen => ({ said: textsOf(read), rev: read.rev, top: read.top });

/** Open a doc that was just read. `already` is the same doc, if another of this person's pages has it open. */
export const openDoc = (who: Who, doc: string, now: ToOpen, already?: OpenDoc): OpenDoc => ({
  who: both(who)[0],
  doc,
  view: viewOf(doc),
  said: now.said,
  rev: now.rev,
  stale: new Set(),
  pages: (already?.pages ?? 0) + 1,
});

/** What is new in a doc, given what each part of its view says now, as it is sent. Nothing of the doc is changed until it is kept. */
export function newsOf(o: OpenDoc, { said, at }: DocTexts, readings: Readings): News {
  const isSame = said.length === o.said.length && said.every((text, i) => text === o.said[i]);
  if (isSame) return { o, told: [], keep: () => void Object.assign(o, { at, stale: new Set() }) };
  const now = readings.toCompare(said);
  return {
    o,
    told: toldOf(o.who, o.doc, readings.toCompare(o.said), now),
    keep: () => void Object.assign(o, { said: textsOf(now), at, rev: now.rev, stale: new Set() }),
  };
}

/** What was new in a reading, and since which: most often the same for everybody who has the doc open. The earlier one is known by its
 * parts' ids, as each reading would otherwise hold the one before it, and so all there ever were. */
const latest = new WeakMap<Whole, { since: string; said: Said[] }>();
function changesIn(now: Whole, was: Whole): Said[] {
  const since = was.parts.map((part) => part.id).join();
  const before = latest.get(now);
  if (before?.since === since) return before.said;
  const said = difference(was, now);
  latest.set(now, { since, said });
  return said;
}

/** The changes from one reading of a doc to another, as they are sent. The last says the doc's new `rev`. */
function toldOf(who: Who, doc: string, was: Whole, now: Whole): Told[] {
  if (was.rev === now.rev) return [];
  const said = changesIn(now, was);
  return said.map((one, i) => ({ who, doc, ...one, ...(i === said.length - 1 && { rev: now.rev }) }));
}

/** Every field of the things that a write's answer says only some of. */
const allFields = new WeakMap<Told, Fields | null>();
/** The fields of a changed thing, all of them where they are known: an agent has none already, as a page has. */
export const fieldsOf = (change: Told) => allFields.get(change) ?? change.fields;

/** The answers to writes that are kept, but whose doc couldn't be read to say what they changed in it. */
const unread = new WeakSet<Told[]>();
/** Whether a write's answer leaves out what it changed in its own doc, as that couldn't be read. */
export const isUnread = (answer: Told[]) => unread.has(answer);

/** The answer to a write: what it changed in its own doc, if that was read around it (`across`), as a page that had it open would be
 * told; and what was told of `others`. */
export function answerTo(across: DocAcross | undefined, others: Told[], readings: Readings): Told[] {
  if (!across) return others;
  const { who, doc, before, after } = across;
  try {
    if (before && after) {
      const now = readings.toCompare(after.said);
      // whoever asked may do as they like with it, and the reading is the pages' too
      const told = structuredClone(toldOf(both(who)[0], doc, readings.toCompare(before.said), now));
      for (const change of told) if (change.some) allFields.set(change, everyField(now, change));
      return [...told, ...others];
    }
  } catch {
    // what its view says isn't JSON
  }
  const answer = [...others];
  unread.add(answer);
  return answer;
}
