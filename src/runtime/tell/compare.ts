// The delta (docs/spec.md, runtime 9): what is to be told of a doc someone has open, from what they were last told
// of it (kept short: `Kept`) and what its query says now, its JSON text. A thing is told by its kind and key,
// wherever it stands; nothing here asks the store, or knows who is told.
import { element, every, type Fields, type Held, isThing, split } from "../page/attrs.ts";

export type Thing = Held;
/** A thing told: gone (`fields` null), whole, or by `some` of its fields, those that changed (one it no longer has, null),
 * and among them all that it holds, where that changed (`holds`); and, held inside another, where it stands (`held`). One new at
 * the doc's top says where: `after` the thing before it (null: first). The last of a delta says the doc's `rev`. */
export type Said = Thing & {
  some?: 1;
  holds?: 1;
  held?: 1;
  after?: [string, string | number] | null;
  rev?: string;
};

/** Two names as one, whatever is in them. */
export const pair = (a: unknown, b: unknown) => JSON.stringify([a, b]);
export const name = (t: { kind: string; key: unknown }) => pair(t.kind, t.key);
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

/** Whether a thing says what it did. */
const same = (a: Says | undefined, b: Says | undefined) =>
  a === b ||
  (!!a &&
    a.names.length === b?.names.length &&
    a.names.every((n, i) => n === b.names[i] && a.hashes[i] === b.hashes[i]));

/** Whether what two lists share is in the same order in both. */
const inStep = (a: string[], b: string[]) => {
  const both = a.filter((n) => b.includes(n));
  return b.filter((n) => a.includes(n)).every((n, i) => n === both[i]);
};

/** A thing that says other than it did, told by the fields that changed. */
export function amended(t: Thing, was: Says | undefined, is: Says | undefined): Said {
  // it wasn't there, or said nothing: whole. So too where fields it had already are in another order: its things are its
  // element's children in that order, and of two fields that are one attribute (`Name`, `name`) the last is it
  if (!was || !is || !t.fields || !inStep(was.names, is.names)) return t;
  const differ = [...new Set([...was.names, ...is.names])].filter(
    (n) => was.hashes[was.names.indexOf(n)] !== is.hashes[is.names.indexOf(n)],
  );
  // its things are its element's children, whichever field each is in: one of those fields changed, all are told
  const moved = differ.some((n) => was.holds?.includes(n) || is.holds?.includes(n));
  // two fields may be one attribute (`Name`, `name`), and which is it depends on both
  const names = new Set(differ.map((n) => n.toLowerCase()));
  const now = t.fields;
  const gone = differ.filter((n) => !Object.hasOwn(now, n)).map((n) => [n, null]);
  const told = Object.entries(now).filter(([n]) => (is.holds?.includes(n) ? moved : names.has(n.toLowerCase())));
  const fields = Object.fromEntries([...gone, ...told]) as Record<string, unknown>;
  return { kind: t.kind, key: t.key, fields, some: 1, ...(moved && { holds: 1 as const }) };
}

/** What someone was told of a doc, kept in place of its text: every thing it says, at any depth, by its kind
 * and key, with what it says hashed (`hashed`); and, where any holds another, which are at its top (where none
 * does, every thing is). A field that changes is known by its hash as by its text; nothing more is kept of it, however
 * much it says (an assembly's code). Its rev is kept beside it (`catboat`'s `heard`). */
export type Kept = { top?: string[]; is: Record<string, Says | undefined> };

/** What is kept of a doc whose top is this (`tops`). A thing said twice is the first of it: the query's fault, which an
 * assembly tried on a copy says (`catboat/assemblies`). */
export function keep(top: Top): Kept {
  const is: Kept["is"] = {};
  for (const [t, { own }] of every(top)) is[name(t)] ??= hashed(t.fields, own);
  return top.nested ? { top: top.map(name), is } : { is };
}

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

/** What is to be told of a doc, kept as it was told (`before`) and read now (`top`, its rev `next`); and what is kept of it
 * now. Nothing where they read the same. */
export function delta(before: Kept, top: Top, next: string, moved?: (name: string) => boolean): [Said[], Kept] {
  const kept = keep(top);
  const [was, is] = [before.is, kept.is];
  const had = new Set(before.top ?? Object.keys(was));
  const isNew = (t: Thing) => !had.has(name(t));
  const hasMoved = (t: Thing) => !!moved?.(name(t));
  const isChanged = (n: string) => !same(was[n], is[n]);
  const tell = (t: Thing) => amended(t, was[name(t)], is[name(t)]);
  // a thing is told by its kind and key, wherever it stands: when what is its own changes, or what it holds, and by what
  // did (`amended`). One new at the doc's top is told whole, and put there; one held inside another is told to
  // every place it stands (`held`), and new, it comes with what holds it
  const news = new Map<Thing, Said>();
  for (const t of top)
    if (isNew(t)) news.set(t, t);
    else if (isChanged(name(t)) || hasMoved(t)) news.set(t, tell(t));
  // one inside a holder that is told with what it holds is told with it; one inside a holder that isn't, by itself
  const isWhole = (t: Said) => !t.some || !!t.holds;
  const inside: Said[] = [];
  if (top.nested) {
    const seen = new Set(top.map(name));
    const within = (list: Thing[], isTold: boolean) => {
      for (const t of list) {
        const n = name(t);
        const alone = !isTold && !seen.has(n) && Object.hasOwn(was, n) && isChanged(n) && tell(t);
        if (alone) inside.push({ ...alone, held: 1 });
        if (!isTold) seen.add(n);
        // one told by itself is told with what it holds
        within(split(t.fields).inside, isTold || (alone && isWhole(alone)));
      }
    };
    for (const t of top) within(split(t.fields).inside, news.has(t) && isWhole(news.get(t)!));
  }
  // gone from the top and held nowhere is gone; gone from the top into a holder is told only in its holder, and
  // the page moves it there (`catboat-doc`)
  const gone = [...had]
    .filter((n) => !Object.hasOwn(is, n))
    .map((n) => {
      const [kind, key] = JSON.parse(n) as [string, string | number];
      return { kind, key, fields: null };
    });
  // one new at the top goes where the doc's query puts it: last, unless a thing comes after it, and then after the
  // thing before it (none: first). One whose place changed (its view says each thing's place, `moved`) is told where it
  // goes now, last too. Each an element's (`attrs`): the page has no other
  const shown = top.filter((t) => element(t.kind));
  const at = new Map(shown.map((t, n) => [t, n]));
  const place = (t: Thing): Pick<Said, "after"> => {
    const n = at.get(t);
    if (n === undefined || !(isNew(t) ? n < shown.length - 1 : hasMoved(t))) return {};
    const before = shown[n - 1];
    return { after: before ? [before.kind, before.key] : null };
  };
  const said: Said[] = [...gone, ...[...news].map(([t, told]) => ({ ...told, ...place(t) })), ...inside];
  // the last of it says the doc's rev as it is now: a page whose socket comes back asks with it
  if (said.length) said.at(-1)!.rev = next;
  return [said, kept];
}
