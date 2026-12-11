import { define, template, Thing } from "lightsail/thing";

import { to } from "./fields.ts";

const display = template(
  `<a part="open"><span part="words"></span><small part="whose"></small><small part="state"></small></a>`,
);

/** A supplier among others: where they are, and how many of our products they supply. */
export class ASupplier extends Thing {
  static observedAttributes = ["key", "name", "city", "country", "products"];

  constructor() {
    super(display);
  }
  attributeChangedCallback() {
    const a = (k: string) => this.getAttribute(k);
    this.$<HTMLAnchorElement>("open").href = to(`supplier/${a("key")}`);
    this.$("words").textContent = a("name");
    this.$("whose").textContent = [a("city"), a("country")].filter(Boolean).join(", ");
    this.$("state").textContent = a("products") === "1" ? "1 product" : `${a("products") ?? 0} products`;
  }
}
define("a-supplier", ASupplier);
