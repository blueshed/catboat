import { define, template, Thing } from "catboat/thing";

import { money, to } from "./fields.ts";

const display = template(
  `<a part="open"><span part="words"></span><small part="whose"></small>` +
    `<span part="figure"></span><small part="state"></small></a>`,
);

/** A product among others: what it is, how it's sold, its price, and how many are in stock, or that it is
 * discontinued. */
export class AProduct extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const a = (k: string) => this.field(k);
    this.$<HTMLAnchorElement>("open").href = to(`product/${this.getAttribute("key")}`);
    this.$("words").textContent = a("name");
    this.$("whose").textContent = a("per_unit");
    this.$("figure").textContent = money(a("price"));
    this.$("state").textContent = this.yes("discontinued") ? "discontinued" : `${a("stock")} in stock`;
  }
}
define("a-product", AProduct);
