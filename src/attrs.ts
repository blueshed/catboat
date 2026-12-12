// One mapping from a thing's id and body to its element, used on the server and in the page (`docs/spec.md`,
// runtime 3 and 4, its JSON and the DOM):
// - a field that is words or a number is an attribute;
// - a field that is a thing (it says its `kind` and `id`) is a child element;
// - a field that is a list of things is children, in the list's order;
// - any other value (a bag of pairs, a list of words) is an attribute of its JSON text.
// An empty list holds nothing, and is no attribute. A thing's kind must read as a custom element's name, and a
// field's name as an attribute's, never a handler's (`on…`): what doesn't is JSON text, or is left out.

/** A thing, as a document says one. */
export type Held = { kind: string; id: string | number; body: Record<string, unknown> | null };

/** Whether a kind reads as a custom element's name, so it can make no other element (a person's JSON, said through
 * a view as JSON, may say any `kind`, and so may a query): one test, on the server and in the page, for a thing at
 * a document's top and one held alike. */
export const element = (kind: unknown): kind is string =>
  typeof kind === "string" && /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(kind);

/** A thing held: its kind is an element's (`element`); one whose isn't is JSON text, as any other object is. */
const isThing = (v: unknown): v is Held =>
  typeof v === "object" && v !== null && element((v as Held).kind) && (v as Held).id != null && "body" in v;

/** A field that can be an attribute: a plain name, and never a handler's (`on` and letters), whoever wrote it. */
const named = (name: string) => /^[a-z_][a-z0-9_-]*$/i.test(name) && !/^on[a-z]+$/i.test(name);

/** The things a field holds: one, a list of them, none (an empty list), or not things at all (null). */
const things = (v: unknown): Held[] | null =>
  isThing(v) ? [v] : Array.isArray(v) && v.every(isThing) ? (v as Held[]) : null;

/** The things a body holds, field by field, each list in its order: its element's children. */
export const held = (body: Record<string, unknown> | null): Held[] =>
  Object.values(body ?? {}).flatMap((v) => things(v) ?? []);

/** A body without the things it holds: what is its own. */
export const owns = (body: Record<string, unknown> | null) =>
  body && Object.fromEntries(Object.entries(body).filter(([, v]) => !things(v)));

/** Its element's attributes: its key, and each of its own fields that says something. */
export function attrs(id: string | number, body: Record<string, unknown> | null): [string, string][] {
  const out: [string, string][] = [["key", String(id)]];
  for (const [name, value] of Object.entries(owns(body) ?? {}))
    if (name !== "key" && value != null && named(name))
      out.push([name, typeof value === "object" ? JSON.stringify(value) : String(value)]);
  return out;
}

/** A thing a document says twice, at any depth, with bodies that differ: which it is would be whichever came
 * last, so it is a fault in the doc's query (said where an assembly is tried: `lightsail/assemblies`). */
export function twice(things: Held[]): Held | undefined {
  const said = new Map<string, string>();
  const walk = (list: Held[]): Held | undefined => {
    for (const t of list) {
      const name = JSON.stringify([t.kind, t.id]);
      const body = JSON.stringify(t.body);
      if (said.has(name) && said.get(name) !== body) return t;
      said.set(name, body);
      const inside = walk(held(t.body));
      if (inside) return inside;
    }
  };
  return walk(things);
}
