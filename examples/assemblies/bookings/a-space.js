import { define, template, Thing } from "catboat/thing";
const display = template(`<a part="open row"><span part="words"></span><span part="bookings aside"></span></a>`);
/** A space in the column: its name, and how many bookings it has. */
define(
  "a-space",
  class extends Thing {
    constructor() {
      super(display);
    }
    render() {
      this.$("open").href = `#/space/${this.getAttribute("key")}`;
      this.$("words").textContent = this.field("name");
      this.$("bookings").textContent = String(this.number("bookings") ?? 0);
    }
  },
);
