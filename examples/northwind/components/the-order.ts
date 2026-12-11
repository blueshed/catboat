import { asks, define, template } from "lightsail/thing";

import { field, Fields, link, money } from "./fields.ts";

const display = template(
  `<h1 part="title"></h1>` +
    `<p part="links"><a part="customer"></a> · taken by <a part="by"></a> on <span part="ordered"></span></p>` +
    `<div part="fields">${field("required", "Wanted by", "date")}` +
    `<label part="field"><span part="label">Ships by</span><select part="choice" aria-label="Ships by"></select></label>` +
    `${field("freight", "Freight, $", "money")}</div>` +
    `<p part="to"></p>` +
    `<p part="foot"><span part="state"></span><span part="figure"></span>` +
    `<button part="ship">Ship it</button></p>${asks("Ship {name}? It can't be changed after.", "Ship it")}`,
);

/** The order itself: who it's for, who took it, how and when it ships, and what it comes to. Ours to change
 * until it ships; to its customer, only read. */
export class TheOrder extends Fields {
  static observedAttributes = [
    "key",
    "customer",
    "company",
    "employee",
    "by",
    "ordered",
    "required",
    "shipped",
    "ship_via",
    "shipper",
    "freight",
    "ship_name",
    "ship_city",
    "ship_country",
    "total",
    "us",
    "open",
    "shippers",
  ];

  constructor() {
    super(display);
    this.root.querySelector("select")!.addEventListener("change", (e) => {
      this.write({ ship_via: Number((e.target as HTMLSelectElement).value) || null });
    });
    this.ask(this.$("ship"), { shipped: 1 }, () => `order ${this.getAttribute("key")}`);
  }
  attributeChangedCallback() {
    const a = (k: string) => this.getAttribute(k);
    const us = a("us") === "1";
    const open = a("open") === "1";
    this.$("title").textContent = `Order ${a("key")}`;
    const customer = this.$<HTMLAnchorElement>("customer");
    customer.textContent = a("company");
    link(customer, us ? `customer/${a("customer")}` : "customer");
    const by = this.$<HTMLAnchorElement>("by");
    by.textContent = a("by");
    link(by, us ? `employee/${a("employee")}` : null);
    this.$("ordered").textContent = a("ordered");
    this.$("to").textContent = `To ${[a("ship_name"), a("ship_city"), a("ship_country")].filter(Boolean).join(", ")}`;
    this.$("state").textContent = a("shipped") ? `Shipped ${a("shipped")}` : "Not shipped";
    this.$("figure").textContent = money(a("total"));
    this.$("ship").hidden = !open;
    // who ships it: a choice while it's ours to change, else the shipper's name
    const select = this.root.querySelector("select")!;
    const shippers = JSON.parse(a("shippers") ?? "[]") as { id: number; name: string }[];
    const choices = shippers.length ? shippers : [{ id: Number(a("ship_via")), name: a("shipper") ?? "" }];
    select.replaceChildren(
      Object.assign(document.createElement("option"), { value: "", textContent: "—" }),
      ...choices.map((s) =>
        Object.assign(document.createElement("option"), { value: String(s.id), textContent: s.name }),
      ),
    );
    select.value = a("ship_via") ?? "";
    select.disabled = !open;
    this.fill(open);
  }
}
define("the-order", TheOrder);
