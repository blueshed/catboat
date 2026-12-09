// A view kept in the store, drawn: `<lightsail-doc doc="views">` holds them, and each is what its name says.
// `page.html` is put in the page, before the document that holds it; `lists.css` is how the page looks;
// `an-item.js` is run, once, with `lightsail` (all of `lightsail/thing`) in reach. `lists.sql` and `lists.md`
// are the store's and an agent's, and drawn as nothing. The store's side is `lightsail/views`. A page that
// takes this runs what its store's rules let in.
import * as lightsail from "./thing.ts";

/** What has been run, by name: a browser can't take back what it ran, or name an element twice. */
const ran = new Map<string, string>();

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
    try {
      new Function("lightsail", `${code}\n//# sourceURL=${name}`)(lightsail);
    } catch (e) {
      // said where a refusal is, and in the console under its name, for whoever wrote it
      console.error(name, e);
      this.dispatchEvent(new CustomEvent("no", { detail: `${name}: ${(e as Error).message}`, bubbles: true }));
    }
  }
}
lightsail.define("a-view", AView);
