// A doc as it is read from the database. A view can be a `union all` of several selects, and each is a part, read by itself, so
// that a write asks again only for the parts it may have changed. The store answers each part as one JSON text, which is all that
// the server keeps of a doc that a page has open.
import { compareSort } from "../../store/store.ts";
import { holdsThings, nest, pair, type Top } from "./json.ts";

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
