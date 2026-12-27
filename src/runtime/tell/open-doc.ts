// A doc someone has open, and what its page is told next. The server keeps hashes of what the page was told, not the
// things themselves: enough to find which things changed, and which fields of each. Nothing here asks the store.
import { both, first, viewOf, type Who } from "../../store/store.ts";
import { element, type Fields } from "../page/attrs.ts";
import {
  amended,
  delta,
  hash,
  hashed,
  hasRef,
  keep,
  type Kept,
  pair,
  rev,
  type Said,
  type Says,
  type Thing,
  type Top,
  tops,
} from "./compare.ts";

/** A thing as a part of a doc's view gives it: its fields as JSON text. */
type Row = { kind: string; key: string | number; fields: string | null; sort?: unknown };
/** What is kept of a thing: its hash, and a hash of each of its fields once a doc that has it is open. */
type Known = { hash: bigint; says: Says | undefined };
/** What is kept of one part of an open doc: a hash of its text; its things by name (`pair`), in order; the sum of their
 * hashes; and each one's place, where the view gives a `sort`. */
type Had = { text: bigint; kept: Map<string, Known>; sum: bigint; places?: Map<string, unknown> };
/** One part's text, read. It is read once however many docs have the same text. */
type Part = { had: Had; things: Map<string, [Known, Row]>; rows: Row[]; known?: true };
/** Texts already read, by hash. */
export type Seen = Map<bigint, Part>;
/** Each part of one doc as the store gives it, by its place in the view: JSON text. */
type Texts = Map<number, string> | undefined;

/** A doc read whole. */
export type Whole = { parts: Part[]; top: Top; rev: string; mayHold: boolean };

/** One person's open doc: what its page was last told, when it was last asked (`gen`), and how many pages have it (`n`).
 * `kept` is there only where a thing holds another. */
export type OpenDoc = {
  who: Who;
  doc: string;
  view: string;
  parts: Had[];
  rev: string;
  kept?: Kept;
  gen: number;
  n: number;
};

/** One person's one doc, as a key. */
export const docKey = (who: unknown, doc: string) => pair(String(who), doc);

const revOf = (parts: Had[]) => rev(parts.reduce((sum, p) => sum + p.sum, 0n));

/** Read a part's text. A thing given twice counts once, the first time. */
function readPart(text: string, seen: Seen, textHash = BigInt(Bun.hash(text))): Part {
  const before = seen.get(textHash);
  if (before) return before;
  const things: Part["things"] = new Map();
  const rows: Row[] = [];
  const kept: Had["kept"] = new Map();
  let sum = 0n;
  let places: Had["places"];
  for (const given of JSON.parse(text) as [string, string | number, string | null, unknown?][]) {
    const [kind, key, fields, sort] = given;
    const row: Row = given.length > 3 ? { kind, key, fields, sort } : { kind, key, fields };
    rows.push(row);
    const name = pair(kind, key);
    if (things.has(name)) continue;
    const known: Known = { hash: hash(name, fields, row.sort), says: undefined };
    things.set(name, [known, row]);
    kept.set(name, known);
    sum += known.hash;
    if (given.length > 3) (places ??= new Map()).set(name, sort);
  }
  const part: Part = { had: { text: textHash, kept, sum, ...(places && { places }) }, things, rows };
  seen.set(textHash, part);
  return part;
}

/** Keep a hash of each field of a part's things, to tell the next change by field; one that hasn't changed since `was`
 * keeps the hashes it had. Only for a doc where nothing holds another, so every field is its thing's own. */
function remember(part: Part, was?: Had) {
  if (part.known) return;
  part.known = true;
  for (const [name, [known, { fields: text }]] of part.things) {
    const had = was?.kept.get(name);
    if (had?.hash === known.hash) known.says = had.says;
    else {
      const fields = text == null ? null : (JSON.parse(text) as Fields);
      known.says = hashed(fields, fields);
    }
  }
}

/** Read a doc whole from its view's `count` parts; `sorted`, in the order its view's `sort` gives. */
export function readWhole(doc: string, count: number, sorted: boolean, texts: Texts, seen: Seen): Whole {
  const parts = Array.from({ length: count }, (_, i) => readPart(texts?.get(i) ?? "[]", seen));
  const rows = parts.flatMap((p) => p.rows);
  if (sorted) rows.sort((a, b) => first(a.sort, b.sort));
  const things = `[${rows.map((r) => `{"kind":${JSON.stringify(r.kind)},"key":${JSON.stringify(r.key)},"fields":${r.fields ?? "null"}}`).join(",")}]`;
  return {
    parts,
    top: tops(things, doc),
    rev: revOf(parts.map((p) => p.had)),
    mayHold: rows.some((r) => hasRef(r.fields)),
  };
}

/** What is kept of a doc as it is opened, and its top, to send. Open on another page already (`was`), it is one more. */
export function opening(as: Who, doc: string, now: Whole, gen: number, was?: OpenDoc): [OpenDoc, Thing[]] {
  const kept = now.top.nested || now.mayHold ? keep(now.top) : undefined;
  if (!kept) now.parts.forEach((p, i) => remember(p, was?.parts[i]));
  const parts = now.parts.map((p) => p.had);
  return [{ who: both(as)[0], doc, view: viewOf(doc), parts, rev: now.rev, kept, gen, n: (was?.n ?? 0) + 1 }, now.top];
}

const placesOf = (parts: Had[]) => new Map(parts.flatMap((p) => [...(p.places ?? [])]));
const keptOf = (parts: Had[]) => new Map(parts.flatMap((p) => [...p.kept]));

/** The names of a doc's things, in its order. */
function namesOf(parts: Had[], sorted: boolean) {
  const names = parts.flatMap((p) => [...p.kept.keys()]);
  if (!sorted) return names;
  const places = placesOf(parts);
  return names.sort((a, b) => first(places.get(a), places.get(b)));
}

/** What a page is told of a doc where nothing holds another: `was`, what it had, and `now`, what is there, in the parts
 * asked again. Things gone first, then those changed or new, in the doc's order. A new one goes after the thing
 * before it (null: first), or last; and where the view gives a `sort`, so does one whose place changed. */
function changes(
  was: Map<string, Known>,
  now: Map<string, [Known, Row]>,
  sorted: boolean,
  then: Had[],
  parts: Had[],
): Said[] {
  const told: Said[] = [];
  for (const name of was.keys())
    if (!now.has(name)) {
      const [kind, key] = JSON.parse(name) as [string, string | number];
      told.push({ kind, key, fields: null });
    }
  // the thing drawn before each, worked out only if one is new or moved; a kind that is no element isn't drawn
  let before: Map<string, string | undefined> | undefined;
  let last: string | undefined;
  const after = (name: string) => {
    if (!before) {
      const drawn = namesOf(parts, sorted).filter((n) => element((JSON.parse(n) as [string])[0]));
      before = new Map(drawn.map((n, i) => [n, drawn[i - 1]]));
      last = drawn.at(-1);
    }
    const n = before.get(name);
    return n == null ? null : (JSON.parse(n) as [string, string | number]);
  };
  const [wasAt, isAt] = sorted ? [placesOf(then), placesOf(parts)] : [];
  // in the doc's order, so each is put after one already where it stands
  for (const name of sorted ? namesOf(parts, sorted).filter((n) => now.has(n)) : now.keys()) {
    const [known, { kind, key, fields }] = now.get(name)!;
    const had = was.get(name);
    if (had?.hash === known.hash) continue;
    const thing = { kind, key, fields: fields == null ? null : (JSON.parse(fields) as Fields) };
    const said = amended(thing, had?.says, known.says);
    if (element(kind)) {
      if (!had) {
        const place = after(name);
        if (last !== name) said.after = place;
      } else if (wasAt && wasAt.get(name) !== isAt!.get(name)) said.after = after(name);
    }
    told.push(said);
  }
  return told;
}

/** What to tell a page, and what is then kept of its doc's parts. */
export type News = { told: Said[]; parts: Had[] };

/** What a page is told of the parts of its doc asked again (`dirty`). Null, the doc is to be read whole: its view has
 * more or fewer parts than it had, or a thing in it holds another. `worked` keeps each answer by the texts before
 * and after, for the next doc that changed the same way. */
export function partsNews(
  o: OpenDoc,
  { count, sorted, dirty }: { count: number; sorted: boolean; dirty: number[] },
  texts: Texts,
  seen: Seen,
  worked: Map<string, Said[]>,
): News | null {
  if (o.parts.length !== count) return null;
  const now = new Map<number, Part>();
  for (const i of dirty) {
    const text = texts?.get(i) ?? "[]";
    const textHash = BigInt(Bun.hash(text));
    if (textHash !== o.parts[i]!.text) now.set(i, readPart(text, seen, textHash));
  }
  if (!now.size) return { told: [], parts: o.parts };
  if (o.kept || [...now.values()].some((p) => p.rows.some((r) => hasRef(r.fields)))) return null;
  for (const [i, p] of now) remember(p, o.parts[i]);
  const parts = o.parts.map((had, i) => now.get(i)?.had ?? had);
  const change = `${o.parts.map((p) => p.text).join(",")} ${parts.map((p) => p.text).join(",")}`;
  let told = worked.get(change);
  if (!told) {
    const is = new Map([...now.values()].flatMap((p) => [...p.things]));
    told = changes(keptOf([...now.keys()].map((i) => o.parts[i]!)), is, sorted, o.parts, parts);
    worked.set(change, told);
  }
  return { told, parts };
}

/** What a page is told of its doc read whole again. */
export function wholeNews(o: OpenDoc, now: Whole, sorted: boolean): News {
  const parts = now.parts.map((p) => p.had);
  if (!o.kept && !now.mayHold && !now.top.nested) {
    now.parts.forEach((p, i) => remember(p, o.parts[i]));
    const is: Part["things"] = new Map();
    for (const p of now.parts) for (const [name, t] of p.things) if (!is.has(name)) is.set(name, t);
    return { told: changes(keptOf(o.parts), is, sorted, o.parts, parts), parts };
  }
  const had = o.parts.flatMap((p) => [...p.kept]);
  const before = o.kept ?? { top: had.map(([n]) => n), is: Object.fromEntries(had.map(([n, k]) => [n, k.says])) };
  const [wasAt, isAt] = sorted ? [placesOf(o.parts), placesOf(parts)] : [];
  const moved = wasAt && ((name: string) => wasAt.get(name) !== isAt!.get(name));
  const [told, kept] = delta(before, now.top, now.rev, moved);
  o.kept = kept.top || now.mayHold ? kept : undefined;
  if (!o.kept) for (const p of now.parts) remember(p);
  return { told, parts };
}

/** Keep what a page is told of its doc, and answer it as it is sent, the doc's new `rev` on the last. */
export function tellOf(o: OpenDoc, { told, parts }: News) {
  o.parts = parts;
  const now = revOf(parts);
  if (now === o.rev) return [];
  o.rev = now;
  return told.map((t, i) => ({ who: o.who, doc: o.doc, ...t, ...(i === told.length - 1 && { rev: now }) }));
}
