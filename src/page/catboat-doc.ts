// <catboat-doc doc="…">: a doc on the page, kept up to date over a websocket. Each thing in the doc is an element inside this
// one: named by the thing's kind, with its `key`, and its fields as `data-*` attributes (`draw.ts` draws them). How each kind
// looks and behaves is the app's to say, by its own custom elements.
//
// All the docs on a page share one websocket, or whatever else the page says carries its messages (`socket.ts`). If it drops,
// the page tries again until it is back, and nothing in a doc can be used meanwhile.
import type { Fields, Held } from "../core/attrs.ts";
import type { Said } from "../core/compare.ts";
import type { PatchOp } from "../core/patch.ts";
import { drawChange, drawWhole } from "./draw.ts";
import { type Carrier, carrier, OPEN } from "./socket.ts";

/** What the server sends: a change to one thing of a doc (`Said`), or one of these. */
type Message = Said & {
  doc: string;
  /** All of the doc's top-level things. */
  things?: Held[];
  /** This page's write with this number (`mark`) is done. */
  done?: number;
  mark?: number;
  /** Why the write with this `mark` was refused; or, with no `mark`, why the doc can't be opened. */
  no?: string;
  /** For a Preview, which is an assembly shown in a frame before it is approved, and not for a doc. It is the assembly's key
   * (`catboat/an-assembly`). */
  try?: string | number;
  /** What a guest's page loads the app's code with. It goes in the path, so that a module's own imports have it too. */
  codePass?: string;
};

/** A thing's `write` event (some of its fields, or null to remove it) or `patch` event. The doc it is in sets `answered`. */
export type Asked = CustomEvent<Fields | PatchOp[] | null> & { answered?: Promise<string> };

// ─── The page's one websocket ───

/** How long (ms) before the first try to connect again. Each try waits twice as long as the last, up to the longest. */
const FIRST_WAIT = 1000;
const LONGEST_WAIT = 30000;

const docs = new Set<CatboatDoc>();
let socket: Promise<Carrier> | undefined;
let wait = FIRST_WAIT;

/** How the page stands with the server: `in`, its websocket is open; `lost`, it dropped, and the page is trying again; `out`, the
 * page's link opens nothing, and it won't try again. Every doc shows it as a CSS state, such as `:state(lost)`. */
let state: "" | "in" | "lost" | "out" = "";
let whyOut = "";
const isDisconnected = () => state === "lost" || state === "out";
const showState = (doc: CatboatDoc) => {
  doc.states.clear();
  if (state) doc.states.add(state);
  doc.inert = isDisconnected();
};
const setState = (now: typeof state) => {
  state = now;
  docs.forEach(showState);
};

/** The writes this page has sent and not heard back about, by their number (`mark`). Each is answered with "" if it was done, or
 * with why it wasn't. */
const unanswered = new Map<number, (no: string) => void>();
let lastMark = 0;
const answerAll = (no: string) => {
  for (const answer of unanswered.values()) answer(no);
  unanswered.clear();
};

/** Whether this is a guest's page, whose link is in its address and not in a cookie. */
const isGuest = () => [...docs].some((d) => d.hasAttribute("guest"));

const connect = () => (socket ??= new Promise(dial));

/** Connect, and give the websocket to whoever is waiting for it (`ready`) once it opens. */
function dial(ready: (ws: Carrier) => void) {
  const page = location.pathname === "/" ? "" : location.pathname;
  const path = isGuest() ? `/_live${page}${location.search}` : "/live";
  const ws = carrier(`${location.origin.replace("http", "ws")}${path}`);
  let hasOpened = false;
  ws.onopen = () => {
    hasOpened = true;
    wait = FIRST_WAIT;
    setState("in");
    ready(ws);
    for (const doc of docs) void doc.open();
  };
  ws.onmessage = (e) => receive(JSON.parse(e.data) as Message);
  ws.onclose = (e) => {
    if (e.code === 4401) return shutOut(e.reason);
    setState("lost");
    answerAll("That wasn’t answered: look before you write it again.");
    // if it had opened, those who wait from now on wait for the next one. If not, those already waiting still do
    if (hasOpened) socket = new Promise((again) => setTimeout(() => dial(again), wait));
    else setTimeout(() => dial(ready), wait);
    wait = Math.min(wait * 2, LONGEST_WAIT);
  };
}

function receive(message: Message) {
  if (message.try != null) return void dispatchEvent(new CustomEvent("try", { detail: message }));
  if (message.codePass) {
    document.documentElement.dataset.codePass = message.codePass;
    return void dispatchEvent(new Event("code-pass"));
  }
  const mark = message.done ?? message.mark;
  const answer = mark === undefined ? undefined : unanswered.get(mark);
  if (answer) {
    unanswered.delete(mark!);
    return answer(message.no ?? "");
  }
  for (const doc of docs) if (doc.doc === message.doc) doc.hear(message);
}

/** The page's link opens nothing: empty every doc, and say why once. The closed websocket is kept, so that nothing more is sent.
 * A new link is a new page. */
function shutOut(reason: string) {
  whyOut = reason || "That link opens nothing.";
  setState("out");
  docs.forEach(empty);
  answerAll(whyOut);
  const [first] = docs;
  if ([...docs].some((d) => d.hasAttribute("data-sign-in"))) location.assign("/sign-in");
  else if (first) sayNo(first, whyOut);
}

/** Send a message if the websocket is open, and answer whether it was sent. */
const send = (ws: Carrier, message: object) => {
  if (ws.readyState !== OPEN) return false;
  ws.send(JSON.stringify(message));
  return true;
};

/** Say why something was refused, by a `no` event on the element that asked. */
const sayNo = (by: Element, no: string) => void by.dispatchEvent(new CustomEvent("no", { detail: no, bubbles: true }));

const empty = (doc: CatboatDoc) => {
  doc.replaceChildren();
  if (doc.isConnected) doc.dispatchEvent(new Event("changed"));
};

// ─── The element ───

export class CatboatDoc extends HTMLElement {
  static observedAttributes = ["doc"];
  readonly states = this.attachInternals().states;
  /** The doc it has open, and the websocket it is open on. */
  #open = "";
  #openOn?: Carrier;
  /** Whether it has asked for its doc whole and not been sent it. Any change that comes first is from before it asked. */
  #isWaiting = false;

  get doc() {
    return this.getAttribute("doc") ?? "";
  }
  /** The doc it should have open: the one it names, while it is on the page. */
  get #wanted() {
    return this.isConnected ? this.doc : "";
  }

  constructor() {
    super();
    // a thing never writes itself. It asks by an event, and the doc it is in writes it by its kind and key
    for (const asks of ["write", "patch"] as const)
      this.addEventListener(asks, (e) => {
        const thing = e.target as Element;
        if (!thing.hasAttribute("key") || thing.parentElement?.closest("catboat-doc") !== this) return;
        const asked = e as Asked;
        asked.answered = this[asks](thing.localName, thing.getAttribute("key")!, asked.detail as never, thing);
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

  /** Open the doc it names, and close the one it had, if they differ. After a new websocket it opens the same one again. */
  async open() {
    // a browser says this element's attributes before it says it is on the page. It joins the page's docs at once, as whether
    // this is a guest's page decides where to connect
    if (this.isConnected) docs.add(this);
    if (!this.#wanted) this.removeAttribute("rev");
    // what it shows is another doc's, so that goes now, before the websocket is open
    if (this.#wanted !== this.#open && !this.hasAttribute("rev")) empty(this);

    const ws = await connect();
    const isOpen = this.#openOn === ws ? this.#open : "";
    const wanted = this.#wanted;
    if (wanted === isOpen) return;
    this.#openOn = ws;
    this.#open = wanted;
    if (isOpen) send(ws, { close: isOpen });
    if (!wanted) return;
    // if it shows the doc already, from the page's HTML or from before the websocket dropped, it says which `rev` it has, and is
    // sent the doc only if that is out of date. What somebody is typing, or has scrolled to, stays as it is
    const rev = this.getAttribute("rev");
    this.#isWaiting = !rev;
    send(ws, rev ? { open: wanted, rev } : { open: wanted });
  }

  /** Ask for the doc again, whole, as it is out of step. What it shows stays until then. */
  async #openAgain() {
    this.#isWaiting = true;
    this.setAttribute("rev", "");
    send(await connect(), { close: this.#open });
    this.#open = "";
    void this.open();
  }

  /** Add a thing to this doc (no key), change some of its fields, or remove it (no fields). Answers "" once the server has done
   * it, or why it didn't, which is also a `no` event on `by`: the thing that asked, or this doc. */
  write(kind: string, key?: string | number | null, fields?: Fields | null, by: Element = this) {
    return this.#send({ kind, key, fields }, by);
  }
  /** Add a thing to this doc. */
  add(kind: string, fields: Fields, by?: Element) {
    return this.write(kind, null, fields, by);
  }
  /** Change a thing by JSON Patch (RFC 6902), which can also `test` a value first. */
  patch(kind: string, key: string | number, patch: PatchOp[], by: Element = this) {
    return this.#send({ kind, key, patch }, by);
  }
  /** Undo this member's last write (`catboat/undo`). */
  undo(by: Element = this) {
    return this.#send({ doc: "undo", kind: "the-undo", fields: { step: "undo" } }, by);
  }
  /** Do again what this member last undid (`catboat/undo`). */
  redo(by: Element = this) {
    return this.#send({ doc: "undo", kind: "the-undo", fields: { step: "redo" } }, by);
  }

  async #send(write: object, by: Element) {
    const mark = ++lastMark;
    // it is for the doc named now, not the one that is named by the time the websocket opens
    const message = { doc: this.doc, ...write, mark };
    by.dispatchEvent(new CustomEvent("wrote", { bubbles: true, composed: true }));
    const answered = new Promise<string>((answer) => unanswered.set(mark, answer));
    // a write is never kept to be sent late, when things may have changed. It waits only for the page's first websocket, and
    // is refused if that drops
    const ws = !isDisconnected() && (await Promise.race([connect(), answered.then(() => null)]));
    const isSent = ws && send(ws, message);
    if (!isSent) unanswered.delete(mark);
    const no = isSent ? await answered : whyOut || "That wasn’t sent: try again in a moment.";
    // if the page was shut out after this was sent, it has already said why
    if (no && !(isSent && state === "out")) sayNo(by, no);
    return no;
  }

  /** Send something else on the page's websocket, and answer whether it was sent. A Preview uses it (`catboat/an-assembly`). */
  async say(m: object) {
    return send(await connect(), m);
  }

  /** What a file's address needs to say who is asking, where no cookie does: a guest's link, or, in a Preview's
   * frame, its pass. */
  get #credentials() {
    const pass = document.documentElement.dataset.pass;
    if (pass) return `pass=${encodeURIComponent(pass)}`;
    const link = isGuest() && new URLSearchParams(location.search).get("link");
    return link ? `link=${encodeURIComponent(link)}` : "";
  }
  /** Keep a file, and answer its name (`file:…`) for a thing's field; or answer nothing, and say why not. */
  async keep(file: Blob, name = (file as File).name || "file") {
    if (document.documentElement.dataset.pass) return sayNo(this, "a file isn't kept while an assembly is tried");
    const address = new URL(`/file/${encodeURIComponent(name)}?${this.#credentials}`, location.origin);
    const answer = await fetch(address, { method: "PUT", body: file }).catch(() => null);
    const words = answer ? await answer.text() : "That file wasn’t kept: try again in a moment.";
    if (answer?.ok) return words;
    sayNo(this, words);
  }
  /** The address of a file that a thing in this doc has. */
  href(file: string) {
    return `/file/${file}?doc=${encodeURIComponent(this.doc)}${this.#credentials && "&"}${this.#credentials}`;
  }

  /** Put what the server says of this doc on the page. */
  hear({ kind, key, fields, some, holds, held, after, things, rev, no }: Message) {
    if (no) return sayNo(this, no);
    if (this.#isWaiting && !things) return;
    if (rev) this.setAttribute("rev", rev);
    if (things) return this.#showAll(things);
    const drawn = drawChange(this, { kind, key, fields, some, holds, held, after });
    if (drawn === "missing") return void this.#openAgain();
    if (drawn === "ignored") return;
    this.dispatchEvent(new Event("changed"));
    if (!fields) this.#sayGone(kind, key);
  }

  #showAll(things: Held[]) {
    this.#isWaiting = false;
    const gone = drawWhole(this, things);
    for (const { kind, key } of gone) this.#sayGone(kind, key);
    this.dispatchEvent(new Event("changed"));
  }
  #sayGone(kind: string, key: string | number) {
    this.dispatchEvent(new CustomEvent("gone", { detail: { kind, key } }));
  }
}

if (!customElements.get("catboat-doc")) customElements.define("catboat-doc", CatboatDoc);
