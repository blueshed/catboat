import { define, template, Thing } from "catboat/thing";

import { money, month, to } from "./fields.ts";

const display = template(
  `<a part="open"><span part="when"></span><span part="words"></span>` +
    `<span part="whose"></span><span part="figure"></span></a>`,
);

/** What one of those I see sold in a month: how many orders, and what they came to. Read, never written. */
export class ASum extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const a = (k: string) => this.field(k);
    this.$<HTMLAnchorElement>("open").href = to(`employee/${a("employee")}`);
    this.$("when").textContent = month(a("month")!);
    this.$("words").textContent = a("name");
    this.$("whose").textContent = this.number("orders") === 1 ? "1 order" : `${a("orders")} orders`;
    this.$("figure").textContent = money(a("total"));
  }
}
define("a-sum", ASum);
