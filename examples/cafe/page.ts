// The café's staff page: front of house, kitchen, or both — each role's docs appear as given.
import "catboat/doc";
import "catboat/said";
import "./components/a-dish.ts";
import "./components/an-order.ts";
import "./components/the-order.ts";
import "./components/an-order-line.ts";
import "./components/a-ticket.ts";
import "./components/a-ticket-line.ts";
import "catboat/the-members";
import type { CatboatDoc } from "catboat/doc";
import { route } from "catboat/route";
import { adds } from "catboat/thing";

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
});

// Cross-doc POS wiring: clicking a dish in `menu` adds one to the open `order/<id>`.
menu.addEventListener("add-dish", (e) => {
  if (!order.doc) return;
  void order.add("an-order-line", { dish: (e as CustomEvent<{ dish: number }>).detail.dish, qty: 1 });
});

adds($("open-order"), (says) => orders.add("an-order", says));
adds($("add-dish"), ({ name, price, count }) =>
  menu.add("a-dish", { name, price: Number(price), count: Number(count) }),
);
adds($("invite"), ({ name, front, kitchen }) =>
  members.add("a-member", { name, front: front ? 1 : 0, kitchen: kitchen ? 1 : 0 }),
);
