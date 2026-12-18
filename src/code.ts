// The code that is everyone's, drawn: `<catboat-doc doc="code">` holds it, each a thing of its kind, and each is
// what its name says. An `a-style` (`lists.css`) is how the page looks; an `a-plan` (`scripts`) names the web
// components to load as native browser ES modules from version- or preview-snapshot URLs (`/code/v/<version>/<name>`
// or `/code/try/<pass>/<name>`), with `catboat/*` resolved by the page's import map (todos 248, 289). What the page
// holds is a web component's: the page at `/` places `<home-page>` and the page at `/customer` places
// `<customer-page>`, before the doc that holds the code, and whichever web component defines it draws what the page
// holds, as the body's own. An `a-migration` (`lists.sql`) is the store's, and drawn as nothing. The last assembly
// approved, for a day after (`a-change`), is said: what it says it does, as a notice (`said`), once in a browser.
import { define } from "./thing.ts";

/** What has been started/loaded, by `[name, assembly]`, in order; and those that ran without throwing. */
const loaded: [string, number][] = [];
const executed: string[] = [];
/** The app version pinned on first non-empty plan so hot-appended scripts resolve relative imports to already-loaded
 * module instances without reloading the page (todo 289). */
let baseVersion: number | undefined;
/** Whether the page is being loaded again: what is told now is said by the page loaded, not this one (review 024). */
let reloading = false;
/** Serialized module loading queue so modules load in exact plan order and `frame.ts` can await settlement. */
let queue: Promise<void> = Promise.resolve();
/** Module importer (native browser `import()` by default; overridable via `globalThis.__catboatImport` in Bun tests). */
type Importer = (url: string) => Promise<unknown>;
const loadModule: Importer = (url) =>
  ((globalThis as { __catboatImport?: Importer }).__catboatImport ?? ((u: string) => import(/* @vite-ignore */ u)))(
    url,
  );

/** @internal Reset module loading state between isolated test runs. */
export function resetCode() {
  loaded.length = 0;
  executed.length = 0;
  baseVersion = undefined;
  reloading = false;
  queue = Promise.resolve();
}

/** The scripts the page has actually loaded, in the order they ran: what Try shows. */
export const order = () => [...executed];

/** Resolves once all currently queued plan modules have finished loading. */
export const ready = () => queue;

/** Wait for a guest page's live `codePass` if the page opened via `?link=` without a cookie. */
function waitCodePass(): Promise<string> {
  const existing = document.documentElement.dataset.codePass;
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) =>
    addEventListener("code-pass", () => resolve(document.documentElement.dataset.codePass!), { once: true }),
  );
}

/** Build the ES module URL for a planned script under the current page or Try preview snapshot (todo 289). */
async function moduleUrl(name: string) {
  const { pass, origin } = document.documentElement.dataset;
  if (pass) return `${origin || location.origin}/code/try/${encodeURIComponent(pass)}/${name}`;
  if (new URLSearchParams(location.search).has("link")) {
    const codePass = await waitCodePass();
    return `${location.origin}/code/p/${encodeURIComponent(codePass)}/v/${baseVersion}/${name}`;
  }
  return `${location.origin}/code/v/${baseVersion}/${name}`;
}

/** Said where a refusal is, by the script of that name, and in the console under its name, for whoever wrote it. */
function fault(el: HTMLElement, name: string, e: unknown) {
  console.error(name, e);
  el.dispatchEvent(
    new CustomEvent("no", { detail: `${name}: ${e instanceof Error ? e.message : String(e)}`, bubbles: true }),
  );
}

/** Load any new modules appended to the plan; if any already-loaded script was replaced, removed, or reordered,
 * reload the page once without running the new plan first (todos 224, 248, 289). */
function applyPlan(host: HTMLElement, next: [string, number][], version: number) {
  if (reloading) return;
  if (loaded.some(([name, from], i) => next[i]?.[0] !== name || next[i]?.[1] !== from)) {
    reloading = true;
    return location.reload();
  }
  const added = next.slice(loaded.length);
  if (!added.length) return;
  if (baseVersion === undefined) baseVersion = version;
  for (const entry of added) loaded.push(entry);
  queue = queue.then(async () => {
    for (const [name] of added) {
      if (reloading) return;
      try {
        const url = await moduleUrl(name);
        await loadModule(url);
        executed.push(name);
      } catch (e) {
        fault(host, name, e);
      }
    }
  });
}

/** The element the page is drawn by: named for its path, `home-page` at `/`, `customer-page` at `/customer`. A
 * frame that tries an assembly is told which page it is (`data-page`: a frame's own address is none). */
export function page() {
  const at = (document.documentElement.dataset.page ?? location.pathname).slice(1) || "home";
  return /^[a-z][a-z0-9-]*$/.test(at) ? `${at}-page` : undefined;
}

/** Place the page's own custom element once before `<catboat-doc doc="code">`, taking no layout box of its own. */
function ensurePageElement(from: Element) {
  const tag = page();
  if (tag && !document.querySelector(tag)) {
    const placed = document.createElement(tag);
    placed.setAttribute("style", "display: contents");
    from.closest("catboat-doc")?.before(placed);
  }
}

/** Code that is everyone's, drawn as its name says: an `a-style` or an `a-component`. */
export class Part extends HTMLElement {
  static observedAttributes = ["data-code"];
  /** A style's sheet, and the code that was drawn. */
  #sheet?: HTMLStyleElement;
  #drawn?: string;

  connectedCallback() {
    ensurePageElement(this);
    this.draw();
  }
  attributeChangedCallback() {
    if (this.isConnected) this.draw();
  }
  draw() {
    const name = this.getAttribute("key") ?? "";
    const code = this.getAttribute("data-code");
    // a thing is put in its doc before it is told what it holds: until then there is nothing to draw
    if (code == null || code === this.#drawn || !name.endsWith(".css")) return;
    this.#drawn = code;
    // its sheet is inside it, so the sheets stand in the doc's order, however its things are moved (review 041); a
    // style changed where it stands comes where it did among the others (review 019)
    this.#sheet ??= this.appendChild(document.createElement("style"));
    this.#sheet.textContent = code;
  }
}
for (const kind of ["a-style", "a-component"]) define(kind, class extends Part {});

/** The plan of the scripts, as the code doc says it: each `[name, assembly]` in order, and the app's version. */
define(
  "a-plan",
  class extends HTMLElement {
    static observedAttributes = ["data-scripts", "data-version"];
    #due = false;
    connectedCallback() {
      this.#schedule();
    }
    attributeChangedCallback() {
      if (this.isConnected) this.#schedule();
    }
    #schedule() {
      if (this.#due) return;
      this.#due = true;
      queueMicrotask(() => {
        this.#due = false;
        if (!this.isConnected) return;
        const raw = this.getAttribute("data-scripts");
        if (!raw) return;
        const version = Number(this.getAttribute("data-version") ?? "0");
        applyPlan(this, JSON.parse(raw), version);
      });
    }
  },
);

/** Whether this browser was told it already; if not, it is now. */
function told(notice: string) {
  try {
    if (localStorage.getItem("catboat-said") === notice) return true;
    localStorage.setItem("catboat-said", notice);
  } catch {
    // a frame of no origin of its own keeps nothing
  }
  return false;
}

/** The last assembly approved: what it says it does, said as a notice (todo 51), once in a browser: what it said last
 * is kept in the browser's storage. A frame of no origin of its own has none, and says it once it is on the page. */
define(
  "a-change",
  class extends HTMLElement {
    static observedAttributes = ["data-says"];
    /** What it said last: put on the page, or moved in it, it says it once (review 023). */
    #said: string | null = null;
    connectedCallback() {
      this.attributeChangedCallback();
    }
    attributeChangedCallback() {
      const says = this.getAttribute("data-says");
      // a change comes after its code (`doc_code`'s order): code that loads the page again leaves it to that page
      if (!says || !this.isConnected || says === this.#said || reloading) return;
      this.#said = says;
      if (told(`${this.getAttribute("key")} ${says}`)) return;
      this.dispatchEvent(new CustomEvent("said", { detail: says, bubbles: true }));
    }
  },
);
