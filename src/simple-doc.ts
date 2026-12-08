// <simple-doc doc="…">: the document on arrival. Each thing in it is an element named by its
// kind, its body as attributes (and `key`, its id: a body has no field of that name). A page's
// own custom elements are the view.
type Said = { doc: string; kind: string; id: string | number; body: Record<string, unknown> | null; no?: string };

/** How long before the first try at a lost socket, and the longest between tries: each try waits twice the last. */
export const WAIT = 1000;
export const LONGEST = 30000;

const docs = new Set<SimpleDoc>();
/** The fields a thing's element was last given, so one a body no longer has is taken off. */
const given = new WeakMap<Element, string[]>();
let socket: Promise<WebSocket> | undefined;
let been = false;
let wait = WAIT;

const connect = () =>
  (socket ??= new Promise((ready) => {
    const ws = new WebSocket(`${location.origin.replace("http", "ws")}/live`);
    ws.onopen = () => {
      been = true;
      wait = WAIT;
      ready(ws);
    };
    ws.onmessage = (e) => {
      const said: Said = JSON.parse(e.data);
      for (const d of docs) if (d.doc === said.doc) d.hear(said);
    };
    ws.onclose = (e) => {
      // closed because its link opens nothing now: every document is emptied, it's said once, and no more is
      // tried. The socket is kept, closed, so nothing more is sent. A new link is a new page.
      if (e.code === 4401) {
        for (const d of docs) {
          d.replaceChildren();
          d.hear({ no: e.reason } as Said);
        }
        return;
      }
      socket = undefined;
      // never let in: a socket can’t say why, and the usual why is no link. Said once, not at every try.
      if (!been && wait === WAIT) for (const d of docs) d.hear({ no: "You need your link to come in." } as Said);
      setTimeout(() => docs.forEach((d) => d.open(true)), wait);
      wait = Math.min(wait * 2, LONGEST);
    };
  }));

/** Say it on the socket while it's open, and answer whether it was said. What's open is opened again when the
 * next socket opens; a write is not written again, so its document says it wasn't sent. */
const send = (ws: WebSocket, m: object) => ws.readyState === WebSocket.OPEN && (ws.send(JSON.stringify(m)), true);

export class SimpleDoc extends HTMLElement {
  static observedAttributes = ["doc"];
  #open = "";

  get doc() {
    return this.getAttribute("doc") ?? "";
  }
  constructor() {
    super();
    // a thing in it asks to be changed (some of its body) or taken away (null), and never writes itself
    this.addEventListener("write", (e) => {
      const thing = e.target as Element;
      if (thing.parentElement === this)
        this.write(thing.localName, thing.getAttribute("key"), (e as CustomEvent).detail);
    });
  }
  connectedCallback() {
    docs.add(this);
    this.open();
  }
  disconnectedCallback() {
    docs.delete(this);
    this.open();
  }
  attributeChangedCallback() {
    if (this.isConnected) this.open();
  }
  /** Open the document it names, once: again only when the socket is new. Naming another, or leaving the
   * page, closes the one it had. */
  async open(again = false) {
    const doc = this.isConnected ? this.doc : "";
    const was = this.#open;
    if (doc === was && !again) return;
    this.#open = doc;
    this.replaceChildren();
    const ws = await connect();
    if (was && !again) send(ws, { close: was });
    if (doc) send(ws, { open: doc });
  }
  /** Add (no id), change (some of its body), or delete (no body) a thing in this document. */
  async write(kind: string, id?: string | number | null, body?: Record<string, unknown> | null) {
    if (!send(await connect(), { doc: this.doc, kind, id, body }))
      this.hear({ no: "That wasn’t sent: try again in a moment." } as Said);
  }
  hear({ kind, id, body, no }: Said) {
    if (no) return void this.dispatchEvent(new CustomEvent("no", { detail: no, bubbles: true }));
    let el = [...this.children].find((c) => c.localName === kind && c.getAttribute("key") === String(id));
    // a thing the document says has gone is taken away, and the page is told: `gone`, its kind and id
    if (!body) {
      el?.remove();
      return void this.dispatchEvent(new CustomEvent("gone", { detail: { kind, id } }));
    }
    if (!el) {
      el = document.createElement(kind);
      el.setAttribute("key", String(id));
      this.append(el);
    }
    const fields = Object.keys(body).filter((name) => name !== "key" && body[name] != null);
    for (const name of given.get(el) ?? []) if (!fields.includes(name)) el.removeAttribute(name);
    for (const name of fields) el.setAttribute(name, String(body[name]));
    given.set(el, fields);
  }
}
if (!customElements.get("simple-doc")) customElements.define("simple-doc", SimpleDoc);
