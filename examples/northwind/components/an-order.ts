import { define, template, Thing } from "lightsail/thing";

import { money, to } from "./fields.ts";

const display = template(
  `<a part="open"><span part="words"></span><small part="whose"><span part="who"></span><span part="when"></span></small>` +
    `<span part="figure"></span><small part="state"></small></a>`,
);

/** An order among others: who it's for, who took it and when, what it comes to, and whether it has shipped. */
export class AnOrder extends Thing {
  static observedAttributes = ["key", "company", "by", "ordered", "shipped", "total"];

  constructor() {
    super(display);
  }
  attributeChangedCallback() {
    const shipped = this.getAttribute("shipped");
    this.$<HTMLAnchorElement>("open").href = to(`order/${this.getAttribute("key")}`);
    this.$("words").textContent = this.getAttribute("company");
    this.$("who").textContent = `#${this.getAttribute("key")} · ${this.getAttribute("by")} · `;
    // a date is one word: it doesn't break at its hyphens
    this.$("when").textContent = this.getAttribute("ordered");
    this.$("figure").textContent = money(this.getAttribute("total"));
    this.$("state").textContent = shipped ? `shipped ${shipped}` : "not shipped";
  }
}
define("an-order", AnOrder);
