// What Northwind's pages share: every element of Northwind's, the line of words, and its route: the library's
// (`catboat/route`).
import "catboat/doc";
import { say } from "catboat/said";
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
import { route } from "catboat/route";

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// a route opened starts with nothing said
addEventListener("hashchange", () => say(""));

/** The library's router: a new order goes first, where the view puts it. */
export { route };
