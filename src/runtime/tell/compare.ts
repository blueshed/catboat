// The delta (docs/spec.md, runtime 9): what is to be told of a doc someone has open, from what they were last told
// of it (kept short: `Kept`) and what its query says now, its JSON text. A thing is told by its kind and key,
// wherever it stands; nothing here asks the store, or knows who is told.
import type { Who } from "../../store/store.ts";
import { element, every, split } from "../page/attrs.ts";
import { name, type Thing, type Top } from "../read/json.ts";
import { hashed, type Says } from "../read/parts.ts";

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

/** What is told of one thing, to whoever has the doc open. */
export type Told = Said & { who: Who; doc: string };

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
