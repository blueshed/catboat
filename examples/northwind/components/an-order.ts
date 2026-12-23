import { define, template, Thing } from "catboat/thing";

import { day, money, stands, to } from "./fields.ts";

const display = template(
  `<a part="open"><span part="words"></span>` +
    `<span part="whose"><span part="number"></span><span part="who"></span><span part="when"></span></span>` +
    `<span part="figure"></span><span part="state"></span></a>`,
);

/** An order among others: who it's for, who took it and when, what it comes to, and how it stands. */
export class AnOrder extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const [how, words] = stands(this.field("shipped"), this.field("required"));
    this.$<HTMLAnchorElement>("open").href = to(`order/${this.getAttribute("key")}`);
    this.$("words").textContent = this.field("company");
    this.$("number").textContent = `#${this.getAttribute("key")}`;
    this.$("who").textContent = this.field("by");
    this.$("when").textContent = day(this.field("ordered"));
    this.$("figure").textContent = money(this.field("total"));
    const state = this.$("state");
    state.textContent = words;
    state.setAttribute("part", `state ${how}`);
  }
}
define("an-order", AnOrder);
