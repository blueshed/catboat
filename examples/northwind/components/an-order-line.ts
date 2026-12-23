import { define, drop, template, Thing } from "catboat/thing";

import { link, money } from "./fields.ts";

const display = template(
  `<a part="words"></a><span part="price"></span>` +
    `<label part="count">×<input part="control writes qty" inputmode="numeric" aria-label="Quantity" /></label>` +
    `<label part="count off"><input part="control writes discount" inputmode="numeric" aria-label="Discount, percent" />% off</label>` +
    `<span part="figure"></span>${drop("Take the line off")}`,
);

/** A line on an order: a product, at its price when it was ordered, how many, any discount, and what it comes
 * to. Ours to change until the order ships. */
export class AnOrderLine extends Thing {
  constructor() {
    super(display);
    for (const key of ["qty", "discount"]) this.counts(this.$(key), key);
  }
  render() {
    const open = this.yes("open");
    const name = this.$<HTMLAnchorElement>("words");
    name.textContent = this.field("name");
    // a product is ours to look into; to the customer it's a name
    link(name, this.yes("us") ? `product/${this.getAttribute("key")}` : null);
    this.$("price").textContent = money(this.field("price"));
    for (const key of ["qty", "discount"]) {
      const input = this.$<HTMLInputElement>(key);
      this.fillIn(input, this.field(key) ?? "");
      input.readOnly = !open;
    }
    this.$("figure").textContent = money(this.field("subtotal"));
    this.$("drop").hidden = !open;
  }
}
define("an-order-line", AnOrderLine);
