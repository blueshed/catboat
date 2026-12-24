// The code that is everyone's, drawn: `<catboat-doc doc="code">` holds it, each a thing of its kind, and each is
// what its name says. An `a-style` (`lists.css`) is how the page looks; an `a-plan` (`scripts`) names the web
// components to load as native browser ES modules from version- or preview-snapshot URLs
// (`/code/v/<version>-<when it was approved>/<name>` or `/code/try/<pass>/<name>`), with `catboat/*` resolved by the page's import map (todos 248, 289). What the page
// holds is a web component's: the page at `/` places `<home-page>` and the page at `/customer` places
// `<customer-page>`, before the doc that holds the code, and whichever web component defines it draws what the page
// holds inside itself (`display: contents`). An `a-migration` (`lists.sql`) is the store's, and drawn as nothing. The last assembly
// approved, for a day after (`a-change`), is said: what it says it does, as a notice (`said`), once in a browser.
import { define } from "./thing.ts";

/** What has been planned/loaded, by `[name, assembly]`, in order; those that loaded without throwing; and any that
 * failed so a subsequent plan reloads coherently instead of skipping a broken prefix (review 056, finding 2). */
const loaded: [string, number][] = [];
const executed: string[] = [];
const failedLoads = new Set<string>();
/** The app version, with when it was approved, and guest code pass pinned on first non-empty plan so hot-appended scripts resolve relative imports
 * to already-loaded module instances without reloading the page (todo 289; review 056, findings 1 & 2). */
let baseVersion: string | undefined;
let pinnedCodePass: string | undefined;
/** Whether the page is being loaded again: what is told now is said by the page loaded, not this one (review 024). */
let reloading = false;
/** Monotonic counter incremented each time a plan batch is scheduled so `frame.ts` can detect new plans at idle. */
let generation = 0;
/** Serialized module loading queue so modules load in exact plan order and `frame.ts` can await settlement. */
let queue: Promise<void> = Promise.resolve();
/** Module importer (native browser `import()` by default; overridable via `globalThis.__catboatImport` in Bun tests). */
type Importer = (url: string) => Promise<unknown>;
const loadModule: Importer = (url) =>
  ((globalThis as { __catboatImport?: Importer }).__catboatImport ?? ((u: string) => import(/* @vite-ignore */ u)))(
    url,
  );

/** Trigger a single page reload so the page boots with a coherent module graph. */
function reloadOnce() {
  if (reloading) return;
  reloading = true;
  location.reload();
}

/** @internal Reset module loading state between isolated test runs. */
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

/** Resolves once all currently queued plan modules have finished loading. */
export const ready = () => queue;

/** Current plan generation counter so `frame.ts` can verify no new plan queued while waiting for idle. */
export const planGeneration = () => generation;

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
    // If a guest socket reconnected and rotated `codePass` after modules already loaded under an earlier pass,
    // loading a new script under the new pass would duplicate every sibling import — reload coherently (review 056, finding 2).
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

/** Load any new modules appended to the plan; if any already-loaded script was replaced, removed, reordered, or
 * previously failed to load, reload the page once without running the new plan first (todos 224, 248, 289; review 056). */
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
    // its sheet is inside it, so the sheets stand in the doc's order, however its things are moved (review 041); a
    // style changed where it stands comes where it did among the others (review 019)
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
