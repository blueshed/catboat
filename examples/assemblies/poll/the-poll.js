import { define, template, Thing } from "catboat/thing";
const display = template(`<h2 part="words head"></h2><span part="votes aside"></span>`);
/** The open poll's head: its question, and how many have voted. */
define(
  "the-poll",
  class extends Thing {
    constructor() {
      super(display);
    }
    render() {
      const n = this.number("votes") ?? 0;
      this.$("words").textContent = this.field("question");
      this.$("votes").textContent =
        `${n} ${n === 1 ? "vote" : "votes"}${this.field("choice") ? ", yours among them" : ""}`;
    }
  },
);
