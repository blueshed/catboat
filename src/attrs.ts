// One mapping from a thing's key and fields to its element, used on the server and in the page (`docs/spec.md`,
// runtime 3 and 4, its JSON and the DOM):
// - a field that is words or a number is an attribute;
// - a field that is a thing (it says its `kind` and `key`) is a child element;
// - a field that is a list of things is children, in the list's order;
// - any other value (a bag of pairs, a list of words) is an attribute of its JSON text.
// An empty list holds nothing, and is no attribute. A thing's kind must read as a custom element's name, and a
// field's name as an attribute's, never a handler's (`on…`): what doesn't is JSON text, or is left out.

/** A thing's fields. */
export type Fields = Record<string, unknown>;

/** A thing, as a doc says one. */
export type Held = { kind: string; key: string | number; fields: Fields | null };

/** Whether a kind reads as a custom element's name, so it can make no other element (a person's JSON, said through
 * a view as JSON, may say any `kind`, and so may a query): one test, on the server and in the page, for a thing at
 * a doc's top and one held alike. */
export const element = (kind: unknown): kind is string =>
  typeof kind === "string" && /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(kind);

/** A thing held: its kind is an element's (`element`); one whose isn't is JSON text, as any other object is. */
const isThing = (v: unknown): v is Held =>
  typeof v === "object" && v !== null && element((v as Held).kind) && (v as Held).key != null && "fields" in v;

/** A field that can be an attribute: a plain name, and never a handler's (`on` and letters), whoever wrote it. */
const named = (name: string) => /^[a-z_][a-z0-9_-]*$/i.test(name) && !/^on[a-z]+$/i.test(name);

/** The things a field holds: one, a list of them, none (an empty list), or not things at all (null). */
const things = (v: unknown): Held[] | null =>
  isThing(v) ? [v] : Array.isArray(v) && v.every(isThing) ? (v as Held[]) : null;

/** A thing's fields, split once: what is its own (its element's attributes), and the things they hold, field by
 * field, each list in its order (its element's children). Where it holds none, its own are its fields themselves:
 * read, never changed. */
export type Split = { own: Fields; inside: Held[] };
export function split(fields: Fields | null): Split {
  // most things hold nothing: their fields are their own as they are, never copied
  let own: Fields = fields ?? {};
  const inside: Held[] = [];
  for (const name in fields) {
    const held = things(fields[name]);
    if (!held) continue;
    if (own === fields) own = { ...fields };
    delete own[name];
    inside.push(...held);
  }
  return { own, inside };
}

/** Each thing in a list, and each it holds at any depth, in order, with its fields split: the one walk of a doc's
 * tree (todo 119). */
export function every<T extends Held>(list: T[], into: [T, Split][] = []): [T, Split][] {
  for (const t of list) {
    const s = split(t.fields);
    into.push([t, s]);
    every(s.inside as T[], into);
  }
  return into;
}

/** Its element's attributes: its key, and each of its own fields (`split`) that says something. */
export function attrs(key: string | number, own: Fields): [string, string][] {
  const out: [string, string][] = [["key", String(key)]];
  for (const [name, value] of Object.entries(own))
    if (name !== "key" && value != null && named(name))
      out.push([name, typeof value === "object" ? JSON.stringify(value) : String(value)]);
  return out;
}

/** A thing a doc says twice, at any depth, with fields that differ: which it is would be whichever came last, so
 * it is a fault in the doc's query (said where an assembly is tried: `catboat/assemblies`). */
export function twice(things: Held[]): Held | undefined {
  const said = new Map<string, string>();
  for (const [t] of every(things)) {
    const name = JSON.stringify([t.kind, t.key]);
    const fields = JSON.stringify(t.fields);
    if (said.has(name) && said.get(name) !== fields) return t;
    said.set(name, fields);
  }
}

/** Non-thing JSON fields serialized into an attribute over `limit` characters: each `(kind, field, size)` once,
 * keeping the largest size seen. Surfaced as advisory guidance in a trial so large mutable lists become held child
 * things instead of one big attribute (todo 178). */
export function wide(things: Held[], limit = 4096): [string, string, number][] {
  const big = new Map<string, [string, string, number]>();
  for (const [t, { own }] of every(things)) {
    for (const [name, value] of Object.entries(own)) {
      if (name === "key" || value == null || typeof value !== "object" || !named(name)) continue;
      const size = JSON.stringify(value).length;
      if (size <= limit) continue;
      const id = `${t.kind}.${name}`;
      const had = big.get(id);
      if (!had || size > had[2]) big.set(id, [t.kind, name, size]);
    }
  }
  return [...big.values()];
}
