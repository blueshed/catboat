import { define, template } from "lightsail/thing";

import { field, Fields, link } from "./fields.ts";

const display = template(
  `<h1 part="title"></h1><p part="links"><span part="category"></span> · supplied by <a part="supplier"></a></p>` +
    `<div part="fields">${field("price", "Price, $", "money")}${field("stock", "In stock", "int")}` +
    `<label part="field" data-choose><span part="label">Supplier</span><select part="choice"></select></label>` +
    `<label part="field"><span part="label">Discontinued</span><input part="check" type="checkbox" data-gone /></label></div>` +
    `<p part="whose"></p>`,
);

/** A product: its price and stock, its supplier, chosen from those its doc says (todo 69), and whether it's
 * discontinued, set by the VP and a manager. */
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
    "suppliers",
  ];
  readonly #choose = this.root.querySelector<HTMLLabelElement>("[data-choose]")!;
  readonly #supplier = this.#choose.querySelector("select")!;
  /** The suppliers it was last drawn with, as the doc said them. */
  #suppliers: string | null | undefined;

  constructor() {
    super(display);
    const gone = this.root.querySelector<HTMLInputElement>("[data-gone]")!;
    gone.addEventListener("change", () => this.write({ discontinued: gone.checked ? 1 : 0 }));
    this.#supplier.addEventListener("change", () => this.write({ supplier: Number(this.#supplier.value) || null }));
  }
  render() {
    const a = (k: string) => this.getAttribute(k);
    const mine = this.yes("mine");
    this.$("title").textContent = a("name");
    this.$("category").textContent = a("category");
    const supplier = this.$<HTMLAnchorElement>("supplier");
    supplier.textContent = a("company") ?? "nobody yet";
    link(supplier, a("supplier") && `supplier/${a("supplier")}`);
    this.$("whose").textContent =
      `${a("per_unit") ?? ""} · ${a("on_order") ?? 0} on order, reordered at ${a("reorder") ?? 0}`;
    const gone = this.root.querySelector<HTMLInputElement>("[data-gone]")!;
    gone.checked = this.yes("discontinued");
    gone.disabled = !mine;
    // who may set it chooses from those the doc says; nobody yet is a choice too. Made again only when they
    // change, and the one chosen shown unless someone is choosing (review 023)
    if (a("suppliers") !== this.#suppliers) {
      this.#suppliers = a("suppliers");
      const suppliers: [number, string][] = JSON.parse(this.#suppliers ?? "null") ?? [];
      this.#choose.hidden = !suppliers.length;
      const option = (words: string, value: string) =>
        Object.assign(document.createElement("option"), { textContent: words, value });
      this.#supplier.replaceChildren(
        option("Nobody yet", ""),
        ...suppliers.map(([id, name]) => option(name, String(id))),
      );
    }
    this.fillIn(this.#supplier, a("supplier") ?? "");
    this.fill(mine);
  }
}
define("the-product", TheProduct);
