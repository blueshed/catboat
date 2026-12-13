import { define, drop, template, Thing } from "catboat/thing";
const display = template(`<span part="words"></span><span part="when"></span>${drop("Done: take it away")}`);
const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
/** A reminder: what, and when, on the reader's clock; marked once it is due; taken away once done. */
define(
  "a-reminder",
  class extends Thing {
    static observedAttributes = ["text", "due", "now"];
    constructor() {
      super(display);
    }
    render() {
      this.$("words").textContent = this.getAttribute("text");
      this.$("when").textContent = when.format(new Date(this.getAttribute("due")));
    }
  },
);
