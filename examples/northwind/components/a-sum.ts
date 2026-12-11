import { define, template, Thing } from "lightsail/thing";

import { money, to } from "./fields.ts";

const display = template(
  `<a part="open"><small part="state"></small><span part="words"></span>` +
    `<small part="whose"></small><span part="figure"></span></a>`,
);

/** What one of those I see sold in a month: how many orders, and what they came to. Read, never written. */
export class ASum extends Thing {
  static observedAttributes = ["employee", "name", "month", "orders", "total"];

  constructor() {
    super(display);
  }
  attributeChangedCallback() {
    const a = (k: string) => this.getAttribute(k);
    this.$<HTMLAnchorElement>("open").href = to(`employee/${a("employee")}`);
    this.$("state").textContent = a("month");
    this.$("words").textContent = a("name");
    this.$("whose").textContent = a("orders") === "1" ? "1 order" : `${a("orders")} orders`;
    this.$("figure").textContent = money(a("total"));
  }
}
define("a-sum", ASum);
