// <catboat-doc doc="…">: the doc on arrival. Each thing in it is an element named by its kind, its `key` attribute,
// and its fields as `data-*` attributes. A page's own custom elements are the view.
import { attrs, element, type Fields, type Held, split } from "../runtime/attrs.ts";
import type { Said } from "../runtime/changes.ts";
import type { PatchOp } from "../store/patch.ts";

/** What the server says to a page: a thing of a doc, as it is now (`Said`), or one of these. */
type Message = Said & {
  doc: string;
  /** The doc's top, whole: put right where it stands. */
  things?: Held[];
  /** A write of this page's, by its mark, is done; or it is refused, and `no` says why. */
  done?: number;
  mark?: number;
  /** Why a write is refused or, with no `mark`, a doc isn't opened. */
  no?: string;
  /** Said to the frame trying this assembly, not to the page's docs (`catboat/an-assembly`). */
  try?: string | number;
  /** The pass a guest page's code is loaded by: it goes in the path, so a module's relative imports carry it too. */
  codePass?: string;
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
const isShut = () => state === "lost" || state === "out";
const showState = (d: CatboatDoc) => {
  d.states.clear();
  if (state) d.states.add(state);
  d.inert = isShut();
};
const stand = (now: typeof state) => ((state = now), docs.forEach(showState));

/** Each write the page has sent and not yet heard answered, by its mark: answered "" (done) or why not. */
const asked = new Map<number, (no: string) => void>();
let marks = 0;
/** Answer every write still waiting: its socket has gone. */
const unanswered = (no: string) => {
  for (const answer of asked.values()) answer(no);
  asked.clear();
};

/** Say a refusal, on whatever asked. */
const refuse = (by: Element, no: string) => void by.dispatchEvent(new CustomEvent("no", { detail: no, bubbles: true }));
/** Take everything out of a doc, and tell the page, if the doc is still in it. */
const empty = (d: CatboatDoc) => {
  d.replaceChildren();
  if (d.isConnected) d.dispatchEvent(new Event("changed"));
};
/** Whether the page's link is in its address (a guest's), and not in a cookie: any doc of it may say so. */
const isGuest = () => [...docs].some((d) => d.hasAttribute("guest"));

const connect = () => (socket ??= new Promise(dial));

/** Try for a socket, and when it opens give it to whoever waits for one (`ready`). */
function dial(ready: (ws: WebSocket) => void) {
  const at = isGuest() ? `/_live${location.pathname === "/" ? "" : location.pathname}${location.search}` : "/live";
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
    const said = JSON.parse(e.data as string) as Message;
    if (said.try != null) return void dispatchEvent(new CustomEvent("try", { detail: said }));
    if (said.codePass) {
      document.documentElement.dataset.codePass = said.codePass;
      return void dispatchEvent(new Event("code-pass"));
    }
    const mark = said.done ?? said.mark;
    const answer = mark === undefined ? undefined : asked.get(mark);
    if (answer) return void (asked.delete(mark!), answer(said.no ?? ""));
    for (const d of docs) if (d.doc === said.doc) d.hear(said);
  };
  ws.onclose = (e) => {
    // not let in: every doc is emptied, the server's words for it are said once, and no more is tried. The socket is
    // kept, closed, so nothing more is sent. A new link is a new page
    if (e.code === 4401) {
      why = e.reason || "That link opens nothing.";
      stand("out");
      docs.forEach(empty);
      unanswered(why);
      const [first] = docs;
      if ([...docs].some((d) => d.hasAttribute("data-sign-in"))) location.assign("/sign-in");
      else if (first) refuse(first, why);
      return;
    }
    stand("lost");
    unanswered("That wasn’t answered: look before you write it again.");
    // a socket that had opened is done with, and the next is waited for anew; one that never opened is waited for
    // still, by whoever was waiting
    if (opened) socket = new Promise((again) => setTimeout(() => dial(again), wait));
    else setTimeout(() => dial(ready), wait);
    wait = Math.min(wait * 2, LONGEST);
  };
}

/** Say it on the socket while it's open, and answer whether it was said. What's open is opened again when the
 * next socket opens; a write is never kept to be sent late, so its doc says it wasn't sent. */
const send = (ws: WebSocket, m: object) => ws.readyState === WebSocket.OPEN && (ws.send(JSON.stringify(m)), true);

/** A thing's `write` event (some of its fields, or null to be taken away) or `patch` event: the doc it is in answers it,
 * as its own `write` and `patch` do. */
export type Asked = CustomEvent<Fields | PatchOp[] | null> & { answered?: Promise<string> };

export class CatboatDoc extends HTMLElement {
  static observedAttributes = ["doc"];
  readonly states = this.attachInternals().states;
  /** The doc it has open, and the socket it is open on. */
  #open = "";
  #on?: WebSocket;
  /** Asked for its doc whole, and not yet told it. A change it is told meanwhile was said to a doc of that name the page
   * had open before, and the whole says it too. */
  #waiting = false;

  get doc() {
    return this.getAttribute("doc") ?? "";
  }
  /** The doc it should have open: the one it names, while it is in the page. */
  get #named() {
    return this.isConnected ? this.doc : "";
  }

  constructor() {
    super();
    // a thing in it asks to be changed, and never writes itself: one held inside another asks where it stands, by its
    // own kind and key
    for (const asks of ["write", "patch"] as const)
      this.addEventListener(asks, (e) => {
        const thing = e.target as Element;
        if (!thing.hasAttribute("key") || thing.parentElement?.closest("catboat-doc") !== this) return;
        const it = e as Asked;
        it.answered = this[asks](thing.localName, thing.getAttribute("key")!, it.detail as never, thing);
      });
  }
  connectedCallback() {
    showState(this);
    void this.open();
  }
  disconnectedCallback() {
    docs.delete(this);
    void this.open();
  }
  attributeChangedCallback(_name: string, was: string | null, now: string | null) {
    if (was != null && was !== now) this.removeAttribute("rev");
    if (this.isConnected) void this.open();
  }

  /** Open the doc it names on the socket there is: asked again, nothing; on a new socket, again. Naming
   * another, or leaving the page, closes the one it had. */
  async open() {
    // a browser says a doc's name before it says it is in the page: it is one of the page's docs from the first, so
    // the socket asked for here goes where the page's link is carried
    if (this.isConnected) docs.add(this);
    if (!this.#named) this.removeAttribute("rev");
    // named anew, what it shows is another doc's: that goes at once, not when the socket comes
    if (this.#named !== this.#open && !this.hasAttribute("rev")) empty(this);
    const ws = await connect();
    const was = this.#on === ws ? this.#open : "";
    const doc = this.#named;
    if (doc === was) return;
    this.#on = ws;
    this.#open = doc;
    if (was) send(ws, { close: was });
    if (!doc) return;
    // what it holds already (filled by the server, or open before this socket) is asked after by its rev, and put
    // right where it stands, never emptied: what is being typed, a dialog open and where it's scrolled stay
    const rev = this.getAttribute("rev");
    this.#waiting = !rev;
    send(ws, rev ? { open: doc, rev } : { open: doc });
  }
  /** Out of step with its doc: ask for it again, whole. What it shows stays until then, as its `rev` is there, if empty. */
  async #again() {
    this.#waiting = true;
    this.setAttribute("rev", "");
    send(await connect(), { close: this.#open });
    this.#open = "";
    void this.open();
  }

  /** Add (no key), change (some of its fields), or delete (no fields) a thing in this doc. Answers once the
   * server has: "" when it is written (and what changed is heard), or why it isn't, said as a `no` by `by`, the
   * thing that asked (or the doc), so it may know its own write was refused. */
  write(kind: string, key?: string | number | null, fields?: Fields | null, by: Element = this) {
    return this.#send({ kind, key, fields }, by);
  }
  /** Add a new thing to this doc: `write` with no key. */
  add(kind: string, fields: Fields, by?: Element) {
    return this.write(kind, null, fields, by);
  }
  /** Apply RFC 6902 JSON Patch ops (including `test` preconditions and exact `null` vs `remove`) to one thing. */
  patch(kind: string, key: string | number, patch: PatchOp[], by: Element = this) {
    return this.#send({ kind, key, patch }, by);
  }
  /** Undo this member's last reversible write (`catboat/undo`). */
  undo(by: Element = this) {
    return this.#send({ doc: "undo", kind: "the-undo", fields: { step: "undo" } }, by);
  }
  /** Redo this member's last undone write (`catboat/undo`). */
  redo(by: Element = this) {
    return this.#send({ doc: "undo", kind: "the-undo", fields: { step: "redo" } }, by);
  }
  async #send(write: object, by: Element) {
    const mark = ++marks;
    // the doc it's written through is the one named now, not whichever is named when the socket comes
    const message = { doc: this.doc, ...write, mark };
    // for whatever is done with once something is written (`catboat/said`)
    by.dispatchEvent(new CustomEvent("wrote", { bubbles: true, composed: true }));
    const answered = new Promise<string>((answer) => asked.set(mark, answer));
    // made before the first socket is in, it waits for it, or for its mark to be answered meanwhile (that socket
    // lost): then it is refused at once, as one made while lost is, and never sent late
    const ws = !isShut() && (await Promise.race([connect(), answered.then(() => null)]));
    const isSent = ws && send(ws, message);
    if (!isSent) asked.delete(mark);
    const no = isSent ? await answered : why || "That wasn’t sent: try again in a moment.";
    // shut out after it was sent, the page has said why once
    if (no && !(isSent && state === "out")) refuse(by, no);
    return no;
  }
  /** Say something on the page's socket beside its docs: a frame trying an assembly speaks so, by the page
   * it is in (`catboat/an-assembly`). Answers whether it was said. */
  async say(m: object) {
    return send(await connect(), m);
  }

  /** Where this page's link goes in an address, when the page carries it there. A frame trying an assembly has no link
   * and no cookie: its pass (`html[data-pass]`) goes there instead. */
  get #link() {
    const pass = document.documentElement.dataset.pass;
    if (pass) return `pass=${encodeURIComponent(pass)}`;
    const link = isGuest() && new URLSearchParams(location.search).get("link");
    return link ? `link=${encodeURIComponent(link)}` : "";
  }
  /** Keep a file, and answer its name (`file:…`) for a thing's fields to hold; or nothing, and say why. */
  async keep(file: Blob, name = (file as File).name || "file") {
    // a frame trying an assembly has no origin to send it from, and its pass keeps nothing
    if (document.documentElement.dataset.pass) return refuse(this, "a file isn't kept while an assembly is tried");
    const to = new URL(`/file/${encodeURIComponent(name)}?${this.#link}`, location.origin);
    // not sent at all (no server to be had) is said as a refusal is: never thrown
    const res = await fetch(to, { method: "PUT", body: file }).catch(() => null);
    const words = res ? await res.text() : "That file wasn’t kept: try again in a moment.";
    if (res?.ok) return words;
    refuse(this, words);
  }
  /** Where a file that a thing in this doc holds is read from. */
  href(file: string) {
    return `/file/${file}?doc=${encodeURIComponent(this.doc)}${this.#link && "&"}${this.#link}`;
  }

  /** Take what the server says of this doc, and put it on the page. */
  hear({ kind, key, fields, some, holds, held, after, things, rev, no }: Message) {
    if (no) return refuse(this, no);
    if (this.#waiting && !things) return;
    if (rev) this.setAttribute("rev", rev);
    if (things) return this.#whole(things);
    // a kind that isn't an element's makes none, at the top as held (`attrs`)
    if (!element(kind)) return;
    const all = found(this, kind, key);
    const top = all.find((el) => el.parentElement === this);
    // gone from its top: one held inside another goes when what holds it is told it doesn't
    if (!fields) {
      top?.remove();
      this.dispatchEvent(new Event("changed"));
      return this.#gone(kind, key);
    }
    // what changed, of a thing that isn't here to change
    if (some && !(held ? all.length : top)) return void this.#again();
    if (!held && !top) all.push(this.#put(made(kind, key), after));
    else if (top && after !== undefined) this.#put(top, after);
    for (const el of all) draw(el, key, fields, some, holds);
    this.dispatchEvent(new Event("changed"));
  }
  /** Its top, told whole: each thing kept where it is if it can be, and drawn. */
  #whole(things: Held[]) {
    this.#waiting = false;
    const was = keyed(this);
    hold(
      this,
      things.filter((t) => element(t.kind)),
    );
    for (const el of was) if (!this.contains(el)) this.#gone(el.localName, el.getAttribute("key")!);
    this.dispatchEvent(new Event("changed"));
  }
  /** Tell the page that a thing has gone from the doc. */
  #gone(kind: string, key: string | number) {
    this.dispatchEvent(new CustomEvent("gone", { detail: { kind, key } }));
  }
  /** Put a thing at its top, new or moved, where the doc says: after the thing it names, first of its things (null), or,
   * where it says nothing or names one that isn't here, last. */
  #put(el: Element, after: Said["after"]) {
    const before = after && this.querySelector(`:scope > ${named(...after)}`);
    const first = after === null && this.querySelector(":scope > [key]");
    if (first !== el) place(el, this, before || (first ? first.previousElementSibling : this.lastElementChild));
    return el;
  }
}

/** A thing's selector. */
const named = (kind: string, key: string | number) => `${kind}[key="${CSS.escape(String(key))}"]`;
/** Every element in a doc that is this thing, wherever it stands, but for those of a doc inside it. */
const found = (doc: Element, kind: string, key: string | number) =>
  [...doc.querySelectorAll(named(kind, key))].filter((el) => el.closest("catboat-doc") === doc);
/** An element's things: its children with a key. */
const keyed = (el: Element) => [...el.children].filter((c) => c.hasAttribute("key"));
const made = (kind: string, key: string | number) => {
  const el = document.createElement(kind);
  el.setAttribute("key", String(key));
  return el;
};

/** Draw a thing on its element: its own fields as `data-*` attributes, and what it holds as its children, as many
 * and in the order it says, each drawn so in turn; or, told only `some` of its fields, those, and its children where they
 * are among them (`holds`). Every other attribute (`class`, `id`, `hidden`, `aria-*`, etc.) and any child
 * without `key` is left as it is. */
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

/** Put in an element the things it holds (a doc, its top), as many and in the order they're said, each drawn. */
function hold(el: Element, things: Held[]) {
  const was = keyed(el);
  const byName = (els: Element[]) => new Map(els.map((c) => [`${c.localName} ${c.getAttribute("key")}`, c]));
  const here = byName(was);
  // one at the doc's top, now held here, is moved here, the same element. But one that holds this isn't to be held by
  // it: where the two change places, it is told gone from the top
  let top: typeof here | undefined;
  const fromTop = () => (top ??= byName(keyed(el.closest("catboat-doc")!).filter((c) => !c.contains(el))));
  const kids = things.map(({ kind, key }) => {
    const name = `${kind} ${key}`;
    return here.get(name) ?? fromTop().get(name) ?? made(kind, key);
  });
  const kept = new Set(kids);
  for (const c of was) if (!kept.has(c)) c.remove();
  kids.forEach((kid, n) => place(kid, el, kids[n - 1] ?? null));
  // each drawn once it stands in the page, so it knows its doc as it draws (its file's address)
  things.forEach((t, n) => draw(kids[n]!, t.key, t.fields ?? {}));
}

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

if (!customElements.get("catboat-doc")) customElements.define("catboat-doc", CatboatDoc);
