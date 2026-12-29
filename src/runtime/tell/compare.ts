// Compares what a page was last told of a doc with what the doc says now, where things may hold other things: a meal its
// dishes, a dish its cook. (`docs/spec.md`, runtime 9.) A thing is known by its kind and key, wherever in the doc it is.
// Nothing here asks the database, or knows whose doc it is.
//
// Most docs are flat, with no thing inside another. Those are compared row by row in `open-doc.ts` (`flatChanges`), which needs only
// the parts of the view that were asked again. Here the whole doc is needed, as a thing may have moved from one holder to another.
import type { Who } from "../../store/store.ts";
import { element, every, split } from "../page/attrs.ts";
import { name, type Thing, type Top } from "../read/json.ts";
import { type FieldHashes, hashFields } from "../read/parts.ts";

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

/** What is kept of a doc: the hashes of every thing in it, at any depth, by name; and the names of those at its top, if any
 * holds another. */
export type NestedState = { top?: string[]; things: Record<string, FieldHashes | undefined> };

export function rememberNested(top: Top): NestedState {
  const things: NestedState["things"] = {};
  // a thing said twice is the last of the two, as the page draws them in this order on one element
  for (const [thing, { own }] of every(top)) things[name(thing)] = hashFields(thing.fields, own);
  return top.nested ? { top: top.map(name), things } : { things };
}

/** What to tell a page whose doc was `before` and now has this `top` and `rev`, and what is then kept of it. `hasMoved` is
 * whether a thing's place changed, in a view that has a `sort`. */
export function nestedChanges(
  before: NestedState,
  top: Top,
  rev: string,
  hasMoved: (name: string) => boolean = () => false,
): [Said[], NestedState] {
  const now = rememberNested(top);
  const wasAtTop = new Set(before.top ?? Object.keys(before.things));
  const isNew = (thing: Thing) => !wasAtTop.has(name(thing));
  const isChanged = (n: string) => !sameHashes(before.things[n], now.things[n]);
  const tell = (thing: Thing) => changedFields(thing, before.things[name(thing)], now.things[name(thing)]);

  // a thing gone from the top but held by another isn't gone: the page moves it there when it is told of the one that holds it
  const gone = [...wasAtTop]
    .filter((n) => !Object.hasOwn(now.things, n))
    .map((n): Said => {
      const [kind, key] = JSON.parse(n) as [string, string | number];
      return { kind, key, fields: null };
    });

  const atTop = new Map<Thing, Said>();
  for (const thing of top)
    if (isNew(thing)) atTop.set(thing, thing);
    else if (isChanged(name(thing)) || hasMoved(name(thing))) atTop.set(thing, tell(thing));

  // only elements are drawn on the page, so a thing is put after the nearest element before it
  const drawn = top.filter((thing) => element(thing.kind));
  const placeOf = new Map(drawn.map((thing, i) => [thing, i]));
  function place(thing: Thing): Pick<Said, "after"> {
    const i = placeOf.get(thing);
    if (i === undefined) return {};
    const isLast = i === drawn.length - 1;
    if (isNew(thing) ? isLast : !hasMoved(name(thing))) return {};
    const previous = drawn[i - 1];
    return { after: previous ? [previous.kind, previous.key] : null };
  }

  const said = [
    ...gone,
    ...[...atTop].map(([thing, change]): Said => ({ ...change, ...place(thing) })),
    ...(top.nested ? changesInside(top, atTop, before, isChanged, tell) : []),
  ];
  if (said.length) said.at(-1)!.rev = rev;
  return [said, now];
}

/** The changes to things held inside others. One is told by itself only if nothing that holds it is told with all it holds, and
 * once only, however many hold it. */
function changesInside(
  top: Top,
  atTop: Map<Thing, Said>,
  before: NestedState,
  isChanged: (name: string) => boolean,
  tell: (thing: Thing) => Said,
): Said[] {
  const inside: Said[] = [];
  const seen = new Set(top.map(name));
  const tellsAllItHolds = (change: Said) => !change.some || !!change.holds;

  function look(things: Thing[], isTold: boolean) {
    for (const thing of things) {
      const n = name(thing);
      const isAlone = !isTold && !seen.has(n) && Object.hasOwn(before.things, n) && isChanged(n);
      const change = isAlone ? tell(thing) : undefined;
      if (change) inside.push({ ...change, held: 1 });
      if (!isTold) seen.add(n);
      look(split(thing.fields).inside, isTold || (!!change && tellsAllItHolds(change)));
    }
  }
  for (const thing of top) {
    const change = atTop.get(thing);
    look(split(thing.fields).inside, !!change && tellsAllItHolds(change));
  }
  return inside;
}

/** A thing with only the fields that changed. It is told whole if it is new, had no fields, or has its fields in another order,
 * as the page draws what they hold in that order. */
export function changedFields(thing: Thing, was: FieldHashes | undefined, is: FieldHashes | undefined): Said {
  const { kind, key, fields: now } = thing;
  if (!was || !is || !now || !sameOrder(was.names, is.names)) return thing;
  const hashIn = (its: FieldHashes, field: string) => its.hashes[its.names.indexOf(field)];
  const changed = [...new Set([...was.names, ...is.names])].filter((field) => hashIn(was, field) !== hashIn(is, field));

  // everything a thing holds is drawn as its element's children, so if one of those fields changed, all of them are told
  const isHolder = (field: string) => was.holds?.includes(field) || is.holds?.includes(field);
  const holdsChanged = changed.some(isHolder);
  // HTML has no capitals in an attribute's name, so `Name` and `name` are one attribute, and are told together
  const names = new Set(changed.map((field) => field.toLowerCase()));

  const gone = changed.filter((field) => !Object.hasOwn(now, field)).map((field) => [field, null]);
  const kept = Object.entries(now).filter(([field]) =>
    is.holds?.includes(field) ? holdsChanged : names.has(field.toLowerCase()),
  );
  const fields = Object.fromEntries([...gone, ...kept]) as Record<string, unknown>;
  return { kind, key, fields, some: 1, ...(holdsChanged && { holds: 1 as const }) };
}

const sameHashes = (a: FieldHashes | undefined, b: FieldHashes | undefined) =>
  a === b ||
  (!!a &&
    a.names.length === b?.names.length &&
    a.names.every((n, i) => n === b.names[i] && a.hashes[i] === b.hashes[i]));

/** Whether the names in both lists are in the same order in each. */
const sameOrder = (a: string[], b: string[]) => {
  const inBoth = a.filter((n) => b.includes(n));
  return b.filter((n) => a.includes(n)).every((n, i) => n === inBoth[i]);
};
