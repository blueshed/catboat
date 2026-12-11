import { define, template, Thing } from "lightsail/thing";

const display = template(`<a part="open"><span part="words"></span><small part="whose"></small></a>`);

/** A spec among the specs: a link to it, the whole of its row, saying how many of its points wait for me.
 * It knows when it's the one open. */
export class ASpec extends Thing {
  static observedAttributes = ["key", "name", "waiting"];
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
    this.$<HTMLAnchorElement>("open").href = `#spec/${this.getAttribute("key")}`;
    this.$("words").textContent = this.getAttribute("name");
    const n = this.getAttribute("waiting");
    this.$("whose").textContent = n ? `${n} for you` : "";
    this.#here();
  }
}
define("a-spec", ASpec);
