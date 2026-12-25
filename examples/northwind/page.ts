// Northwind's page for its staff: a list, and the thing opened from it beside it, each a doc of its own and
// each live, opened by the route. Over the list, whose orders are seen: mine, or, looked at as they do, those of anyone
// below me. The store says who sees which (`employees`); the page shows no more of a list than that, the words searched
// for, and how an order stands.
import "catboat/the-members";
import type { CatboatDoc } from "catboat/doc";
import { mark } from "catboat/route";
import { adds } from "catboat/thing";

import { choices } from "../choices.ts";
import "./components/an-order.ts";
import "./components/the-order.ts";
import "./components/an-order-line.ts";
import "./components/a-customer.ts";
import "./components/the-customer.ts";
import "./components/a-category.ts";
import "./components/a-product.ts";
import "./components/the-product.ts";
import "./components/a-supplier.ts";
import "./components/the-supplier.ts";
import "./components/an-employee.ts";
import "./components/the-employee.ts";
import "./components/a-report.ts";
import "./components/a-sum.ts";
import "./components/the-sales.ts";
import { stands, to } from "./components/fields.ts";
import type { TheSales } from "./components/the-sales.ts";
import { $, route } from "./route.ts";

const here = $<CatboatDoc>("here");
const list = $<CatboatDoc>("list");
const team = $<CatboatDoc>("team");
const products = $<CatboatDoc>("all-products");
const customers = $<CatboatDoc>("all-customers");
const members = document.querySelector<CatboatDoc>("the-members > catboat-doc")!;
const sales = document.querySelector<TheSales>("the-sales")!;
const q = $<HTMLInputElement>("q");
const first = (name = "") => name.split(" ")[0]!;

/** The employee looked as, by id, and how the orders shown stand; none: me, and all of them. */
let seen = "";
let standing = "";
const mine = () => team.querySelector<HTMLElement>(`an-employee[data-me="1"]`);
const whose = () => (seen && team.querySelector<HTMLElement>(`an-employee[key="${seen}"]`)) || mine();

/** Words as they are looked for: small, and without their accents. */
const plain = (words: string) => words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const LOOKED = ["name", "company", "by", "customer", "contact", "city", "country", "per_unit"];
const says = (row: HTMLElement) =>
  plain([row.getAttribute("key"), ...LOOKED.map((k) => row.dataset[k])].filter(Boolean).join(" "));

/** Show what of the open list is looked for, and say whose it is. */
function look() {
  const who = whose();
  const other = who !== mine();
  const sees = new Set((JSON.parse(who?.dataset.sees ?? "[]") as number[]).map(String));
  const words = plain(q.value.trim());
  const count = { waits: 0, late: 0, done: 0 };
  const show = (row: HTMLElement, shown: boolean) => row.hidden === shown && (row.hidden = !shown);
  let any = false;
  for (const row of document.querySelectorAll<HTMLElement>(
    "#list :is(an-order, a-sum, a-customer, a-product, a-supplier), #here > an-order",
  )) {
    let shown = !who || !row.dataset.employee || sees.has(row.dataset.employee);
    if (shown && row.parentElement !== here) {
      if (row.localName === "an-order") {
        const [how] = stands(row.dataset.shipped, row.dataset.required);
        count[how]++;
        shown = !standing || how === standing || (standing === "waits" && how === "late");
      }
      shown &&= says(row).includes(words);
      any ||= shown;
    }
    show(row, shown);
  }
  for (const c of list.querySelectorAll<HTMLElement>("a-category"))
    show(c, Boolean(c.querySelector("a-product:not([hidden])")));
  $("none").hidden = any || !list.childElementCount;

  // how many wait to ship, the late ones among them
  for (const button of $("stands").querySelectorAll<HTMLElement>("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.stands === standing));
    const n = button.dataset.stands === "late" ? count.late : count.waits + count.late;
    const said = button.querySelector("b");
    if (said) said.textContent = String(n);
    if (button.dataset.stands === "late") button.toggleAttribute("data-any", n > 0);
  }

  // whose they are, and the rule that says so
  const doc = list.getAttribute("doc") ?? "";
  const { name = "", orders = "0", own = "0" } = who?.dataset ?? {};
  $("title").textContent = doc.charAt(0).toUpperCase() + doc.slice(1);
  $("seen").textContent = `${doc === "sales" ? "Sales" : "Orders"} ${other ? `${first(name)} sees` : "you see"}`;
  const below = sees.size - 1;
  const people = below === 1 ? "the 1 person" : `the ${below} people`;
  $("rule").textContent = !who
    ? ""
    : below < 1
      ? `${other ? "Only their" : "Your"} own ${orders} orders.`
      : `${orders} orders: ${other ? "their" : "your"} own ${own}, and those of ${people} below ${other ? "them" : "you"}.`;
  $<HTMLButtonElement>("seen").disabled = team.childElementCount < 2;
  $("as").hidden = !other;
  $("as").firstElementChild!.textContent = `What ${first(name)} sees`;
  document.body.toggleAttribute("data-as", other);
  for (const e of team.querySelectorAll("an-employee")) e.toggleAttribute("chosen", e === who);

  if (doc === "sales") {
    const sums = [...list.querySelectorAll<HTMLElement>("a-sum")];
    sales.draw(
      sums.filter((s) => !s.hidden),
      sums,
    );
  }
}
/** Look as someone does: an order they don't see is closed. */
function lookAs(id: string) {
  seen = id;
  look();
  const order = here.querySelector<HTMLElement>("the-order");
  const sees = JSON.parse(whose()?.dataset.sees ?? "[]") as number[];
  if (order && !sees.includes(Number(order.dataset.employee))) location.hash = to("orders");
}
team.addEventListener("look", (e) => {
  $("us").hidePopover();
  lookAs((e.target as Element).getAttribute("key")!);
});
$("as")
  .querySelector("button")!
  .addEventListener("click", () => lookAs(""));
$("stands").addEventListener("click", (e) => {
  const button = (e.target as Element).closest<HTMLElement>("button");
  if (!button) return;
  standing = button.dataset.stands!;
  look();
});
q.addEventListener("input", look);
$("figures").addEventListener("click", () => {
  const figures = $("figures");
  figures.setAttribute("aria-expanded", String(figures.getAttribute("aria-expanded") !== "true"));
});

const beside = {
  order: { list: "orders", row: "an-order" },
  customer: { list: "customers", row: "a-customer" },
  product: { list: "products", row: "a-product" },
  supplier: { list: "suppliers", row: "a-supplier" },
};
/** What is new where the page is: a customer among the customers, and an order anywhere that says nothing else. */
const NEW: Record<string, string> = {
  customers: "customer",
  products: "product",
  product: "product",
  suppliers: "supplier",
  supplier: "supplier",
};
let was: string | null = null;
route({
  places: { here, list },
  home: "orders",
  beside,
  opened: (doc) => {
    // the products are open while an order is: its lines are chosen from them, by name
    if (doc.startsWith("order/")) products.setAttribute("doc", "products");
    else products.removeAttribute("doc");
    const adds = NEW[doc.split("/")[0]!] ?? "order";
    $("new").dataset.adds = adds;
    $("new").querySelector("span")!.textContent = `New ${adds}`;
    // another list is looked at whole
    if (list.getAttribute("doc") !== was) {
      was = list.getAttribute("doc");
      q.value = standing = "";
    }
    look();
  },
});
for (const doc of [list, here, team]) doc.addEventListener("changed", look);

/** The names to choose from in a form, each with whose it is where two have the same. */
const names = new Map<string, string>();
const options = (id: string, words: string[]) =>
  $(id).replaceChildren(...words.map((value) => Object.assign(document.createElement("option"), { value })));
products.addEventListener("changed", () =>
  options(
    "products",
    [...products.querySelectorAll(`a-product:not([data-discontinued="1"])`)].map((p) => p.getAttribute("data-name")!),
  ),
);
customers.addEventListener("changed", () => {
  names.clear();
  for (const c of customers.querySelectorAll("a-customer")) {
    const name = c.getAttribute("data-name")!;
    const key = c.getAttribute("key")!;
    names.set(names.has(name) ? `${name}, ${key}` : name, key);
  }
  options("customers", [...names.keys()]);
});

// Me: the employee I am, as who's in says
const me = () => members.querySelector(`a-member[data-me="1"]`)?.getAttribute("data-employee") ?? "";
const myPage = () => {
  $<HTMLAnchorElement>("me").href = `#/employee/${me()}`;
  mark();
};
members.addEventListener("changed", myPage);
myPage();

$("new").addEventListener("click", () => {
  const adds = $("new").dataset.adds!;
  const dialog = $<HTMLDialogElement>(`new-${adds}`);
  if (adds === "order") {
    customers.setAttribute("doc", "customers");
    // from a customer's own page, it is for them
    const them = here.querySelector("the-customer");
    if (them) dialog.querySelector("input")!.value = them.getAttribute("data-name")!;
  }
  if (adds === "product")
    choices(
      $("categories"),
      [...list.querySelectorAll<HTMLElement>("a-category")].map((c) => [c.getAttribute("key")!, c.dataset.name!]),
    );
  dialog.showModal();
});

/** The form that adds one, in its dialog. It is written in its list, opened first where another is, and what it made is
 * opened: the first of the list that is as `made` says. */
function opens(
  what: string,
  kind: string,
  fields: (says: Record<string, string>) => Record<string, unknown>,
  made: (fields: Record<string, unknown>) => string,
) {
  adds($(`add-${what}`), async (says) => {
    const doc = `${what}s`;
    if (list.getAttribute("doc") !== doc) {
      const opened = new Promise((go) => addEventListener("hashchange", go, { once: true }));
      location.hash = to(doc);
      await opened;
    }
    const written = fields(says);
    const no = await list.add(kind, written);
    const it = no ? null : list.querySelector(`${kind}${made(written)}`);
    if (it) location.hash = to(`${what}/${it.getAttribute("key")}`);
    return no;
  });
}
const named = (v: Record<string, unknown>) => `[data-name=${JSON.stringify(v.name)}]`;
// a customer is chosen by name, or by their code; my newest order is the first of mine
opens(
  "order",
  "an-order",
  ({ customer }) => ({ customer: names.get(customer!) ?? customer }),
  () => `[data-employee="${me()}"]`,
);
opens(
  "customer",
  "a-customer",
  ({ code, name, country }) => ({ code: code!.toUpperCase(), name, country: country || null }),
  ({ code }) => `[key=${JSON.stringify(code)}]`,
);
opens("product", "a-product", ({ name, category }) => ({ name, category: Number(category) }), named);
opens("supplier", "a-supplier", ({ name, country }) => ({ name, country: country || null }), named);
adds($("add-line"), ({ product, qty }) => here.add("an-order-line", { product, qty: Number(qty || 1) }));

// an employee is invited from their own page, by whoever is above them
here.addEventListener("invite", (e) => void members.add("a-member", { name: (e as CustomEvent).detail }));
