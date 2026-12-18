import { define, template, Thing } from "catboat/thing";

import { money } from "./money.ts";

const display = template(
  `<a part="open row"><span part="words"></span><small part="status"></small><small part="whose"></small></a>`,
);

/** An order among the open orders: a link to work it, showing its label, status, count of dishes, and total. */
export class AnOrder extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const key = this.getAttribute("key") ?? "";
    const label = this.field("label") ?? "";
    this.$<HTMLAnchorElement>("open").href = `#/order/${key}`;
    this.$("words").textContent = label || `Order #${key}`;
    this.$("status").textContent = this.field("status");
    this.$("whose").textContent = `${this.field("dishes") ?? 0} · ${money(this.field("total"))}`;
  }
}
define("an-order", AnOrder);
