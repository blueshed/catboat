import { define, drop, template, Thing } from "lightsail/thing";

const display = template(
  `<button part="toggle" role="checkbox"><i part="tick"></i><span part="words"></span></button>${drop("Remove")}`,
);

/** An item: a checkbox that ticks it or unticks it, and × to take it away. */
export class AnItem extends Thing {
  static observedAttributes = ["text", "done"];

  constructor() {
    super(display);
    this.$("toggle").addEventListener("click", () => this.write({ done: this.done ? 0 : 1 }));
  }
  get done() {
    return this.getAttribute("done") === "1";
  }
  attributeChangedCallback() {
    this.$("words").textContent = this.getAttribute("text");
    this.$("toggle").ariaChecked = String(this.done);
  }
}
define("an-item", AnItem);
