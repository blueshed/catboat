// Works out what is new in a doc, from two readings of it: what its page was last told, and what it says now. (`docs/spec.md`,
// runtime 9.) A thing is known by its kind and key, wherever in the doc it is, and things may hold others: a meal its dishes, a
// dish its cook. Nothing here asks the database, or knows whose doc it is.
import { drawnOnce, element, every, type Fields, split } from "./attrs.ts";
import { name, type Thing, type Whole } from "./read.ts";
import { compareSort, type Who } from "./store.ts";

/** One change, as a page is told it. `fields` is null for a thing that has gone. */
export type Said = Thing & {
  /** `fields` has only those that changed. One that the thing no longer has is null. */
  some?: 1;
  /** `fields` has everything that the thing holds. */
  holds?: 1;
  /** It is held inside another thing, and changes wherever it is. */
  held?: 1;
  /** Put it after this thing at the doc's top, or first (null). */
  after?: [string, string | number] | null;
  /** The doc's new `rev`, on the last change of several. */
  rev?: string;
};

/** A change, and whose doc it is in. */
export type Told = Said & { who: Who; doc: string };

/** What each of a thing's fields says, in order, and which of them hold other things. A field that holds things says which ones, not
 * what they say. */
export type FieldsSaid = { names: string[]; values: string[]; holds?: string[] };
export function saidIn(fields: Fields | null, own: Fields | null = split(fields).own): FieldsSaid | undefined {
  if (!fields) return;
  const names = Object.keys(fields);
  if (own === fields) return { names, values: names.map((n) => JSON.stringify(fields[n])) };
  const holds = names.filter((n) => !Object.hasOwn(own!, n));
  const value = (n: string) => (holds.includes(n) ? ["holds", ...[fields[n] as Thing].flat().map(name)] : fields[n]);
  return { names, values: names.map((n) => JSON.stringify(value(n))), holds };
}

/** A thing in a doc: its place, if the view has a `sort`, and its fields as the view gives them (`row`), where no thing in the doc
 * holds another. */
type Shown = Pick<Thing, "kind" | "key"> & {
  place: unknown;
  row?: string | null;
  thing: () => Thing;
  said: () => FieldsSaid | undefined;
};
/** A doc as a page shows it. One thing that is said twice is as the last of them says it, and where that one is. */
type Shows = { things: Map<string, Shown>; top: string[]; isNested: boolean };

const shows = new WeakMap<Whole, Shows>();
function shownIn(doc: Whole): Shows {
  const before = shows.get(doc);
  if (before) return before;
  const things: Shows["things"] = new Map();
  const put = (n: string, thing: Shown) => (things.delete(n), things.set(n, thing));
  // most docs are flat: only the rows that changed are parsed
  for (const { name, kind, key, fields: row, sort: place } of doc.rows) {
    const thing = () => ({ kind, key, fields: row == null ? null : (JSON.parse(row) as Fields) });
    const said = () => saidIn(thing().fields);
    put(name, { kind, key, place, row, thing, said });
  }
  let top = [...things.keys()];
  if (doc.mayNest) {
    const places = new Map(Array.from(things, ([n, { place }]) => [n, place]));
    things.clear();
    // what only the first of two such things holds isn't on the page
    const drawn = drawnOnce(doc.top);
    for (const [thing, { own }] of every(drawn)) {
      const said = saidIn(thing.fields, own);
      const { kind, key } = thing;
      put(name(thing), { kind, key, place: places.get(name(thing)), thing: () => thing, said: () => said });
    }
    top = drawn.map(name);
  }
  const it = { things, top, isNested: doc.mayNest && !!doc.top.nested };
  shows.set(doc, it);
  return it;
}

/** Every field that a thing has in a doc, wherever in it that is. */
export const everyField = (doc: Whole, thing: Thing) => shownIn(doc).things.get(name(thing))?.thing().fields ?? null;

/** What to tell a page that was told `was` of a doc, and now is to show `now`: first what has gone, then what is new or changed at the
 * doc's top, in its order, so that each is put after one that is already in its place, and then what changed inside those. */
export function difference(was: Whole, now: Whole): Said[] {
  const [before, after] = [shownIn(was), shownIn(now)];
  const wasAtTop = new Set(before.top);
  const isNew = (n: string) => !wasAtTop.has(n);
  const hasMoved = (n: string) => compareSort(before.things.get(n)?.place, after.things.get(n)!.place) !== 0;
  const isChanged = (n: string) => !isSame(before.things.get(n)!, after.things.get(n)!);
  const tell = (n: string) => {
    const thing = after.things.get(n)!;
    return changedFields(thing.thing(), before.things.get(n)?.said(), thing.said());
  };

  // a thing gone from the top but held by another isn't gone: the page moves it there when it is told of the one that holds it
  const gone = before.top
    .filter((n) => !after.things.has(n))
    .map((n): Said => {
      const { kind, key } = before.things.get(n)!;
      return { kind, key, fields: null };
    });

  const atTop = new Map<string, Said>();
  for (const n of after.top)
    if (isNew(n)) atTop.set(n, after.things.get(n)!.thing());
    else if (isChanged(n) || hasMoved(n)) atTop.set(n, tell(n));

  // where each goes on the page, worked out only if one is new or has moved. Only elements are drawn there, so a thing is put after
  // the nearest element before it
  let drawn: Map<string, [string, string | number] | null> | undefined;
  let last: string | undefined;
  function previousOf(n: string) {
    if (!drawn) {
      drawn = new Map();
      let previous: [string, string | number] | null = null;
      for (const each of after.top) {
        const { kind, key } = after.things.get(each)!;
        if (!element(kind)) continue;
        drawn.set(each, previous);
        previous = [kind, key];
        last = each;
      }
    }
    return drawn.get(n);
  }
  function place(n: string): Pick<Said, "after"> {
    if (!isNew(n) && !hasMoved(n)) return {};
    const previous = previousOf(n);
    return previous === undefined || (isNew(n) && n === last) ? {} : { after: previous };
  }

  return [
    ...gone,
    ...Array.from(atTop, ([n, change]): Said => ({ ...change, ...place(n) })),
    ...(after.isNested ? changesInside(after, atTop, before, isChanged, tell) : []),
  ];
}

/** The changes to things held inside others. One is told by itself only if nothing that holds it is told with all it holds, and
 * once only, however many hold it. */
function changesInside(
  { things, top }: Shows,
  atTop: Map<string, Said>,
  before: Shows,
  isChanged: (name: string) => boolean,
  tell: (name: string) => Said,
): Said[] {
  const inside: Said[] = [];
  const seen = new Set(top);
  const tellsAllItHolds = (change?: Said) => !!change && (!change.some || !!change.holds);

  function look(held: Thing[], isTold: boolean) {
    for (const thing of held) {
      const n = name(thing);
      const isAlone = !isTold && !seen.has(n) && before.things.has(n) && isChanged(n);
      const change = isAlone ? tell(n) : undefined;
      if (change) inside.push({ ...change, held: 1 });
      if (!isTold) seen.add(n);
      look(split(thing.fields).inside, isTold || tellsAllItHolds(change));
    }
  }
  for (const n of top) look(split(things.get(n)!.thing().fields).inside, tellsAllItHolds(atTop.get(n)));
  return inside;
}

/** A thing with only the fields that changed. It is told whole if it is new, had no fields, or has its fields in another order,
 * as the page draws what they hold in that order. */
export function changedFields(thing: Thing, was: FieldsSaid | undefined, is: FieldsSaid | undefined): Said {
  const { kind, key, fields: now } = thing;
  if (!was || !is || !now || !sameOrder(was.names, is.names)) return thing;
  const valueIn = (its: FieldsSaid, field: string) => its.values[its.names.indexOf(field)];
  const changed = [...new Set([...was.names, ...is.names])].filter(
    (field) => valueIn(was, field) !== valueIn(is, field),
  );

  // everything a thing holds is drawn as its element's children, so if one of those fields changed, all of them are told
  const isHolder = (field: string) => was.holds?.includes(field) || is.holds?.includes(field);
  const holdsChanged = changed.some(isHolder);
  // HTML has no capitals in an attribute's name, so `Name` and `name` are one attribute, and are told together
  const told = holdsChanged ? [...changed, ...(is.holds ?? [])] : changed;
  const names = new Set(told.map((field) => field.toLowerCase()));

  const gone = changed.filter((field) => !Object.hasOwn(now, field)).map((field) => [field, null]);
  const kept = Object.entries(now).filter(([field]) =>
    is.holds?.includes(field) ? holdsChanged : names.has(field.toLowerCase()),
  );
  const fields = Object.fromEntries([...gone, ...kept]) as Record<string, unknown>;
  return { kind, key, fields, some: 1, ...(holdsChanged && { holds: 1 as const }) };
}

/** Whether a thing says the same in both: the same row, or, where things hold others, the same in each field. */
function isSame(a: Shown, b: Shown) {
  if (a.row !== undefined && b.row !== undefined) return a.row === b.row;
  const [was, is] = [a.said(), b.said()];
  return Bun.deepEquals([was?.names, was?.values], [is?.names, is?.values]);
}

/** Whether the names in both lists are in the same order in each. */
const sameOrder = (a: string[], b: string[]) => {
  const inBoth = a.filter((n) => b.includes(n));
  return b.filter((n) => a.includes(n)).every((n, i) => n === inBoth[i]);
};
