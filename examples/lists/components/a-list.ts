import { define, template, Thing } from "lightsail/thing";

const display = template(`<a part="open"><span part="words"></span><small part="whose"></small></a>`);

/** A list among my lists: a link to it, the whole of its row, saying whose it is when it's another's. It knows when it's the one open. */
export class AList extends Thing {
  static observedAttributes = ["key", "name", "by", "mine"];
  #state = this.attachInternals().states;
  #here = () =>
    location.hash === this.$<HTMLAnchorElement>("open").hash ? this.#state.add("here") : this.#state.delete("here");

  constructor() {
    super(display);
  }
  override connectedCallback() {
    super.connectedCallback();
    addEventListener("hashchange", this.#here);
    this.#here();
  }
  disconnectedCallback() {
    removeEventListener("hashchange", this.#here);
  }
  render() {
    this.$<HTMLAnchorElement>("open").href = `#list/${this.getAttribute("key")}`;
    this.$("words").textContent = this.getAttribute("name");
    this.$("whose").textContent = this.getAttribute("mine") === "1" ? "" : this.getAttribute("by");
    this.#here();
  }
}
define("a-list", AList);
