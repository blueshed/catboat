// A view kept in the store, drawn: `<lightsail-doc doc="views">` holds them, and each is what its name says.
// `page.html` is put in the page at `/`, before the document that holds it (`customer.html`, at `/customer`,
// and `customer.js` and `customer.css` with it: a page's own); `lists.css` is how the page looks;
// `an-item.js` is run, once, with `lightsail` (all of `lightsail/thing`, and `lightsail/route`) in reach, and
// once the views it imports from have run, with what they export (`lightsail/script`). `lists.sql` and `lists.md`
// are the store's and an agent's, and drawn as nothing. The store's side is `lightsail/views`. A page that
// takes this runs what its store's rules let in.
import * as route from "./route.ts";
import { type Script, script } from "./script.ts";
import * as thing from "./thing.ts";

/** What a view's script has in reach, as `lightsail`. */
const lightsail = { ...thing, ...route };

/** What has been run, by name: a browser can't take back what it ran, or name an element twice. */
const ran = new Map<string, string>();
/** What each script that has run exports, by its name; and those waiting for a view they import from to run. */
const made = new Map<string, Record<string, unknown>>();
const waiting = new Map<string, () => void>();

export class AView extends HTMLElement {
  static observedAttributes = ["code"];
  /** What it has put in the page, and the code that was. */
  #made: ChildNode[] = [];
  #drawn?: string;

  connectedCallback() {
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
    // a thing is put in its document before it is told what it holds: until then there is nothing to draw
    if (code == null || code === this.#drawn || !/\.(html|css|js)$/.test(name)) return;
    // a page's own is drawn where its name says: `page.html` at `/`, `customer.html` and `customer.js` at
    // `/customer`; the html comes first in its document, so a script or a look knows it is a page's. A frame that
    // tries a change is told which page it is (`data-page`)
    const stem = name.slice(0, name.lastIndexOf("."));
    const own = name.endsWith(".html") || !!this.parentElement?.querySelector(`:scope > a-view[key="${stem}.html"]`);
    const at = document.documentElement.dataset.page ?? location.pathname;
    if (own && stem !== (at.slice(1) || "page")) return;
    this.#drawn = code;
    if (name.endsWith(".js")) return this.run(name, code);
    for (const node of this.#made.splice(0)) node.remove();
    const made = name.endsWith(".css")
      ? Object.assign(document.createElement("style"), { textContent: code })
      : lightsail.template(code).content;
    this.#made = made instanceof HTMLElement ? [made] : [...made.childNodes];
    this.closest("lightsail-doc")!.before(made);
  }
  /** Run it. What ran before under its name can't be taken back: the page is loaded again, and runs this. */
  run(name: string, code: string) {
    if (ran.get(name) === code) return;
    if (ran.has(name)) return location.reload();
    ran.set(name, code);
    let it: Script;
    try {
      it = script(code);
    } catch (e) {
      return this.#fault(name, e);
    }
    const go = () => {
      if (!it.from.every((view) => made.has(view))) return waiting.set(name, go);
      waiting.delete(name);
      try {
        const given = it.given.map(({ view, name: there }) => {
          const theirs = made.get(view)!;
          if (!(there in theirs)) throw new Error(`${view} exports no ${there}`);
          return theirs[there];
        });
        const names = it.given.map((g) => g.as);
        made.set(name, new Function("lightsail", ...names, `${it.body}\n//# sourceURL=${name}`)(lightsail, ...given));
      } catch (e) {
        // what imports from it is told so, not left waiting
        made.set(name, {});
        this.#fault(name, e);
      }
      for (const next of [...waiting.values()]) next();
    };
    go();
  }
  /** Said where a refusal is, and in the console under its name, for whoever wrote it. */
  #fault(name: string, e: unknown) {
    console.error(name, e);
    this.dispatchEvent(new CustomEvent("no", { detail: `${name}: ${(e as Error).message}`, bubbles: true }));
  }
}
lightsail.define("a-view", AView);
