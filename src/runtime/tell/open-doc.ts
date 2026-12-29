// One person's open doc: what its page was last told of it, as the text that each part of its view answered, and what is new in it.
// Nothing here asks the database.
import { both, type DocAcross, type DocTexts, viewOf, type Who } from "../../store/store.ts";
import type { Fields } from "../page/attrs.ts";
import { type Readings, textsIn, type Whole } from "../read/parts.ts";
import { difference, everyField, type Said, type Told } from "./compare.ts";

export type OpenDoc = {
  who: Who;
  doc: string;
  view: string;
  /** What its page was last told: the text of each part. */
  said: string[];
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

/** Open a doc that was just read. `already` is the same doc, if another of this person's pages has it open. */
export const openDoc = (who: Who, doc: string, now: Whole, already?: OpenDoc): OpenDoc => ({
  who: both(who)[0],
  doc,
  view: viewOf(doc),
  said: textsOf(now),
  rev: now.rev,
  stale: new Set(),
  pages: (already?.pages ?? 0) + 1,
});

/** What is new in a doc, given what each part of its view says now, as it is sent. Nothing of the doc is changed until it is kept. */
export function newsOf(o: OpenDoc, said: string[], readings: Readings): News {
  const isSame = said.length === o.said.length && said.every((text, i) => text === o.said[i]);
  if (isSame) return { o, told: [], keep: () => void (o.stale = new Set()) };
  const now = readings.toCompare(said);
  return {
    o,
    told: toldOf(o.who, o.doc, readings.toCompare(o.said), now),
    keep: () => void Object.assign(o, { said: textsOf(now), rev: now.rev, stale: new Set() }),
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
      const read = ({ count, texts }: DocTexts) => readings.toCompare(textsIn(texts, count));
      const now = read(after);
      const told = toldOf(both(who)[0], doc, read(before), now);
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
