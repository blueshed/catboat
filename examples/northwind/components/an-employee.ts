import { define, template, Thing } from "catboat/thing";

const display = template(
  `<button part="look" type="button" aria-pressed="false"><span part="words"></span><span part="whose"></span><span part="figure"></span></button>`,
);

/** One of us in the tree, beneath whom they report to, and how many orders they see. Pressed, the page is asked to show
 * what they see (`look`); the page says who is looked as (`chosen`). */
export class AnEmployee extends Thing {
  static observedAttributes = ["chosen"];

  constructor() {
    super(display);
    this.$("look").addEventListener("click", () => this.dispatchEvent(new Event("look", { bubbles: true })));
  }
  attributeChangedCallback() {
    this.$("look").setAttribute("aria-pressed", String(this.hasAttribute("chosen")));
  }
  render() {
    const look = this.$("look");
    look.style.setProperty("--deep", this.field("deep"));
    this.$("words").textContent = this.field("name");
    this.$("whose").textContent = this.field("title");
    this.$("figure").textContent = this.number("orders") === 1 ? "1 order" : `${this.field("orders")} orders`;
  }
}
define("an-employee", AnEmployee);
