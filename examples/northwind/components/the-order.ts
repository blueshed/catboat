import { asks, define, template } from "catboat/thing";

import { choices } from "../../choices.ts";
import { day, field, Fields, link, money, stands } from "./fields.ts";

const display = template(
  `<header part="head"><h1 part="title"></h1><span part="state"></span></header>` +
    `<p part="links"><a part="customer"></a><span part="to"></span>` +
    `<span>Taken by <a part="by"></a> on <span part="ordered"></span></span></p>` +
    `<div part="fields">${field("required", "Wanted by", "date")}` +
    `<label part="field"><span part="label">Ships by</span><select part="control writes chooses choice" aria-label="Ships by"></select></label>` +
    `${field("freight", "Freight, $", "money")}</div>` +
    `<footer part="foot"><dl part="sums"><dt>Products</dt><dd part="figure"></dd>` +
    `<dt>Freight</dt><dd part="carriage"></dd><dt part="due">To pay</dt><dd part="due pays"></dd></dl>` +
    `<button part="control primary ship">Ship it</button></footer>${asks("Ship {name}? It can't be changed after.", "Ship it")}`,
);

/** The order itself: who it's for, who took it, how it stands, how and when it ships, and what it comes to. Ours to change
 * until it ships; to its customer, only read. */
export class TheOrder extends Fields {
  constructor() {
    super(display);
    this.root.querySelector("select")!.addEventListener("change", (e) => {
      void this.write({ ship_via: Number((e.target as HTMLSelectElement).value) || null });
    });
    this.ask(this.$("ship"), { shipped: 1 }, () => `order ${this.getAttribute("key")}`);
  }
  render() {
    const a = (k: string) => this.field(k);
    const us = this.yes("us");
    const open = this.yes("open");
    this.$("title").textContent = `Order ${this.getAttribute("key")}`;
    const customer = this.$<HTMLAnchorElement>("customer");
    customer.textContent = a("company");
    link(customer, us ? `customer/${a("customer")}` : "customer");
    const by = this.$<HTMLAnchorElement>("by");
    by.textContent = a("by");
    link(by, us ? `employee/${a("employee")}` : null);
    this.$("ordered").textContent = day(a("ordered"));
    this.$("to").textContent =
      `To ${[a("ship_name") !== a("company") && a("ship_name"), a("ship_city"), a("ship_country")].filter(Boolean).join(", ")}`;
    const [how, words] = stands(a("shipped"), a("required"));
    const state = this.$("state");
    state.textContent = words;
    state.setAttribute("part", `state ${how}`);
    this.$("figure").textContent = money(a("total"));
    this.$("carriage").textContent = money(a("freight"));
    this.$("pays").textContent = money(String((this.number("total") ?? 0) + (this.number("freight") ?? 0)));
    this.$("ship").hidden = !open;
    // who ships it: a choice while it's ours to change, else the shipper's name
    const select = this.root.querySelector("select")!;
    const shippers = JSON.parse(a("shippers") ?? "[]") as { id: number; name: string }[];
    const those = shippers.length ? shippers : [{ id: Number(a("ship_via")), name: a("shipper") ?? "" }];
    choices(select, [["", "—"], ...those.map((s): [number, string] => [s.id, s.name])]);
    this.fillIn(select, a("ship_via") ?? "");
    select.disabled = !open;
    this.fill(open);
  }
}
define("the-order", TheOrder);
