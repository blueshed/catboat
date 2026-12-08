import { define, drop, template, Thing } from "lightsail/thing";

const display = template(`<span part="words"></span>${drop("Stop sharing")}`);

/** Someone a list is shared with: × stops sharing, for its maker. */
export class AShare extends Thing {
  static observedAttributes = ["name"];

  constructor() {
    super(display);
  }
  attributeChangedCallback() {
    this.$("words").textContent = this.getAttribute("name");
  }
}
define("a-share", AShare);
