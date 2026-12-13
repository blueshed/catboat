import { define, template, Thing } from "catboat/thing";
const display = template(
  `<input part="name" type="search" placeholder="Words to find" aria-label="Words to find" /><span part="notes"></span>`,
);
/** What I ask: words, written where they stand (Return asks), and how many notes there are in all. */
define(
  "the-search",
  class extends Thing {
    static observedAttributes = ["words", "notes"];
    constructor() {
      super(display);
      this.edits(this.$("name"), "words", (words) => words);
    }
    render() {
      this.fillIn(this.$("name"), this.getAttribute("words") ?? "");
      const n = this.number("notes") ?? 0;
      this.$("notes").textContent = `of ${n} ${n === 1 ? "note" : "notes"}`;
    }
  },
);
