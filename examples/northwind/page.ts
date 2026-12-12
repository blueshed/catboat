// Northwind's page for its staff: a list, and the thing opened from it beside it, each a doc of its own and
// each live, opened by the route. Beside them, the way to each list, and who's in. What a route needs besides its
// docs is opened with them: an order's lines are chosen from the products.
import "lightsail/the-members";
import type { LightsailDoc } from "lightsail/doc";
import { mark } from "lightsail/route";
import { say } from "lightsail/said";

import { $, route } from "./route.ts";

const here = $<LightsailDoc>("here");
const list = $<LightsailDoc>("list");
const catalogue = $<LightsailDoc>("catalogue");
const members = document.querySelector<LightsailDoc>("the-members > lightsail-doc")!;

// the products are open while an order is: its lines are chosen from them, by name
const beside = {
  order: { list: "orders", row: "an-order" },
  customer: { list: "customers", row: "a-customer" },
  product: { list: "products", row: "a-product" },
  supplier: { list: "suppliers", row: "a-supplier" },
};
route({ here, list }, "orders", beside, (doc) => {
  if (doc.startsWith("order/")) catalogue.setAttribute("doc", "products");
  else catalogue.removeAttribute("doc");
});
const choices = () =>
  $("choices").replaceChildren(
    ...[...catalogue.querySelectorAll(`a-product:not([discontinued="1"])`)].map((p) =>
      Object.assign(document.createElement("option"), { value: p.getAttribute("name") }),
    ),
  );
new MutationObserver(choices).observe(catalogue, { childList: true, subtree: true, attributes: true });

// Me: the employee I am, as who's in says
const me = () => {
  const mine = members.querySelector(`a-member[me="1"]`);
  $<HTMLAnchorElement>("me").href = `#/employee/${mine?.getAttribute("employee") ?? ""}`;
  mark();
};
new MutationObserver(me).observe(members, { childList: true, subtree: true, attributes: true });
me();

/** A form's fields by name, read and emptied once it is sent; nothing is sent while one it needs is empty. */
function form(id: string, send: (v: Record<string, string>) => void) {
  const f = $<HTMLFormElement>(id);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const fields = [...f.querySelectorAll("input")];
    const v = Object.fromEntries(fields.map((i) => [i.name, i.value.trim()]));
    if (fields.some((i) => i.required && !v[i.name])) return;
    say("");
    send(v);
    f.reset();
  });
}
form("take-order", (v) => void list.write("an-order", null, { customer: v.customer }));
form(
  "add-customer",
  (v) => void list.write("a-customer", null, { code: v.code, name: v.name, country: v.country || null }),
);
form("add-supplier", (v) => void list.write("a-supplier", null, { name: v.name, country: v.country || null }));
form("add-line", (v) => {
  const product = [...catalogue.querySelectorAll("a-product")].find((p) => p.getAttribute("name") === v.product);
  if (!product) return say(`${v.product} isn't one of our products`);
  void here.write("an-order-line", null, { product: Number(product.getAttribute("key")), qty: Number(v.qty || 1) });
});

// an employee is invited from their own page, by whoever is above them
here.addEventListener("invite", (e) => void members.write("a-member", null, { name: (e as CustomEvent).detail }));
