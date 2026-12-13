import { define, template, Thing } from "catboat/thing";
const display = template(`<h2 part="words"></h2><span part="votes"></span>`);
/** The open poll's head: its question, and how many have voted. */
define(
  "the-poll",
  class extends Thing {
    static observedAttributes = ["question", "votes", "voted"];
    constructor() {
      super(display);
    }
    render() {
      const n = this.number("votes") ?? 0;
      this.$("words").textContent = this.getAttribute("question");
      this.$("votes").textContent =
        `${n} ${n === 1 ? "vote" : "votes"}${this.yes("voted") ? ", yours among them" : ""}`;
    }
  },
);
