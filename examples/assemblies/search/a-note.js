import { define, drop, template, Thing } from "catboat/thing";
const display = template(`<span part="words"></span>${drop("Take the note away")}`);
/** A note found: its words; mine to take away. */
define(
  "a-note",
  class extends Thing {
    static observedAttributes = ["text", "mine"];
    constructor() {
      super(display);
    }
    render() {
      this.$("words").textContent = this.getAttribute("text");
    }
  },
);
