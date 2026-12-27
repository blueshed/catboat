// `catboat/route`, in happy-dom, with no server: a route names docs, and the page's places are told them.
// A list, and a thing's own doc beside it, its row marked and the way back to it named; a page of one
// place; and the nav's link to where the page is, marked.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { enter, leave } from "../../../../dom.ts";

let route: typeof import("catboat/route").route;
let mark: typeof import("catboat/route").mark;

beforeAll(async () => {
  enter("http://localhost/");
  ({ mark, route } = await import("catboat/route"));
});
afterAll(leave);

const $ = (id: string) => document.getElementById(id)!;
const at = (hash: string) => {
  location.hash = hash;
  dispatchEvent(new HashChangeEvent("hashchange"));
};
/** The rows the page marks open: those its rule picks (happy-dom drops a rule with `::part()`, so the rule's
 * selector is asked of the page itself), drawn as the open row. */
const marked = () => {
  const rule = [...document.head.querySelectorAll("style")].at(-1)!.textContent;
  if (!rule) return [];
  const [rows, draw] = rule.split("::part(open)");
  expect(draw).toBe(" { background: var(--open-row); }");
  return [...document.querySelectorAll(rows!)].map((r) => r.getAttribute("key"));
};
const current = () => [...document.querySelectorAll("nav a[aria-current]")].map((a) => a.getAttribute("href"));

test("marked before any route is opened, the nav says only the link to where the address is", () => {
  document.body.innerHTML = `<nav><a href="#/orders" data-to="order">Orders</a><a href="#/sales">Sales</a><a href="/out">Out</a></nav>`;
  mark();
  expect(current()).toEqual([]);
  at("#/sales");
  mark();
  expect(current()).toEqual(["#/sales"]);
  at("");
});

test("a list, and a thing's own document beside it: its row marked, the way back named, the nav marked", () => {
  document.body.innerHTML = `<nav><a href="#/orders" data-to="order">Orders</a><a href="#/sales">Sales</a></nav>
    <a class="back"></a><section id="list"><an-order key="1107"></an-order><an-order key="11078"></an-order><a-thing key="11078"></a-thing></section><section id="here"></section>`;
  const opened: string[] = [];
  const beside = { order: { list: "orders", row: "an-order" }, thing: { list: "things", row: "a-thing" } };
  route({ places: { here: $("here"), list: $("list") }, home: "orders", beside, opened: (doc) => opened.push(doc) });
  // where the address names none, the page's own: a list, and nothing beside it
  expect([$("list").getAttribute("doc"), $("here").hasAttribute("doc"), document.body.dataset.route]).toEqual([
    "orders",
    false,
    "orders",
  ]);
  expect([marked(), document.querySelector("a.back")!.hasAttribute("href")]).toEqual([[], false]);
  expect(current()).toEqual(["#/orders"]);
  // an order: beside the orders, its row marked, the way back to them named as the nav names them
  at("#/order/11078");
  expect([$("list").getAttribute("doc"), $("here").getAttribute("doc"), document.body.dataset.route]).toEqual([
    "orders",
    "order/11078",
    "order",
  ]);
  // of rows whose keys differ, and a row of another kind with the same key, only its own
  expect(marked()).toEqual(["11078"]);
  const back = document.querySelector<HTMLAnchorElement>("a.back")!;
  expect([back.getAttribute("href"), back.textContent]).toEqual(["#/orders", "Orders"]);
  // the orders' link is marked, by the kind it stands for
  expect(current()).toEqual(["#/orders"]);
  // a list the nav doesn't name is named by its doc
  at("#/thing/7");
  expect([back.getAttribute("href"), back.textContent]).toEqual(["#/things", "things"]);
  // a thing with no list beside it has the place to itself, and no way back
  at("#/employee/2");
  expect([$("list").hasAttribute("doc"), $("here").getAttribute("doc"), back.hasAttribute("href")]).toEqual([
    false,
    "employee/2",
    false,
  ]);
  expect(current()).toEqual([]);
  // a list named: the list, and the link to it
  at("#/sales");
  expect([$("list").getAttribute("doc"), $("here").hasAttribute("doc"), current()]).toEqual([
    "sales",
    false,
    ["#/sales"],
  ]);
  expect(opened).toEqual(["orders", "order/11078", "thing/7", "employee/2", "sales"]);
});

test("a page of one place opens every document there", () => {
  document.body.innerHTML = `<section id="one"></section>`;
  at("");
  route({ places: { here: $("one") }, home: "customer" });
  expect($("one").getAttribute("doc")).toBe("customer");
  at("#/order/10248");
  expect([$("one").getAttribute("doc"), document.body.dataset.route]).toEqual(["order/10248", "order"]);
});
