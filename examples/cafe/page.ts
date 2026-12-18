// The café's staff page: front of house, kitchen, or both — each role's docs appear as given.
import "catboat/doc";
import "catboat/said";
import "./components/a-dish.ts";
import "./components/an-order.ts";
import "./components/the-order.ts";
import "./components/an-order-line.ts";
import "./components/a-ticket.ts";
import "./components/a-ticket-line.ts";
import "catboat/a-member";
import "catboat/a-link";
import type { CatboatDoc } from "catboat/doc";
import { route } from "catboat/route";
import { sent } from "catboat/thing";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const orders = $<CatboatDoc>("orders");
const menu = $<CatboatDoc>("menu");
const members = $<CatboatDoc>("members");
const order = $<CatboatDoc>("order");

// an order opens beside the orders, its row marked there
route({
  places: { here: order, list: orders },
  home: "orders",
  beside: { order: { list: "orders", row: "an-order" } },
  opened: () => {
    $("order-pane").hidden = !order.hasAttribute("doc");
  },
});

// Cross-doc POS wiring: clicking a dish in `menu` adds one to the open `order/<id>`.
menu.addEventListener("add-dish", (e) => {
  if (!order.doc) return;
  order.add("an-order-line", { dish: (e as CustomEvent).detail.dish, qty: 1 });
});

$<HTMLFormElement>("open-order").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("new-order");
  void sent(orders.add("an-order", { label: input.value.trim() }), input);
});

$<HTMLFormElement>("add-dish").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $<HTMLInputElement>("dish-name");
  const price = $<HTMLInputElement>("dish-price");
  const count = $<HTMLInputElement>("dish-count");
  const dish = { name: name.value.trim(), price: Number(price.value || 0), count: Number(count.value || 0) };
  void sent(menu.add("a-dish", dish), name, price, count);
});

$<HTMLFormElement>("invite").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $<HTMLInputElement>("new-member");
  const front = $<HTMLInputElement>("role-front");
  const kitchen = $<HTMLInputElement>("role-kitchen");
  const member = { name: name.value.trim(), front: front.checked ? 1 : 0, kitchen: kitchen.checked ? 1 : 0 };
  if (member.name) void sent(members.add("a-member", member), name);
});

$<HTMLFormElement>("add-link").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("new-link");
  const name = input.value.trim();
  if (name) void sent(members.add("a-link", { name }), input);
});
