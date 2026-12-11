import { define, drop, template, Thing } from "lightsail/thing";

import { link, money } from "./fields.ts";

const display = template(
  `<a part="words"></a><span part="price"></span>` +
    `<label part="count">×<input part="qty" inputmode="numeric" aria-label="Quantity" /></label>` +
    `<label part="count"><input part="discount" inputmode="numeric" aria-label="Discount, percent" />% off</label>` +
    `<span part="figure"></span>${drop("Take the line off")}`,
);

/** A line on an order: a product, at its price when it was ordered, how many, any discount, and what it comes
 * to. Ours to change until the order ships. */
export class AnOrderLine extends Thing {
  static observedAttributes = ["key", "name", "price", "qty", "discount", "subtotal", "us", "open"];

  constructor() {
    super(display);
    for (const key of ["qty", "discount"]) this.counts(this.$(key), key);
  }
  render() {
    const open = this.getAttribute("open") === "1";
    const name = this.$<HTMLAnchorElement>("words");
    name.textContent = this.getAttribute("name");
    // a product is ours to look into; to the customer it's a name
    link(name, this.getAttribute("us") === "1" ? `product/${this.getAttribute("key")}` : null);
    this.$("price").textContent = money(this.getAttribute("price"));
    for (const key of ["qty", "discount"]) {
      const input = this.$<HTMLInputElement>(key);
      this.fillIn(input, this.getAttribute(key) ?? "");
      input.readOnly = !open;
    }
    this.$("figure").textContent = money(this.getAttribute("subtotal"));
    this.$("drop").hidden = !open;
  }
}
define("an-order-line", AnOrderLine);
