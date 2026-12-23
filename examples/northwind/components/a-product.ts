import { define, template, Thing } from "catboat/thing";

import { money, stocked, to } from "./fields.ts";

const display = template(
  `<a part="open"><span part="words"></span><span part="whose"></span>` +
    `<span part="figure"></span><span part="state"></span></a>`,
);

/** A product among others: what it is, how it's sold, its price, and how many are in stock: that it is
 * low, or out, or no longer sold. */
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
    const [how, words] = stocked(this.number("stock") ?? 0, this.number("reorder") ?? 0, this.yes("discontinued"));
    const state = this.$("state");
    state.textContent = words;
    state.setAttribute("part", `state ${how}`);
  }
}
define("a-product", AProduct);
