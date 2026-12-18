import { define, template, Thing } from "catboat/thing";
const display = template(`<input part="name" aria-label="Aisle" /><slot></slot>`);
/** An aisle: its name, written where it stands, and the items it holds. */
define(
  "an-aisle",
  class extends Thing {
    constructor() {
      super(display);
      this.setName(this.$("name"));
    }
    render() {
      this.nameOf(this.$("name"), true);
    }
  },
);
