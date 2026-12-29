// One person's open doc, and what is new in it. The server compares hashes of what the page was last told with hashes of what
// the doc says now. Nothing here asks the database.
//
// Most docs are flat: no thing holds another, and only the parts that changed are compared. Where one does, the doc is compared
// whole (`compare.ts`).
import { both, compareSort, type DocAcross, type DocTexts, viewOf, type Who } from "../../store/store.ts";
import { element, every, type Fields } from "../page/attrs.ts";
import { holdsThings, name, type Thing } from "../read/json.ts";
import {
  hashFields,
  type Part,
  type PartState,
  readPart,
  readWhole,
  revOf,
  type Row,
  type Texts,
  type TextsRead,
  type ThingHashes,
  type Whole,
} from "../read/parts.ts";
import { changedFields, nestedChanges, type NestedState, rememberNested, type Said, type Told } from "./compare.ts";

export type OpenDoc = {
  who: Who;
  doc: string;
  view: string;
  /** What its page was last told, part by part. */
  parts: PartState[];
  rev: string;
  /** The same as one tree, if any thing in it holds another. */
  nested?: NestedState;
  /** The parts that a write may have changed since. */
  stale: Set<number>;
  /** How many of this person's pages have it open. */
  pages: number;
};

/** What to tell a page, and what to keep of the doc once it is told. */
export type Changes = { told: Said[]; parts: PartState[] };

/** Open a doc that was just read. Answers what is kept of it, and its top-level things to send. `already` is the same doc, if
 * another of this person's pages has it open. */
export function openDoc(who: Who, doc: string, now: Whole, already?: OpenDoc): [OpenDoc, Thing[]] {
  const nested = now.top.nested || now.mayNest ? rememberNested(now.top) : undefined;
  if (!nested) now.parts.forEach((part, i) => addFieldHashes(part, already?.parts[i]));
  const open: OpenDoc = {
    who: both(who)[0],
    doc,
    view: viewOf(doc),
    parts: now.parts.map((part) => part.state),
    rev: now.rev,
    nested,
    stale: new Set(),
    pages: (already?.pages ?? 0) + 1,
  };
  return [open, now.top];
}

/** Keep what a page is about to be told, and answer it as it is sent. The last change says the doc's new `rev`. */
export function accept(o: OpenDoc, { told, parts }: Changes) {
  o.parts = parts;
  const rev = revOf(parts);
  if (rev === o.rev) return [];
  o.rev = rev;
  const isLast = (i: number) => i === told.length - 1;
  return told.map((said, i) => ({ who: o.who, doc: o.doc, ...said, ...(isLast(i) && { rev }) }));
}

/** Every field of the things that `changesAcross` says only some of. */
const allFields = new WeakMap<Told, Fields | null>();
/** The fields of a changed thing, all of them where they are known: an agent has none already, as a page has. */
export const fieldsOf = (change: Told) => allFields.get(change) ?? change.fields;

/** The answers to writes that are kept, but whose doc couldn't be read to say what they changed in it. */
const unread = new WeakSet<Told[]>();
/** Whether a write's answer leaves out what it changed in its own doc, as that couldn't be read. */
export const isUnread = (answer: Told[]) => unread.has(answer);

/** The answer to a write: what it changed in its own doc (`across`), if that was read around it, and what was told of `others`. */
export function answerTo(across: DocAcross | undefined, others: Told[], textsRead: TextsRead): Told[] {
  if (!across) return others;
  const { before, after } = across;
  try {
    if (before && after) return [...changesAcross({ ...across, before, after }, textsRead), ...others];
  } catch {
    // what its view says isn't JSON
  }
  const answer = [...others];
  unread.add(answer);
  return answer;
}

/** What one write changed in a doc, as a page that had it open would be told. Writes made one after another share `textsRead`, as what
 * one left is what the next found. */
function changesAcross({ who, doc, before, after }: Required<DocAcross>, textsRead: TextsRead): Told[] {
  const read = ({ count, texts }: DocTexts) =>
    Array.from({ length: count }, (_, i) => readPart(texts?.get(i) ?? "[]", textsRead));
  const [was, now] = [read(before), read(after)];
  const mayNest = [...was, ...now].some(({ rows }) => rows.some((row) => holdsThings(row.fields)));
  if (mayNest || was.length !== now.length) return changesAcrossWhole(who, doc, before, after);

  const changed = [...now.keys()].filter((i) => was[i]!.state.textHash !== now[i]!.state.textHash);
  const [thingsWere, things] = [was, now].map((parts) => new Map(changed.flatMap((i) => [...parts[i]!.things]))) as [
    Part["things"],
    Part["things"],
  ];
  // only what changed is looked at field by field
  const hashChanged = (its: Part["things"], others: Part["things"]) => {
    for (const [name, [hashes, row]] of its)
      if (others.get(name)?.[0].hash !== hashes.hash) hashes.fields ??= hashRow(row.fields);
  };
  hashChanged(thingsWere, things);
  hashChanged(things, thingsWere);
  const [partsBefore, parts] = [was, now].map((its) => its.map((part) => part.state)) as [PartState[], PartState[]];
  if (revOf(partsBefore) === revOf(parts)) return [];
  const told = flatChanges(thingsIn(changed.map((i) => partsBefore[i]!)), things, after.sorted, partsBefore, parts);
  const fieldsNow = (said: Said) => {
    const { fields } = things.get(name(said))![1];
    return fields == null ? null : (JSON.parse(fields) as Fields);
  };
  return sayOf(who, doc, told, revOf(parts), fieldsNow);
}

function changesAcrossWhole(who: Who, doc: string, before: DocTexts, after: DocTexts): Told[] {
  const read = ({ count, sorted, texts }: DocTexts) => readWhole(doc, count, sorted, texts, new Map());
  const [o] = openDoc(who, doc, read(before));
  const now = read(after);
  if (o.rev === now.rev) return [];
  const { told } = changesInWhole(o, now, after.sorted);
  const things = new Map(every(now.top).map(([thing]) => [name(thing), thing.fields]));
  return sayOf(who, doc, told, now.rev, (said) => things.get(name(said)) ?? null);
}

function sayOf(who: Who, doc: string, told: Said[], rev: string, fieldsNow: (said: Said) => Fields | null): Told[] {
  return told.map((said, i) => {
    const change: Told = { who: both(who)[0], doc, ...said, ...(i === told.length - 1 && { rev }) };
    if (said.some) allFields.set(change, fieldsNow(said));
    return change;
  });
}

/** What is new in the parts that were asked again (`dirty`). Answers null if the doc must be read whole: its view has more or
 * fewer parts now, or a thing in it holds another. Many people can have the same doc, so an answer is kept in `workedOut` for
 * the next one whose doc changed in the same way. */
export function changesInParts(
  o: OpenDoc,
  { count, sorted, dirty }: { count: number; sorted: boolean; dirty: number[] },
  texts: Texts,
  textsRead: TextsRead,
  workedOut: Map<string, Said[]>,
): Changes | null {
  if (o.parts.length !== count) return null;
  const changed = new Map<number, Part>();
  for (const i of dirty) {
    const text = texts?.get(i) ?? "[]";
    const textHash = BigInt(Bun.hash(text));
    if (textHash !== o.parts[i]!.textHash) changed.set(i, readPart(text, textsRead, textHash));
  }
  if (!changed.size) return { told: [], parts: o.parts };
  const isNested = o.nested || [...changed.values()].some(({ rows }) => rows.some((row) => holdsThings(row.fields)));
  if (isNested) return null;

  for (const [i, part] of changed) addFieldHashes(part, o.parts[i]);
  const parts = o.parts.map((part, i) => changed.get(i)?.state ?? part);
  const hashes = (its: PartState[]) => its.map((part) => part.textHash).join(",");
  const change = `${hashes(o.parts)} ${hashes(parts)}`;
  let told = workedOut.get(change);
  if (!told) {
    const before = thingsIn([...changed.keys()].map((i) => o.parts[i]!));
    const now = new Map([...changed.values()].flatMap((part) => [...part.things]));
    told = flatChanges(before, now, sorted, o.parts, parts);
    workedOut.set(change, told);
  }
  return { told, parts };
}

/** What is new in a doc that was read again whole. */
export function changesInWhole(o: OpenDoc, now: Whole, sorted: boolean): Changes {
  const parts = now.parts.map((part) => part.state);
  if (!o.nested && !now.mayNest && !now.top.nested) {
    now.parts.forEach((part, i) => addFieldHashes(part, o.parts[i]));
    const things: Part["things"] = new Map();
    for (const part of now.parts)
      for (const [name, thing] of part.things) if (!things.has(name)) things.set(name, thing);
    return { told: flatChanges(thingsIn(o.parts), things, sorted, o.parts, parts), parts };
  }

  const [placeBefore, placeNow] = [placesIn(o.parts), placesIn(parts)];
  const hasMoved = (name: string) => sorted && placeBefore.get(name) !== placeNow.get(name);
  const [told, nested] = nestedChanges(o.nested ?? asNested(o.parts), now.top, now.rev, hasMoved);
  o.nested = nested.top || now.mayNest ? nested : undefined;
  if (!o.nested) for (const part of now.parts) addFieldHashes(part);
  return { told, parts };
}

/** What is new in a flat doc, from the things that were in some of its parts (`before`) and those there `now`: first those gone,
 * then those new or changed, in the doc's order. */
function flatChanges(
  before: Map<string, ThingHashes>,
  now: Map<string, [ThingHashes, Row]>,
  sorted: boolean,
  partsBefore: PartState[],
  parts: PartState[],
): Said[] {
  const told: Said[] = [];
  for (const name of before.keys())
    if (!now.has(name)) {
      const [kind, key] = JSON.parse(name) as [string, string | number];
      told.push({ kind, key, fields: null });
    }

  // where each thing goes on the page, worked out only if one is new or has moved. Only elements are drawn there
  let drawn: { previous: Map<string, string | undefined>; last: string | undefined } | undefined;
  const drawnOrder = () => {
    if (drawn) return drawn;
    const names = namesIn(parts, sorted).filter((name) => element((JSON.parse(name) as [string])[0]));
    return (drawn = { previous: new Map(names.map((name, i) => [name, names[i - 1]])), last: names.at(-1) });
  };
  const thingBefore = (name: string): Said["after"] => {
    const previous = drawnOrder().previous.get(name);
    return previous == null ? null : (JSON.parse(previous) as [string, string | number]);
  };
  const [placeBefore, placeNow] = sorted ? [placesIn(partsBefore), placesIn(parts)] : [];

  // in the doc's order, so that each is put after one that is already in its place
  for (const name of sorted ? namesIn(parts, sorted).filter((n) => now.has(n)) : now.keys()) {
    const [hashes, { kind, key, fields }] = now.get(name)!;
    const had = before.get(name);
    if (had?.hash === hashes.hash) continue;
    const thing = { kind, key, fields: fields == null ? null : (JSON.parse(fields) as Fields) };
    const said = changedFields(thing, had?.fields, hashes.fields);
    if (element(kind)) {
      const isNew = !had;
      const goesLast = isNew && drawnOrder().last === name;
      const hasMoved = !isNew && placeBefore && placeBefore.get(name) !== placeNow!.get(name);
      if ((isNew && !goesLast) || hasMoved) said.after = thingBefore(name);
    }
    told.push(said);
  }
  return told;
}

/** Hash each field of a part's things, so that the next change can be told field by field. A thing that hasn't changed since
 * `before` has the hashes it had. */
function addFieldHashes(part: Part, before?: PartState) {
  if (part.hasFieldHashes) return;
  part.hasFieldHashes = true;
  for (const [name, [hashes, { fields: text }]] of part.things) {
    const had = before?.things.get(name);
    if (had?.hash === hashes.hash) hashes.fields = had.fields;
    else hashes.fields = hashRow(text);
  }
}

function hashRow(text: string | null) {
  const fields = text == null ? null : (JSON.parse(text) as Fields);
  return hashFields(fields, fields);
}

const placesIn = (parts: PartState[]) => new Map(parts.flatMap((part) => [...(part.places ?? [])]));
const thingsIn = (parts: PartState[]) => new Map(parts.flatMap((part) => [...part.things]));

/** The names of a doc's things, in its order. */
function namesIn(parts: PartState[], sorted: boolean) {
  const names = parts.flatMap((part) => [...part.things.keys()]);
  if (!sorted) return names;
  const places = placesIn(parts);
  return names.sort((a, b) => compareSort(places.get(a), places.get(b)));
}

/** A flat doc as `nestedChanges` compares one: every thing is at its top. */
function asNested(parts: PartState[]): NestedState {
  const things = parts.flatMap((part) => [...part.things]);
  return {
    top: things.map(([name]) => name),
    things: Object.fromEntries(things.map(([name, hashes]) => [name, hashes.fields])),
  };
}
