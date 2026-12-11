import { define, template, Thing } from "lightsail/thing";

import { to } from "./fields.ts";

const display = template(`<a part="open"><span part="words"></span><small part="whose"></small></a>`);

/** Someone who reports to the employee whose document it is. */
export class AReport extends Thing {
  static observedAttributes = ["key", "name", "title"];

  constructor() {
    super(display);
  }
  attributeChangedCallback() {
    this.$<HTMLAnchorElement>("open").href = to(`employee/${this.getAttribute("key")}`);
    this.$("words").textContent = this.getAttribute("name");
    this.$("whose").textContent = this.getAttribute("title");
  }
}
define("a-report", AReport);
