import { define, template, Thing } from "catboat/thing";
const display = template(`<h2 part="words head"></h2>`);
/** The open space's head: its name. */
define(
  "the-space",
  class extends Thing {
    constructor() {
      super(display);
    }
    render() {
      this.$("words").textContent = this.field("name");
    }
  },
);
