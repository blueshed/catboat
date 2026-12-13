import { define, template, Thing } from "catboat/thing";
const display = template(
  `<a part="open row"><span part="words"></span><span part="people"></span></a><button part="does join"></button>`,
);
/** A room in the column: its name and how many are in it, opened where I am in it; and join it, or leave. */
define(
  "a-room",
  class extends Thing {
    static observedAttributes = ["key", "name", "people", "in"];
    constructor() {
      super(display);
      this.$("join").addEventListener("click", () => this.write({ in: this.yes("in") ? 0 : 1 }));
    }
    render() {
      const open = this.$("open");
      if (this.yes("in")) open.href = `#/room/${this.getAttribute("key")}`;
      else open.removeAttribute("href");
      this.$("words").textContent = this.getAttribute("name");
      this.$("people").textContent = `${this.getAttribute("people")} in`;
      this.$("join").textContent = this.yes("in") ? "Leave" : "Join";
    }
  },
);
