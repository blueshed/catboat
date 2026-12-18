// The code that is everyone's, drawn: `<catboat-doc doc="code">` holds it, each a thing of its kind, and each is
// what its name says. An `a-style` (`lists.css`) is how the page looks; an `a-component` (`an-item.js`) is run,
// once, with `catboat` (all of `catboat/thing`, `catboat/route`, `catboat/said` and `catboat/qr`) in reach, after the
// web components it imports from, with what they export (`catboat/script`), once every one the plan (`a-plan`) names
// has come, as modules run (docs/blank-spec.md, section 3). What the page holds is a web component's: the
// page at `/` places `<home-page>` and the page at `/customer` places `<customer-page>`, before the doc that holds
// the code, and whichever web component defines it draws what the page holds, as the body's own. An `a-migration`
// (`lists.sql`) is the store's, and drawn as nothing. The last assembly approved, for a day after (`a-change`), is
// said: what it says it does, as a notice (`said`), once in a browser. The store's side is `catboat/assemblies`. A page that takes
// this runs what its store's rules let in.
import * as qr from "./qr.ts";
import * as route from "./route.ts";
import * as said from "./said.ts";
import { renamed, type Script, script } from "./script.ts";
import * as thing from "./thing.ts";

/** What a web component's script has in reach, as `catboat`. */
const catboat = { ...thing, ...route, ...said, ...qr };

/** What has been settled, by name, in order, with its code (for reload checks), and those that actually ran. */
const ran = new Map<string, string>();
const executed: string[] = [];
/** What each script that has run exports, by its name; and each that failed, so what imports from it doesn't run. */
const made = new Map<string, Record<string, unknown>>();
const failed = new Set<string>();
/** The plan (`a-plan`): each script's name, in its place, and the assembly its code is from. */
let plan: [string, number][] | undefined;
/** Each script on the page, by its name. */
const scripts = new Map<string, Part>();
/** Whether the page is being loaded again: what is told now is said by the page loaded, not this one (review 024). */
let reloading = false;

/** The scripts the page has actually run, in the order it ran them: what Try shows. */
export const order = () => [...executed];

/** The order scripts run in, as modules run (docs/blank-spec.md, section 3): each in its place, after what it imports,
 * in the order it imports them, and each once. One in a circle of imports is said with the names in it. */
function sequence(names: string[], imports: (name: string) => string[]) {
  const runs: string[] = [];
  const circles = new Map<string, string>();
  const path: string[] = [];
  const visit = (name: string) => {
    if (runs.includes(name) || !names.includes(name)) return;
    const at = path.indexOf(name);
    if (at >= 0) {
      const circle = [...path.slice(at), name].join(" imports from ");
      for (const there of path.slice(at)) circles.set(there, circle);
      return;
    }
    path.push(name);
    for (const there of imports(name)) visit(there);
    path.pop();
    runs.push(name);
  };
  for (const name of names) visit(name);
  return { runs, circles };
}

/** Run what the plan says, once every script it names has come with the code it names: if what ran so far is how the
 * plan begins, unchanged, the rest, in order; if not (a script replaced, taken away, or imported in another order),
 * the page is loaded again, once, and runs nothing of it first (todo 224). */
function settle() {
  if (!plan || reloading) return;
  const code = new Map<string, string>();
  for (const [name, from] of plan) {
    const it = scripts.get(name)?.getAttribute("code");
    if (it == null || scripts.get(name)!.getAttribute("assembly") !== String(from)) return;
    code.set(name, it);
  }
  const read = new Map<string, Script | Error>();
  for (const [name, text] of code)
    try {
      read.set(name, script(text));
    } catch (e) {
      read.set(name, e as Error);
    }
  const from = (name: string) => {
    const it = read.get(name)!;
    return it instanceof Error ? [] : it.from;
  };
  const { runs: next, circles } = sequence([...code.keys()], from);
  const had = [...ran];
  if (had.some(([name, text], i) => next[i] !== name || code.get(name) !== text)) {
    reloading = true;
    return location.reload();
  }
  for (const name of next.slice(had.length)) {
    ran.set(name, code.get(name)!);
    const it = read.get(name)!;
    const missing = from(name).find((there) => !code.has(there));
    const down = from(name).find((there) => failed.has(there));
    if (it instanceof Error) fault(name, it);
    else if (circles.has(name)) fault(name, new Error(`${circles.get(name)}, in a circle: none of them runs`));
    else if (missing) fault(name, new Error(`it imports from ${missing}, and there is no such web component`));
    else if (down) fault(name, new Error(`it imports from ${down}, which failed`));
    else
      try {
        const given = it.given.map(({ from, name: there }) => {
          const theirs = made.get(from)!;
          if (!(there in theirs)) throw new Error(`${from} exports no ${there}`);
          return theirs[there];
        });
        const names = it.given.map((g) => g.as);
        executed.push(name);
        made.set(name, new Function("catboat", ...names, `${it.body}\n//# sourceURL=${name}`)(catboat, ...given));
      } catch (e) {
        fault(name, e);
      }
  }
}

/** Said where a refusal is, by the script of that name, and in the console under its name, for whoever wrote it. */
function fault(name: string, e: unknown) {
  failed.add(name);
  console.error(name, e);
  scripts
    .get(name)!
    .dispatchEvent(
      new CustomEvent("no", { detail: `${name}: ${e instanceof Error ? e.message : String(e)}`, bubbles: true }),
    );
}

/** The element the page is drawn by: named for its path, `home-page` at `/`, `customer-page` at `/customer`. A
 * frame that tries an assembly is told which page it is (`data-page`: a frame's own address is none). */
export function page() {
  const at = (document.documentElement.dataset.page ?? location.pathname).slice(1) || "home";
  return /^[a-z][a-z0-9-]*$/.test(at) ? `${at}-page` : undefined;
}

/** Code that is everyone's, drawn as its name says: an `a-style` or an `a-component`. */
export class Part extends HTMLElement {
  static observedAttributes = ["code", "assembly"];
  /** A style's sheet, and the code that was drawn. */
  #sheet?: HTMLStyleElement;
  #drawn?: string;

  connectedCallback() {
    // the page's own element is placed once, before the doc that holds the code, for its web component to draw
    const tag = page();
    // (it takes no place of its own: what it draws is the page's, laid out as the body's own)
    if (tag && !document.querySelector(tag)) {
      const placed = document.createElement(tag);
      placed.setAttribute("style", "display: contents");
      this.closest("catboat-doc")?.before(placed);
    }
    this.draw();
  }
  attributeChangedCallback() {
    if (this.isConnected) this.draw();
  }
  disconnectedCallback() {
    const name = this.getAttribute("key") ?? "";
    if (scripts.get(name) === this) scripts.delete(name);
  }
  draw() {
    const name = this.getAttribute("key") ?? "";
    // a script is run as the plan says, once every one it names has come (todo 223)
    if (name.endsWith(".js")) {
      scripts.set(name, this);
      return settle();
    }
    const code = this.getAttribute("code");
    // a thing is put in its doc before it is told what it holds: until then there is nothing to draw
    if (code == null || code === this.#drawn || !name.endsWith(".css")) return;
    this.#drawn = code;
    // its sheet is inside it, so the sheets stand in the doc's order, however its things are moved (review 041); a
    // style changed where it stands comes where it did among the others (review 019)
    this.#sheet ??= this.appendChild(document.createElement("style"));
    this.#sheet.textContent = renamed(code);
  }
}
for (const kind of ["a-style", "a-component"]) catboat.define(kind, class extends Part {});

/** The plan of the scripts, as the code doc says it: each name, in its place, and the assembly its code is from. */
catboat.define(
  "a-plan",
  class extends HTMLElement {
    static observedAttributes = ["scripts"];
    connectedCallback() {
      this.attributeChangedCallback();
    }
    attributeChangedCallback() {
      const said = this.getAttribute("scripts");
      if (!this.isConnected || said == null) return;
      plan = JSON.parse(said);
      settle();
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
catboat.define(
  "a-change",
  class extends HTMLElement {
    static observedAttributes = ["says"];
    /** What it said last: put on the page, or moved in it, it says it once (review 023). */
    #said: string | null = null;
    connectedCallback() {
      this.attributeChangedCallback();
    }
    attributeChangedCallback() {
      const says = this.getAttribute("says");
      // a change comes after its code (`doc_code`'s order): code that loads the page again leaves it to that page
      if (!says || !this.isConnected || says === this.#said || reloading) return;
      this.#said = says;
      if (told(`${this.getAttribute("key")} ${says}`)) return;
      this.dispatchEvent(new CustomEvent("said", { detail: says, bubbles: true }));
    }
  },
);
