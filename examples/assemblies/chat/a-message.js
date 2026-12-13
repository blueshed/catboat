import { define, template, Thing } from "catboat/thing";
const display = template(`<span part="by"></span><span part="words"></span>`);
/** A message: who said it, and what; mine to the right. */
define(
  "a-message",
  class extends Thing {
    static observedAttributes = ["by", "text", "at"];
    constructor() {
      super(display);
    }
    render() {
      this.$("by").textContent = this.getAttribute("by");
      this.$("words").textContent = this.getAttribute("text");
      this.title = this.getAttribute("at") ?? "";
    }
  },
);
