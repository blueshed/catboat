import { define, template, Thing } from "catboat/thing";
const display = template(
  `<button part="toggle"><span part="text"></span><span part="bar"></span></button><span part="votes"></span>`,
);
/** A choice: its words, a bar as long as its share of the votes, and how many; a tap makes it my vote, or none. */
define(
  "a-choice",
  class extends Thing {
    static observedAttributes = ["text", "votes", "of", "mine"];
    constructor() {
      super(display);
      this.$("toggle").addEventListener("click", () => this.write({ mine: this.yes("mine") ? 0 : 1 }));
    }
    render() {
      // of how many votes in all: its own field, so a vote for another choice draws this one's bar again
      const all = this.number("of") ?? 0;
      const n = this.number("votes") ?? 0;
      this.$("text").textContent = this.getAttribute("text");
      this.$("bar").style.inlineSize = `${all ? (100 * n) / all : 0}%`;
      this.$("votes").textContent = String(n);
      this.$("toggle").setAttribute("aria-pressed", String(this.yes("mine")));
    }
  },
);
