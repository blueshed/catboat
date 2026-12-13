import { define, template, Thing } from "catboat/thing";
const display = template(`<h2 part="words"></h2>`);
/** The inbox's head: how many letters are unread. */
define(
  "the-inbox",
  class extends Thing {
    static observedAttributes = ["unread"];
    constructor() {
      super(display);
    }
    render() {
      const n = this.number("unread") ?? 0;
      this.$("words").textContent = n ? `${n} unread` : "Nothing unread";
    }
  },
);
