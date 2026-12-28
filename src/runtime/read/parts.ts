// A doc as it is read from the database. A view can be a `union all` of several selects, and each is a part, read by itself, so
// that a write asks again only for the parts it may have changed.
//
// The server doesn't keep what a doc says. It keeps hashes, of each thing and each field, which is enough to tell later what
// changed. A text is parsed once, however many people have the same one.
import { compareSort } from "../../store/store.ts";
import { type Fields, split } from "../page/attrs.ts";
import { holdsThings, name, nest, pair, type Thing, type Top } from "./json.ts";

/** One row of a doc's view: a thing, its fields as JSON text. */
export type Row = { kind: string; key: string | number; fields: string | null; sort?: unknown };

/** The hash of each of a thing's fields, in order, and which of them hold other things. A field that holds things is hashed by
 * which ones, not by what they say. */
export type FieldHashes = { names: string[]; hashes: number[]; holds?: string[] };
/** A thing's hash, and those of its fields, which are worked out only once a doc with the thing in it is open. */
export type ThingHashes = { hash: bigint; fields: FieldHashes | undefined };

/** What is kept of one part of an open doc. */
export type PartState = {
  textHash: bigint;
  /** Its things, in order, by name (`pair`). */
  things: Map<string, ThingHashes>;
  /** Their hashes, added up. */
  sum: bigint;
  /** Where each stands, if the view has a `sort`. */
  places?: Map<string, unknown>;
};
/** A part just read: what is kept of it, and what it says. */
export type Part = {
  state: PartState;
  things: Map<string, [ThingHashes, Row]>;
  rows: Row[];
  hasFieldHashes?: true;
};
/** A doc just read. `mayNest` is whether any field names another thing. */
export type Whole = { parts: Part[]; top: Top; rev: string; mayNest: boolean };

/** One doc as the store answers it: the JSON text of each part, by its place in the view. */
export type Texts = Map<number, string> | undefined;
/** The parts read since the last write, by the hash of their text. */
export type TextsRead = Map<bigint, Part>;

/** Read one part. A thing said twice counts once, the first time. */
export function readPart(text: string, textsRead: TextsRead, textHash = BigInt(Bun.hash(text))): Part {
  const before = textsRead.get(textHash);
  if (before) return before;
  const things: Part["things"] = new Map();
  const rows: Row[] = [];
  const state: PartState = { textHash, things: new Map(), sum: 0n };
  for (const given of JSON.parse(text) as [string, string | number, string | null, unknown?][]) {
    const [kind, key, fields, sort] = given;
    const hasSort = given.length > 3;
    const row: Row = hasSort ? { kind, key, fields, sort } : { kind, key, fields };
    rows.push(row);
    const name = pair(kind, key);
    if (things.has(name)) continue;
    const hashes: ThingHashes = { hash: hashThing(name, fields, row.sort), fields: undefined };
    things.set(name, [hashes, row]);
    state.things.set(name, hashes);
    state.sum += hashes.hash;
    if (hasSort) (state.places ??= new Map()).set(name, sort);
  }
  const part: Part = { state, things, rows };
  textsRead.set(textHash, part);
  return part;
}

/** Read a doc whole, from the `count` parts of its view. If the view has a `sort` its things are put in that order (`sorted`). */
export function readWhole(doc: string, count: number, sorted: boolean, texts: Texts, textsRead: TextsRead): Whole {
  const parts = Array.from({ length: count }, (_, i) => readPart(texts?.get(i) ?? "[]", textsRead));
  const rows = parts.flatMap((part) => part.rows);
  if (sorted) rows.sort((a, b) => compareSort(a.sort, b.sort));
  const things = rows.map(
    ({ kind, key, fields }) =>
      `{"kind":${JSON.stringify(kind)},"key":${JSON.stringify(key)},"fields":${fields ?? "null"}}`,
  );
  return {
    parts,
    top: nest(`[${things.join(",")}]`, doc),
    rev: revOf(parts.map((part) => part.state)),
    mayNest: rows.some((row) => holdsThings(row.fields)),
  };
}

export const hashThing = (name: string, fields: string | null, sort?: unknown) =>
  BigInt(Bun.hash(`${name}\u0000${fields}${sort === undefined ? "" : `\u0000${JSON.stringify(sort)}`}`));

export function hashFields(fields: Fields | null, own: Fields | null = split(fields).own): FieldHashes | undefined {
  if (!fields) return;
  const names = Object.keys(fields);
  const hash = (value: unknown) => Number(Bun.hash(JSON.stringify(value)));
  if (own === fields) return { names, hashes: names.map((n) => hash(fields[n])) };
  const holds = names.filter((n) => !Object.hasOwn(own!, n));
  const value = (n: string) => (holds.includes(n) ? ["holds", ...[fields[n] as Thing].flat().map(name)] : fields[n]);
  return { names, hashes: names.map((n) => hash(value(n))), holds };
}

/** A doc's `rev`: its things' hashes added up, so that it changes whenever any of them does. A page asks with the one it has,
 * and is sent the doc only if it differs. It starts with `~`, as no `rev` did in versions before pages could be told of some of
 * a thing's fields. */
export const revFrom = (sum: bigint) => `~${BigInt.asUintN(64, sum).toString(36)}`;
export const revOf = (parts: PartState[]) => revFrom(parts.reduce((sum, part) => sum + part.sum, 0n));
/** Whether a page has a `rev` from before then, and so would take some of a thing's fields for all of them. */
export const isOldRev = (rev: unknown) => typeof rev === "string" && rev !== "" && !rev.startsWith("~");
