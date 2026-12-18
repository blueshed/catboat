import { define, template, Thing } from "catboat/thing";
const display = template(`<span part="at"></span><span part="words"></span>`);
/** A line of the tale: when, and what was said or done; a whisper is said only to me. */
define(
  "a-line",
  class extends Thing {
    constructor() {
      super(display);
    }
    render() {
      this.$("at").textContent = this.field("at");
      this.$("words").textContent = this.field("text");
    }
  },
);
