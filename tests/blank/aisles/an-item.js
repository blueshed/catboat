import { define, drop, file, template, Thing } from "catboat/thing";

const display = template(
  `<button part="toggle" role="checkbox"><i part="tick"></i><span part="words"></span></button>` +
    `<input part="name aisle" placeholder="Aisle" aria-label="Its aisle" />${file()}${drop("Remove", "Remove?")}`,
);

/** An item: ticked by its words, and put in an aisle by the name written beside them. */
class AnItem extends Thing {
  constructor() {
    super(display);
    this.$("toggle").addEventListener("click", () => this.write({ done: this.yes("done") ? 0 : 1 }));
    this.setName(this.$("aisle"), "aisle", true);
  }
  render() {
    this.$("words").textContent = this.field("text") ?? "";
    this.$("toggle").ariaChecked = String(this.yes("done"));
    this.nameOf(this.$("aisle"), true, "aisle");
  }
}
define("an-item", AnItem);
