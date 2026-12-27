// A doc as its view's parts give it, read once however many people have it open, and kept short: a hash of each thing in
// place of its text, enough to tell later which changed. Nothing here asks the store.
import { first } from "../../store/store.ts";
import { type Fields, split } from "../page/attrs.ts";
import { hasRef, name, pair, type Thing, type Top, tops } from "./json.ts";

/** Words, hashed: what is kept of a thing in place of its text. */
const digest = (words: string) => Number(Bun.hash(words));
/** A thing as its doc's view says it (its kind and key as a name, `pair`; its fields as JSON text; and its place,
 * where the view says one: `sort`), hashed. */
export const hash = (name: string, fields: string | null, sort?: unknown) =>
  BigInt(Bun.hash(`${name}\u0000${fields}${sort === undefined ? "" : `\u0000${JSON.stringify(sort)}`}`));
/** A doc's rev: its things' hashes, summed (`hash`), so a thing changed changes it, wherever it stands. It begins as no
 * rev did before a thing was told by some of its fields, so a page from then is known by its own (`misreads`). */
export const rev = (sum: bigint) => `~${BigInt.asUintN(64, sum).toString(36)}`;
/** Whether a page that asks with this rev is from before then, and would take some of a thing's fields for all. */
export const misreads = (rev: unknown) => typeof rev === "string" && rev !== "" && !rev.startsWith("~");

/** What a thing says, kept short: each of its fields, in order, and a hash of its value; and which of them hold things,
 * hashed by which they hold and not by what those say. */
export type Says = { names: string[]; hashes: number[]; holds?: string[] };

/** What a thing says, hashed (`Says`); nothing, where it has no fields. */
export function hashed(fields: Fields | null, own: Fields | null = split(fields).own): Says | undefined {
  if (!fields) return;
  const names = Object.keys(fields);
  if (own === fields) return { names, hashes: names.map((n) => digest(JSON.stringify(fields[n]))) };
  const holds = names.filter((n) => !Object.hasOwn(own!, n));
  const value = (n: string) => (holds.includes(n) ? ["holds", ...[fields[n] as Thing].flat().map(name)] : fields[n]);
  return { names, hashes: names.map((n) => digest(JSON.stringify(value(n)))), holds };
}

/** A thing as a part of a doc's view gives it: its fields as JSON text. */
export type Row = { kind: string; key: string | number; fields: string | null; sort?: unknown };
/** What is kept of a thing: its hash, and a hash of each of its fields once a doc that has it is open. */
export type Known = { hash: bigint; says: Says | undefined };
/** What is kept of one part of an open doc: a hash of its text; its things by name (`pair`), in order; the sum of their
 * hashes; and each one's place, where the view gives a `sort`. */
export type Had = { text: bigint; kept: Map<string, Known>; sum: bigint; places?: Map<string, unknown> };
/** One part's text, read. It is read once however many docs have the same text. */
export type Part = { had: Had; things: Map<string, [Known, Row]>; rows: Row[]; known?: true };
/** Texts already read, by hash. */
export type Seen = Map<bigint, Part>;
/** Each part of one doc as the store gives it, by its place in the view: JSON text. */
export type Texts = Map<number, string> | undefined;

/** A doc read whole. */
export type Whole = { parts: Part[]; top: Top; rev: string; mayHold: boolean };

/** A doc's rev, of all its parts. */
export const revOf = (parts: Had[]) => rev(parts.reduce((sum, p) => sum + p.sum, 0n));

/** Read a part's text. A thing given twice counts once, the first time. */
export function readPart(text: string, seen: Seen, textHash = BigInt(Bun.hash(text))): Part {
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
