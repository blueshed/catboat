// The delta (docs/spec.md, runtime 9): what is to be told of a doc someone has open, from what they were last told
// of it and what its query says now, both its JSON text. A thing is told by who it is (its kind and key), wherever
// it stands; nothing here asks the store, or knows who is told.
import { element, held, owns } from "./attrs.ts";

export type Thing = { kind: string; key: string | number; fields: Record<string, unknown> | null };
/** A thing told: gone (`fields` null), whole, or held inside another and told where it stands (`held`). One new at
 * the doc's top says where: `after` the thing before it (null: first). The last of a delta says the doc's `rev`. */
export type Said = Thing & { held?: 1; after?: [string, string | number] | null; rev?: string };

/** Two names as one, whatever is in them. */
export const pair = (a: unknown, b: unknown) => JSON.stringify([a, b]);
const name = (t: Thing) => pair(t.kind, t.key);
/** A doc's rev: what it says, hashed. */
export const rev = (things: string) => Bun.hash(things).toString(36);

/** What a doc has at its top: each thing it says that no thing in it holds. A view says every thing as a row (so
 * a write finds it), and a holder says again those it holds: nesting is how they are said. */
export function tops(things: string): Thing[] & { nested?: true } {
  const all = JSON.parse(things) as Thing[];
  // a thing held says its kind as each row does: with no more of them than rows, nothing is held
  if (!holding(things, all.length)) return all;
  const inside = new Set<string>();
  const mark = (list: Thing[]) => {
    for (const t of list) {
      const h = held(t.fields);
      for (const x of h) inside.add(name(x));
      mark(h);
    }
  };
  mark(all);
  return Object.assign(
    all.filter((t) => !inside.has(name(t))),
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

/** Every thing a doc says, at any depth, once each: what is its own, and which it holds, as one text. Said twice,
 * the first is it (the query's fault, which an assembly tried on a copy says: `lightsail/assemblies`). */
function flat(things: Thing[], into = new Map<string, string>()) {
  for (const t of things) {
    const inside = held(t.fields);
    if (!into.has(name(t))) into.set(name(t), JSON.stringify([owns(t.fields), inside.map(name)]));
    flat(inside, into);
  }
  return into;
}

/** What is to be told of a doc, read before (`things`) and now: nothing where they read the same. */
export function difference(things: string, now: string): Said[] {
  if (now === things) return [];
  // a thing is told by who it is, wherever it stands: when what is its own changes, or what it holds. One the doc
  // holds at its top is told whole, and new there is put there; one held inside another is told whole too, to
  // every place it stands (`held`), and new, it comes with what holds it
  const [before, after] = [tops(things), tops(now)];
  const top = new Map(before.map((t) => [name(t), t]));
  const had = new Set(top.keys());
  const inside: Thing[] = [];
  let put: Thing[];
  let is: Map<string, string> | undefined;
  if (!before.nested && !after.nested) {
    // where nothing is held, before or now, a thing at the top is all there is: its fields say it whole
    put = after.filter((t) => {
      const was = top.get(name(t));
      top.delete(name(t));
      return !was || JSON.stringify(was.fields) !== JSON.stringify(t.fields);
    });
  } else {
    const was = flat(before);
    is = flat(after);
    put = after.filter((t) => !top.delete(name(t)) || was.get(name(t)) !== is!.get(name(t)));
    // one inside a holder that is told whole is told with it; one inside a holder that isn't, by itself
    const seen = new Set(after.map(name));
    const told = new Set(put.map(name));
    const within = (list: Thing[], whole: boolean) => {
      for (const t of list) {
        const n = name(t);
        if (!whole && !seen.has(n) && was.has(n) && was.get(n) !== is!.get(n)) inside.push(t);
        if (!whole) seen.add(n);
        within(held(t.fields), whole);
      }
    };
    for (const t of after) within(held(t.fields), told.has(name(t)));
  }
  // gone from the top and held nowhere is gone; gone from the top into a holder is told only in its holder, and
  // the page moves it there (`lightsail-doc`)
  const gone = [...top.values()].filter((t) => !is?.has(name(t))).map((t) => ({ ...t, fields: null }));
  // one new at the top goes where the doc's query puts it: last, unless a thing comes after it, and then after the
  // thing before it (none: first). Each an element's (`attrs`): the page has no other
  const shown = after.filter((t) => element(t.kind));
  const where = (t: Thing) => {
    const n = shown.findIndex((s) => name(s) === name(t));
    if (n < 0 || n === shown.length - 1) return {};
    const before = shown[n - 1];
    return { after: before ? ([before.kind, before.key] as [string, string | number]) : null };
  };
  const said: Said[] = [
    ...gone,
    ...put.map((t) => ({ ...t, ...(had.has(name(t)) ? {} : where(t)) })),
    ...inside.map((t) => ({ ...t, held: 1 as const })),
  ];
  // the last of it says the doc's rev as it is now: a page whose socket comes back asks with it
  if (said.length) said.at(-1)!.rev = rev(now);
  return said;
}
