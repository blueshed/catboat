// <simple-doc doc="…">: the document on arrival. Each thing in it is an element named by its
// kind, its body as attributes. A page's own custom elements are the view.
type Said = {
  doc: string;
  kind: string;
  id: string | number;
  body: Record<string, unknown> | null;
  no?: string;
};

const docs = new Set<SimpleDoc>();
let socket: Promise<WebSocket> | undefined;
let been = false;

const connect = () =>
  (socket ??= new Promise((ready) => {
    const ws = new WebSocket(`${location.origin.replace("http", "ws")}/live`);
    ws.onopen = () => ((been = true), ready(ws));
    ws.onmessage = (e) => {
      const said: Said = JSON.parse(e.data);
      for (const d of docs) if (d.doc === said.doc) d.hear(said);
    };
    ws.onclose = () => {
      socket = undefined;
      // never let in: a socket can’t say why, and the usual why is no link
      if (!been) for (const d of docs) d.hear({ no: "You need your link to come in." } as Said);
      setTimeout(() => docs.forEach((d) => d.open(true)), 1000);
    };
  }));

export class SimpleDoc extends HTMLElement {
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
    this.removeAttribute("doc");
    this.open();
  }
  static observedAttributes = ["doc"];
  attributeChangedCallback() {
    if (this.isConnected || this.#open) this.open();
  }
  /** Open the document it names, once: again only when the socket is new. Naming another closes the one it had. */
  async open(again = false) {
    const doc = this.doc;
    const was = this.#open;
    if (doc === was && !again) return;
    this.#open = doc;
    this.replaceChildren();
    const ws = await connect();
    if (was && !again) ws.send(JSON.stringify({ close: was }));
    if (doc) ws.send(JSON.stringify({ open: doc }));
  }
  #open = "";
  /** Add (no id), change (some of its body), or delete (no body) a thing in this document. */
  async write(kind: string, id?: string | number | null, body?: Record<string, unknown> | null) {
    (await connect()).send(JSON.stringify({ doc: this.doc, kind, id, body }));
  }
  hear({ kind, id, body, no }: Said) {
    if (no) return void this.dispatchEvent(new CustomEvent("no", { detail: no, bubbles: true }));
    let el = this.querySelector(`:scope > ${kind}[key="${id}"]`);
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
    for (const [name, value] of Object.entries(body))
      value == null ? el.removeAttribute(name) : el.setAttribute(name, String(value));
  }
}
if (!customElements.get("simple-doc")) customElements.define("simple-doc", SimpleDoc);
