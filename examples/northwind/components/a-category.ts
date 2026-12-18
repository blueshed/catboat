import { define, sent, template, Thing } from "catboat/thing";

const display = template(
  `<h2 part="title"></h2><p part="whose"></p><slot></slot>` +
    `<form part="add-form"><input part="add" name="name" placeholder="Add a product" aria-label="Add a product" required /></form>`,
);

/** A category, holding its products; the VP and a manager add one to it by its name. */
export class ACategory extends Thing {
  constructor() {
    super(display);
    const form = this.$<HTMLFormElement>("add-form");
    const input = this.$<HTMLInputElement>("add");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = String(new FormData(form).get("name") ?? "").trim();
      if (name) void sent(this.doc.add("a-product", { name, category: Number(this.getAttribute("key")) }), input);
    });
  }
  render() {
    this.$("title").textContent = this.field("name");
    this.$("whose").textContent = this.field("description");
    this.$("add-form").hidden = !this.yes("mine");
  }
}
define("a-category", ACategory);
