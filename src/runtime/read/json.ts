// Puts things inside the things that hold them. (`docs/spec.md`, runtime 3.) A view answers every thing as a row of its own, so
// that a write can find it, and a field can name others of the doc's rows by `{ kind, key }`: a meal its dishes. A page wants a
// tree, so each named row is moved into the field that names it.
import { element, type Fields, type Held, isThing } from "../page/attrs.ts";

export type Thing = Held;
/** The things at a doc's top, each with what it holds in its fields. `nested` is whether any holds another. */
export type Top = Thing[] & { nested?: true };

/** Two values as one string, whatever is in them. */
export const pair = (a: unknown, b: unknown) => JSON.stringify([a, b]);
/** A thing's name in its doc: its kind and key. */
export const name = (t: { kind: string; key: unknown }) => pair(t.kind, t.key);

/** A row of the same doc, named by a field. */
type Ref = Pick<Thing, "kind" | "key">;
const isRef = (v: unknown): v is Ref =>
  typeof v === "object" &&
  v !== null &&
  Object.keys(v).length === 2 &&
  element((v as Ref).kind) &&
  (v as Ref).key != null;
const isHeld = (v: unknown): v is Ref | Thing => isRef(v) || isThing(v);
/** The things that a field's value names, or says in full: one, or a list of them. */
const thingsNamedIn = (v: unknown): (Ref | Thing)[] => (isHeld(v) ? [v] : Array.isArray(v) && v.every(isHeld) ? v : []);

/** Whether any of a row's fields (JSON text) holds a thing. */
export const holdsThings = (fields: string | null) =>
  !!fields?.includes('"kind":') && Object.values(JSON.parse(fields) as Fields).some((v) => thingsNamedIn(v).length > 0);

/** How deep things may hold each other, and the most things a doc may come to, as one held in two places counts twice. */
const MAX_DEPTH = 32;
const maxSize = (rows: number) => Math.max(rows * 32, 32_768);

/** The top of a doc, from its rows as a JSON array: every thing that no other holds, with what it holds put in its fields. A
 * name that is no row of the doc is left out, and so is a thing inside itself. What is past the limits stays at the top, and the
 * log says so. */
export function nest(things: string, doc = "?"): Top {
  const all = JSON.parse(things) as Thing[];
  if (!hasNested(things, all.length)) return all;
  const rows = new Map<string, Thing>();
  for (const thing of all) if (!rows.has(name(thing))) rows.set(name(thing), thing);
  const most = maxSize(all.length);

  /** A thing with what it holds in its fields, and how many levels that is. */
  type Filled = { thing: Thing; height: number };
  /** The rows filled so far, each with how many things it came to. */
  const filled = new Map<string, Filled & { size: number }>();
  /** The rows being filled now, each inside the one before it. */
  const filling = new Set<string>();
  /** The rows that some other thing holds, which are not at the top. */
  const held = new Set<string>();
  /** How many things the doc has come to, and how many were left out of it. `isCut` is whether a limit left one out. */
  let size = 0;
  let leftOut = 0;
  let isCut = false;

  function fillRow(row: Thing, depth: number): Filled {
    const n = name(row);
    const [sizeBefore, leftOutBefore] = [size++, leftOut];
    filling.add(n);
    const it = fillFields(row, depth);
    filling.delete(n);
    // Another thing may hold this row too, and is then given the same one, filled already. Not if something was left out of it here,
    // as that may be only because it is inside itself here, or too deep, and elsewhere it would be whole
    if (leftOut === leftOutBefore) filled.set(n, { ...it, size: size - sizeBefore });
    return it;
  }

  function fillFields(thing: Thing, depth: number): Filled {
    if (!thing.fields) return { thing, height: 0 };
    const fields = { ...thing.fields };
    let height = 0;
    for (const [field, value] of Object.entries(fields)) {
      const named = thingsNamedIn(value);
      if (!named.length) continue;
      const inside = named.flatMap((v) => fillNamed(v, depth + 1) ?? []);
      for (const it of inside) height = Math.max(height, it.height + 1);
      if (Array.isArray(value)) fields[field] = inside.map((it) => it.thing);
      else if (inside[0]) fields[field] = inside[0].thing;
      else delete fields[field];
    }
    return { thing: { ...thing, fields }, height };
  }

  /** A thing that a field names, filled; or undefined, if it is to be left out. */
  function fillNamed(v: Ref | Thing, depth: number): Filled | undefined {
    const n = name(v);
    if (isThing(v)) {
      held.add(n);
      return fillFields(v, depth);
    }
    const row = rows.get(n);
    if (!row) return;
    const before = filled.get(n);
    const isTooMuch = depth + (before?.height ?? 0) >= MAX_DEPTH || size + (before?.size ?? 1) > most;
    if (filling.has(n) || isTooMuch) {
      leftOut++;
      isCut ||= !filling.has(n);
      return;
    }
    held.add(n);
    if (!before) return fillRow(row, depth);
    size += before.size;
    return before;
  }

  const filledRows = all.flatMap((thing) => (held.has(name(thing)) ? [] : fillRow(thing, 0).thing));
  if (isCut) console.warn(`doc ${doc}: reference expansion hit depth (${MAX_DEPTH}) or node (${most}) limit`);
  if (!held.size) return filledRows;
  // a row may be held by one that comes after it, so those are taken from the top now
  const top = filledRows.filter((thing) => !held.has(name(thing)));
  return Object.assign(top, { nested: true as const });
}

/** Whether any thing in a doc's JSON holds another: whether it says more kinds than it has rows. A person's words can't say
 * `"kind":` in JSON, as their quotes are escaped. */
function hasNested(things: string, rows: number) {
  let kinds = 0;
  for (let at = things.indexOf('"kind":'); at !== -1; at = things.indexOf('"kind":', at + 7))
    if (++kinds > rows) return true;
  return false;
}
