import { define, template, Thing } from "catboat/thing";
const display = template(`<h2 part="words head"></h2><span part="people aside"></span>`);
/** The open room's head: its name, and how many are in it. */
define(
  "the-room",
  class extends Thing {
    constructor() {
      super(display);
    }
    render() {
      this.$("words").textContent = this.field("name");
      this.$("people").textContent = `${this.field("people")} in`;
    }
  },
);
