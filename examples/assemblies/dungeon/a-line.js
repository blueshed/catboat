import { define, template, Thing } from "catboat/thing";
const display = template(`<span part="at"></span><span part="words"></span>`);
/** A line of the tale: when, and what was said or done; a whisper is said only to me. */
define(
  "a-line",
  class extends Thing {
    static observedAttributes = ["at", "text"];
    constructor() {
      super(display);
    }
    render() {
      this.$("at").textContent = this.getAttribute("at");
      this.$("words").textContent = this.getAttribute("text");
    }
  },
);
