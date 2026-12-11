import { define, template } from "lightsail/thing";

import { field, Fields, link } from "./fields.ts";

const display = template(
  `<h1 part="title"></h1><p part="links"><span part="category"></span> · supplied by <a part="supplier"></a></p>` +
    `<div part="fields">${field("price", "Price, $", "money")}${field("stock", "In stock", "int")}` +
    `<label part="field"><span part="label">Discontinued</span><input part="check" type="checkbox" data-gone /></label></div>` +
    `<p part="whose"></p>`,
);

/** A product: its price and stock, and whether it's discontinued, set by the VP and a manager. */
export class TheProduct extends Fields {
  static observedAttributes = [
    "name",
    "category",
    "supplier",
    "company",
    "per_unit",
    "price",
    "stock",
    "on_order",
    "reorder",
    "discontinued",
    "mine",
  ];

  constructor() {
    super(display);
    const gone = this.root.querySelector<HTMLInputElement>("[data-gone]")!;
    gone.addEventListener("change", () => this.write({ discontinued: gone.checked ? 1 : 0 }));
  }
  attributeChangedCallback() {
    const a = (k: string) => this.getAttribute(k);
    const mine = a("mine") === "1";
    this.$("title").textContent = a("name");
    this.$("category").textContent = a("category");
    const supplier = this.$<HTMLAnchorElement>("supplier");
    supplier.textContent = a("company") ?? "nobody yet";
    link(supplier, a("supplier") && `supplier/${a("supplier")}`);
    this.$("whose").textContent =
      `${a("per_unit") ?? ""} · ${a("on_order") ?? 0} on order, reordered at ${a("reorder") ?? 0}`;
    const gone = this.root.querySelector<HTMLInputElement>("[data-gone]")!;
    gone.checked = a("discontinued") === "1";
    gone.disabled = !mine;
    this.fill(mine);
  }
}
define("the-product", TheProduct);
