// The code that is everyone's, drawn: `<catboat-doc doc="code">` holds it, each a thing of its kind, and each is
// what its name says. An `a-style` (`lists.css`) is how the page looks; an `a-component` (`an-item.js`) is run,
// once, with `catboat` (all of `catboat/thing`, `catboat/route`, `catboat/said` and `catboat/qr`) in reach, and once the web components it
// imports from have run, with what they export (`catboat/script`). What the page holds is a web component's: the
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

/** What has been run, by name: a browser can't take back what it ran, or name an element twice. */
const ran = new Map<string, string>();
/** What each script that has run exports, by its name; and those waiting for one they import from to run. */
const made = new Map<string, Record<string, unknown>>();
const waiting = new Map<string, () => void>();

/** The element the page is drawn by: named for its path, `home-page` at `/`, `customer-page` at `/customer`. A
 * frame that tries an assembly is told which page it is (`data-page`: a frame's own address is none). */
export function page() {
  const at = (document.documentElement.dataset.page ?? location.pathname).slice(1) || "home";
  return /^[a-z][a-z0-9-]*$/.test(at) ? `${at}-page` : undefined;
}

/** Code that is everyone's, drawn as its name says: an `a-style` or an `a-component`. */
export class Part extends HTMLElement {
  static observedAttributes = ["code"];
  /** What it has put in the page, and the code that was. */
  #made: ChildNode[] = [];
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
  disconnectedCallback() {
    for (const node of this.#made.splice(0)) node.remove();
    this.#drawn = undefined;
  }
  attributeChangedCallback() {
    if (this.isConnected) this.draw();
  }
  draw() {
    const name = this.getAttribute("key") ?? "";
    const code = this.getAttribute("code");
    // a thing is put in its doc before it is told what it holds: until then there is nothing to draw
    if (code == null || code === this.#drawn || !/\.(css|js)$/.test(name)) return;
    this.#drawn = code;
    if (name.endsWith(".js")) return this.run(name, code);
    // a style changed where it stands, so it comes where it did among the others (review 019)
    if (this.#made[0]) return void (this.#made[0].textContent = renamed(code));
    const made = Object.assign(document.createElement("style"), { textContent: renamed(code) });
    this.#made = [made];
    this.closest("catboat-doc")!.before(made);
  }
  /** Run it. What ran before under its name can't be taken back: the page is loaded again, and runs this. */
  run(name: string, code: string) {
    if (ran.get(name) === code) return;
    if (ran.has(name)) {
      reloading = true;
      return location.reload();
    }
    ran.set(name, code);
    let it: Script;
    try {
      it = script(code);
    } catch (e) {
      return this.#fault(name, e);
    }
    const go = () => {
      if (!it.from.every((there) => made.has(there))) return waiting.set(name, go);
      waiting.delete(name);
      try {
        const given = it.given.map(({ from, name: there }) => {
          const theirs = made.get(from)!;
          if (!(there in theirs)) throw new Error(`${from} exports no ${there}`);
          return theirs[there];
        });
        const names = it.given.map((g) => g.as);
        made.set(name, new Function("catboat", ...names, `${it.body}\n//# sourceURL=${name}`)(catboat, ...given));
      } catch (e) {
        // what imports from it is told so, not left waiting
        made.set(name, {});
        this.#fault(name, e);
      }
      // each still waiting: one that ran as another did isn't run again
      for (const [there, next] of [...waiting]) if (waiting.has(there)) next();
    };
    go();
  }
  /** Said where a refusal is, and in the console under its name, for whoever wrote it. */
  #fault(name: string, e: unknown) {
    console.error(name, e);
    this.dispatchEvent(new CustomEvent("no", { detail: `${name}: ${(e as Error).message}`, bubbles: true }));
  }
}
for (const kind of ["a-style", "a-component"]) catboat.define(kind, class extends Part {});

/** Whether the page is being loaded again: what is told now is said by the page loaded, not this one (review 024). */
let reloading = false;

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
