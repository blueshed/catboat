// Reads a doc from its view, as one person sees it. (`docs/spec.md`, runtime 2 and 3.)
import { element, type Fields, type Held, isThing } from "./attrs.ts";
import { compareSort, docKey, type DocViewPart, type OnStore, viewOf, type Who } from "./store.ts";

export type Reader = ReturnType<typeof createReader>;

export function createReader({ store }: OnStore) {
  /** How many parts each view had when it was last asked. */
  const counts = new Map<string, number>();
  const rememberCount = (view: string, parts: DocViewPart[]) => void counts.set(view, parts.length);

  /** The parts of a view, one for each select in its `union all`. A view that doesn't exist has none. */
  async function partsOf(view: string): Promise<DocViewPart[]> {
    const parts = await store.partsOf(view);
    rememberCount(view, parts);
    return parts;
  }

  /** Read a doc whole. A text that is among `readings` isn't parsed again. */
  async function readDoc(who: Who, doc: string, readings: Readings = createReadings()): Promise<Whole> {
    const view = viewOf(doc);
    let parts = await partsOf(view);
    for (;;) {
      const asked = parts.length ? store.ask(view, [...parts.keys()], [{ who, doc }]) : Promise.resolve(undefined);
      const [answer] = await Promise.allSettled([asked]);
      // an approval may have made the view again meanwhile, and those were then the parts of another
      const now = await partsOf(view);
      const isSame = Bun.deepEquals(parts, now);
      parts = now;
      if (!isSame) continue;
      if (answer.status === "rejected") throw answer.reason;
      return readings.read(doc, textsIn(answer.value?.get(docKey(who, doc)), parts.length));
    }
  }

  return { partsOf, readDoc, rememberCount, knownCount: (view: string) => counts.get(view) };
}

// A doc as it is read from the database. A view can be a `union all` of several selects, and each is a part, read by itself, so
// that a write asks again only for the parts it may have changed. The store answers each part as one JSON text, which is all that
// the server keeps of a doc that a page has open.

/** One row of a doc's view: a thing, its fields as JSON text. */
export type Row = { name: string; kind: string; key: string | number; fields: string | null; sort?: unknown };

/** One part, read from its text. Its things' hashes are added up in `sum`, so that their order doesn't count. */
export type Part = { id: number; text: string; rows: Row[]; hasSort: boolean; sum: bigint };

/** A doc read whole: its parts, and their rows in its order. `mayNest` is whether any field names another thing. */
export type Whole = { parts: Part[]; rows: Row[]; rev: string; mayNest: boolean; readonly top: Top };

/** One doc as the store answers it: the JSON text of each part, by its place in the view. */
export type Texts = Map<number, string> | undefined;
/** The texts of all of a doc's parts, given how many there are. */
export const textsIn = (texts: Texts, count: number) => Array.from({ length: count }, (_, i) => texts?.get(i) ?? "[]");

let ids = 0;
function readPart(text: string): Part {
  let hasSort = false;
  let sum = 0n;
  const rows = (JSON.parse(text) as [string, string | number, string | null, unknown?][]).map((given): Row => {
    const [kind, key, fields, sort] = given;
    hasSort ||= given.length > 3;
    const name = pair(kind, key);
    sum += hashThing(name, fields, sort);
    return { name, kind, key, fields, sort };
  });
  return { id: ids++, text, rows, hasSort, sum };
}

/** The order of a view that has a `sort`. Things in one place go by kind and key: the database may give them in another order each
 * time, and nobody is told of that. */
const inOrder = (a: Row, b: Row) =>
  compareSort(a.sort, b.sort) || compareSort(a.kind, b.kind) || compareSort(a.key, b.key);

/** Put a doc together from its parts. If the view has a `sort` its things are put in that order. */
function putTogether(parts: Part[], doc?: string): Whole {
  const rows = parts.flatMap((part) => part.rows);
  if (parts.some((part) => part.hasSort)) rows.sort(inOrder);
  let top: Top | undefined;
  return {
    parts,
    rows,
    rev: revOf(parts.map((part) => part.sum)),
    mayNest: rows.some((row) => holdsThings(row.fields)),
    get top() {
      const thing = ({ kind, key, fields }: Row) =>
        `{"kind":${JSON.stringify(kind)},"key":${JSON.stringify(key)},"fields":${fields ?? "null"}}`;
      return (top ??= nest(`[${rows.map(thing).join(",")}]`, doc));
    },
  };
}

export const hashThing = (name: string, fields: string | null, sort?: unknown) =>
  BigInt(Bun.hash(`${name}\u0000${fields}${sort === undefined ? "" : `\u0000${JSON.stringify(sort)}`}`));

/** A doc's `rev`, which changes whenever what any of its parts says does. A page asks with the one it has, and is sent the doc only
 * if it differs. It starts with `~`, as no `rev` did in versions before pages could be told of some of a thing's fields. */
export const revOf = (sums: bigint[]) => {
  const ofPart = (sum: bigint, i: number) => (i && sum ? BigInt(Bun.hash(`${i} ${sum}`)) : sum);
  return `~${BigInt.asUintN(
    64,
    sums.map(ofPart).reduce((a, b) => a + b, 0n),
  ).toString(36)}`;
};
/** Whether a page has a `rev` from before then, and so would take some of a thing's fields for all of them. */
export const isOldRev = (rev: unknown) => typeof rev === "string" && rev !== "" && !rev.startsWith("~");

/** Remembers what was worked out, so that it is worked out once, however many people it is for. */
export function remembered<T extends object>() {
  let latest = new Map<string, T>();
  let before = latest;
  return {
    once(key: string, workOut: () => T): T {
      const it = latest.get(key) ?? before.get(key) ?? workOut();
      latest.set(key, it);
      return it;
    },
    /** Forget what hasn't been used since this was last called. */
    forget() {
      before = latest;
      latest = new Map();
    },
  };
}

export type Readings = ReturnType<typeof createReadings>;
/** Reads docs from their texts. Most of what a write is told by was read at the write before, or for somebody else. */
export function createReadings() {
  const parts = remembered<Part>();
  const wholes = remembered<Whole>();
  const partsOf = (texts: string[]) => texts.map((text) => parts.once(text, () => readPart(text)));
  return {
    /** Read a doc for whoever asked, who may do as they like with its `top`. */
    read: (doc: string, texts: string[]) => putTogether(partsOf(texts), doc),
    /** Read a doc to compare it. */
    toCompare(texts: string[]) {
      const its = partsOf(texts);
      return wholes.once(its.map((part) => part.id).join(), () => putTogether(its));
    },
    /** Forget what hasn't been read since this was last called: at each write, and each second. */
    forget() {
      parts.forget();
      wholes.forget();
    },
  };
}

// Puts things inside the things that hold them. (`docs/spec.md`, runtime 3.) A view answers every thing as a row of its own, so
// that a write can find it, and a field can name others of the doc's rows by `{ kind, key }`: a meal its dishes. A page wants a
// tree, so each named row is moved into the field that names it.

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
