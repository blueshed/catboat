import { define, template, Thing } from "catboat/thing";
const display = template(`<h2 part="words"></h2><span part="people"></span>`);
/** The open room's head: its name, and how many are in it. */
define(
  "the-room",
  class extends Thing {
    static observedAttributes = ["name", "people"];
    constructor() {
      super(display);
    }
    render() {
      this.$("words").textContent = this.getAttribute("name");
      this.$("people").textContent = `${this.getAttribute("people")} in`;
    }
  },
);
