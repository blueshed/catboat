// The code that is everyone's, drawn: `<catboat-doc doc="code">` holds it, each a thing of its kind, and each is
// what its name says. An `a-style` (`lists.css`) is how the page looks; an `a-plan` (`scripts`) names the web
// components to load as native browser ES modules from version- or preview-snapshot URLs
// (`/code/v/<version>-<when it was approved>/<name>` or `/code/try/<pass>/<name>`), with `catboat/*` resolved by the page's import map. What the page
// holds is a web component's: the page at `/` places `<home-page>` and the page at `/customer` places
// `<customer-page>`, before the doc that holds the code, and whichever web component defines it draws what the page
// holds inside itself (`display: contents`). An `a-migration` (`lists.sql`) is the store's, and drawn as nothing. The last assembly
// approved, for a day after (`a-change`), is said: what it says it does, as a notice (`said`), once in a browser.
import { define } from "../../runtime/page/thing.ts";

/** What was planned, each `[name, assembly]` in order; the names that ran; and those that failed, as a plan with more
 * loads the page again after one. */
const loaded: [string, number][] = [];
const executed: string[] = [];
const failedLoads = new Set<string>();
/** The app's version, with when it was approved, and a guest's pass, as the first scripts were loaded by them: a script
 * added later has the same address as those beside it, so what it imports is what is loaded already. */
let baseVersion: string | undefined;
let pinnedCodePass: string | undefined;
/** Whether the page is being loaded again: what is told now is said by the page loaded, not this one. */
let reloading = false;
/** How many times scripts were added: `frame.ts` sees by it whether more have come. */
let generation = 0;
/** Scripts run one after another in it, in the plan's order; `frame.ts` waits for its end. */
let queue: Promise<void> = Promise.resolve();
/** How a module is loaded: `import()`, or a test's own (`globalThis.__catboatImport`). */
type Importer = (url: string) => Promise<unknown>;
const loadModule: Importer = (url) =>
  ((globalThis as { __catboatImport?: Importer }).__catboatImport ?? ((u: string) => import(/* @vite-ignore */ u)))(
    url,
  );

/** Load the page again, once: its modules are then all of one version. */
function reloadOnce() {
  if (reloading) return;
  reloading = true;
  location.reload();
}

/** @internal Begin again, for a test. */
export function resetCode() {
  loaded.length = 0;
  executed.length = 0;
  failedLoads.clear();
  baseVersion = undefined;
  pinnedCodePass = undefined;
  reloading = false;
  generation = 0;
  queue = Promise.resolve();
}

/** The scripts the page has loaded, in plan completion order: what Preview shows. */
export const order = () => [...executed];

/** Once the scripts planned so far have run, or failed. */
export const ready = () => queue;

/** How many times scripts were added. */
export const planGeneration = () => generation;

/** The pass a guest's page reads its code by, once it is told it: opened by `?link=`, it has no cookie. */
function waitCodePass(): Promise<string> {
  const existing = document.documentElement.dataset.codePass;
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) =>
    addEventListener("code-pass", () => resolve(document.documentElement.dataset.codePass!), { once: true }),
  );
}

/** Where a script is read from: a Preview's by its pass, a guest's by theirs, and a member's by the app's version. */
async function moduleUrl(name: string) {
  const { pass, origin } = document.documentElement.dataset;
  if (pass) return `${origin || location.origin}/code/try/${encodeURIComponent(pass)}/${name}`;
  if (new URLSearchParams(location.search).has("link")) {
    const codePass = await waitCodePass();
    // told another pass since, as it connected again: a script read by it would import every module anew
    if (pinnedCodePass && pinnedCodePass !== codePass) {
      reloadOnce();
      return null;
    }
    pinnedCodePass ??= codePass;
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

/** Load the scripts a plan adds. Where it isn't those loaded and more (one is replaced, gone, or moved), or adds to one
 * that failed, the page is loaded again instead. */
function applyPlan(host: HTMLElement, next: [string, number][], version: string) {
  if (reloading) return;
  if (
    loaded.some(
      ([name, from], i) =>
        next[i]?.[0] !== name || next[i]?.[1] !== from || (failedLoads.has(name) && next.length > loaded.length),
    )
  )
    return reloadOnce();
  const added = next.slice(loaded.length);
  if (!added.length) return;
  if (baseVersion === undefined) baseVersion = version;
  for (const entry of added) loaded.push(entry);
  generation++;
  queue = queue.then(async () => {
    // all are asked for at once, and run one after another, in the plan's order
    for (const [name] of added) {
      const href = await moduleUrl(name);
      if (href) document.head.append(Object.assign(document.createElement("link"), { rel: "modulepreload", href }));
    }
    for (const [name] of added) {
      if (reloading) return;
      try {
        const url = await moduleUrl(name);
        if (!url || reloading) return;
        await loadModule(url);
        executed.push(name);
      } catch (e) {
        failedLoads.add(name);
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

/** The paths of the pages some code draws, by its names: `chat-page.js` draws `/chat`, and `home-page.js` draws `/`. */
export const pagesIn = (names: string[]) =>
  names.flatMap((name) => {
    const at = /^([a-z][a-z0-9-]*)-page\.js$/.exec(name)?.[1];
    return at ? (at === "home" ? "/" : `/${at}`) : [];
  });

/** Place the page's own custom element once before `<catboat-doc doc="code">`, marking it `data-catboat-page` so it
 * takes no layout box of its own even when already written in HTML. */
function ensurePageElement(from: Element) {
  const tag = page();
  if (!tag) return;
  let placed = document.querySelector(tag);
  if (!placed) {
    placed = document.createElement(tag);
    from.closest("catboat-doc")?.before(placed);
  }
  placed.setAttribute("data-catboat-page", "");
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
    // its sheet is inside it, so the sheets stand in the doc's order, however its things are moved; a
    // style changed where it stands comes where it did among the others
    this.#sheet ??= this.appendChild(document.createElement("style"));
    this.#sheet.textContent = code;
  }
}
for (const kind of ["a-style", "a-component"]) define(kind, class extends Part {});

/** The plan of the scripts, as the code doc says it: each `[name, assembly]` in order, the app's version, and when
 * that was approved. */
define(
  "a-plan",
  class extends HTMLElement {
    static observedAttributes = ["data-scripts", "data-version", "data-approved"];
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
        // a browser keeps a module by its address for a year, and another store at this one, or this one emptied and
        // begun again, has a version of the same number: when it was approved tells them apart
        const { version = "0", approved = "" } = this.dataset;
        const at = [version, approved.replace(/\D/g, "")].filter(Boolean).join("-");
        applyPlan(this, JSON.parse(raw) as [string, number][], at);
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

/** The last assembly approved: what it says it does, said as a notice, once in a browser: what it said last
 * is kept in the browser's storage. A frame of no origin of its own has none, and says it once it is on the page. */
define(
  "a-change",
  class extends HTMLElement {
    static observedAttributes = ["data-says"];
    /** What it said last: put on the page, or moved in it, it says it once. */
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
