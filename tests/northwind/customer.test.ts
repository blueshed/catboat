// A customer's own page in happy-dom, opened by their link in a browser that is also the VP's (cookie `link=foo`):
// their company, theirs to keep but for its name, and their orders, read; and the VP stays the VP.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { northwind } from "../../examples/northwind/server.ts";
import { browser, enter, leave, part, until } from "../dom.ts";

const { db, server } = northwind(":memory:", 0, "foo");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const here = () => $("#here");
const field = (thing: Element, key: string) =>
  thing.shadowRoot!.querySelector<HTMLInputElement>(`[data-key="${key}"]`)!;

beforeAll(async () => {
  const { fields: body } = db
    .query<{ fields: string }, []>(
      `select fields from docs where who = 1 and doc = 'customer/VINET' and kind = 'the-customer'`,
    )
    .get()!;
  browser.link = "foo";
  enter(`http://localhost:${server.port}${JSON.parse(body).path}`);
  const html = await Bun.file(new URL("../../examples/northwind/customer.html", import.meta.url)).text();
  const open = html.indexOf(">", html.indexOf("<body")) + 1;
  document.body.innerHTML = html.slice(open, html.indexOf("<script"));
  document.body.className = "customer";
  await import("../../examples/northwind/customer.ts");
  await until(() => here().querySelector(":scope > the-customer"), "their company");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("their company and their orders; where they are is theirs to keep, its name is ours", async () => {
  const vinet = $("#here > the-customer");
  expect([
    part(vinet, "title").textContent,
    part(vinet, "copy").hidden,
    field(vinet, "name").readOnly,
    field(vinet, "contact").readOnly,
  ]).toEqual(["Vins et alcools Chevalier", true, true, false]);
  expect(here().querySelectorAll(":scope > an-order").length).toBe(5);
  expect($("nav a[aria-current]").textContent).toBe("Your orders");

  const contact = field(vinet, "contact");
  contact.value = "Paul Henriot, owner";
  contact.dispatchEvent(new Event("change"));
  await until(() => vinet.getAttribute("data-contact") === "Paul Henriot, owner", "kept");
  // a write that isn't theirs is refused in words
  (here() as any).write("the-customer", "VINET", { name: "Vins" });
  await until(() => $("#no").textContent === "only we rename a customer", "refused");
});

test("an order of theirs, read: no shipper to choose, no line to change, nothing to ship", async () => {
  location.hash = part<HTMLAnchorElement>($(`#here > an-order[key="10248"]`), "open").hash;
  await until(() => here().querySelector(`:scope > the-order[key="10248"]`), "their order");
  const order = $("#here > the-order");
  expect([
    part<HTMLAnchorElement>(order, "customer").getAttribute("href"),
    part<HTMLAnchorElement>(order, "by").hasAttribute("href"),
    part(order, "ship").hidden,
    field(order, "freight").readOnly,
    order.shadowRoot!.querySelector("select")!.disabled,
  ]).toEqual(["#/customer", false, true, true, true]);
  const line = $(`#here > an-order-line[key="11"]`);
  expect([
    part<HTMLAnchorElement>(line, "words").hasAttribute("href"),
    part<HTMLInputElement>(line, "qty").readOnly,
  ]).toEqual([false, true]);
  (here() as any).write("the-order", 10248, { freight: 1 });
  await until(() => $("#no").textContent === "only we change an order", "refused");

  // back to theirs, and the VP's own cookie is as it was
  location.hash = "#/customer";
  await until(() => here().querySelector(":scope > the-customer"), "their company again");
  expect(browser.link).toBe("foo");
});
