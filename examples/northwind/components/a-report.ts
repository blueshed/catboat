import { define, template, Thing } from "catboat/thing";

import { to } from "./fields.ts";

const display = template(`<a part="open"><span part="words"></span><span part="whose"></span></a>`);

/** Someone who reports to the employee whose doc it is. */
export class AReport extends Thing {
  constructor() {
    super(display);
  }
  render() {
    this.$<HTMLAnchorElement>("open").href = to(`employee/${this.getAttribute("key")}`);
    this.$("words").textContent = this.field("name");
    this.$("whose").textContent = this.field("title");
  }
}
define("a-report", AReport);
