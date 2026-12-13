import { define, drop, template, Thing } from "catboat/thing";
const display = template(
  `<button part="toggle"><span part="from"></span><span part="text"></span></button>${drop("Take it away")}`,
);
/** A letter: who from, and what; a tap marks it read, or unread again. */
define(
  "a-letter",
  class extends Thing {
    static observedAttributes = ["from", "text", "at", "read"];
    constructor() {
      super(display);
      this.$("toggle").addEventListener("click", () => this.write({ read: this.yes("read") ? 0 : 1 }));
    }
    render() {
      this.$("from").textContent = this.getAttribute("from");
      this.$("text").textContent = this.getAttribute("text");
      this.$("toggle").title = this.yes("read") ? "Mark unread" : "Mark read";
      this.title = this.getAttribute("at") ?? "";
    }
  },
);
