// Draws a doc's things as elements inside one element, its root, and changes them in place as the doc is told. (`docs/spec.md`,
// runtime 4 and 11.) A thing is the element named by its kind, with its `key`, its own fields as `data-*` attributes and the
// things it holds as its children.
//
// Nothing here knows what says the changes, the doc's name, or whose it is: `<catboat-doc>` is told by the page's websocket, and
// tells this.
import { drawn, type Held } from "../core/attrs.ts";
import type { Said } from "../core/compare.ts";

/** A change to one thing, as it is drawn. `fields` is null for a thing that has gone. */
export type Change = Omit<Said, "rev">;

const selector = (kind: string, key: string | number) => `${kind}[key="${CSS.escape(String(key))}"]`;
/** Every element that is this thing, wherever it is inside a root, but not in another root of that name inside it. */
const elementsOf = (root: Element, kind: string, key: string | number) =>
  [...root.querySelectorAll(selector(kind, key))].filter((el) => el.closest(root.localName) === root);
/** The elements of the things right inside another. A child with no key is the app's own. */
const thingsIn = (el: Element) => [...el.children].filter((child) => child.hasAttribute("key"));
/** Elements by the thing that each is. */
const byThing = (els: Element[]) => new Map(els.map((el) => [`${el.localName} ${el.getAttribute("key")}`, el]));
const createThing = (kind: string, key: string | number) => {
  const el = document.createElement(kind);
  el.setAttribute("key", String(key));
  return el;
};

/** Draw all of a doc's top-level things inside its root, and answer those that were there and have gone. */
export function drawWhole(root: Element, things: Held[]): Pick<Held, "kind" | "key">[] {
  const before = thingsIn(root);
  drawInside(root, root, things, byThing(before));
  return before.flatMap((el) => (root.contains(el) ? [] : { kind: el.localName, key: el.getAttribute("key")! }));
}

/** Draw one change inside a root. It answers `missing`, and draws nothing, where the change is to some fields of a thing that isn't
 * there: what the root shows is then out of step. A thing whose kind is no element's name is `ignored`. */
export function drawChange(
  root: Element,
  { kind, key, fields, some, holds, held, after }: Change,
): "drawn" | "missing" | "ignored" {
  const [thing] = drawn([{ kind, key, fields }]);
  if (!thing) return "ignored";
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
  // told only `some` fields, the others stay, and so do its children unless it `holds` something else now
  const told = some && Object.keys(fields).map((name) => `data-${name.toLowerCase()}`);
  for (const el of elements) {
    setAttributes(el, thing.attrs, told || undefined);
    if (!some || holds) drawInside(root, el, thing.inside, byThing(thingsIn(root)));
  }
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

/** Give an element a thing's attributes. Those it has and is `told` of no longer, it loses: every `data-*` one, unless told
 * which. The app's own attributes are never touched. */
function setAttributes(
  el: Element,
  attrs: [string, string][],
  told = el.getAttributeNames().filter((name) => name.startsWith("data-")),
) {
  const now = new Map(attrs);
  for (const name of told) if (!now.has(name)) el.removeAttribute(name);
  for (const [name, value] of now) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** Draw these things inside an element, in this order, and take away any that are no longer there. An element already on the page
 * is used again, so that what somebody is doing in it isn't lost: one that is here, or one of those that were at the root's
 * `top` as the drawing began. */
function drawInside(root: Element, el: Element, things: Held[], top: Map<string, Element>) {
  const before = thingsIn(el);
  const here = byThing(before);
  // one from the top is moved here, or put back where it was taken away. But not one that another thing in this drawing has
  // taken since, nor one that this element is itself inside: where the two change places, the root is told that it has gone
  const fromTop = (name: string) => {
    const was = top.get(name);
    return was && (was.parentElement ?? root) === root && !was.contains(el) ? was : undefined;
  };
  const all = drawn(things);
  const children = all.map(({ kind, key }) => {
    const name = `${kind} ${key}`;
    return here.get(name) ?? fromTop(name) ?? createThing(kind, key);
  });
  // what has gone is taken away first, so that what stays isn't moved past it: an element that is moved is taken out and put back
  const kept = new Set(children);
  for (const child of before) if (!kept.has(child)) child.remove();
  children.forEach((child, i) => place(child, el, children[i - 1] ?? null));
  // drawn once it is on the page, as it asks its doc for the address of a file
  all.forEach((thing, i) => {
    setAttributes(children[i]!, thing.attrs);
    drawInside(root, children[i]!, thing.inside, top);
  });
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
