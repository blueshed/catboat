// examples/northwind: Northwind's own rows, and its map (docs/northwind/map.svg) said as tests: who reads which
// doc, by the ReportsTo tree, and every write each doc allows or refuses, in its own words.
import { afterEach, expect, test } from "bun:test";
import { tmpdir } from "node:os";

import dates from "../../examples/northwind/dates.sql" with { type: "text" };
import { northwind } from "../../examples/northwind/server.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

type Who = number | string;
type Thing = { kind: string; key: string | number; fields: Record<string, any> };

function start(file = ":memory:") {
  const app = northwind(file, 0, "foo");
  stops.push(() => app.server.stop(true));
  const { db, s } = app;
  /** A doc as someone reads it. */
  const read = (who: Who, doc: string) =>
    db
      .query<{ kind: string; key: string | number; fields: string }, [Who, string]>(
        `select kind, key, fields from docs where who = ? and doc = ?`,
      )
      .all(who, doc)
      .map((t) => ({ ...t, fields: JSON.parse(t.fields) })) as Thing[];
  /** A write, as a page or the door writes: refused in words (thrown), or answers what was told. */
  const write = (
    who: Who,
    doc: string,
    kind: string,
    id: string | number | null,
    body: Record<string, unknown> | null,
  ) => s.write(who, { doc, kind, key: id ?? undefined, fields: body });
  /** Whoever above invites an employee, by their name: answers the member's id. */
  const invite = (by: Who, name: string) => {
    write(by, "members", "a-member", null, { name });
    return db.query<{ id: number }, [string]>(`select id from member where name = ?`).get(name)!.id;
  };
  return { ...app, read, write, invite };
}

test("a store is given Northwind's rows once, and its first member is the VP", async () => {
  const file = `${tmpdir()}/northwind-${crypto.randomUUID()}.sqlite`;
  const first = start(file);
  await first.server.stop(true);
  first.db.close();
  const { db, read } = start(file);
  const count = (table: string) => db.query<{ n: number }, []>(`select count(*) n from ${table}`).get()!.n;
  expect([count("employee"), count("customer"), count("product"), count("orders"), count("order_line")]).toEqual([
    9, 91, 77, 830, 2155,
  ]);
  expect(read(1, "members")[0]!.fields).toMatchObject({ name: "Andrew Fuller", employee: 2, boss: 1, me: 1 });
});

test("a new store's orders are the last two years': the newest a week or so ago, two of them late; moved once", () => {
  const { db } = start();
  const all = () => db.query("select id, ordered, required, shipped from orders order by id").all();
  const { newest, days, late } = db
    .query<{ newest: number; days: number; late: number }, []>(
      `select julianday('now', 'start of day') - julianday(max(ordered)) newest,
         julianday(max(ordered)) - julianday(min(ordered)) days,
         (select count(*) from orders where shipped is null and required < date('now')) late
       from orders`,
    )
    .get()!;
  expect(newest).toBeGreaterThanOrEqual(7);
  expect(newest).toBeLessThan(14);
  expect([days, late]).toEqual([(Date.parse("1998-05-06") - Date.parse("1996-07-04")) / 86_400_000, 2]);
  // each on its own day of the week: the newest came on a Wednesday
  expect(db.query("select strftime('%w', max(ordered)) day from orders").get()).toEqual({ day: "3" });
  // the same again, as an assembly written twice asks it, moves none
  const before = all();
  db.run(dates);
  expect(all()).toEqual(before);
  // in a store from before, an order as it came is moved, and a day said since is left
  db.run("update orders set ordered = '1998-05-06', required = '1998-06-03', shipped = '2026-12-11' where id = 11077");
  db.run(dates);
  expect(all()).toEqual([...before.slice(0, -1), { ...(before.at(-1) as object), shipped: "2026-12-11" }]);
});

test("employees: everyone below me, and each sees the very orders it is said they see", () => {
  const { read, invite } = start();
  const us = read(1, "employees");
  expect(us.map((e) => [e.key, e.fields.deep, e.fields.me])).toEqual([
    [2, 0, 1],
    [1, 1, 0],
    [3, 1, 0],
    [4, 1, 0],
    [5, 1, 0],
    [6, 2, 0],
    [7, 2, 0],
    [9, 2, 0],
    [8, 1, 0],
  ]);
  const all = read(1, "orders");
  for (const e of us) {
    const who = e.key === 2 ? 1 : invite(1, e.fields.name);
    const theirs = read(who, "orders").map((o) => o.key);
    expect(all.filter((o) => e.fields.sees.includes(o.fields.employee)).map((o) => o.key)).toEqual(theirs);
    expect([e.fields.orders, e.fields.own]).toEqual([
      theirs.length,
      all.filter((o) => o.fields.employee === e.key).length,
    ]);
    // down the tree from them, whom they are at the top of
    const down = read(who, "employees");
    expect([down.length, down[0]!.key, down[0]!.fields.deep]).toEqual([e.fields.sees.length, e.key, 0]);
  }
  expect(read("customer/VINET", "employees")).toEqual([]);
});

test("the rule: you see the orders taken by you or by anyone below you", () => {
  const { read, invite } = start();
  const buchanan = invite(1, "Steven Buchanan");
  const suyama = invite(buchanan, "Michael Suyama");
  // the VP sees all of them, newest first; the manager his own and his three reps'; a rep their own
  const orders = read(1, "orders");
  expect([orders.length, orders[0]!.key, orders.at(-1)!.key]).toEqual([830, 11077, 10248]);
  expect(read(buchanan, "orders").length).toBe(42 + 67 + 72 + 43);
  expect(read(suyama, "orders").length).toBe(67);
  expect(read(suyama, "orders").every((o) => o.fields.by === "Michael Suyama")).toBe(true);
  // an order is read by whoever sees whoever took it
  expect(read(suyama, "order/10248")).toEqual([]);
  expect(read(buchanan, "order/10248").map((t) => [t.kind, t.key])).toEqual([
    ["the-order", 10248],
    ["an-order-line", 11],
    ["an-order-line", 42],
    ["an-order-line", 72],
  ]);
  // 12 × $14 + 10 × $9.80 + 5 × $34.80
  expect(read(buchanan, "order/10248")[0]!.fields).toMatchObject({
    company: "Vins et alcools Chevalier",
    total: 44000,
  });
  // a customer's orders are those you may see; sales are those you see, by month
  expect(read(1, "customer/VINET").filter((t) => t.kind === "an-order").length).toBe(5);
  expect(
    read(suyama, "customer/VINET")
      .filter((t) => t.kind === "an-order")
      .map((o) => o.fields.by),
  ).toEqual(["Michael Suyama"]);
  expect(new Set(read(buchanan, "sales").map((t) => t.fields.name))).toEqual(
    new Set(["Steven Buchanan", "Michael Suyama", "Robert King", "Anne Dodsworth"]),
  );
  // an employee is read by them and those above them
  expect(read(suyama, "employee/6").length).toBe(1);
  // his boss is named, but isn't a way to go: his page isn't Suyama's to read
  expect(read(suyama, "employee/6")[0]!.fields).toMatchObject({ boss: "Steven Buchanan", up: 0 });
  expect(read(buchanan, "employee/6")[0]!.fields).toMatchObject({ up: 1 });
  expect(read(suyama, "employee/5")).toEqual([]);
  expect(read(buchanan, "employee/5").filter((t) => t.kind === "a-report").length).toBe(3);
});

test("who's in: each an employee, invited by whoever is above them, and keeping their name", () => {
  const { write, invite, db } = start();
  expect(() => write(1, "members", "a-member", null, { name: "Ana" })).toThrow(
    "a member is one of our employees, by their name",
  );
  const suyama = invite(1, "Michael Suyama");
  expect(() => write(suyama, "members", "a-member", null, { name: "Robert King" })).toThrow(
    "you invite only those below you",
  );
  expect(() => write(suyama, "members", "a-member", suyama, { name: "Mike" })).toThrow(
    "a member keeps their employee's name",
  );
  // the first member's name, from before it was the VP's, is put right at the next start
  expect(db.query(`select name from member where id = 1`).get()).toEqual({ name: "Andrew Fuller" });
});

test("an order: taken by you, its lines until it ships, then only read", () => {
  const { read, write, invite, db } = start();
  const suyama = invite(1, "Michael Suyama");
  expect(() => write(suyama, "orders", "an-order", null, { customer: "NOONE" })).toThrow("no such customer");
  write(suyama, "orders", "an-order", null, { customer: " alfki " });
  const [order] = read(suyama, "orders");
  expect(order!.fields).toMatchObject({ customer: "ALFKI", by: "Michael Suyama", total: 0, shipped: null });
  const doc = `order/${order!.key}`;
  expect(read(1, doc)[0]!.fields).toMatchObject({ open: 1, us: 1, ship_name: "Alfreds Futterkiste" });

  // its lines: a product at its price now; again, more of it; never a discontinued one
  expect(() => write(suyama, doc, "an-order-line", null, { product: 999 })).toThrow("no such product");
  expect(() => write(suyama, doc, "an-order-line", null, { product: 1 })).toThrow(
    "a discontinued product can't be ordered",
  );
  write(suyama, doc, "an-order-line", null, { product: 11, qty: 10 });
  write(suyama, doc, "an-order-line", null, { product: 11 });
  write(suyama, doc, "an-order-line", null, { product: 72 });
  expect(() => write(suyama, doc, "an-order-line", 11, { qty: 0 })).toThrow("quantity must be at least one");
  for (const discount of [101, null])
    expect(() => write(suyama, doc, "an-order-line", 11, { discount })).toThrow(
      "a discount is a whole percent, 0 to 100",
    );
  expect(() => write(suyama, doc, "the-order", Number(doc.split("/")[1]), { freight: null })).toThrow(
    "freight is a whole number of cents",
  );
  write(suyama, doc, "an-order-line", 11, { discount: 10 });
  write(suyama, doc, "an-order-line", 72, null);
  expect(read(suyama, doc).map((t) => [t.kind, t.fields.qty, t.fields.subtotal])).toEqual([
    ["the-order", undefined, undefined],
    // 11 × $21.00, less 10%
    ["an-order-line", 11, 20790],
  ]);

  // how it ships: by whom, by when, at what freight
  expect(() => write(suyama, doc, "the-order", order!.key, { ship_via: 9 })).toThrow("no such shipper");
  expect(() => write(suyama, doc, "the-order", order!.key, { freight: -1 })).toThrow("freight can't be negative");
  expect(() => write(suyama, doc, "the-order", order!.key, { shipped: 1 })).toThrow("say who ships it first");
  write(suyama, doc, "the-order", order!.key, { ship_via: 3, freight: 1250, required: "2027-01-31" });
  expect(() => write(suyama, doc, "the-order", order!.key, { ship_via: 3 })).toThrow("nothing changed");
  write(suyama, doc, "the-order", order!.key, { shipped: 1 });
  const shipped = read(suyama, doc)[0]!.fields;
  expect(shipped).toMatchObject({ shipper: "Federal Shipping", freight: 1250, required: "2027-01-31", open: 0 });
  expect(shipped.shipped).toBe(db.query<{ d: string }, []>(`select date('now') d`).get()!.d);

  // shipped, it is only read
  expect(() => write(suyama, doc, "the-order", order!.key, { freight: 0 })).toThrow("a shipped order is only read");
  expect(() => write(suyama, doc, "an-order-line", null, { product: 11 })).toThrow("a shipped order is only read");
  expect(() => write(suyama, doc, "an-order-line", 11, { qty: 2 })).toThrow("a shipped order is only read");
  expect(() => write(suyama, doc, "an-order-line", 11, null)).toThrow("a shipped order is only read");
});

test("an order with no line doesn't ship", () => {
  const { read, write } = start();
  write(1, "orders", "an-order", null, { customer: "VINET" });
  const [order] = read(1, "orders");
  expect(() => write(1, `order/${order!.key}`, "the-order", order!.key, { ship_via: 1, shipped: 1 })).toThrow(
    "an order needs a line before it ships",
  );
});

test("a write is heard by whoever has it open and sees who wrote it", () => {
  const { s, write, invite } = start();
  const buchanan = invite(1, "Steven Buchanan");
  const suyama = invite(buchanan, "Michael Suyama");
  const king = invite(buchanan, "Robert King");
  for (const who of [1, buchanan, suyama, king]) s.open(who, "orders");
  const told = write(suyama, "orders", "an-order", null, { customer: "VINET" });
  expect(new Set(told.map((t) => t.who))).toEqual(new Set([1, buchanan, suyama]));
});

test("a customer: by their own link, their company and their orders, read; their address theirs to keep", () => {
  const { s, read, write, db } = start();
  const path = read(1, "customer/VINET")[0]!.fields.path as string;
  const token = new URL(`http://x${path}`).searchParams.get("link")!;
  const vinet = s.who(token)!;
  expect(vinet).toBe("customer/VINET");
  expect(read(vinet, "customer").map((t) => t.kind)).toEqual(["the-customer", ...Array(5).fill("an-order")]);
  expect(read(vinet, "customer")[0]!.fields.path).toBeUndefined();
  expect(read(vinet, "orders")).toEqual([]);
  expect(read(vinet, "order/10249")).toEqual([]);
  const order = read(vinet, "order/10248");
  expect(order[0]!.fields).toMatchObject({ us: 0, open: 0 });
  expect(order[0]!.fields.shippers).toBeNull();
  expect(() => write(vinet, "order/10248", "the-order", 10248, { freight: 1 })).toThrow("only we change an order");
  expect(() => write(vinet, "order/10248", "an-order-line", null, { product: 11 })).toThrow("only we change an order");
  expect(() => write(vinet, "order/10248", "an-order-line", 11, { qty: 1 })).toThrow("only we change an order");
  expect(() => write(vinet, "order/10248", "an-order-line", 11, null)).toThrow("only we change an order");
  // where they are is theirs to keep; their name is ours
  write(vinet, "customer", "the-customer", "VINET", { phone: "26.47.15.11" });
  expect(() => write(vinet, "customer", "the-customer", "VINET", { name: "Vins" })).toThrow(
    "only we rename a customer",
  );
  write(1, "customer/VINET", "the-customer", "VINET", { name: "Vins Chevalier", city: "Reims " });
  expect(db.query(`select name, city, phone from customer where id = 'VINET'`).get()).toEqual({
    name: "Vins Chevalier",
    city: "Reims ",
    phone: "26.47.15.11",
  });
  // an agent of ours is told no customer's link
  db.run(`insert into catboat_link (token, member, label) values ('bot', 1, 'bot')`);
  const agent = s.who("bot", true)!;
  expect(read(agent, "customer/VINET")[0]!.fields.path).toBeNull();
});

test("customers: any of us adds one, by a code of five capital letters", () => {
  const { read, write, invite } = start();
  const suyama = invite(1, "Michael Suyama");
  expect(() => write(suyama, "customers", "a-customer", null, { code: "vinet", name: "Again" })).toThrow(
    "a customer with that code is already here",
  );
  expect(() => write(suyama, "customers", "a-customer", null, { code: "AB1", name: "Short" })).toThrow(
    "a customer's code is five capital letters",
  );
  expect(() => write(suyama, "customers", "a-customer", null, { code: "BLUES", name: " " })).toThrow(
    "a customer needs a name",
  );
  write(suyama, "customers", "a-customer", null, { code: "blues", name: "Blueshed", country: "UK" });
  expect(read(suyama, "customers").find((c) => c.key === "BLUES")!.fields).toMatchObject({
    name: "Blueshed",
    country: "UK",
  });
});

test("products and suppliers: kept by the VP and a manager, read by a rep", () => {
  const { read, write, invite } = start();
  const buchanan = invite(1, "Steven Buchanan");
  const suyama = invite(buchanan, "Michael Suyama");
  // products in their categories, each a row of its own too
  const products = read(suyama, "products");
  expect(products.filter((t) => t.kind === "a-category").length).toBe(8);
  expect(products.filter((t) => t.kind === "a-product").length).toBe(77);
  expect(products[0]!.fields.products.length).toBe(12);
  expect(products.find((t) => t.key === 11)!.fields).toMatchObject({ stock: 22, reorder: 30, discontinued: 0 });
  expect(read(suyama, "product/11")[0]!.fields).toMatchObject({
    company: "Cooperativa de Quesos 'Las Cabras'",
    mine: 0,
  });

  expect(() => write(suyama, "products", "a-product", null, { name: "Tea", category: 1 })).toThrow(
    "only the VP and a manager add a product",
  );
  expect(() => write(buchanan, "products", "a-product", null, { name: "Chai", category: 1 })).toThrow(
    "a product with that name is already here",
  );
  expect(() => write(buchanan, "products", "a-product", null, { name: "Tea", category: 99 })).toThrow(
    "no such category",
  );
  write(buchanan, "products", "a-product", null, { name: "Tea", category: 1 });
  const tea = read(buchanan, "products").find((t) => t.kind === "a-product" && t.fields.name === "Tea")!;
  expect(read(buchanan, `product/${tea.key}`)[0]!.fields).toMatchObject({
    category: "Beverages",
    supplier: null,
    mine: 1,
  });

  expect(() => write(suyama, "product/11", "the-product", 11, { price: 2250 })).toThrow(
    "only the VP and a manager change a product",
  );
  expect(() => write(buchanan, "product/11", "the-product", 11, { price: -1 })).toThrow("a price can't be negative");
  // what it must have, said to be nothing, is refused in words that say what it is
  for (const [field, says] of [
    ["price", "a price is a whole number of cents"],
    ["stock", "stock is a whole number"],
    ["discontinued", "discontinued is 0 or 1"],
  ] as const)
    expect(() => write(buchanan, "product/11", "the-product", 11, { [field]: null })).toThrow(says);
  write(buchanan, "product/11", "the-product", 11, { price: 2250, stock: 30, discontinued: 1 });
  expect(read(suyama, "product/11")[0]!.fields).toMatchObject({ price: 2250, stock: 30, discontinued: 1 });
  // its supplier is set by whoever keeps it, from those there are (todo 69); who only reads isn't offered them
  expect(read(suyama, `product/${tea.key}`)[0]!.fields.suppliers).toBe(null);
  expect(read(buchanan, `product/${tea.key}`)[0]!.fields.suppliers).toContainEqual([
    5,
    "Cooperativa de Quesos 'Las Cabras'",
  ]);
  expect(() => write(buchanan, `product/${tea.key}`, "the-product", tea.key, { supplier: 99 })).toThrow(
    "no such supplier",
  );
  write(buchanan, `product/${tea.key}`, "the-product", tea.key, { supplier: 5 });
  expect(read(suyama, `product/${tea.key}`)[0]!.fields).toMatchObject({ supplier: 5 });
  write(buchanan, `product/${tea.key}`, "the-product", tea.key, { supplier: null });
  expect(read(suyama, `product/${tea.key}`)[0]!.fields.supplier).toBe(null);

  expect(() => write(suyama, "suppliers", "a-supplier", null, { name: "Us" })).toThrow(
    "only the VP and a manager add a supplier",
  );
  write(1, "suppliers", "a-supplier", null, { name: "Bristol Teas", country: "UK" });
  expect(read(suyama, "suppliers").at(-1)!.fields).toMatchObject({ name: "Bristol Teas", products: 0 });
  expect(read(suyama, "supplier/5").map((t) => t.kind)).toEqual(["the-supplier", "a-product", "a-product"]);
  expect(() => write(suyama, "supplier/5", "the-supplier", 5, { phone: "0" })).toThrow(
    "only the VP and a manager change a supplier",
  );
  write(buchanan, "supplier/5", "the-supplier", 5, { phone: "(98) 598 76 55" });
  expect(read(suyama, "supplier/5")[0]!.fields.phone).toBe("(98) 598 76 55");
});

test("who reports to whom is the VP's, and never to someone below them", () => {
  const { read, write, invite } = start();
  const buchanan = invite(1, "Steven Buchanan");
  expect(() => write(buchanan, "employee/6", "the-employee", 6, { reports_to: 2 })).toThrow(
    "only the VP says who reports to whom",
  );
  expect(() => write(1, "employee/5", "the-employee", 5, { reports_to: 6 })).toThrow(
    "nobody reports to someone below them",
  );
  // direct table updates and multi-row inserts also refuse reporting cycles and `below` uses `union` so cycles can never loop (todo 154, review 057)
  const { db: directDb } = start();
  expect(() => directDb.run(`update employee set reports_to = 6 where id = 5`)).toThrow(
    "nobody reports to someone below them",
  );
  // multi-hop update cycle: VP (2) -> grandchild Suyama (6)
  expect(() => directDb.run(`update employee set reports_to = 6 where id = 2`)).toThrow(
    "nobody reports to someone below them",
  );
  // 2-person and 3-person cycles inserted in a single multi-row statement are refused
  expect(() =>
    directDb.run(
      `insert into employee (id, reports_to, last, first) values (91, 92, 'One', 'A'), (92, 91, 'Two', 'B')`,
    ),
  ).toThrow("nobody reports to someone below them");
  expect(() =>
    directDb.run(
      `insert into employee (id, reports_to, last, first) values (91, 92, 'One', 'A'), (92, 93, 'Two', 'B'), (93, 91, 'Three', 'C')`,
    ),
  ).toThrow("nobody reports to someone below them");
  // a valid forward reference in a multi-row insert succeeds
  directDb.run(
    `insert into employee (id, reports_to, last, first) values (91, 92, 'One', 'A'), (92, null, 'Two', 'B')`,
  );
  expect(directDb.query(`select employee from below where boss = 92 order by employee`).all()).toEqual([
    { employee: 91 },
    { employee: 92 },
  ]);
  expect(() => write(1, "employee/6", "the-employee", 6, { reports_to: 99 })).toThrow("no such employee");
  // one who reports to nobody would be out of everyone's sight but their own
  expect(() => write(1, "employee/6", "the-employee", 6, { reports_to: null })).toThrow(
    "everyone but the VP reports to someone",
  );
  expect(read(1, "employee/6")[0]!.fields.bosses.length).toBe(8);
  expect(read(buchanan, "employee/6")[0]!.fields.bosses).toBeNull();
  write(1, "employee/6", "the-employee", 6, { reports_to: 2 });
  // Suyama is no longer Buchanan's, nor are his orders
  expect(read(buchanan, "orders").length).toBe(42 + 72 + 43);
  expect(read(buchanan, "employee/6")).toEqual([]);
});

test("sales are read, never written", () => {
  const { read, write, db } = start();
  const [sum] = read(1, "sales");
  const newest = db.query<{ month: string }, []>("select max(substr(ordered, 1, 7)) month from orders").get()!;
  expect(sum!.fields).toMatchObject(newest);
  expect(() => write(1, "sales", "a-sum", sum!.key, { total: 0 })).toThrow("nothing changed");
});

test("an agent at the door acts for whoever made its link: told who they are and what they may, reads and writes as they may", async () => {
  const { server, read, write, invite } = start();
  // Suyama makes a link for his agent, as the members' panel does
  const suyama = invite(1, "Michael Suyama");
  write(suyama, "members", "a-link", null, { name: "Suyama's assistant" });
  const link = read(suyama, "members").find((t) => t.kind === "a-link")!;
  expect(link.fields).toMatchObject({ name: "Suyama's assistant" });
  const call = async (name: string, args: object = {}) => {
    const res = await fetch(`http://localhost:${server.port}${link.fields.path}`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = await res.json();
    const text = result.content[0].text as string;
    return result.isError ? { no: text } : name === "read_instructions" ? text : JSON.parse(text);
  };
  // it is told whom it works for, and only what Suyama may do: a rep keeps no products, and is told whose they are
  const skill = await call("read_instructions");
  expect(skill).toContain("## This app\n\nYou work at Northwind, a trading company's order desk");
  expect(skill).toContain("You work there for Michael Suyama, Sales Representative (`employee/6`).");
  expect(skill).toContain("Michael reports to Steven Buchanan.\n\nYou see Michael's own 67 orders.");
  expect(skill).toContain("a change to one is for Steven Buchanan to make");
  expect([skill.includes("Keep products"), skill.includes("Say who reports")]).toEqual([false, false]);
  expect(skill).toContain("| `order/<id>`");
  // an order's total is its lines: the freight is on top (Haiku, shipping 11074, took it to be in it)
  expect(skill).toContain("An order's `total` is its lines' subtotals, and no more: its `freight` is charged on top.");
  // it sees what Suyama sees
  expect((await call("read_doc", { doc: "orders" })).length).toBe(67);
  expect((await call("read_doc", { doc: "product/11" }))[0].fields.name).toBe("Queso Cabrales");
  // it takes an order, and the order is Suyama's; it adds a line
  await call("add_thing", { doc: "orders", kind: "an-order", fields: { customer: "VINET" } });
  const [order] = read(suyama, "orders");
  expect(order!.fields).toMatchObject({ company: "Vins et alcools Chevalier", by: "Michael Suyama" });
  await call("add_thing", { doc: `order/${order!.key}`, kind: "an-order-line", fields: { product: 11, qty: 6 } });
  expect(read(1, `order/${order!.key}`)[0]!.fields.total).toBe(12600);
  // and is refused what Suyama is refused, in the same words
  expect(await call("edit_thing", { doc: "product/11", kind: "the-product", key: 11, fields: { price: 1 } })).toEqual({
    no: "only the VP and a manager change a product",
  });
});

test("the skill, what the door tells an agent, is written for whom it works for: the VP, a manager, and no one", () => {
  const { read, invite } = start();
  const say = (who: Who) =>
    read(who, "instructions")
      .map((t) => t.fields.text)
      .join("\n\n");
  // the VP: everyone below, by whom they report to, every task, and who reports to whom
  const vp = say(1);
  expect(vp).toContain("You work there for Andrew Fuller, Vice President, Sales (`employee/2`).");
  expect(vp).toContain(
    "Andrew is the VP, and reports to no one.\n\nYou see 830 orders: Andrew's own, and those of the people below them:",
  );
  expect(vp).toContain("- Michael Suyama, Sales Representative, reports to Steven Buchanan (`employee/6`): 67 orders");
  expect([vp.includes("**Keep products.**"), vp.includes("**Say who reports to whom.**")]).toEqual([true, true]);
  // a manager: their own three, and the products, but not who reports to whom
  const buchanan = say(invite(1, "Steven Buchanan"));
  expect(buchanan).toContain(
    "You see 224 orders: Steven's own, and those of the people below them:\n\n- Michael Suyama, Sales Representative (`employee/6`): 67 orders",
  );
  expect([buchanan.includes("**Keep products.**"), buchanan.includes("**Say who reports to whom.**")]).toEqual([
    true,
    false,
  ]);
  // whom no member is: nothing written for them
  expect(say("nobody")).toBe("");
});
