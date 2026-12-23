// <catboat-doc doc="…">: the doc on arrival. Each thing in it is an element named by its kind, its `key` attribute,
// and its fields as `data-*` attributes. A page's own custom elements are the view.
import { attrs, element, type Fields, type Held, split } from "./attrs.ts";
import type { PatchOp } from "./patch.ts";

type Said = {
  try?: string | number;
  doc: string;
  kind: string;
  key: string | number;
  fields: Fields | null;
  /** Its fields are only those that changed; and among them is all that it holds, where that did. */
  some?: 1;
  holds?: 1;
  /** The doc's top, whole: a page that had it, told it is other than it was, puts it right where it stands. */
  things?: Held[];
  /** What the doc is now, said with the last of a change: kept, and asked with when its socket comes back. */
  rev?: string;
  /** Held inside another: told where it stands, never put at the top (`catboat`'s delta). */
  held?: 1;
  /** New at the doc's top, or moved there (its place changed): the thing it goes after, or null, first (none said:
   * last, or, for one already there, where it is). */
  after?: [string, string | number] | null;
  no?: string;
  /** A guest page's live code pass so relative ES module imports carry auth in the path (todo 289). */
  codePass?: string;
  /** A write of this page's, by its mark: done, or (with `no`) refused. */
  done?: number;
  mark?: number;
};

/** How long before the first try at a lost socket, and the longest between tries: each try waits twice the last. */
const WAIT = 1000;
const LONGEST = 30000;

const docs = new Set<CatboatDoc>();
let socket: Promise<WebSocket> | undefined;
let wait = WAIT;
/** How the page stands with the server: not yet (""), `in` (its socket is open), `lost` (its socket dropped: it
 * tries again), or `out` (not let in, with no link or one that opens nothing: it tries no more, and `why` is the
 * server's words for it). Every doc says which by a state, `:state(in)`, `:state(lost)` or `:state(out)`;
 * lost or out, nothing in it can be used. */
let state: "" | "in" | "lost" | "out" = "";
let why = "";
/** Each write the page has sent and not yet heard answered, by its mark: answered "" (done) or why not. */
const asked = new Map<number, (no: string) => void>();
let marks = 0;
/** Answer every write not yet answered: its socket went before it was. */
const unanswered = (no: string) => {
  for (const answer of asked.values()) answer(no);
  asked.clear();
};
const says = (d: CatboatDoc) => {
  for (const s of ["in", "lost", "out"]) d.states[s === state ? "add" : "delete"](s);
  d.inert = state === "lost" || state === "out";
};
const stand = (now: typeof state) => ((state = now), docs.forEach(says));

const connect = () => (socket ??= new Promise(dial));

/** Try for a socket, and when it opens give it to whoever waits for one (`ready`). */
function dial(ready: (ws: WebSocket) => void) {
  const guest = [...docs].some((d) => d.hasAttribute("guest"));
  const at = guest ? `/_live${location.pathname === "/" ? "" : location.pathname}${location.search}` : "/live";
  const ws = new WebSocket(`${location.origin.replace("http", "ws")}${at}`);
  let opened = false;
  ws.onopen = () => {
    opened = true;
    wait = WAIT;
    stand("in");
    ready(ws);
    for (const d of docs) void d.open();
  };
  ws.onmessage = (e) => {
    const said = JSON.parse(e.data as string) as Said;
    // what is said to a frame trying an assembly is its own, not this page's docs' (`catboat/an-assembly`)
    if (said.try != null) return void dispatchEvent(new CustomEvent("try", { detail: said }));
    // a guest page's live code pass so relative ES module imports carry auth in the path (todo 289)
    if (said.codePass) {
      document.documentElement.dataset.codePass = said.codePass;
      return void dispatchEvent(new Event("code-pass"));
    }
    // a write of this page's, answered: done, or refused
    const mark = said.done ?? said.mark;
    const answer = mark === undefined ? undefined : asked.get(mark);
    if (answer) return void (asked.delete(mark!), answer(said.no ?? ""));
    for (const d of docs) if (d.doc === said.doc) d.hear(said);
  };
  ws.onclose = (e) => {
    // not let in, and the server says why: every doc is emptied, it's said once (by the first), and no
    // more is tried. The socket is kept, closed, so nothing more is sent. A new link is a new page.
    if (e.code === 4401) {
      why = e.reason || "That link opens nothing.";
      stand("out");
      for (const d of docs) {
        d.replaceChildren();
        indexes.delete(d);
        d.dispatchEvent(new Event("changed"));
      }
      unanswered(why);
      if ([...docs].some((d) => d.hasAttribute("data-sign-in"))) return void location.assign("/sign-in");
      return void [...docs][0]?.hear({ no: why } as Said);
    }
    stand("lost");
    unanswered("That wasn’t answered: look before you write it again.");
    // tried again after a wait, twice as long each time. A socket that had opened is done with, and the next
    // is waited for anew; one that never opened is waited for still, by whoever was waiting
    if (opened) socket = new Promise((again) => setTimeout(() => dial(again), wait));
    else setTimeout(() => dial(ready), wait);
    wait = Math.min(wait * 2, LONGEST);
  };
}

/** Say it on the socket while it's open, and answer whether it was said. What's open is opened again when the
 * next socket opens; a write is never kept to be sent late, so its doc says it wasn't sent. */
const send = (ws: WebSocket, m: object) => ws.readyState === WebSocket.OPEN && (ws.send(JSON.stringify(m)), true);

export class CatboatDoc extends HTMLElement {
  static observedAttributes = ["doc"];
  readonly states = this.attachInternals().states;
  #open = "";
  #on?: WebSocket;
  /** Asked for its doc whole, and not yet told it: what it is told of a thing meanwhile was said to a doc of that name the
   * page had open before it, or before it asked again, and the whole, when it comes, says it too. */
  #waiting = false;

  get doc() {
    return this.getAttribute("doc") ?? "";
  }
  constructor() {
    super();
    // a thing in it asks to be changed (some of its fields) or taken away (null), and never writes itself: one
    // held inside another asks where it stands, by its own kind and key
    this.addEventListener("write", (e) => {
      const thing = e.target as Element;
      if (thing !== this && thing.hasAttribute("key") && thing.parentElement?.closest("catboat-doc") === this) {
        (e as Asked).answered = this.write(
          thing.localName,
          thing.getAttribute("key"),
          (e as Asked).detail as Fields | null,
          thing,
        );
      }
    });
    this.addEventListener("patch", (e) => {
      const thing = e.target as Element;
      if (thing !== this && thing.hasAttribute("key") && thing.parentElement?.closest("catboat-doc") === this) {
        (e as Asked).answered = this.patch(
          thing.localName,
          thing.getAttribute("key")!,
          (e as Asked).detail as PatchOp[],
          thing,
        );
      }
    });
  }
  connectedCallback() {
    docs.add(this);
    says(this);
    void this.open();
  }
  disconnectedCallback() {
    docs.delete(this);
    void this.open(false);
  }
  attributeChangedCallback(_name: string, was: string | null, now: string | null) {
    if (was != null && was !== now) this.removeAttribute("rev");
    if (this.isConnected) void this.open();
  }
  /** Open the doc it names on the socket there is: asked again, nothing; on a new socket, again. Naming
   * another, or leaving the page, closes the one it had. */
  async open(notify = true) {
    // a browser says a doc's name before it says it is in the page: it is one of the page's docs
    // from the first, so the socket asked for here goes where the page's link is carried
    if (this.isConnected) docs.add(this);
    const next = this.isConnected ? this.doc : "";
    if (!next) this.removeAttribute("rev");
    // named anew, what it shows is another doc's: that goes at once, not when the socket comes
    if (next !== this.#open && !this.hasAttribute("rev")) {
      this.replaceChildren();
      indexes.delete(this);
      if (notify) this.dispatchEvent(new Event("changed"));
    }
    const ws = await connect();
    const doc = this.isConnected ? this.doc : "";
    const was = this.#on === ws ? this.#open : "";
    if (doc === was) return;
    this.#on = ws;
    this.#open = doc;
    // what it holds already (filled by the server, or open before this socket) is asked after by its rev, and put
    // right where it stands, never emptied: what is being typed, a dialog open and where it's scrolled stay
    const rev = this.getAttribute("rev") ?? (this.querySelector("[key]") ? "" : null);
    if (was) send(ws, { close: was });
    this.#waiting = !!doc && !rev;
    if (doc) send(ws, rev === null ? { open: doc } : { open: doc, rev });
  }
  /** Add a new thing to this doc (convenience wrapper over `write(kind, null, fields)`). */
  add(kind: string, fields: Fields, by?: Element) {
    return by ? this.write(kind, null, fields, by) : this.write(kind, null, fields);
  }
  async #send(msg: Record<string, unknown>, by: Element) {
    // said, for whatever is done with once something is written (`catboat/said`): a thing's write, or the page's
    by.dispatchEvent(new CustomEvent("wrote", { bubbles: true, composed: true }));
    const mark = ++marks;
    const answered = new Promise<string>((answer) => asked.set(mark, answer));
    // made before the first socket is in, it waits for it, or for its mark to be answered meanwhile (that socket
    // lost): then it is refused at once, as one made while lost is, and never sent late (todos 114, 127)
    const ws = state !== "lost" && state !== "out" && (await Promise.race([connect(), answered.then(() => null)]));
    const sent = ws && send(ws, { ...msg, mark });
    if (!sent) asked.delete(mark);
    const no = sent ? await answered : why || "That wasn’t sent: try again in a moment.";
    // shut out after it was sent, the page has said why once
    if (no && !(sent && state === "out")) by.dispatchEvent(new CustomEvent("no", { detail: no, bubbles: true }));
    return no;
  }
  /** Add (no key), change (some of its fields), or delete (no fields) a thing in this doc. Answers once the
   * server has: "" when it is written (and what changed is heard), or why it isn't, said as a `no` by `by`, the
   * thing that asked (or the doc), so it may know its own write was refused. */
  write(kind: string, key?: string | number | null, fields?: Fields | null, by: Element = this) {
    // the doc it's written through is the one named now, not whichever is named when the socket comes
    return this.#send({ doc: this.doc, kind, key, fields }, by);
  }
  /** Apply RFC 6902 JSON Patch ops (including `test` preconditions and exact `null` vs `remove`) to one thing. */
  patch(kind: string, key: string | number, patch: PatchOp[], by: Element = this) {
    return this.#send({ doc: this.doc, kind, key, patch }, by);
  }
  /** Undo this member's last reversible write (`catboat/undo`). */
  undo(by: Element = this) {
    return this.#send({ doc: "undo", kind: "the-undo", fields: { step: "undo" } }, by);
  }
  /** Redo this member's last undone write (`catboat/undo`). */
  redo(by: Element = this) {
    return this.#send({ doc: "undo", kind: "the-undo", fields: { step: "redo" } }, by);
  }
  /** Say something on the page's socket beside its docs: a frame trying an assembly speaks so, by the page
   * it is in (`catboat/an-assembly`). Answers whether it was said. */
  async say(m: object) {
    return send(await connect(), m);
  }
  /** Where this page's link goes in an address, when the page carries it there: any doc of it says so, as its
   * socket does, and one a web component puts in the page later needn't (review 019). A frame trying an assembly
   * has no link and no cookie: its pass (`html[data-pass]`) goes there instead. */
  get #link() {
    const pass = document.documentElement.dataset.pass;
    if (pass) return `pass=${encodeURIComponent(pass)}`;
    const link = [...docs].some((d) => d.hasAttribute("guest")) && new URLSearchParams(location.search).get("link");
    return link ? `link=${encodeURIComponent(link)}` : "";
  }
  /** Keep a file, and answer its name (`file:…`) for a thing's fields to hold; or nothing, and say why. */
  async keep(file: Blob, name = (file as File).name || "file") {
    // a frame trying an assembly has no origin to send it from, and its pass keeps nothing (review 023)
    if (document.documentElement.dataset.pass)
      return void this.hear({ no: "a file isn't kept while an assembly is tried" } as Said);
    const to = new URL(`/file/${encodeURIComponent(name)}?${this.#link}`, location.origin);
    // not sent at all (no server to be had) is said as a refusal is: never thrown
    const res = await fetch(to, { method: "PUT", body: file }).catch(() => null);
    const words = res ? await res.text() : "That file wasn’t kept: try again in a moment.";
    if (res?.ok) return words;
    this.hear({ no: words } as Said);
  }
  /** Where a file that a thing in this doc holds is read from. */
  href(file: string) {
    return `/file/${file}?doc=${encodeURIComponent(this.doc)}${this.#link && "&"}${this.#link}`;
  }
  hear({ kind, key, fields, some, holds, things, rev, no, held: within, after }: Said) {
    if (no) return void this.dispatchEvent(new CustomEvent("no", { detail: no, bubbles: true }));
    if (this.#waiting && !things) return;
    if (rev) this.setAttribute("rev", rev);
    if (things) return this.#whole(things);
    // a kind that isn't an element's makes none, at the top as held (`attrs`)
    if (!element(kind)) return;
    // it is told by its kind and key: wherever it stands in this doc, it is that, found by the doc's index (todo 157)
    const all = found(this, kind, key);
    const top = all.find((el) => el.parentElement === this);
    // a thing the doc says has gone from its top is taken away, and the page is told: `gone`, its kind and
    // key (one held inside another goes when what holds it is told it doesn't)
    if (!fields) {
      if (top) forget(this, top);
      top?.remove();
      this.dispatchEvent(new Event("changed"));
      return void this.dispatchEvent(new CustomEvent("gone", { detail: { kind, key } }));
    }
    // what changed, of a thing that isn't here to change: this page is out of step
    if (some && !(within ? all.length : top)) return void this.#again();
    if (!within && !top) all.push(this.#put(made(kind, key), after));
    // one already here, told where it goes now (its place changed), is moved there
    else if (top && after !== undefined) this.#put(top, after);
    for (const el of all) draw(el, key, fields, some, holds);
    this.dispatchEvent(new Event("changed"));
  }
  /** Ask for the doc again, whole: a rev that is no doc's says so. */
  async #again() {
    this.#waiting = true;
    this.setAttribute("rev", "");
    send(await connect(), { close: this.#open });
    this.#open = "";
    void this.open();
  }
  /** Its top, told whole: each thing kept where it is if it can be, and drawn; one no longer there is gone, and
   * the page is told so, as when it is told one has gone. */
  #whole(things: Held[]) {
    this.#waiting = false;
    const was = keyed(this);
    hold(
      this,
      things.filter((t) => element(t.kind)),
    );
    for (const c of was)
      if (!this.contains(c))
        this.dispatchEvent(new CustomEvent("gone", { detail: { kind: c.localName, key: c.getAttribute("key") } }));
    this.dispatchEvent(new Event("changed"));
  }
  /** Put a thing at its top, new or moved, where the doc says: after the thing it names, first of its things (null), or,
   * where it says nothing or names one that isn't here, last. */
  #put(el: Element, after: Said["after"]) {
    const before = after && found(this, ...after).find((t) => t.parentElement === this);
    const first = after === null && this.querySelector(":scope > [key]");
    if (first !== el) place(el, this, before || (first ? first.previousElementSibling : this.lastElementChild));
    noted(this, [el]);
    return el;
  }
}
/** A thing's `write` event: the doc it is in answers it, as its `write` does. */
export type Asked = CustomEvent<Fields | PatchOp[] | null> & { answered?: Promise<string> };

/** Whether an element is this thing. */
const is = (kind: string, key: string | number) => (el: Element) =>
  el.localName === kind && el.getAttribute("key") === String(key);
const made = (kind: string, key: string | number) => {
  const el = document.createElement(kind);
  el.setAttribute("key", String(key));
  return el;
};

/** Draw a thing on its element: its own fields as `data-*` attributes, and what it holds as its children, as many
 * and in the order it says, each drawn so in turn; or, told only `some` of its fields, those, and its children where they
 * are among them (`holds`). Every non-`data-*` attribute (`class`, `id`, `hidden`, `aria-*`, etc.) and any child
 * without `key` is left as it is (todo 249). */
function draw(el: Element, key: string | number, fields: Fields, some?: 1, holds?: 1) {
  const { own, inside } = split(fields);
  const next = new Map(attrs(key, own));
  const told = some
    ? Object.keys(fields).map((name) => `data-${name.toLowerCase()}`)
    : el.getAttributeNames().filter((name) => name.startsWith("data-"));
  for (const name of told) if (!next.has(name)) el.removeAttribute(name);
  for (const [name, value] of next) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  if (!some || holds) hold(el, inside);
}

/** Each doc's things by kind and key, at any depth: made from what it holds at the first asking, and kept as the
 * doc puts and holds them; one gone from it since (taken away, or moved out by another hand) is passed by as it is
 * read. So a message finds its thing without looking through the doc (todo 157). */
const indexes = new WeakMap<Element, Map<string, Set<Element>>>();
function index(doc: Element) {
  let at = indexes.get(doc);
  if (!at) {
    at = new Map();
    indexes.set(doc, at);
    noted(
      doc,
      [...doc.querySelectorAll("[key]")].filter((el) => el.closest("catboat-doc") === doc),
    );
  }
  return at;
}
/** Note things put in a doc, where it keeps an index. */
function noted(doc: Element | null, els: Element[]) {
  const at = doc && indexes.get(doc);
  if (!at) return;
  for (const el of els) {
    const n = id(el.localName, el.getAttribute("key")!);
    (at.get(n) ?? at.set(n, new Set()).get(n)!).add(el);
  }
}
/** Take a thing out of a doc's index as it leaves the doc, and what it held: kept, each would be kept for as long as
 * the doc is, however many came and went (review 025). */
function forget(doc: Element | null, el: Element) {
  const at = doc && indexes.get(doc);
  if (!at) return;
  for (const t of [el, ...el.querySelectorAll("[key]")]) {
    const n = id(t.localName, t.getAttribute("key")!);
    const all = at.get(n);
    all?.delete(t);
    if (all?.size === 0) at.delete(n);
  }
}
/** Every element in a doc that is this thing, wherever it stands. */
function found(doc: Element, kind: string, key: string | number) {
  const all = index(doc).get(id(kind, key));
  if (!all) return [];
  for (const el of all)
    if (!doc.contains(el) || el.closest("catboat-doc") !== doc || !is(kind, key)(el)) all.delete(el);
  return [...all];
}

/** An element's things: its children with a key. */
const keyed = (el: Element | null) => [...(el?.children ?? [])].filter((c) => c.hasAttribute("key"));
const id = (kind: string, key: string | number) => `${kind} ${key}`;

/** Stand a thing in an element after another there, or first. Where someone is in it (writing in a field, or at a dialog), and
 * it only changes places, the others are moved past it: one taken out of the page and put back loses the keyboard. */
function place(el: Element, within: Element, after: Element | null) {
  if (after === el || (el.parentElement === within && el.previousElementSibling === after)) return;
  const at = (within.getRootNode() as Document | ShadowRoot).activeElement;
  if (el.parentElement !== within || !el.contains(at)) return after ? after.after(el) : within.prepend(el);
  const isLater = after && el.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING;
  while (el.previousElementSibling !== after)
    if (isLater) el.before(el.nextElementSibling!);
    else el.after(el.previousElementSibling!);
}

/** Put in an element the things it holds (a doc, its top), as many and in the order they're said, each drawn. */
function hold(el: Element, things: Held[]) {
  const was = keyed(el);
  // one it held already is kept; one at the doc's top, now held here, is moved here, the same element. Each found
  // by its kind and key at once, the first of them (todo 120); the top looked through only when one isn't here,
  // and only its things (todo 128)
  const at = new Map<string, Element>();
  const index = (list: Element[]) => {
    for (const c of list) {
      const n = id(c.localName, c.getAttribute("key")!);
      if (!at.has(n)) at.set(n, c);
    }
  };
  index(was);
  let top = false;
  const find = ({ kind, key }: Held) => {
    if (!at.has(id(kind, key)) && !top) {
      top = true;
      // but one that holds this isn't to be held by it: where the two change places, it is told gone from the top
      index(keyed(el.closest("catboat-doc")).filter((c) => !c.contains(el)));
    }
    return at.get(id(kind, key)) ?? made(kind, key);
  };
  const kids = things.map(find);
  noted(el.closest("catboat-doc"), kids);
  const kept = new Set(kids);
  for (const c of was)
    if (!kept.has(c)) {
      forget(el.closest("catboat-doc"), c);
      c.remove();
    }
  kids.forEach((kid, n) => place(kid, el, kids[n - 1] ?? null));
  // each drawn once it stands in the page, so it knows its doc as it draws (its file's address)
  things.forEach((t, n) => draw(kids[n]!, t.key, t.fields ?? {}));
}

if (!customElements.get("catboat-doc")) customElements.define("catboat-doc", CatboatDoc);
