import { define, template, Thing } from "catboat/thing";
const display = template(`<span part="unread aside"></span>`);
/** The inbox's head: how many letters are unread. */
define(
  "the-inbox",
  class extends Thing {
    constructor() {
      super(display);
    }
    render() {
      const n = this.number("unread") ?? 0;
      this.$("unread").textContent = n ? `${n} unread` : "Nothing unread";
    }
  },
);
