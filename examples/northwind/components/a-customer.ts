import { define, template, Thing } from "catboat/thing";

import { to } from "./fields.ts";

const display = template(
  `<a part="open"><span part="words"></span><small part="whose"></small><small part="state"></small></a>`,
);

/** A customer among the others: their name, who to ask for, where they are, and their code. */
export class ACustomer extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const a = (k: string) => this.field(k);
    const key = this.getAttribute("key");
    this.$<HTMLAnchorElement>("open").href = to(`customer/${key}`);
    this.$("words").textContent = a("name");
    this.$("whose").textContent = [a("contact"), [a("city"), a("country")].filter(Boolean).join(", ")]
      .filter(Boolean)
      .join(" · ");
    this.$("state").textContent = key;
  }
}
define("a-customer", ACustomer);
