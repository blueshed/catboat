// What Northwind's pages share: every element of Northwind's, the line of words, and its route: the library's
// (`lightsail/route`), with the orders kept newest first.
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
import { route as open } from "lightsail/route";

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** A refusal (a document's `no`), or a notice (a thing's `said`), in the page's one line of words. */
export const say = (words: string, ok = false) => {
  $("no").textContent = words;
  $("no").toggleAttribute("ok", ok);
};
addEventListener("no", (e) => say((e as CustomEvent).detail));
addEventListener("said", (e) => say((e as CustomEvent).detail, true));
addEventListener("write", () => say(""));
// a route opened starts with nothing said
addEventListener("hashchange", () => say(""));

/** Open the route's documents (`lightsail/route`), and keep the orders newest first. */
export function route(...args: Parameters<typeof open>) {
  open(...args);
  // a new order goes where the view says orders go, newest first: lightsail puts a thing new at a document's
  // top at its end (todo 68)
  const newest = new MutationObserver((changes) => {
    for (const change of changes)
      for (const added of change.addedNodes)
        if (added instanceof Element && added.localName === "an-order") {
          const key = Number(added.getAttribute("key"));
          const older = [...(change.target as Element).children].find(
            (o) => o.localName === "an-order" && Number(o.getAttribute("key")) < key,
          );
          if (older && added.nextElementSibling !== older) older.before(added);
        }
  });
  for (const doc of [args[0].here, args[0].list]) if (doc) newest.observe(doc, { childList: true });
}
