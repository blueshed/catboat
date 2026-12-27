// A doc someone has open, and what its page is told next. The server keeps hashes of what the page was told, not the
// things themselves: enough to find which things changed, and which fields of each. Nothing here asks the store.
import { both, first, viewOf, type Who } from "../../store/store.ts";
import { element, type Fields } from "../page/attrs.ts";
import { hasRef, type Thing } from "../read/json.ts";
import {
  type Had,
  hashed,
  type Known,
  type Part,
  readPart,
  revOf,
  type Row,
  type Seen,
  type Texts,
  type Whole,
} from "../read/parts.ts";
import { amended, delta, keep, type Kept, type Said } from "./compare.ts";

/** One person's open doc: what its page was last told, the parts of its view
 * that a write may have changed since (`stale`), and how many pages have it (`n`).
 * `kept` is there only where a thing holds another. */
export type OpenDoc = {
  who: Who;
  doc: string;
  view: string;
  parts: Had[];
  rev: string;
  kept?: Kept;
  stale: Set<number>;
  n: number;
};

/** Keep a hash of each field of a part's things, to tell the next change by field; one that hasn't changed since `was`
 * keeps the hashes it had. Only for a doc where nothing holds another, so every field is its thing's own. */
function remember(part: Part, was?: Had) {
  if (part.known) return;
  part.known = true;
  for (const [name, [known, { fields: text }]] of part.things) {
    const had = was?.kept.get(name);
    if (had?.hash === known.hash) known.says = had.says;
    else {
      const fields = text == null ? null : (JSON.parse(text) as Fields);
      known.says = hashed(fields, fields);
    }
  }
}

/** What is kept of a doc as it is opened, and its top, to send. Open on another page already (`was`), it is one more. */
export function opening(as: Who, doc: string, now: Whole, was?: OpenDoc): [OpenDoc, Thing[]] {
  const kept = now.top.nested || now.mayHold ? keep(now.top) : undefined;
  if (!kept) now.parts.forEach((p, i) => remember(p, was?.parts[i]));
  const parts = now.parts.map((p) => p.had);
  return [
    { who: both(as)[0], doc, view: viewOf(doc), parts, rev: now.rev, kept, stale: new Set(), n: (was?.n ?? 0) + 1 },
    now.top,
  ];
}

const placesOf = (parts: Had[]) => new Map(parts.flatMap((p) => [...(p.places ?? [])]));
const keptOf = (parts: Had[]) => new Map(parts.flatMap((p) => [...p.kept]));

/** The names of a doc's things, in its order. */
function namesOf(parts: Had[], sorted: boolean) {
  const names = parts.flatMap((p) => [...p.kept.keys()]);
  if (!sorted) return names;
  const places = placesOf(parts);
  return names.sort((a, b) => first(places.get(a), places.get(b)));
}

/** What a page is told of a doc where nothing holds another: `was`, what it had, and `now`, what is there, in the parts
 * asked again. Things gone first, then those changed or new, in the doc's order. A new one goes after the thing
 * before it (null: first), or last; and where the view gives a `sort`, so does one whose place changed. */
function changes(
  was: Map<string, Known>,
  now: Map<string, [Known, Row]>,
  sorted: boolean,
  then: Had[],
  parts: Had[],
): Said[] {
  const told: Said[] = [];
  for (const name of was.keys())
    if (!now.has(name)) {
      const [kind, key] = JSON.parse(name) as [string, string | number];
      told.push({ kind, key, fields: null });
    }
  // the thing drawn before each, worked out only if one is new or moved; a kind that is no element isn't drawn
  let before: Map<string, string | undefined> | undefined;
  let last: string | undefined;
  const after = (name: string) => {
    if (!before) {
      const drawn = namesOf(parts, sorted).filter((n) => element((JSON.parse(n) as [string])[0]));
      before = new Map(drawn.map((n, i) => [n, drawn[i - 1]]));
      last = drawn.at(-1);
    }
    const n = before.get(name);
    return n == null ? null : (JSON.parse(n) as [string, string | number]);
  };
  const [wasAt, isAt] = sorted ? [placesOf(then), placesOf(parts)] : [];
  // in the doc's order, so each is put after one already where it stands
  for (const name of sorted ? namesOf(parts, sorted).filter((n) => now.has(n)) : now.keys()) {
    const [known, { kind, key, fields }] = now.get(name)!;
    const had = was.get(name);
    if (had?.hash === known.hash) continue;
    const thing = { kind, key, fields: fields == null ? null : (JSON.parse(fields) as Fields) };
    const said = amended(thing, had?.says, known.says);
    if (element(kind)) {
      if (!had) {
        const place = after(name);
        if (last !== name) said.after = place;
      } else if (wasAt && wasAt.get(name) !== isAt!.get(name)) said.after = after(name);
    }
    told.push(said);
  }
  return told;
}

/** What to tell a page, and what is then kept of its doc's parts. */
export type News = { told: Said[]; parts: Had[] };

/** What a page is told of the parts of its doc asked again (`dirty`). Null, the doc is to be read whole: its view has
 * more or fewer parts than it had, or a thing in it holds another. `worked` keeps each answer by the texts before
 * and after, for the next doc that changed the same way. */
export function partsNews(
  o: OpenDoc,
  { count, sorted, dirty }: { count: number; sorted: boolean; dirty: number[] },
  texts: Texts,
  seen: Seen,
  worked: Map<string, Said[]>,
): News | null {
  if (o.parts.length !== count) return null;
  const now = new Map<number, Part>();
  for (const i of dirty) {
    const text = texts?.get(i) ?? "[]";
    const textHash = BigInt(Bun.hash(text));
    if (textHash !== o.parts[i]!.text) now.set(i, readPart(text, seen, textHash));
  }
  if (!now.size) return { told: [], parts: o.parts };
  if (o.kept || [...now.values()].some((p) => p.rows.some((r) => hasRef(r.fields)))) return null;
  for (const [i, p] of now) remember(p, o.parts[i]);
  const parts = o.parts.map((had, i) => now.get(i)?.had ?? had);
  const change = `${o.parts.map((p) => p.text).join(",")} ${parts.map((p) => p.text).join(",")}`;
  let told = worked.get(change);
  if (!told) {
    const is = new Map([...now.values()].flatMap((p) => [...p.things]));
    told = changes(keptOf([...now.keys()].map((i) => o.parts[i]!)), is, sorted, o.parts, parts);
    worked.set(change, told);
  }
  return { told, parts };
}

/** What a page is told of its doc read whole again. */
export function wholeNews(o: OpenDoc, now: Whole, sorted: boolean): News {
  const parts = now.parts.map((p) => p.had);
  if (!o.kept && !now.mayHold && !now.top.nested) {
    now.parts.forEach((p, i) => remember(p, o.parts[i]));
    const is: Part["things"] = new Map();
    for (const p of now.parts) for (const [name, t] of p.things) if (!is.has(name)) is.set(name, t);
    return { told: changes(keptOf(o.parts), is, sorted, o.parts, parts), parts };
  }
  const had = o.parts.flatMap((p) => [...p.kept]);
  const before = o.kept ?? { top: had.map(([n]) => n), is: Object.fromEntries(had.map(([n, k]) => [n, k.says])) };
  const [wasAt, isAt] = sorted ? [placesOf(o.parts), placesOf(parts)] : [];
  const moved = wasAt && ((name: string) => wasAt.get(name) !== isAt!.get(name));
  const [told, kept] = delta(before, now.top, now.rev, moved);
  o.kept = kept.top || now.mayHold ? kept : undefined;
  if (!o.kept) for (const p of now.parts) remember(p);
  return { told, parts };
}

/** Keep what a page is told of its doc, and answer it as it is sent, the doc's new `rev` on the last. */
export function tellOf(o: OpenDoc, { told, parts }: News) {
  o.parts = parts;
  const now = revOf(parts);
  if (now === o.rev) return [];
  o.rev = now;
  return told.map((t, i) => ({ who: o.who, doc: o.doc, ...t, ...(i === told.length - 1 && { rev: now }) }));
}
