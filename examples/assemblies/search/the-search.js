import { define, template, Thing } from "catboat/thing";
const display = template(
  `<input part="name" type="search" placeholder="Words to find" aria-label="Words to find" /><span part="notes aside"></span>`,
);
/** What I ask: words, written where they stand (Return asks), and how many notes there are in all. */
define(
  "the-search",
  class extends Thing {
    constructor() {
      super(display);
      this.edits({ field: this.$("name"), name: "words", read: (words) => words });
    }
    render() {
      this.fillIn(this.$("name"), this.field("words") ?? "");
      const n = this.number("notes") ?? 0;
      this.$("notes").textContent = `${n} ${n === 1 ? "note" : "notes"} in all`;
    }
  },
);
