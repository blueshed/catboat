// Northwind, written into the blank page through the door as one assembly, in happy-dom against the real server:
// its rows, its SQL, two pages (each a web component) and its scripts, which import from each other. Approved, the
// page is Northwind's page of routes: a list, and a thing open beside it, each live. A customer, by their own link,
// reads the web components and styles and none of its migration; an agent is told whom it works for, and how
// Northwind is worked, by its migration's skill doc.
import { beforeAll, expect, spyOn, test } from "bun:test";

import type { CatboatDoc } from "catboat/doc";

import { propose } from "../../examples/assemblies/door.ts";
import { approve, part, sockets, until } from "../dom.ts";
import { write, written } from "./northwind.ts";
import { opened, started } from "./started.ts";

const { db, s, at, door, tried, grow } = started("northwind");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;

beforeAll(() => opened(`${at}/`));

test("a page is named as an element is: another address is no page", async () => {
  const status = (path: string) => fetch(at + path).then((r) => r.status);
  expect([await status("/favicon.ico"), await status("/robots.txt"), await status("/my-orders")]).toEqual([
    404, 404, 200,
  ]);
});

test("Northwind is written through the door in one call, its scripts importing from each other, and tried", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "the page's socket");
  const { says, code } = await written();
  // one SQL migration; two pages, each a web component; a script imports from another by name
  expect(Object.keys(code)).toEqual(expect.arrayContaining(["northwind.sql", "home-page.js", "customer-page.js"]));
  expect(Object.keys(code).filter((name) => !/\.(sql|css|js|md)$/.test(name))).toEqual([]);
  expect(code["an-order.js"]).toContain(`import { day, money, stands, to } from "./fields.js";`);
  // a page's imports stay at the top, as a web component's are
  expect(code["home-page.js"]).toStartWith(
    `import { define as _define } from "catboat/thing";\nimport"catboat/the-members";\nimport { mark } from "catboat/route";\nimport { adds } from "catboat/thing";\nimport { choices } from "./choices.js";\nimport"./an-order.js";\n`,
  );
  expect(await tried(await write(door))).toMatchObject({
    says,
    by: "Root",
    tested: expect.stringContaining(
      "It runs on a copy of the store, and a start after it. No table has fewer rows. New tables: category, customer, " +
        "employee, order_line, orders, product, shipper, supplier.\n",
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

test("a follow-up fix leaves existing tables and rows untouched, its line included", async () => {
  expect(
    (
      await tried(
        await propose(door, {
          says: "Small visual tweak on Northwind.",
          code: {
            "customer.css": `:root:has(customer-page) {\n  body { --page: 48rem; }\n  #shell-members { display: none; }\n}`,
          },
        }),
      )
    ).tested,
  ).toStartWith("It runs on a copy of the store, and a start after it. No table has fewer rows.\n");
  expect(db.query(`select qty from order_line where ord = 11074 and product = 16`).get()).toEqual({ qty: 40 });
});

test("a customer, by their own link, reads the web components and styles, and none of its migration", async () => {
  const { token } = db
    .query<{ token: string }, []>(`select decrypt(token) token from customer where id = 'VINET'`)
    .get()!;
  const vinet = (await s.whoHas(token))!;
  expect(vinet).toBe("customer/VINET");
  const told = await s.open(vinet, "code");
  s.close(vinet, ["code"]);
  // and the plan its scripts run by
  const code = told.filter((v) => v.kind !== "a-plan").map((v) => String(v.key));
  expect(told.filter((v) => v.kind === "a-plan").length).toBe(1);
  expect(code).toEqual(expect.arrayContaining(["customer-page.js", "home-page.js", "customer.css", "route.js"]));
  expect(code.filter((v) => !/\.(css|js)$/.test(v))).toEqual([]);
  const [them] = await s.open(vinet, "customer");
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
  // blank's assemblies.md stays after the app's words, with the references listed by name
  expect(at("## Changing the app itself")).toBeGreaterThan(at("## Doing things for your user"));
  expect(at("- `modelling`: Modelling a CatBoat app")).toBeGreaterThan(at("## Changing the app itself"));
});

test("a pattern goes in beside it, and each says its own words to an agent", async () => {
  const written = await tried(await grow("poll"));
  expect([written.fails, written.tested]).toEqual([0, expect.stringContaining("No table has fewer rows.")]);
  const code = written.code as Record<string, string>;
  expect(code["poll.md"]).toContain("Polls at /poll");
  expect(code["northwind.md"]).toBeUndefined();
  expect(code["northwind.sql"]).toBeUndefined();
});
