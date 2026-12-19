// One mapping from a thing's key and fields to its element, used on the server and in the page (`docs/spec.md`,
// runtime 3 and 4, its JSON and the DOM):
// - a field that is words or a number is a `data-<field>` attribute;
// - a field that is a thing (it says its `kind` and `key`) is a child element;
// - a field that is a list of things is children, in the list's order;
// - any other value (a bag of pairs, a list of words) is a `data-<field>` attribute of its JSON text.
// An empty list holds nothing, and is no attribute. A thing's kind must read as a custom element's name, and a
// field's name as an attribute's: `key` stays `key`, and every field becomes `data-<field>`, so no field ever
// collides with HTML's own attributes (`id`, `class`, `style`, `hidden`, `on*`, etc.).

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
export const isThing = (v: unknown): v is Held =>
  typeof v === "object" && v !== null && element((v as Held).kind) && (v as Held).key != null && "fields" in v;

/** A field that can be a `data-*` attribute: a plain attribute-safe name. */
const named = (name: string) => /^[a-z_][a-z0-9_-]*$/i.test(name);

/** The things a field holds: one, a list of them, none (an empty list), or not things at all (null). */
const things = (v: unknown): Held[] | null => (isThing(v) ? [v] : Array.isArray(v) && v.every(isThing) ? v : null);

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

/** Its element's attributes: its `key`, and each of its own fields (`split`) that says something as `data-<field>`
 * (lowercased to match HTML attribute names, deduplicated last-wins so server HTML and live updates match). */
export function attrs(key: string | number, own: Fields): [string, string][] {
  const out = new Map<string, string>([["key", String(key)]]);
  for (const [name, value] of Object.entries(own))
    if (value != null && named(name))
      out.set(
        `data-${name.toLowerCase()}`,
        typeof value === "object" ? JSON.stringify(value) : `${value as string | number | boolean}`,
      );
  return [...out];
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
