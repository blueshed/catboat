import { define, template } from "catboat/thing";

import { choices } from "../../choices.ts";
import { field, Fields, link, stocked } from "./fields.ts";

const display = template(
  `<header part="head"><h1 part="title"></h1><span part="state"></span></header><p part="links"><span part="category"></span> · supplied by <a part="supplier"></a></p>` +
    `<div part="fields">${field("price", "Price, $", "money")}${field("stock", "In stock", "int")}` +
    `<label part="field" data-choose><span part="label">Supplier</span><select part="control writes chooses choice"></select></label>` +
    `<label part="field tick"><input part="check" type="checkbox" data-gone />No longer sold</label></div>` +
    `<p part="whose"></p>`,
);

/** A product: its price and stock, its supplier, chosen from those its doc says, and whether it's
 * discontinued, set by the VP and a manager. */
export class TheProduct extends Fields {
  readonly #choose = this.root.querySelector<HTMLLabelElement>("[data-choose]")!;
  readonly #supplier = this.#choose.querySelector("select")!;

  constructor() {
    super(display);
    const gone = this.root.querySelector<HTMLInputElement>("[data-gone]")!;
    gone.addEventListener("change", () => {
      void this.write({ discontinued: gone.checked ? 1 : 0 });
    });
    this.#supplier.addEventListener("change", () => {
      void this.write({ supplier: Number(this.#supplier.value) || null });
    });
  }
  render() {
    const a = (k: string) => this.field(k);
    const mine = this.yes("mine");
    this.$("title").textContent = a("name");
    const [how, words] = stocked(this.number("stock") ?? 0, this.number("reorder") ?? 0, this.yes("discontinued"));
    const state = this.$("state");
    state.textContent = words;
    state.setAttribute("part", `state ${how}`);
    this.$("category").textContent = a("category");
    const supplier = this.$<HTMLAnchorElement>("supplier");
    supplier.textContent = a("company") ?? "nobody yet";
    link(supplier, a("supplier") && `supplier/${a("supplier")}`);
    this.$("whose").textContent =
      `${a("per_unit") ?? ""} · ${a("on_order") ?? 0} on order, reordered at ${a("reorder") ?? 0}`;
    const gone = this.root.querySelector<HTMLInputElement>("[data-gone]")!;
    gone.checked = this.yes("discontinued");
    gone.disabled = !mine;
    // who may set it chooses from those the doc says; nobody yet is a choice too
    const suppliers = JSON.parse(a("suppliers") ?? "[]") as [number, string][];
    this.#choose.hidden = !suppliers.length;
    choices(this.#supplier, [["", "Nobody yet"], ...suppliers]);
    this.fillIn(this.#supplier, a("supplier") ?? "");
    this.fill(mine);
  }
}
define("the-product", TheProduct);
