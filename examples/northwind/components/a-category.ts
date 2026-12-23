import { define, template, Thing } from "catboat/thing";

const display = template(`<h2 part="title"></h2><p part="whose"></p><slot></slot>`);

/** A category, holding its products. */
export class ACategory extends Thing {
  constructor() {
    super(display);
  }
  render() {
    this.$("title").textContent = this.field("name");
    this.$("whose").textContent = this.field("description");
  }
}
define("a-category", ACategory);
