import { define, template, Thing } from "catboat/thing";
const display = template(`<span part="by"></span><span part="words"></span>`);
/** A message: who said it, and what; mine to the right. */
define(
  "a-message",
  class extends Thing {
    constructor() {
      super(display);
    }
    render() {
      this.$("by").textContent = this.field("by");
      this.$("words").textContent = this.field("text");
      this.title = this.field("at") ?? "";
    }
  },
);
