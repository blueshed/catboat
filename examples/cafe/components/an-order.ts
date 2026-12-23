import { define, template, Thing } from "catboat/thing";

import { called, money, STANDS } from "./said.ts";

const display = template(
  `<a part="open row"><span part="words"></span><span part="total"></span><small part="stands aside"></small></a>`,
);

/** An order among the open orders: a link to work it, saying whose it is, what it comes to, how it stands, and how
 * many dishes are on it. */
export class AnOrder extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const key = this.getAttribute("key");
    const dishes = this.number("dishes") ?? 0;
    this.$<HTMLAnchorElement>("open").href = `#/order/${key}`;
    this.$("words").textContent = called(this.field("label"), key);
    this.$("total").textContent = money(this.field("total"));
    this.$("stands").textContent =
      `${STANDS[this.field("status") ?? "open"]} · ${dishes === 1 ? "1 dish" : `${dishes} dishes`}`;
  }
}
define("an-order", AnOrder);
