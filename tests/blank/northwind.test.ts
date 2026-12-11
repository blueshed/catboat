// Northwind, written into the blank page through the door as one change, in happy-dom against the real server:
// its rows, its SQL, two pages and its scripts, which import from each other. Approved, the page is Northwind's
// page of routes: a list, and a thing open beside it, each live. A customer, by their own link, reads the page's
// own views and none of its SQL; an agent is told whom it works for.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { LightsailDoc } from "lightsail/doc";
import { folder } from "lightsail/files";

import { write, written } from "../../examples/blank/northwind.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, part, sockets, until } from "../dom.ts";

const dir = `${tmpdir()}/lightsail-blank-northwind-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, 0, "foo", folder(dir));
const door = `http://localhost:${server.port}${writer}`;
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));
  browser.link = "foo";
  await import("../../examples/blank/page.ts");
});
afterAll(async () => {
  await leave();
  server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("Northwind is written through the door in one call, its scripts importing from each other, and tried", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "the page's socket");
  const { says, code } = await written();
  // its rows are a step, once; two pages, each with its own script; a script imports from another by name
  expect(Object.keys(code)).toEqual(
    expect.arrayContaining(["northwind.step.sql", "northwind.sql", "northwind.md", "page.html", "customer.html"]),
  );
  expect(code["an-order.js"]).toContain(`import { money, to } from "./fields.js";`);
  expect(code["page.js"]).toContain(`import { $, route, say } from "./route.js";`);
  expect(JSON.parse(await write(door))).toMatchObject([
    {
      kind: "a-draft",
      body: {
        says,
        by: "Root",
        tried:
          "It runs on a copy of the store, and a start after it. No row is lost. New tables: category, customer, " +
          "employee, order_line, orders, product, shipper, supplier.",
      },
    },
  ]);
});

test("approved, the page is Northwind's: the orders, and an order opened beside them, each live", async () => {
  await until(() => $("#drafts > a-draft"), "the draft");
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  part($("#drafts > a-draft"), "approve").click();
  await until(() => $("#list")?.children.length === 830, "the orders");
  // the first member is the VP, at the top of the tree; who's in is Northwind's own, in its nav
  expect(db.query(`select name from member where id = 1`).get()).toEqual({ name: "Andrew Fuller" });
  expect($("nav the-members")).not.toBeNull();
  // an order, beside the orders: one write, heard in both
  location.hash = "#/order/11074";
  await until(() => $(`#here > the-order[key="11074"]`), "the order");
  expect($("#list").getAttribute("doc")).toBe("orders");
  void $<LightsailDoc>("#here").write("an-order-line", 16, { qty: 40 });
  await until(() => part($(`#list > an-order[key="11074"]`), "figure").textContent === "$663.10", "heard beside");
  expect(part($("#here > the-order"), "figure").textContent).toBe("$663.10");
  expect(reload).not.toHaveBeenCalled();
  reload.mockRestore();
});

test("written again, a fix, its step finds its tables and rows there and leaves them, its line included", async () => {
  const [again] = JSON.parse(await write(door)) as { body: { tried: string } }[];
  expect(again!.body.tried).toBe("It runs on a copy of the store, and a start after it. No row is lost.");
  expect(db.query(`select qty from order_line where ord = 11074 and product = 16`).get()).toEqual({ qty: 40 });
});

test("a customer, by their own link, reads the page's own views and none of its SQL or words", () => {
  const { token } = db
    .query<{ token: string }, []>(`select unseal(token) token from customer where id = 'VINET'`)
    .get()!;
  const vinet = s.who(token)!;
  expect(vinet).toBe("customer/VINET");
  const views = s.open(vinet, "views").map((v) => String(v.id));
  s.close(vinet, ["views"]);
  expect(views).toEqual(expect.arrayContaining(["customer.html", "page.html", "customer.css", "customer.js"]));
  expect(views.filter((v) => /\.(sql|md)$/.test(v))).toEqual([]);
  const [them] = s.open(vinet, "customer");
  s.close(vinet, ["customer"]);
  expect(them!.body!.name).toBe("Vins et alcools Chevalier");
});

test("an agent at the door is told whom it works for, then how Northwind is worked", async () => {
  const res = await fetch(door, {
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "read_skill", arguments: {} },
    }),
  });
  const skill = ((await res.json()) as any).result.content[0].text as string;
  expect(skill).toContain("You work there for Andrew Fuller, Vice President, Sales (`employee/2`).");
  expect(skill).toContain("## Doing things for your user");
});
