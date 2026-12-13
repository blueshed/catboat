import { asks, define, drop, template, Thing } from "catboat/thing";
const display = template(
  `<a part="open row"><span part="words"></span><span part="votes"></span></a>${drop("Take the poll away")}${asks("Take this poll away, and its votes?", "Take away")}`,
);
/** A poll in the column: its question and how many have voted; whoever asked it may take it away. */
define(
  "a-poll",
  class extends Thing {
    static observedAttributes = ["key", "question", "votes"];
    constructor() {
      super(display);
    }
    render() {
      this.$("open").href = `#/poll/${this.getAttribute("key")}`;
      this.$("words").textContent = this.getAttribute("question");
      this.$("votes").textContent = String(this.number("votes") ?? 0);
    }
  },
);
