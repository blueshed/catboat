import { define, drop, icon, PERSON, template, Thing } from "catboat/thing";

const display = template(`${icon(PERSON, "person")}<span part="words"></span>${drop("Stop sharing")}`);

/** Someone a list is shared with: × stops sharing, for its maker. */
export class AShare extends Thing {
  constructor() {
    super(display);
  }
  render() {
    this.$("words").textContent = this.field("name");
  }
}
define("a-share", AShare);
