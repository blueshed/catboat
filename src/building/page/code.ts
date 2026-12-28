// Draws the app's code on a page. `<catboat-doc doc="code">` holds it, and each thing in that doc is drawn by an element here:
//
//   a-style       a stylesheet
//   a-plan        the scripts to load, in order, as modules
//   a-component   a script's own row, which draws nothing, as the plan loads it
//   a-change      what the last assembly approved says it does, shown once in a browser, for a day
//
// A page is drawn by the element named for its path: `<home-page>` at `/`, `<customer-page>` at `/customer`. It is put before the
// doc that holds the code, and whichever script defines it draws the page.
//
// A module can't be unloaded. So where the plan changes by more than scripts added at its end, the page is loaded again.
import { define } from "../../runtime/page/thing.ts";

/** A script in the plan: its name, and the assembly that it is from. */
type Planned = [name: string, assembly: number];

/** The scripts planned so far, those of them that ran, and those that failed. */
const planned: Planned[] = [];
const ran: string[] = [];
const failed = new Set<string>();
/** The version of the app that the first scripts were loaded at, and, on a guest's page, the pass they were loaded by. A script
 * added later is loaded by the same, so that what it imports is what is loaded already, and not a second copy. */
let loadedVersion: string | undefined;
let loadedPass: string | undefined;
/** Whether the page is about to be loaded again. */
let isReloading = false;
let generation = 0;
/** Ends when every script planned so far has run or failed. */
let queue: Promise<void> = Promise.resolve();

type Importer = (url: string) => Promise<unknown>;
/** `import()`, or what a test has put in its place. */
const importModule: Importer = (url) => {
  const { __catboatImport } = globalThis as { __catboatImport?: Importer };
  return __catboatImport ? __catboatImport(url) : import(/* @vite-ignore */ url);
};

function reloadOnce() {
  if (isReloading) return;
  isReloading = true;
  location.reload();
}

/** @internal Begin again, for a test. */
export function resetCode() {
  planned.length = 0;
  ran.length = 0;
  failed.clear();
  loadedVersion = undefined;
  loadedPass = undefined;
  isReloading = false;
  generation = 0;
  queue = Promise.resolve();
}

/** The scripts that have run, in order. */
export const order = () => [...ran];

/** Resolves once every script planned so far has run or failed. */
export const ready = () => queue;

/** How many times scripts have been added: Preview's frame tells by it whether more have come. */
export const planGeneration = () => generation;

/** The pass that a guest's page reads code by, once the server has sent it (`catboat-doc`). */
function guestPass(): Promise<string> {
  const { codePass } = document.documentElement.dataset;
  if (codePass) return Promise.resolve(codePass);
  return new Promise((resolve) =>
    addEventListener("code-pass", () => resolve(document.documentElement.dataset.codePass!), { once: true }),
  );
}

/** Where a script is loaded from. In Preview's frame that is by the Preview's pass, and on a page opened by `?link=`, which has no
 * cookie, by the guest's. Answers nothing where the page has to be loaded again first. */
async function addressOf(name: string): Promise<string | undefined> {
  const { pass, origin } = document.documentElement.dataset;
  if (pass) return `${origin || location.origin}/code/try/${encodeURIComponent(pass)}/${name}`;
  if (!new URLSearchParams(location.search).has("link")) return `${location.origin}/code/v/${loadedVersion}/${name}`;
  const codePass = await guestPass();
  // the page connected again and was given another pass, by which every import would be loaded a second time
  if (loadedPass && loadedPass !== codePass) return void reloadOnce();
  loadedPass = codePass;
  return `${location.origin}/code/p/${encodeURIComponent(codePass)}/v/${loadedVersion}/${name}`;
}

/** Whether a new plan is the one loaded with more at its end. A script that failed can only be tried again by a new page. */
function isAddedTo(next: Planned[]) {
  const isSame = planned.every(([name, assembly], i) => next[i]?.[0] === name && next[i][1] === assembly);
  const isRetry = next.length > planned.length && planned.some(([name]) => failed.has(name));
  return isSame && !isRetry;
}

/** Load the scripts that a plan adds, or load the page again. A fault is told where `plan` is. */
function applyPlan(plan: HTMLElement, next: Planned[], version: string) {
  if (isReloading) return;
  if (!isAddedTo(next)) return reloadOnce();
  const added = next.slice(planned.length).map(([name]) => name);
  if (!added.length) return;
  loadedVersion ??= version;
  planned.push(...next.slice(planned.length));
  generation++;
  queue = queue.then(() => load(added, plan));
}

/** Load some scripts: they are all fetched at once, and run one after another. */
async function load(names: string[], plan: HTMLElement) {
  for (const name of names) {
    const href = await addressOf(name);
    if (href) document.head.append(Object.assign(document.createElement("link"), { rel: "modulepreload", href }));
  }
  for (const name of names) {
    if (isReloading) return;
    try {
      const url = await addressOf(name);
      if (!url || isReloading) return;
      await importModule(url);
      ran.push(name);
    } catch (e) {
      failed.add(name);
      console.error(name, e);
      const detail = `${name}: ${e instanceof Error ? e.message : String(e)}`;
      plan.dispatchEvent(new CustomEvent("no", { detail, bubbles: true }));
    }
  }
}

/** The name of the element that draws this page. Preview's frame has no address, and is told its path (`data-page`). */
export function page() {
  const name = (document.documentElement.dataset.page ?? location.pathname).slice(1) || "home";
  return /^[a-z][a-z0-9-]*$/.test(name) ? `${name}-page` : undefined;
}

/** The paths of the pages that some scripts draw, by their names: `chat-page.js` draws `/chat`, and `home-page.js` draws `/`. */
export const pagesIn = (names: string[]) =>
  names.flatMap((name) => {
    const page = /^([a-z][a-z0-9-]*)-page\.js$/.exec(name)?.[1];
    if (!page) return [];
    return page === "home" ? "/" : `/${page}`;
  });

/** Put the page's element before the doc that holds the code, unless the HTML has it already. It is marked, so that catboat's
 * stylesheet gives it no box of its own. */
function placePageElement(from: Element) {
  const tag = page();
  if (!tag) return;
  let placed = document.querySelector(tag);
  if (!placed) {
    placed = document.createElement(tag);
    from.closest("catboat-doc")?.before(placed);
  }
  placed.setAttribute("data-catboat-page", "");
}

/** A style or a script of the app's. A style is put on the page, and a script is loaded by the plan. */
export class Part extends HTMLElement {
  static observedAttributes = ["data-code"];
  #sheet?: HTMLStyleElement;
  #drawn?: string;

  connectedCallback() {
    placePageElement(this);
    this.draw();
  }
  attributeChangedCallback() {
    if (this.isConnected) this.draw();
  }
  draw() {
    const name = this.getAttribute("key") ?? "";
    const code = this.getAttribute("data-code");
    // it is on the page a moment before it has its code
    if (code == null || code === this.#drawn || !name.endsWith(".css")) return;
    this.#drawn = code;
    // the sheet is inside this element, so that the sheets apply in the doc's order, wherever each is moved to
    this.#sheet ??= this.appendChild(document.createElement("style"));
    this.#sheet.textContent = code;
  }
}
for (const kind of ["a-style", "a-component"]) define(kind, class extends Part {});

/** The plan: the scripts in order, the app's version, and when that was approved. Its attributes are set one by one, so it is
 * read once they all are. */
define(
  "a-plan",
  class extends HTMLElement {
    static observedAttributes = ["data-scripts", "data-version", "data-approved"];
    #isScheduled = false;
    connectedCallback() {
      this.#schedule();
    }
    attributeChangedCallback() {
      if (this.isConnected) this.#schedule();
    }
    #schedule() {
      if (this.#isScheduled) return;
      this.#isScheduled = true;
      queueMicrotask(() => {
        this.#isScheduled = false;
        if (!this.isConnected) return;
        const { scripts, version = "0", approved = "" } = this.dataset;
        if (!scripts) return;
        // a browser keeps a module for a year by its address, and if the store is emptied and begun again, its versions
        // have the same numbers: when each was approved tells them apart
        const address = [version, approved.replace(/\D/g, "")].filter(Boolean).join("-");
        applyPlan(this, JSON.parse(scripts) as Planned[], address);
      });
    }
  },
);

/** Whether a notice has been shown in this browser, which remembers the last one. */
function wasShown(notice: string) {
  try {
    if (localStorage.getItem("catboat-said") === notice) return true;
    localStorage.setItem("catboat-said", notice);
  } catch {
    // Preview's frame has no storage, and shows it each time
  }
  return false;
}

/** What the last assembly approved says it does, shown as a notice (`catboat/said`). */
define(
  "a-change",
  class extends HTMLElement {
    static observedAttributes = ["data-says"];
    /** What it last showed, so that it doesn't again when it is moved on the page. */
    #shown: string | null = null;
    connectedCallback() {
      this.attributeChangedCallback();
    }
    attributeChangedCallback() {
      const says = this.getAttribute("data-says");
      // the doc has this after the code, so where that has the page loaded again, the new page is the one to show it
      if (!says || !this.isConnected || says === this.#shown || isReloading) return;
      this.#shown = says;
      if (wasShown(`${this.getAttribute("key")} ${says}`)) return;
      this.dispatchEvent(new CustomEvent("said", { detail: says, bubbles: true }));
    }
  },
);
