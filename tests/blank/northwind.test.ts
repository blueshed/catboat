// Northwind, written into the blank page through the door as one assembly, in happy-dom against the real server:
// its rows, its SQL, two pages (each a web component) and its scripts, which import from each other. Approved, the
// page is Northwind's page of routes: a list, and a thing open beside it, each live. A customer, by their own link,
// reads the web components and styles and none of its migration; an agent is told whom it works for, and how
// Northwind is worked, by its migration's skill doc.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";

import { write, written } from "../../examples/assemblies/northwind.ts";
import { write as pattern } from "../../examples/assemblies/patterns.ts";
import { blank } from "../../examples/blank/server.ts";
import { approve, browser, enter, leave, part, sockets, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-northwind-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const door = `http://localhost:${server.port}${writer}`;
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
/** An assembly written through the door, as the door answers it and then, tried once its write is answered, as it
 * stands a moment after. */
async function tried(told: string) {
  const [written] = JSON.parse(told) as { key: number }[];
  return until(async () => {
    const all = s.open(1, "assemblies");
    s.close(1, ["assemblies"]);
    const fields = all.find((a) => a.key === written!.key)!.fields!;
    return fields.tested != null ? fields : undefined;
  }, "the assembly, tried");
}

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("<script"));
  browser.link = "foo";
  await import("../../examples/blank/page.ts");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("a page is named as an element is: another address is no page", async () => {
  const at = (path: string) => fetch(`http://localhost:${server.port}${path}`).then((r) => r.status);
  expect([await at("/favicon.ico"), await at("/robots.txt"), await at("/my-orders")]).toEqual([404, 404, 200]);
});

test("Northwind is written through the door in one call, its scripts importing from each other, and tried", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "the page's socket");
  const { says, code } = await written();
  // its rows are a step, once; two pages, each a web component; a script imports from another by name
  expect(Object.keys(code)).toEqual(
    expect.arrayContaining(["northwind.migration.sql", "northwind.sql", "home-page.js", "customer-page.js"]),
  );
  expect(Object.keys(code).filter((name) => !/\.(sql|css|js)$/.test(name))).toEqual([]);
  expect(code["an-order.js"]).toContain(`import { day, money, stands, to } from "./fields.js";`);
  // a page's imports stay at the top, as a web component's are
  expect(code["home-page.js"]).toStartWith(
    `import { define as _define } from "catboat/thing";\nimport"catboat/the-members";\nimport { mark } from "catboat/route";\nimport { sent, text } from "catboat/thing";\nimport { stands, to } from "./fields.js";\nimport { $, route } from "./route.js";\n`,
  );
  expect(await tried(await write(door))).toMatchObject({
    says,
    by: "Root",
    tested: expect.stringContaining(
      "It runs on a copy of the store, and a start after it. No row is lost. New tables: category, customer, " +
        "employee, order_line, orders, product, shipper, supplier. Its doc views",
    ),
  });
});

test("approved, the page is Northwind's: the orders, and an order opened beside them, each live", async () => {
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  await approve();
  await until(() => $("#list")?.children.length === 830, "the orders");
  // the first member is the VP, at the top of the tree; who's in is Northwind's own, in its nav
  expect(db.query(`select name from member where id = 1`).get()).toEqual({ name: "Andrew Fuller" });
  expect($("nav the-members")).not.toBeNull();
  // an order, beside the orders: one write, heard in both
  location.hash = "#/order/11074";
  await until(() => $(`#here > the-order[key="11074"]`), "the order");
  expect($("#list").getAttribute("doc")).toBe("orders");
  void $<CatboatDoc>("#here").write("an-order-line", 16, { qty: 40 });
  await until(() => part($(`#list > an-order[key="11074"]`), "figure").textContent === "$663.10", "heard beside");
  expect(part($("#here > the-order"), "figure").textContent).toBe("$663.10");
  expect(reload).not.toHaveBeenCalled();
  reload.mockRestore();
});

test("written again, a fix, its migration finds its tables and rows there and leaves them, its line included", async () => {
  expect((await tried(await write(door))).tested).toStartWith(
    "It runs on a copy of the store, and a start after it. No row is lost. Its doc views",
  );
  expect(db.query(`select qty from order_line where ord = 11074 and product = 16`).get()).toEqual({ qty: 40 });
});

test("a customer, by their own link, reads the web components and styles, and none of its migration", () => {
  const { token } = db
    .query<{ token: string }, []>(`select decrypt(token) token from customer where id = 'VINET'`)
    .get()!;
  const vinet = s.who(token)!;
  expect(vinet).toBe("customer/VINET");
  const told = s.open(vinet, "code");
  s.close(vinet, ["code"]);
  // and the plan its scripts run by
  const code = told.filter((v) => v.kind !== "a-plan").map((v) => String(v.key));
  expect(told.filter((v) => v.kind === "a-plan").length).toBe(1);
  expect(code).toEqual(expect.arrayContaining(["customer-page.js", "home-page.js", "customer.css", "route.js"]));
  expect(code.filter((v) => !/\.(css|js)$/.test(v))).toEqual([]);
  const [them] = s.open(vinet, "customer");
  s.close(vinet, ["customer"]);
  expect(them!.fields!.name).toBe("Vins et alcools Chevalier");
});

test("an agent at the door is told whom it works for, then how Northwind is worked, then what blank lists", async () => {
  const res = await fetch(door, {
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "read_instructions", arguments: {} },
    }),
  });
  const skill = (await res.json()).result.content[0].text as string;
  const at = (words: string) => skill.indexOf(words);
  expect(at("You work there for Andrew Fuller, Vice President, Sales (`employee/2`).")).toBeGreaterThan(0);
  expect(at("## Doing things for your user")).toBeGreaterThan(at("You work there for Andrew Fuller"));
  // blank's assemblies.md stays after the app's words, with the six references listed by name
  expect(at("## The app itself")).toBeGreaterThan(at("## Doing things for your user"));
  expect(at("- `modelling`: Modelling a CatBoat app")).toBeGreaterThan(at("## The app itself"));
});

test("a pattern goes in beside it, and each says its own words to an agent (review 096, finding 18)", async () => {
  const written = await tried(await pattern(door, "poll"));
  expect([written.fails, written.tested]).toEqual([0, expect.stringContaining("No row is lost.")]);
  const told = (written.code as Record<string, string>)["instructions.sql"];
  for (const words of ["You work at Northwind", "'northwind'", "'poll'"]) expect(told).toContain(words);
});
