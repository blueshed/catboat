import { define, drop, file, template, Thing } from "catboat/thing";

const display = template(
  `<button part="toggle" role="checkbox"><i part="tick"></i><span part="words"></span></button>` +
    `${file()}${drop("Remove", "Remove?")}`,
);

/** An item: a tap on its words ticks it or unticks it. It may hold a file, and × takes it away, tapped twice. */
export class AnItem extends Thing {
  constructor() {
    super(display);
    this.$("toggle").addEventListener("click", () => {
      void this.write({ done: this.yes("done") ? 0 : 1 });
    });
  }
  render() {
    this.$("words").textContent = this.field("text") ?? "";
    this.$("toggle").ariaChecked = String(this.yes("done"));
  }
}
define("an-item", AnItem);
