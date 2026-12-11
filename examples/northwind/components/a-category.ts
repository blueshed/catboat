import { define, template, Thing } from "lightsail/thing";

const display = template(
  `<h2 part="title"></h2><p part="whose"></p><slot></slot>` +
    `<input part="add" placeholder="Add a product" aria-label="Add a product" />`,
);

/** A category, holding its products; the VP and a manager add one to it by its name. */
export class ACategory extends Thing {
  static observedAttributes = ["name", "description", "mine"];

  constructor() {
    super(display);
    const add = this.$<HTMLInputElement>("add");
    add.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing || !add.value.trim()) return;
      void this.doc.write("a-product", null, { name: add.value.trim(), category: Number(this.getAttribute("key")) });
      add.value = "";
    });
  }
  attributeChangedCallback() {
    this.$("title").textContent = this.getAttribute("name");
    this.$("whose").textContent = this.getAttribute("description");
    this.$("add").hidden = this.getAttribute("mine") !== "1";
  }
}
define("a-category", ACategory);
