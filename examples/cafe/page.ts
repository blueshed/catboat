// The café's staff page: front of house, kitchen, or both — each role's documents appear as given.
import "lightsail/doc";
import "./components/a-dish.ts";
import "./components/an-order.ts";
import "./components/the-order.ts";
import "./components/an-order-line.ts";
import "./components/a-ticket.ts";
import "./components/a-ticket-line.ts";
import "./components/a-member.ts";
import "./components/a-link.ts";
import type { LightsailDoc } from "lightsail/doc";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const orders = $<LightsailDoc>("orders");
const menu = $<LightsailDoc>("menu");
const members = $<LightsailDoc>("members");
const order = $<LightsailDoc>("order");

/** A refusal (a document's `no`), or a notice (a thing's `said`). */
const say = (words: string, ok = false) => {
  $("no").textContent = words;
  $("no").toggleAttribute("ok", ok);
};
addEventListener("no", (e) => say((e as CustomEvent).detail));
addEventListener("said", (e) => say((e as CustomEvent).detail, true));
addEventListener("write", () => say(""));

function here() {
  const doc = location.hash.startsWith("#order/") ? location.hash.slice(1) : "";
  order.setAttribute("doc", doc);
  $("order-pane").hidden = !doc;
}
addEventListener("hashchange", here);
here();

// Cross-document POS wiring: clicking a dish in `menu` adds one to the open `order/<id>`.
menu.addEventListener("add-dish", (e) => {
  if (!order.doc) return;
  say("");
  order.write("an-order-line", null, { dish: (e as CustomEvent).detail.dish, qty: 1 });
});

$<HTMLFormElement>("open-order").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("new-order");
  say("");
  orders.write("an-order", null, { label: input.value.trim() });
  input.value = "";
});

$<HTMLFormElement>("add-dish").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $<HTMLInputElement>("dish-name");
  const price = $<HTMLInputElement>("dish-price");
  const count = $<HTMLInputElement>("dish-count");
  say("");
  menu.write("a-dish", null, {
    name: name.value.trim(),
    price: Number(price.value || 0),
    count: Number(count.value || 0),
  });
  name.value = "";
  price.value = "";
  count.value = "";
});

$<HTMLFormElement>("invite").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $<HTMLInputElement>("new-member");
  const front = $<HTMLInputElement>("role-front");
  const kitchen = $<HTMLInputElement>("role-kitchen");
  say("");
  if (name.value.trim())
    members.write("a-member", null, {
      name: name.value.trim(),
      front: front.checked ? 1 : 0,
      kitchen: kitchen.checked ? 1 : 0,
    });
  name.value = "";
});

$<HTMLInputElement>("new-link").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  const input = e.target as HTMLInputElement;
  say("");
  if (input.value.trim()) members.write("a-link", null, { name: input.value.trim() });
  input.value = "";
});
