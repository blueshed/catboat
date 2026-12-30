// Draws a doc's things as elements inside one element, its root, and changes them in place as the doc is told. (`docs/spec.md`,
// runtime 4 and 11.) A thing is the element named by its kind, with its `key`, its own fields as `data-*` attributes and the
// things it holds as its children.
//
// Nothing here knows what says the changes, the doc's name, or whose it is: `<catboat-doc>` is told by the page's websocket, and
// tells this.
import { attrs, drawnOnce, element, type Fields, type Held, split } from "../core/attrs.ts";
import type { Said } from "../core/compare.ts";

/** A change to one thing, as it is drawn. `fields` is null for a thing that has gone. */
export type Change = Omit<Said, "rev">;

const selector = (kind: string, key: string | number) => `${kind}[key="${CSS.escape(String(key))}"]`;
/** Every element that is this thing, wherever it is inside a root, but not in another root of that name inside it. */
const elementsOf = (root: Element, kind: string, key: string | number) =>
  [...root.querySelectorAll(selector(kind, key))].filter((el) => el.closest(root.localName) === root);
/** The elements of the things right inside another. A child with no key is the app's own. */
const thingsIn = (el: Element) => [...el.children].filter((child) => child.hasAttribute("key"));
const createThing = (kind: string, key: string | number) => {
  const el = document.createElement(kind);
  el.setAttribute("key", String(key));
  return el;
};

/** Draw all of a doc's top-level things inside its root, and answer those that were there and have gone. */
export function drawWhole(root: Element, things: Held[]): Pick<Held, "kind" | "key">[] {
  const before = thingsIn(root);
  drawInside(
    root,
    root,
    things.filter((thing) => element(thing.kind)),
  );
  return before.flatMap((el) => (root.contains(el) ? [] : { kind: el.localName, key: el.getAttribute("key")! }));
}

/** Draw one change inside a root. It answers `missing`, and draws nothing, where the change is to some fields of a thing that isn't
 * there: what the root shows is then out of step. A thing whose kind is no element's name is `ignored`. */
export function drawChange(
  root: Element,
  { kind, key, fields, some, holds, held, after }: Change,
): "drawn" | "missing" | "ignored" {
  if (!element(kind)) return "ignored";
  const elements = elementsOf(root, kind, key);
  const atTop = elements.find((el) => el.parentElement === root);
  if (!fields) {
    // gone from the top. Where another thing holds it, it goes when that one is told
    for (const el of elements) if (el.parentElement === root) el.remove();
    return "drawn";
  }
  const isMissing = held ? !elements.length : !atTop;
  if (some && isMissing) return "missing";
  if (!held && !atTop) elements.push(putAtTop(root, createThing(kind, key), after));
  else if (atTop && after !== undefined) putAtTop(root, atTop, after);
  for (const el of elements) draw(root, el, key, fields, some, holds);
  return "drawn";
}

/** Put a thing at the top of a root, after the one that is named. `null` is before every other thing. With none named, or one
 * that isn't here, it goes last. */
function putAtTop(root: Element, el: Element, after: Change["after"]) {
  const previous = after && root.querySelector(`:scope > ${selector(...after)}`);
  const first = after === null && root.querySelector(":scope > [key]");
  const last = root.lastElementChild;
  if (first !== el) place(el, root, previous || (first ? first.previousElementSibling : last));
  return el;
}

/** Draw a thing on its element: its own fields as `data-*` attributes, and the things it holds as its children. Told only `some`
 * fields, the others stay, and so do its children unless it `holds` something else now. The app's own attributes and children
 * are never touched. */
function draw(root: Element, el: Element, key: string | number, fields: Fields, some?: 1, holds?: 1) {
  const { own, inside } = split(fields);
  const now = new Map(attrs(key, own));
  const told = some
    ? Object.keys(fields).map((name) => `data-${name.toLowerCase()}`)
    : el.getAttributeNames().filter((name) => name.startsWith("data-"));
  for (const name of told) if (!now.has(name)) el.removeAttribute(name);
  for (const [name, value] of now) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  if (!some || holds) drawInside(root, el, inside);
}

/** Draw these things inside an element, in this order, and take away any that are no longer there. An element already on the page
 * is used again, so that what somebody is doing in it isn't lost. */
function drawInside(root: Element, el: Element, all: Held[]) {
  const things = drawnOnce(all);
  const before = thingsIn(el);
  const byName = (els: Element[]) => new Map(els.map((c) => [`${c.localName} ${c.getAttribute("key")}`, c]));
  const here = byName(before);
  // a thing that was at the root's top may be held here now, and is moved. But not one that this element is itself inside:
  // where the two change places, the root is told that it has gone from the top
  let top: typeof here | undefined;
  const atTop = () => (top ??= byName(thingsIn(root).filter((c) => !c.contains(el))));
  const children = things.map(({ kind, key }) => {
    const name = `${kind} ${key}`;
    return here.get(name) ?? atTop().get(name) ?? createThing(kind, key);
  });
  const kept = new Set(children);
  for (const child of before) if (!kept.has(child)) child.remove();
  children.forEach((child, i) => place(child, el, children[i - 1] ?? null));
  // drawn once it is on the page, as it asks its doc for the address of a file
  things.forEach((thing, i) => draw(root, children[i]!, thing.key, thing.fields ?? {}));
}

/** Put an element inside another, after one of its children, or first. An element that is taken out and put back loses the
 * keyboard, so if somebody is typing in this one, the others are moved past it instead. */
function place(el: Element, within: Element, after: Element | null) {
  if (after === el || (el.parentElement === within && el.previousElementSibling === after)) return;
  const focused = (within.getRootNode() as Document | ShadowRoot).activeElement;
  if (el.parentElement !== within || !el.contains(focused)) return after ? after.after(el) : within.prepend(el);
  const goesLater = after && el.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING;
  while (el.previousElementSibling !== after)
    if (goesLater) el.before(el.nextElementSibling!);
    else el.after(el.previousElementSibling!);
}
