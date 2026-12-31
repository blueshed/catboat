// How a thing's fields become an element, on the server and in the browser alike. (`docs/spec.md`, runtime 3 and 4.)
//
// - A field that is a thing, or a list of things, is child elements.
// - Any other field is an attribute, `data-<field>`: its words, its number, or, for a list or an object, its JSON.
//
// Every field is `data-` something, so none can be mistaken for one of HTML's own attributes (`id`, `class`, `onclick`).
//
// What is drawn is decided here once (`drawThings`), and written by whoever is given it: a page, on its elements
// (`page/draw.ts`), or a server, as text (`routes.ts`).

export type Fields = Record<string, unknown>;

/** A thing, as a doc says it. */
export type Held = { kind: string; key: string | number; fields: Fields | null };

/** Whether a kind is the name of a custom element: lower case, with a hyphen. What people write can reach a view as JSON and claim
 * to be of any kind, `script` say, so only these are ever drawn. */
export const element = (kind: unknown): kind is string =>
  typeof kind === "string" && /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(kind);

export const isThing = (v: unknown): v is Held =>
  typeof v === "object" && v !== null && element((v as Held).kind) && (v as Held).key != null && "fields" in v;

/** The things in a field's value: one, or a list of them. Null if it isn't things at all. */
const thingsIn = (v: unknown): Held[] | null => (isThing(v) ? [v] : Array.isArray(v) && v.every(isThing) ? v : null);

/** A thing's fields, parted into its `own`, which become attributes, and the things `inside` it, which become children. */
export type Split = { own: Fields; inside: Held[] };
export function split(fields: Fields | null): Split {
  // most things hold nothing, so their fields are copied only if something is to be taken out
  let own: Fields = fields ?? {};
  const inside: Held[] = [];
  for (const name in fields) {
    const things = thingsIn(fields[name]);
    if (!things) continue;
    if (own === fields) own = { ...fields };
    delete own[name];
    inside.push(...things);
  }
  return { own, inside };
}

/** Every thing in a list, and every thing inside those, at any depth, each with its fields split. */
export function every<T extends Held>(list: T[], into: [T, Split][] = []): [T, Split][] {
  for (const thing of list) {
    const parted = split(thing.fields);
    into.push([thing, parted]);
    every(parted.inside as T[], into);
  }
  return into;
}

/** These things as they are drawn, in one place. One that is said twice, as where two parts of a view give it, is one element: what
 * the last of them says, where that one is. */
export function drawnOnce<T extends Held>(things: T[]): T[] {
  const byName = new Map<string, T>();
  for (const thing of things) {
    const name = `${thing.kind} ${thing.key}`;
    byName.delete(name);
    byName.set(name, thing);
  }
  return byName.size === things.length ? things : [...byName.values()];
}

const canBeAttribute = (name: string) => /^[a-z_][a-z0-9_-]*$/i.test(name);

/** An element's attributes: its `key`, and each of the thing's own fields that has a value. HTML has no capitals in an
 * attribute's name, so of `Name` and `name` the last one counts. */
export function attrs(key: string | number, own: Fields): [string, string][] {
  const all = new Map<string, string>([["key", String(key)]]);
  for (const [name, value] of Object.entries(own)) {
    if (value == null || !canBeAttribute(name)) continue;
    const text = typeof value === "object" ? JSON.stringify(value) : `${value as string | number | boolean}`;
    all.set(`data-${name.toLowerCase()}`, text);
  }
  return [...all];
}

/** A thing as it is drawn: its element's name, that element's attributes, and the things inside it. */
export type Drawn = { kind: string; key: string | number; attrs: [string, string][]; inside: Held[] };

/** A thing as it is drawn, or undefined where its kind is no element's name. */
export function drawn({ kind, key, fields }: Held): Drawn | undefined {
  if (!element(kind)) return;
  const { own, inside } = split(fields);
  return { kind, key, attrs: attrs(key, own), inside };
}

/** Where things are drawn. `open` begins a thing's element, and answers where the things inside it are drawn. `close` ends
 * what was opened, once all inside it are drawn. */
export type Into = { open(thing: Drawn): Into; close(): void };

/** Draw things in their order, each once, and in each the things inside it. */
export function drawThings(things: Held[], into: Into) {
  for (const thing of drawnOnce(things)) {
    const it = drawn(thing);
    if (it) drawThings(it.inside, into.open(it));
  }
  into.close();
}
