// What Northwind's pages share: every element of Northwind's, the line of words, and its route: the library's
// (`lightsail/route`).
import "lightsail/doc";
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
import "./components/the-employee.ts";
import "./components/a-report.ts";
import "./components/a-sum.ts";
import { route } from "lightsail/route";

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** A refusal (a doc's `no`), or a notice (a thing's `said`), in the page's one line of words. */
export const say = (words: string, ok = false) => {
  $("no").textContent = words;
  $("no").toggleAttribute("ok", ok);
};
addEventListener("no", (e) => say((e as CustomEvent).detail));
addEventListener("said", (e) => say((e as CustomEvent).detail, true));
addEventListener("write", () => say(""));
// a route opened starts with nothing said
addEventListener("hashchange", () => say(""));

/** The library's router: a new order goes first, where the view puts it. */
export { route };
