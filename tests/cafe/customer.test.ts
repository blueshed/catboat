// Customer's page in happy-dom, opened in Ana's browser (cookie `link=foo` present!):
// shows only the customer's order as Preparing -> Ready -> Served, with no fields or buttons, and Ana stays Ana.
import { afterAll, beforeAll, expect, test } from "bun:test";

import type { CatboatDoc } from "catboat/doc";

import { cafe } from "../../examples/cafe/server.ts";
import { browser, enter, leave, part, until } from "../dom.ts";

const { db, server } = cafe(":memory:", 0, "foo");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const at = `http://localhost:${server.port}`;

const doorCall = (token: string, args: object) =>
  fetch(`${at}/mcp/${token}`, {
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "edit_thing", arguments: args },
    }),
  });

beforeAll(async () => {
  db.run(`insert into member (id, name, said, inviter) values (2, 'Ben', '{"kitchen": 1}', 1)`);
  db.run(
    `insert into catboat_link (token, member, label) values (encrypt('ana-bot'), 1, 'bot'), (encrypt('ben-bot'), 2, 'bot')`,
  );
  db.run(`insert into dish (id, name, price, count) values (1, 'Croissant', 320, 5)`);
  db.run(`insert into orders (id, label, status, token) values (1, 'Window', 'in', encrypt('cust-tok'))`);
  db.run(`insert into order_line (ord, dish, name, price, qty) values (1, 1, 'Croissant', 320, 2)`);

  // Ana's cookie is set in this browser, and she opens the customer's link in the address
  browser.link = "foo";
  enter(`${at}/order?link=cust-tok`);
  const html = await Bun.file(new URL("../../examples/cafe/order.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<main>"), html.indexOf("<script"));
  await import("../../examples/cafe/order.ts");
  await until(() => $("#order > the-order"), "customer's order");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("customer sees Preparing -> Ready -> Served live, no fields or buttons, and Ana stays Ana", async () => {
  const theOrder = $("#order > the-order");
  const line = $("#order > an-order-line");
  expect([
    theOrder.hasAttribute("data-path"),
    part(theOrder, "title").textContent,
    part(theOrder, "status").textContent,
    part(theOrder, "total").textContent,
    part(theOrder, "name").hidden,
    part(theOrder, "actions").hidden,
    part(theOrder, "link").hidden,
    part(theOrder, "action").hidden,
    part(theOrder, "void").hidden,
    part(line, "words").textContent,
    part(line, "qty").textContent,
    part(line, "subtotal").textContent,
  ]).toEqual([false, "Window", "Preparing", "£6.40", true, true, true, true, true, "Croissant", "2", "£6.40"]);

  // Ben fires and bumps the ticket; customer page updates to Ready without asking
  await doorCall("ben-bot", { doc: "kitchen", kind: "a-ticket", key: 1, fields: { status: "fired" } });
  await until(() => theOrder.getAttribute("data-status") === "fired", "fired");
  expect(part(theOrder, "status").textContent).toBe("Preparing");

  await doorCall("ben-bot", { doc: "kitchen", kind: "a-ticket", key: 1, fields: { status: "up" } });
  await until(() => part(theOrder, "status").textContent === "Ready", "Ready");

  // Ana runs the order; customer sees Served
  await doorCall("ana-bot", { doc: "order/1", kind: "the-order", key: 1, fields: { status: "run" } });
  await until(() => part(theOrder, "status").textContent === "Served", "Served");

  // Customer write attempt changes nothing and shows refusal in #no; Ana's cookie is untouched and still signs her in
  void $<CatboatDoc>("#order").write("the-order", 1, { status: "void" });
  await until(() => $("#no").textContent === "nothing changed", "customer write refused");
  expect(browser.link).toBe("foo");
  const anaPage = await (await fetch(`${at}/`, { headers: { cookie: `link=${browser.link}` } })).text();
  expect(anaPage).toContain(`data-name="Root"`);
});
