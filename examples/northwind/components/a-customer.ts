import { define, template, Thing } from "lightsail/thing";

import { to } from "./fields.ts";

const display = template(
  `<a part="open"><span part="words"></span><small part="whose"></small><small part="state"></small></a>`,
);

/** A customer among the others: their name, who to ask for, where they are, and their code. */
export class ACustomer extends Thing {
  static observedAttributes = ["key", "name", "contact", "city", "country"];

  constructor() {
    super(display);
  }
  attributeChangedCallback() {
    const a = (k: string) => this.getAttribute(k);
    this.$<HTMLAnchorElement>("open").href = to(`customer/${a("key")}`);
    this.$("words").textContent = a("name");
    this.$("whose").textContent = [a("contact"), [a("city"), a("country")].filter(Boolean).join(", ")]
      .filter(Boolean)
      .join(" · ");
    this.$("state").textContent = a("key");
  }
}
define("a-customer", ACustomer);
