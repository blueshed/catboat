import { define, template, Thing } from "catboat/thing";
const display = template(`<h3 part="name"></h3><slot></slot>`);
/** An aisle: its name, and the items it holds. */
define(
  "an-aisle",
  class extends Thing {
    constructor() {
      super(display);
    }
    render() {
      this.$("name").textContent = this.field("name");
    }
  },
);
