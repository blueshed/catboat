import { define, template, Thing, typed } from "lightsail/thing";

const display = template(
  `<h2 part="title"></h2><p part="whose"></p><slot></slot>` +
    `<input part="add" placeholder="Add a product" aria-label="Add a product" />`,
);

/** A category, holding its products; the VP and a manager add one to it by its name. */
export class ACategory extends Thing {
  static observedAttributes = ["name", "description", "mine"];

  constructor() {
    super(display);
    typed(this.$<HTMLInputElement>("add"), (name) =>
      this.doc.write("a-product", null, { name, category: this.number("key") }),
    );
  }
  render() {
    this.$("title").textContent = this.getAttribute("name");
    this.$("whose").textContent = this.getAttribute("description");
    this.$("add").hidden = !this.yes("mine");
  }
}
define("a-category", ACategory);
