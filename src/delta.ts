// The delta (docs/spec.md, runtime 9): what is to be told of a doc someone has open, from what they were last told
// of it (kept short: `Kept`) and what its query says now, its JSON text. A thing is told by its kind and key,
// wherever it stands; nothing here asks the store, or knows who is told.
import { element, every, type Fields, isThing, split } from "./attrs.ts";

export type Thing = { kind: string; key: string | number; fields: Record<string, unknown> | null };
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
 * much it says (an assembly's code, todo 78). Its rev is kept beside it (`catboat`'s `heard`). */
export type Kept = { top?: string[]; is: Record<string, Says | undefined> };

/** What is kept of a doc whose top is this (`tops`). */
export function keep(top: ReturnType<typeof tops>): Kept {
  if (top.nested) return { top: top.map(name), is: flat(top) };
  // where nothing is held, a thing at the top is all there is. Said twice, the first is it
  const is: Kept["is"] = {};
  for (const t of top) is[name(t)] ??= hashed(t.fields);
  return { is };
}

/** A reference to a child thing in the same doc (`{ kind, key }` only, todo 250). */
const isRef = (v: unknown): v is { kind: string; key: string | number } =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  Object.keys(v).length === 2 &&
  "kind" in v &&
  "key" in v &&
  element((v as { kind: unknown }).kind) &&
  (v as { key: unknown }).key != null;

const isRefOrThing = (v: unknown): v is { kind: string; key: string | number } | Thing => isRef(v) || isThing(v);

/** Whether a row's raw JSON `fields` holds at least one `{ kind, key }` reference or inline child thing. */
export function hasRef(fields: string | null): boolean {
  if (!fields || !fields.includes('"kind":')) return false;
  const obj = JSON.parse(fields) as unknown;
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return false;
  return Object.values(obj).some((v) => isRefOrThing(v) || (Array.isArray(v) && v.length > 0 && v.every(isRefOrThing)));
}

const MAX_DEPTH = 32;

/** What a doc has at its top: each thing it says that no thing in it holds. A view says every thing once as a row
 * (so a write finds it), and a holder names the children it holds by `{ kind, key }` reference (or legacy inline
 * `{ kind, key, fields }`), resolved here from the doc's own rows (todo 250). Expansion is bounded in depth (32) and
 * total nodes (`max(rows * 32, 32_768)`, charged on cache hits). Unmatched or cyclic refs are dropped; rows cut by
 * the depth or node limit stay at the doc's top level and log a warning. */
export function tops(things: string, doc?: string): Thing[] & { nested?: true } {
  const all = JSON.parse(things) as Thing[];
  // a thing held or referenced says its kind as each row does: with no more of them than rows, nothing is held
  if (!holding(things, all.length)) return all;
  const byName = new Map<string, Thing>();
  for (const t of all) {
    const n = name(t);
    if (!byName.has(n)) byName.set(n, t);
  }
  const budget = Math.max(all.length * 32, 32_768);
  const inside = new Set<string>();
  const resolved = new Map<string, Thing>();
  const sizes = new Map<string, number>();
  const heights = new Map<string, number>();
  const visiting = new Set<string>();
  let cycles = 0;
  let expanded = 0;
  let truncated = 0;
  const resolveRef = (ref: { kind: string; key: string | number }, depth: number): [Thing, number] | null => {
    const rn = name(ref);
    const child = byName.get(rn);
    if (!child) return null;
    if (visiting.has(rn)) {
      cycles++;
      return null;
    }
    if (depth >= MAX_DEPTH || expanded >= budget) {
      truncated++;
      return null;
    }
    const hit = resolved.get(rn);
    if (hit) {
      const size = sizes.get(rn)!;
      const h = heights.get(rn)!;
      if (depth + h >= MAX_DEPTH || expanded + size > budget) {
        truncated++;
        return null;
      }
      expanded += size;
      inside.add(rn);
      return [hit, h];
    }
    const out = resolveRow(child, depth);
    inside.add(rn);
    return out;
  };
  const resolveFields = (
    fields: Record<string, unknown> | null,
    depth: number,
  ): [Record<string, unknown> | null, boolean, number] => {
    if (!fields) return [fields, false, 0];
    let next: Record<string, unknown> | undefined;
    let maxHeight = 0;
    for (const [k, v] of Object.entries(fields)) {
      if (isRef(v)) {
        const res = resolveRef(v, depth + 1);
        next ??= { ...fields };
        if (res) {
          next[k] = res[0];
          if (res[1] + 1 > maxHeight) maxHeight = res[1] + 1;
        } else delete next[k];
      } else if (isThing(v)) {
        const [rf, changed, ch] = resolveFields(v.fields, depth + 1);
        if (changed) (next ??= { ...fields })[k] = { ...v, fields: rf };
        if (ch + 1 > maxHeight) maxHeight = ch + 1;
        inside.add(name(v));
      } else if (Array.isArray(v) && v.length && v.every(isRefOrThing)) {
        const arr: Thing[] = [];
        for (const x of v as ({ kind: string; key: string | number } | Thing)[]) {
          if (isThing(x)) {
            const [rf, changed, ch] = resolveFields(x.fields, depth + 1);
            arr.push(changed ? { ...x, fields: rf } : x);
            if (ch + 1 > maxHeight) maxHeight = ch + 1;
            inside.add(name(x));
          } else {
            const res = resolveRef(x, depth + 1);
            if (res) {
              arr.push(res[0]);
              if (res[1] + 1 > maxHeight) maxHeight = res[1] + 1;
            }
          }
        }
        (next ??= { ...fields })[k] = arr;
      }
    }
    return [next ?? fields, next != null, maxHeight];
  };
  const resolveRow = (t: Thing, depth: number): [Thing, number] => {
    const n = name(t);
    const before = cycles;
    const beforeTruncated = truncated;
    const start = expanded;
    expanded++;
    visiting.add(n);
    const [fields, changed, height] = resolveFields(t.fields, depth);
    visiting.delete(n);
    const out = changed ? { ...t, fields } : t;
    // Do not memoize anything that encountered a cycle or truncation, or the dropped edge would be cached.
    if (cycles === before && truncated === beforeTruncated) {
      resolved.set(n, out);
      sizes.set(n, expanded - start);
      heights.set(n, height);
    }
    return [out, height];
  };
  const out: Thing[] = [];
  for (const t of all) {
    if (inside.has(name(t))) continue;
    out.push(resolveRow(t, 0)[0]);
  }
  if (truncated > 0)
    console.warn(`doc ${doc ?? "?"}: reference expansion hit depth (${MAX_DEPTH}) or node (${budget}) limit`);
  return inside.size
    ? Object.assign(
        out.filter((t) => !inside.has(name(t))),
        { nested: true as const },
      )
    : out;
}

/** Whether a doc's text says more things than its rows: whether any thing in it holds another. A field's words
 * can't say `"kind":` so, for their quotes are escaped. */
function holding(things: string, rows: number) {
  let n = 0;
  for (let at = things.indexOf('"kind":'); at !== -1; at = things.indexOf('"kind":', at + 7))
    if (++n > rows) return true;
  return false;
}

/** Every thing a doc says, at any depth, once each, hashed (`hashed`). Said twice, the first is it (the query's
 * fault, which an assembly tried on a copy says: `catboat/assemblies`). */
function flat(things: Thing[]) {
  const into: Kept["is"] = {};
  for (const [t, { own }] of every(things)) into[name(t)] ??= hashed(t.fields, own);
  return into;
}

/** What is to be told of a doc, kept as it was told (`before`) and read now (its rev `next`); and what is kept of it
 * now. Nothing where they read the same. */
export function delta(
  before: Kept,
  now: string,
  next: string,
  moved?: (name: string) => boolean,
  doc?: string,
): [Said[], Kept] {
  const after = tops(now, doc);
  const kept = keep(after);
  const names = after.map(name);
  // a thing is told by its kind and key, wherever it stands: when what is its own changes, or what it holds, and by what
  // did (`amended`). One new at the doc's top is told whole, and put there; one held inside another is told to
  // every place it stands (`held`), and new, it comes with what holds it
  const had = new Set(before.top ?? Object.keys(before.is));
  const top = new Set(had);
  const [was, is] = [before.is, kept.is];
  const put = after.filter(
    (t, n) => !top.delete(names[n]!) || !same(was[names[n]!], is[names[n]!]) || moved?.(names[n]!),
  );
  const tell = (t: Thing) => amended(t, was[name(t)], is[name(t)]);
  const news = new Map(put.map((t) => [t, had.has(name(t)) ? tell(t) : (t as Said)]));
  // one inside a holder that is told with what it holds is told with it; one inside a holder that isn't, by itself
  const whole = (t: Said) => !t.some || !!t.holds;
  const inside: Said[] = [];
  if (after.nested) {
    const seen = new Set(names);
    const within = (list: Thing[], come: boolean) => {
      for (const t of list) {
        const n = name(t);
        // one told by itself is told with what it holds (todo 129)
        const alone = !come && !seen.has(n) && Object.hasOwn(was, n) && !same(was[n], is[n]) && tell(t);
        if (alone) inside.push(alone);
        if (!come) seen.add(n);
        within(split(t.fields).inside, come || (alone && whole(alone)));
      }
    };
    for (const t of after) within(split(t.fields).inside, news.has(t) && whole(news.get(t)!));
  }
  // gone from the top and held nowhere is gone; gone from the top into a holder is told only in its holder, and
  // the page moves it there (`catboat-doc`)
  const gone = [...top]
    .filter((n) => !Object.hasOwn(is, n))
    .map((n) => {
      const [kind, key] = JSON.parse(n) as [string, string | number];
      return { kind, key, fields: null };
    });
  // one new at the top goes where the doc's query puts it: last, unless a thing comes after it, and then after the
  // thing before it (none: first). Each an element's (`attrs`): the page has no other
  const shown = after.filter((t) => element(t.kind));
  const at = new Map(shown.map((t, n) => [t, n]));
  const where = (t: Thing) => {
    const n = at.get(t) ?? -1;
    if (n < 0 || n === shown.length - 1) return {};
    const before = shown[n - 1];
    return { after: before ? ([before.kind, before.key] as [string, string | number]) : null };
  };
  // and one at the top whose place changed (its view says each thing's place, `moved`) is told where it goes now,
  // after the thing before it, last too
  const there = (t: Thing) => {
    const n = at.get(t);
    if (n == null) return {};
    const before = shown[n - 1];
    return { after: before ? ([before.kind, before.key] as [string, string | number]) : null };
  };
  const said: Said[] = [
    ...gone,
    ...put.map((t) => ({ ...news.get(t)!, ...(!had.has(name(t)) ? where(t) : moved?.(name(t)) ? there(t) : {}) })),
    ...inside.map((t) => ({ ...t, held: 1 as const })),
  ];
  // the last of it says the doc's rev as it is now: a page whose socket comes back asks with it
  if (said.length) said.at(-1)!.rev = next;
  return [said, kept];
}
