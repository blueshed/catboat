// Its JSON (docs/spec.md, runtime 3): a doc's top-level things, each with the things it holds put in its fields.
import { element, type Fields, type Held, isThing } from "../page/attrs.ts";

export type Thing = Held;

/** Two names as one, whatever is in them. */
export const pair = (a: unknown, b: unknown) => JSON.stringify([a, b]);
export const name = (t: { kind: string; key: unknown }) => pair(t.kind, t.key);

/** A thing named and not said: one of the same doc's own rows, held here. */
type Ref = Pick<Thing, "kind" | "key">;
const isRef = (v: unknown): v is Ref =>
  typeof v === "object" &&
  v !== null &&
  Object.keys(v).length === 2 &&
  element((v as Ref).kind) &&
  (v as Ref).key != null;
const isHeld = (v: unknown): v is Ref | Thing => isRef(v) || isThing(v);
/** The things a field holds, each named or said there: one, or a list of them. Any other value holds none. */
const heldIn = (v: unknown): (Ref | Thing)[] => (isHeld(v) ? [v] : Array.isArray(v) && v.every(isHeld) ? v : []);

/** Whether a row's raw JSON `fields` holds a thing, named or said there. */
export const hasRef = (fields: string | null) =>
  !!fields?.includes('"kind":') && Object.values(JSON.parse(fields) as Fields).some((v) => heldIn(v).length > 0);

const MAX_DEPTH = 32;

/** The things at a doc's top, each with what it holds in its fields; `nested`, where any does (`tops`). */
export type Top = Thing[] & { nested?: true };

/** What a doc has at its top: each thing it says that no thing in it holds. A view says every thing once as a row
 * (so a write finds it), and a holder names those it holds by `{ kind, key }` (or says them there, with their
 * `fields`): here each is put in its holder's fields. It goes 32 deep, and to `max(rows * 32, 32_768)` things in all,
 * however often each is held: one past either stays at the top, and a warning is logged. One that is no row of the
 * doc, or that holds its own holder, is left out where it is named. */
export function tops(things: string, doc = "?"): Top {
  const all = JSON.parse(things) as Thing[];
  // a thing held says its kind as each row does: with no more of them than rows, nothing is held
  if (!holding(things, all.length)) return all;
  const rows = new Map<string, Thing>();
  for (const t of all) if (!rows.has(name(t))) rows.set(name(t), t);
  const most = Math.max(all.length * 32, 32_768);

  /** A thing with what it holds put in its fields, and how deep that goes. */
  type Filled = { thing: Thing; height: number };
  /** Each row filled, and how many rows that took, itself one. */
  const filled = new Map<string, Filled & { size: number }>();
  /** The rows being filled: each holds the next. */
  const holders = new Set<string>();
  const held = new Set<string>();
  let size = 0;
  let leftOut = 0;
  let isCut = false;

  const fill = (row: Thing, depth: number): Filled => {
    const n = name(row);
    const [sizeBefore, leftOutBefore] = [size++, leftOut];
    holders.add(n);
    const it = fillFields(row, depth);
    holders.delete(n);
    // held again elsewhere, it is as it is here: but not where something was left out of it, for where it stands
    if (leftOut === leftOutBefore) filled.set(n, { ...it, size: size - sizeBefore });
    return it;
  };
  /** A thing held, filled; or nothing, where it is left out. */
  const fillHeld = (v: Ref | Thing, depth: number): Filled | undefined => {
    const n = name(v);
    if (isThing(v)) {
      held.add(n);
      return fillFields(v, depth);
    }
    const row = rows.get(n);
    if (!row) return;
    const was = filled.get(n);
    const isPast = depth + (was?.height ?? 0) >= MAX_DEPTH || size + (was?.size ?? 1) > most;
    if (holders.has(n) || isPast) {
      leftOut++;
      isCut ||= !holders.has(n);
      return;
    }
    held.add(n);
    if (!was) return fill(row, depth);
    size += was.size;
    return was;
  };
  const fillFields = (thing: Thing, depth: number): Filled => {
    if (!thing.fields) return { thing, height: 0 };
    const fields = { ...thing.fields };
    let height = 0;
    for (const [field, value] of Object.entries(fields)) {
      const things = heldIn(value);
      if (!things.length) continue;
      const inside = things.flatMap((v) => fillHeld(v, depth + 1) ?? []);
      for (const it of inside) height = Math.max(height, it.height + 1);
      if (Array.isArray(value)) fields[field] = inside.map((it) => it.thing);
      else if (inside[0]) fields[field] = inside[0].thing;
      else delete fields[field];
    }
    return { thing: { ...thing, fields }, height };
  };

  const top = all.flatMap((t) => (held.has(name(t)) ? [] : fill(t, 0).thing));
  if (isCut) console.warn(`doc ${doc}: reference expansion hit depth (${MAX_DEPTH}) or node (${most}) limit`);
  if (!held.size) return top;
  // one may be held by a thing said after it
  return Object.assign(
    top.filter((t) => !held.has(name(t))),
    { nested: true as const },
  );
}

/** Whether a doc's text says more things than its rows: whether any thing in it holds another. A field's words
 * can't say `"kind":` so, for their quotes are escaped. */
function holding(things: string, rows: number) {
  let n = 0;
  for (let at = things.indexOf('"kind":'); at !== -1; at = things.indexOf('"kind":', at + 7))
    if (++n > rows) return true;
  return false;
}
