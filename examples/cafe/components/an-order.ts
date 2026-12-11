import { define, template, Thing } from "lightsail/thing";

import { money } from "./money.ts";

const display = template(
  `<a part="open"><span part="words"></span><small part="status"></small><small part="whose"></small></a>`,
);

/** An order among the open orders: a link to work it, showing its label, status, count of dishes, and total. */
export class AnOrder extends Thing {
  static observedAttributes = ["key", "label", "status", "total", "dishes"];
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
    const key = this.getAttribute("key") ?? "";
    const label = this.getAttribute("label") ?? "";
    this.$<HTMLAnchorElement>("open").href = `#order/${key}`;
    this.$("words").textContent = label || `Order #${key}`;
    this.$("status").textContent = this.getAttribute("status");
    this.$("whose").textContent = `${this.getAttribute("dishes") ?? 0} · ${money(this.getAttribute("total"))}`;
    this.#here();
  }
}
define("an-order", AnOrder);
