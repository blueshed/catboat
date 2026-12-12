// <lightsail-doc doc="…">: the document on arrival. Each thing in it is an element named by its
// kind, its body as attributes (and `key`, its id: a body has no field of that name). A page's
// own custom elements are the view.
import { attrs, element, held } from "./attrs.ts";

type Said = {
  try?: string | number;
  doc: string;
  kind: string;
  id: string | number;
  body: Record<string, unknown> | null;
  clear?: boolean;
  /** Held inside another: told where it stands, never put at the top (`lightsail`'s difference). */
  held?: 1;
  no?: string;
};

/** How long before the first try at a lost socket, and the longest between tries: each try waits twice the last. */
const WAIT = 1000;
const LONGEST = 30000;

const docs = new Set<LightsailDoc>();
let socket: Promise<WebSocket> | undefined;
let wait = WAIT;
/** How the page stands with the server: not yet (""), `in` (its socket is open), `lost` (its socket dropped: it
 * tries again), or `out` (not let in, with no link or one that opens nothing: it tries no more, and `why` is the
 * server's words for it). Every document says which by a state, `:state(in)`, `:state(lost)` or `:state(out)`;
 * lost or out, nothing in it can be used. */
let state: "" | "in" | "lost" | "out" = "";
let why = "";
const says = (d: LightsailDoc) => {
  for (const s of ["in", "lost", "out"]) d.states[s === state ? "add" : "delete"](s);
  d.inert = state === "lost" || state === "out";
};
const stand = (now: typeof state) => ((state = now), docs.forEach(says));

const connect = () => (socket ??= new Promise(dial));

/** Try for a socket, and when it opens give it to whoever waits for one (`ready`). */
function dial(ready: (ws: WebSocket) => void) {
  const carried = [...docs].some((d) => d.hasAttribute("carried"));
  const at = carried ? `/_live${location.pathname === "/" ? "" : location.pathname}${location.search}` : "/live";
  const ws = new WebSocket(`${location.origin.replace("http", "ws")}${at}`);
  let opened = false;
  ws.onopen = () => {
    opened = true;
    wait = WAIT;
    stand("in");
    ready(ws);
    for (const d of docs) d.open();
  };
  ws.onmessage = (e) => {
    const said: Said = JSON.parse(e.data);
    // what is said to a frame trying an assembly is its own, not this page's docs' (`lightsail/an-assembly`)
    if (said.try != null) return void dispatchEvent(new CustomEvent("try", { detail: said }));
    for (const d of docs) if (d.doc === said.doc) d.hear(said);
  };
  ws.onclose = (e) => {
    // not let in, and the server says why: every document is emptied, it's said once (by the first), and no
    // more is tried. The socket is kept, closed, so nothing more is sent. A new link is a new page.
    if (e.code === 4401) {
      why = e.reason || "That link opens nothing.";
      stand("out");
      for (const d of docs) d.replaceChildren();
      return void [...docs][0]?.hear({ no: why } as Said);
    }
    stand("lost");
    // tried again after a wait, twice as long each time. A socket that had opened is done with, and the next
    // is waited for anew; one that never opened is waited for still, by whoever was waiting
    if (opened) socket = new Promise((again) => setTimeout(() => dial(again), wait));
    else setTimeout(() => dial(ready), wait);
    wait = Math.min(wait * 2, LONGEST);
  };
}

/** Say it on the socket while it's open, and answer whether it was said. What's open is opened again when the
 * next socket opens; a write is never kept to be sent late, so its document says it wasn't sent. */
const send = (ws: WebSocket, m: object) => ws.readyState === WebSocket.OPEN && (ws.send(JSON.stringify(m)), true);

export class LightsailDoc extends HTMLElement {
  static observedAttributes = ["doc"];
  readonly states = this.attachInternals().states;
  #open = "";
  #on?: WebSocket;

  get doc() {
    return this.getAttribute("doc") ?? "";
  }
  constructor() {
    super();
    // a thing in it asks to be changed (some of its body) or taken away (null), and never writes itself: one
    // held inside another asks where it stands, by its own kind and key
    this.addEventListener("write", (e) => {
      const thing = e.target as Element;
      if (thing !== this && thing.hasAttribute("key") && thing.parentElement?.closest("lightsail-doc") === this)
        this.write(thing.localName, thing.getAttribute("key"), (e as CustomEvent).detail);
    });
  }
  connectedCallback() {
    docs.add(this);
    says(this);
    this.open();
  }
  disconnectedCallback() {
    docs.delete(this);
    this.open();
  }
  attributeChangedCallback(_name: string, was: string | null, now: string | null) {
    if (was != null && was !== now) this.removeAttribute("rev");
    if (this.isConnected) this.open();
  }
  /** Open the document it names on the socket there is: asked again, nothing; on a new socket, again. Naming
   * another, or leaving the page, closes the one it had. */
  async open() {
    // a browser says a document's name before it says it is in the page: it is one of the page's documents
    // from the first, so the socket asked for here goes where the page's link is carried
    if (this.isConnected) docs.add(this);
    const next = this.isConnected ? this.doc : "";
    if (!next) this.removeAttribute("rev");
    // named anew, what it shows is another document's: that goes at once, not when the socket comes
    if (next !== this.#open && !this.hasAttribute("rev")) this.replaceChildren();
    const ws = await connect();
    const doc = this.isConnected ? this.doc : "";
    const was = this.#on === ws ? this.#open : "";
    if (doc === was) return;
    this.#on = ws;
    this.#open = doc;
    const rev = this.getAttribute("rev");
    if (!rev) this.replaceChildren();
    if (was) send(ws, { close: was });
    if (doc && send(ws, rev ? { open: doc, rev } : { open: doc })) this.removeAttribute("rev");
  }
  /** Add (no id), change (some of its body), or delete (no body) a thing in this document. */
  async write(kind: string, id?: string | number | null, body?: Record<string, unknown> | null) {
    // the document it's written through is the one named now, not whichever is named when the socket comes
    const doc = this.doc;
    if (state === "lost" || state === "out" || !send(await connect(), { doc, kind, id, body }))
      this.hear({ no: why || "That wasn’t sent: try again in a moment." } as Said);
  }
  /** Say something on the page's socket beside its documents: a frame trying an assembly speaks so, by the page
   * it is in (`lightsail/an-assembly`). Answers whether it was said. */
  async say(m: object) {
    return send(await connect(), m);
  }
  /** Where this page's link goes in an address, when the page carries it there: any doc of it says so, as its
   * socket does, and one a web component puts in the page later needn't (review 019). */
  get #link() {
    const link = [...docs].some((d) => d.hasAttribute("carried")) && new URLSearchParams(location.search).get("link");
    return link ? `link=${encodeURIComponent(link)}` : "";
  }
  /** Keep a file, and answer its name (`file:…`) for a thing's body to hold; or nothing, and say why. */
  async keep(file: Blob, name = (file as File).name || "file") {
    const to = new URL(`/file/${encodeURIComponent(name)}?${this.#link}`, location.origin);
    // not sent at all (no server to be had) is said as a refusal is: never thrown
    const res = await fetch(to, { method: "PUT", body: file }).catch(() => null);
    const words = res ? await res.text() : "That file wasn’t kept: try again in a moment.";
    if (res?.ok) return words;
    this.hear({ no: words } as Said);
  }
  /** Where a file that a thing in this document holds is read from. */
  href(file: string) {
    return `/file/${file.replace("file:", "")}?doc=${encodeURIComponent(this.doc)}${this.#link && "&"}${this.#link}`;
  }
  hear({ kind, id, body, clear, no, held: within }: Said) {
    if (no) return void this.dispatchEvent(new CustomEvent("no", { detail: no, bubbles: true }));
    if (clear) return void this.replaceChildren();
    // a kind that isn't an element's makes none, at the top as held (`attrs`)
    if (!element(kind)) return;
    const top = [...this.children].find(is(kind, id));
    // a thing the document says has gone from its top is taken away, and the page is told: `gone`, its kind and
    // id (one held inside another goes when what holds it is told it doesn't)
    if (!body) {
      top?.remove();
      return void this.dispatchEvent(new CustomEvent("gone", { detail: { kind, id } }));
    }
    // it is told by who it is: wherever it stands in this document, it is that
    const all = [...this.getElementsByTagName(kind)].filter(
      (el) => is(kind, id)(el) && el.closest("lightsail-doc") === this,
    );
    if (!within && !top) all.push(this.appendChild(made(kind, id)));
    for (const el of all) draw(el, id, body);
  }
}
/** Whether an element is this thing. */
const is = (kind: string, id: string | number) => (el: Element) =>
  el.localName === kind && el.getAttribute("key") === String(id);
const made = (kind: string, id: string | number) => {
  const el = document.createElement(kind);
  el.setAttribute("key", String(id));
  return el;
};

/** Draw a thing on its element: its own fields its attributes, and what it holds its children, as many and in
 * the order it says, each drawn so in turn. What else is in it (no key: not a thing) is left as it is. */
function draw(el: Element, id: string | number, body: Record<string, unknown>) {
  const next = new Map(attrs(id, body));
  for (const { name } of [...el.attributes]) if (!next.has(name)) el.removeAttribute(name);
  for (const [name, value] of next) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  const was = [...el.children].filter((c) => c.hasAttribute("key"));
  // one it held already is kept; one at the document's top, now held here, is moved here, the same element
  const top = [...(el.closest("lightsail-doc")?.children ?? [])];
  const things = held(body);
  const kids = things.map((t) => was.find(is(t.kind, t.id)) ?? top.find(is(t.kind, t.id)) ?? made(t.kind, t.id));
  for (const c of was) if (!kids.includes(c)) c.remove();
  kids.forEach(
    (kid, n) =>
      (kid.parentElement !== el || kid.previousElementSibling !== (kids[n - 1] ?? null)) &&
      (n ? kids[n - 1]!.after(kid) : el.prepend(kid)),
  );
  // each drawn once it stands in the page, so it knows its document as it draws (its file's address)
  things.forEach((t, n) => draw(kids[n]!, t.id, t.body ?? {}));
}

if (!customElements.get("lightsail-doc")) customElements.define("lightsail-doc", LightsailDoc);
