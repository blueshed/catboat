// examples/cafe: the twelve-line story (docs/cafe-spec.md until 12 Dec 2026; in git at 7311fb3), plus every rule, snapshot, and refusal.
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { cafe } from "../../examples/cafe/server.ts";

type Said = { doc?: string; kind?: string; key?: number; fields?: Record<string, any> | null; no?: string };

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

function start() {
  const { db, server } = cafe(":memory:", 0, "foo");
  stops.push(() => server.stop(true));
  const at = `http://localhost:${server.port}`;

  /** Someone at a page, by cookie (`/live`) or by a carried order link (`/_live/order?link=…`). */
  async function page(link: string, carried?: string) {
    const heard: Said[] = [];
    let seen = 0;
    let waiting: (() => void) | undefined;
    const url =
      carried != null
        ? `ws://localhost:${server.port}/_live/order?link=${encodeURIComponent(carried)}`
        : `ws://localhost:${server.port}/live`;
    const ws = new WebSocket(url, {
      // @ts-expect-error Bun’s WebSocket takes headers; the page’s type doesn’t say so
      headers: link ? { cookie: `link=${link}` } : {},
    });
    // the rev a change ends with is kept by doc, apart from what was said: it is tested on its own
    const revs = new Map<string, string>();
    ws.onmessage = (e) => {
      const { rev, ...said } = JSON.parse(e.data);
      if (rev) revs.set(said.doc, rev);
      // a doc opened is told whole, in one: heard here a thing at a time, as a delta is
      if (said.things) for (const t of said.things) heard.push({ doc: said.doc, ...t });
      else heard.push(said);
      waiting?.();
    };
    const closed = new Promise<{ code: number; reason: string }>(
      (done) => (ws.onclose = (e) => done({ code: e.code, reason: e.reason })),
    );
    await new Promise((open) => (ws.onopen = open));
    const send = (m: object) => ws.send(JSON.stringify(m));
    async function next(n = 1) {
      seen += n;
      while (heard.length < seen) await new Promise<void>((r) => (waiting = r));
      return heard.slice(seen - n, seen);
    }
    return {
      closed,
      next,
      send,
      close: () => ws.close(),
      says: async (m: object, n = 1) => (send(m), next(n)),
      say: async (m: object) => (send(m), (await next())[0]!),
    };
  }

  /** An agent at the door, by its link. */
  function agent(path: string) {
    return async (name: string, args: object = {}) => {
      const res = await fetch(at + path, {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      const { result, error } = await res.json();
      if (error) return { no: error.message };
      const text = result.content[0].text;
      return result.isError ? { no: text } : name === "read_instructions" ? text : JSON.parse(text);
    };
  }

  return { db, at, page, agent };
}

/** Story 1 setup: Ana (front), Cara (front), Ben (kitchen). */
async function morning() {
  const app = start();
  const ana = await app.page("foo");
  await ana.say({ open: "members" });
  await ana.say({ doc: "members", kind: "a-member", key: 1, fields: { name: "Ana" } });
  const caras = (await ana.say({ doc: "members", kind: "a-member", fields: { name: "Cara", front: 1 } })).fields!;
  const bens = (await ana.say({ doc: "members", kind: "a-member", fields: { name: "Ben", kitchen: 1 } })).fields!;
  const cara = await app.page(caras.path.slice(4));
  const ben = await app.page(bens.path.slice(4));
  await ana.next(2);
  return { ...app, ana, cara, ben, caras, bens };
}

/** Story 1–3 setup: morning staff + Croissant (320p, count 2) & Espresso (280p, count 10), plus a rung-in order. */
async function rungIn() {
  const ctx = await morning();
  const { ana, cara, ben } = ctx;
  ana.send({ open: "menu" });
  cara.send({ open: "menu" });
  ben.send({ open: "menu" });
  const croissant = await cara.say({
    doc: "menu",
    kind: "a-dish",
    fields: { name: "Croissant", price: 320, count: 2 },
  });
  await ben.next(1);
  await ana.next(1);
  const espresso = await ben.say({ doc: "menu", kind: "a-dish", fields: { name: "Espresso", price: 280, count: 10 } });
  await cara.next(1);
  await ana.next(1);

  ana.send({ open: "orders" });
  cara.send({ open: "orders" });
  ben.send({ open: "kitchen" });
  const opened = await ana.say({ doc: "orders", kind: "an-order", fields: { label: "Window" } });
  const orderPath = opened.fields!.path as string;
  const orderToken = new URL(`http://x${orderPath}`).searchParams.get("link")!;
  await cara.next(1);

  const orderDoc = `order/${opened.key}`;
  await ana.says({ open: orderDoc }, 1);
  ana.send({ doc: orderDoc, kind: "an-order-line", fields: { dish: croissant.key, qty: 2 } });
  await ana.next(4);
  await ben.next(1);
  await cara.next(2);
  ana.send({ doc: orderDoc, kind: "an-order-line", fields: { dish: espresso.key, qty: 1 } });
  await ana.next(4);
  await ben.next(1);
  await cara.next(2);

  ana.send({ doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "in" } });
  await ana.next(2);
  await cara.next(1);
  const ticket = await ben.next(3); // a-ticket + 2 a-ticket-lines
  return { ...ctx, croissant, espresso, opened, orderDoc, orderPath, orderToken, ticket };
}

test("1–3: staff invite, agree menu and counts live, and ring in an order", async () => {
  const { at, ana, cara, ben, caras, bens } = await morning();
  expect([caras.front, caras.kitchen, bens.front, bens.kitchen]).toEqual([1, 0, 0, 1]);
  expect((await fetch(at + caras.path, { redirect: "manual" })).status).toBe(302);
  expect((await fetch(at + bens.path, { redirect: "manual" })).status).toBe(302);

  // Front of house (Cara) and kitchen (Ben) agree the menu and counts live
  ana.send({ open: "menu" });
  cara.send({ open: "menu" });
  ben.send({ open: "menu" });
  const croissant = await cara.say({
    doc: "menu",
    kind: "a-dish",
    fields: { name: "Croissant", price: 320, count: 3 },
  });
  expect(croissant.fields).toEqual({ name: "Croissant", price: 320, count: 3 });
  expect((await ben.next())[0]).toEqual(croissant);
  expect((await ana.next())[0]).toEqual(croissant);

  const espresso = await ben.say({ doc: "menu", kind: "a-dish", fields: { name: "Espresso", price: 280, count: 10 } });
  expect((await cara.next())[0]).toEqual(espresso);
  expect((await ana.next())[0]).toEqual(espresso);

  const adjusted = await cara.say({ doc: "menu", kind: "a-dish", key: croissant.key, fields: { count: 2 } });
  expect(adjusted.fields!.count).toBe(2);
  expect((await ben.next())[0]!.fields!.count).toBe(2);
  expect((await ana.next())[0]!.fields!.count).toBe(2);

  // Open an order, add two croissants (count drops to 0) and an espresso, and ring it in
  ana.send({ open: "orders" });
  cara.send({ open: "orders" });
  ben.send({ open: "kitchen" });
  const opened = await ana.say({ doc: "orders", kind: "an-order", fields: { label: "Window" } });
  expect(opened.fields).toEqual({
    label: "Window",
    status: "open",
    total: 0,
    dishes: 0,
    path: expect.stringMatching(/^\/order\?link=[0-9a-f]{32}$/),
  });
  expect((await cara.next())[0]!.fields!.label).toBe("Window");

  const orderDoc = `order/${opened.key}`;
  await ana.says({ open: orderDoc }, 1);
  ana.send({ doc: orderDoc, kind: "an-order-line", fields: { dish: croissant.key, qty: 2 } });
  const anaGot = await ana.next(4);
  expect(anaGot.find((m) => m.doc === "menu")!.fields!.count).toBe(0);
  expect((await ben.next())[0]!.fields!.count).toBe(0);
  await cara.next(2);
  ana.send({ doc: orderDoc, kind: "an-order-line", fields: { dish: espresso.key, qty: 1 } });
  await ana.next(4);
  await ben.next(1);
  await cara.next(2);

  ana.send({ doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "in" } });
  const rung = await ana.next(2);
  expect(rung.find((m) => m.doc === orderDoc)!.fields!.status).toBe("in");
  expect((await cara.next())[0]!.fields!.status).toBe("in");
  const kitchenHeard = await ben.next(3);
  expect(kitchenHeard.find((m) => m.kind === "a-ticket")!.fields).toEqual({ label: "Window", status: "in" });
  expect(kitchenHeard.filter((m) => m.kind === "a-ticket-line").map((m) => m.fields)).toEqual([
    { ticket: opened.key, name: "Croissant", qty: 2 },
    { ticket: opened.key, name: "Espresso", qty: 1 },
  ]);
});

test("4–6, 10: customer sees only their order, Ana stays Ana opening it, and customer writes change nothing", async () => {
  const { at, page, croissant, espresso, opened, orderDoc, orderPath, orderToken } = await rungIn();

  // Customer fetches their carried link: SSR filled, no-referrer, no cookie, no token echoed
  const res = await fetch(at + orderPath);
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("set-cookie")).toBeNull();
  const html = await res.text();
  expect(html).toContain(`label="Window"`);
  expect(html).toContain(`name="Croissant"`);
  expect(html).not.toContain(orderToken);

  const customer = await page("", orderToken);
  const custOrder = await customer.says({ open: "order" }, 3);
  expect(custOrder[0]!.fields).toEqual({ label: "Window", status: "in", total: 920 });
  expect(custOrder[0]!.fields!.path).toBeUndefined();
  expect(custOrder.slice(1).map((m) => m.fields)).toEqual([
    { dish: croissant.key, name: "Croissant", qty: 2, price: 320, subtotal: 640 },
    { dish: espresso.key, name: "Espresso", qty: 1, price: 280, subtotal: 280 },
  ]);
  for (const forbidden of ["menu", "orders", "kitchen", "members", orderDoc]) customer.send({ open: forbidden });

  // Ana opens the customer's link in her own browser (carrying Ana's cookie) and stays Ana
  const anaViewing = await fetch(at + orderPath, { headers: { cookie: "link=foo" } });
  expect(anaViewing.headers.get("set-cookie")).toBeNull();
  expect(anaViewing.headers.get("referrer-policy")).toBe("no-referrer");
  const anaCustSocket = await page("foo", orderToken);
  expect((await anaCustSocket.says({ open: "order" }, 3))[0]!.fields).toEqual({
    label: "Window",
    status: "in",
    total: 920,
  });

  // A bad or empty link in /order's address closes 4401, never falling back to Ana's cookie
  for (const [bad, reason] of [
    ["not-a-real-order", "That link opens nothing."],
    ["", "You need your link to come in: ask whoever invited you for it."],
  ] as const) {
    const ws = await page("foo", bad);
    expect(await ws.closed).toEqual({ code: 4401, reason });
  }
  const badHtml = await (await fetch(`${at}/order?link=bad`, { headers: { cookie: "link=foo" } })).text();
  expect(badHtml).not.toContain("<the-order");

  // 10. Whatever the customer sends, nothing is changed
  for (const write of [
    { doc: "order", kind: "the-order", key: opened.key, fields: { label: "Hack" } },
    { doc: "order", kind: "the-order", key: opened.key, fields: { status: "void" } },
    { doc: "order", kind: "the-order", key: opened.key, fields: null },
    { doc: "order", kind: "an-order-line", fields: { dish: espresso.key, qty: 1 } },
    { doc: "order", kind: "an-order-line", key: 1, fields: { qty: 99 } },
    { doc: "order", kind: "an-order-line", key: 1, fields: null },
    { doc: "menu", kind: "a-dish", fields: { name: "Free", price: 0, count: 1 } },
    { doc: "orders", kind: "an-order", fields: { label: "Free" } },
    { doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "up" } },
    { doc: "members", kind: "a-member", fields: { name: "Mallory", front: 1 } },
    { doc: "members", kind: "a-link", fields: { name: "bot" } },
  ]) {
    expect(await customer.say(write)).toEqual({ doc: write.doc, no: "nothing changed" });
  }
});

test("7–9: roles hold, Ben fires and bumps, customer sees Ready live, Cara runs and takes money", async () => {
  const { page, ana, cara, ben, opened, orderDoc, orderToken } = await rungIn();
  const customer = await page("", orderToken);
  await customer.says({ open: "order" }, 3);

  // 8. Ana can't fire or bump; Ben can't open, ring in, run, or take money
  for (const write of [
    { doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "fired" } },
    { doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "fired" } },
    { doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "up" } },
  ]) {
    expect(await ana.say(write)).toEqual({ doc: write.doc, no: "nothing changed" });
  }
  for (const write of [
    { doc: "orders", kind: "an-order", fields: { label: "Sneaky" } },
    { doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "run" } },
    { doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "run" } },
    { doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "paid" } },
  ]) {
    expect(await ben.say(write)).toEqual({ doc: write.doc, no: "nothing changed" });
  }

  // 7. Ben fires the ticket (can't bump before firing); everyone hears it live
  expect(await ben.say({ doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "up" } })).toEqual({
    doc: "kitchen",
    no: "fire it first",
  });
  const fired = await ben.say({ doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "fired" } });
  expect(fired.fields!.status).toBe("fired");
  expect((await ana.next(2)).every((m) => m.fields!.status === "fired")).toBe(true);
  expect((await cara.next())[0]!.fields!.status).toBe("fired");
  expect((await customer.next())[0]!.fields!.status).toBe("fired");

  // 9. Ben bumps -> Ready live; Cara runs -> leaves kitchen; Cara takes money -> leaves orders
  const bumped = await ben.say({ doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "up" } });
  expect(bumped.fields!.status).toBe("up");
  expect(await ben.say({ doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "fired" } })).toEqual({
    doc: "kitchen",
    no: "that ticket isn't waiting",
  });
  expect((await customer.next())[0]!.fields!.status).toBe("up");
  await ana.next(2);
  await cara.next(1);

  await cara.says({ open: orderDoc }, 3);
  expect(await cara.say({ doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "paid" } })).toEqual({
    doc: orderDoc,
    no: "run it first",
  });
  cara.send({ doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "run" } });
  expect((await cara.next(2)).every((m) => m.fields!.status === "run")).toBe(true);
  expect((await ben.next(3)).every((m) => m.fields === null)).toBe(true);
  expect((await customer.next())[0]!.fields!.status).toBe("run");
  await ana.next(2);

  cara.send({ doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "paid" } });
  const paid = await cara.next(2);
  expect(paid.find((m) => m.doc === "orders")!.fields).toBeNull();
  expect(paid.find((m) => m.doc === orderDoc)!.fields!.status).toBe("paid");
  expect((await customer.next())[0]!.fields!.status).toBe("paid");
  await ana.next(2);

  // Paid order refuses voiding, renaming, and line edits with "that order is already paid"
  for (const write of [
    { doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "void" } },
    { doc: orderDoc, kind: "the-order", key: opened.key, fields: { label: "Late" } },
    { doc: orderDoc, kind: "an-order-line", fields: { dish: 1, qty: 1 } },
    { doc: orderDoc, kind: "an-order-line", key: 1, fields: { qty: 3 } },
    { doc: orderDoc, kind: "an-order-line", key: 1, fields: null },
  ]) {
    expect(await cara.say(write)).toEqual({ doc: orderDoc, no: "that order is already paid" });
  }
});

test("11 & snapshots: 86'd until restocked, line merging, price snapshot, and removing a paid dish", async () => {
  const { page, ana, ben, croissant, opened, orderDoc, orderToken } = await rungIn();

  // 11. Croissants are 86'd (count 0): refused until Ben restocks to 6; adding twice merges into one line
  const o2 = await ana.say({ doc: "orders", kind: "an-order", fields: { label: "Bar" } });
  const o2Doc = `order/${o2.key}`;
  await ana.says({ open: o2Doc }, 1);
  expect(await ana.say({ doc: o2Doc, kind: "an-order-line", fields: { dish: croissant.key, qty: 1 } })).toEqual({
    doc: o2Doc,
    no: "that's 86'd",
  });
  await ben.say({ doc: "menu", kind: "a-dish", key: croissant.key, fields: { count: 6 } });
  await ana.next(1);
  ana.send({ doc: o2Doc, kind: "an-order-line", fields: { dish: croissant.key, qty: 1 } });
  await ana.next(4);
  ana.send({ doc: o2Doc, kind: "an-order-line", fields: { dish: croissant.key, qty: 2 } });
  const merged = await ana.next(4);
  expect(merged.find((m) => m.kind === "an-order-line")!.fields!.qty).toBe(3);
  expect(merged.find((m) => m.doc === "menu")!.fields!.count).toBe(3);

  // Changing croissant's name and price on the menu does NOT change the existing order's snapshot or total
  await ben.say({ doc: "menu", kind: "a-dish", key: croissant.key, fields: { name: "Brioche", price: 500 } });
  await ana.next(1);
  const cust = await page("", orderToken);
  const snap = await cust.says({ open: "order" }, 3);
  expect(snap[0]!.fields!.total).toBe(920);
  expect(snap[1]!.fields).toEqual({ dish: croissant.key, name: "Croissant", qty: 2, price: 320, subtotal: 640 });

  // While croissant is on an active order, it can't leave the menu; once all its orders are paid or void, it can
  expect(await ana.say({ doc: "menu", kind: "a-dish", key: croissant.key, fields: null })).toEqual({
    doc: "menu",
    no: "that dish is on an order",
  });
  ana.send({ doc: o2Doc, kind: "the-order", key: o2.key, fields: { status: "void" } });
  await ana.next(3);
  await ben.say({ doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "fired" } });
  await ana.next(2);
  await ben.say({ doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "up" } });
  await ana.next(2);
  ana.send({ doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "run" } });
  await ana.next(2);
  ana.send({ doc: orderDoc, kind: "the-order", key: opened.key, fields: { status: "paid" } });
  await ana.next(2);

  expect((await ana.say({ doc: "menu", kind: "a-dish", key: croissant.key, fields: null })).fields).toBeNull();
  // Historical paid order still shows the deleted dish's original name, price, and total
  const after = await page("", orderToken);
  const kept = await after.says({ open: "order" }, 3);
  expect(kept[0]!.fields!.total).toBe(920);
  expect(kept[1]!.fields).toEqual({ dish: null, name: "Croissant", qty: 2, price: 320, subtotal: 640 });
});

test("12: Ana's agent rings in an order through the door, and its write to fire it changes nothing", async () => {
  const { agent, ana, ben } = await morning();
  ben.send({ open: "menu" });
  await ben.say({ doc: "menu", kind: "a-dish", fields: { name: "Latte", price: 350, count: 4 } });
  const link = await ana.say({ doc: "members", kind: "a-link", fields: { name: "till-bot" } });
  const bot = agent(link.fields!.path);

  expect(await bot("read_instructions")).toContain("The café: front of house, kitchen");
  expect(await bot("list_docs")).toEqual(expect.arrayContaining(["menu", "members"]));
  expect(await bot("list_docs")).not.toContain("kitchen");

  const [opened] = await bot("add_thing", { doc: "orders", kind: "an-order", fields: { label: "Counter" } });
  // an agent is never told a customer's link, on add, in orders, or in order/<id> (review 052, finding 8)
  expect(opened.fields.path).toBeNull();
  const doc = `order/${opened.key}`;
  await bot("add_thing", { doc, kind: "an-order-line", fields: { dish: 1, qty: 2 } });
  const [rung] = await bot("edit_thing", { doc, kind: "the-order", key: opened.key, fields: { status: "in" } });
  expect([rung.fields.status, rung.fields.path]).toEqual(["in", null]);
  expect((await bot("read_doc", { doc: "orders" })).map((t: Said) => t.fields!.path)).toEqual([null]);
  expect((await bot("read_doc", { doc })).find((t: Said) => t.kind === "the-order")!.fields!.path).toBeNull();
  // an agent member with front-of-house role is also told no customer link, while Ana (person) still gets it
  const agentMember = await ana.say({
    doc: "members",
    kind: "a-member",
    fields: { name: "FrontBot", agent: 1, front: 1 },
  });
  const frontBot = agent(agentMember.fields!.path);
  expect((await frontBot("read_doc", { doc: "orders" })).map((t: Said) => t.fields!.path)).toEqual([null]);
  expect((await frontBot("read_doc", { doc })).find((t: Said) => t.kind === "the-order")!.fields!.path).toBeNull();
  ana.send({ open: "orders" });
  expect((await ana.next())[0]!.fields!.path).toMatch(/^\/order\?link=[0-9a-f]{32}$/);
  await ana.say({ doc: "members", kind: "a-member", key: agentMember.key, fields: null });
  expect(
    await bot("edit_thing", { doc: "kitchen", kind: "a-ticket", key: opened.key, fields: { status: "fired" } }),
  ).toEqual({ no: "no doc called kitchen is yours to write: see list_docs" });
  // the agent stands for Ana, and is told no link: not hers, not one she gave, not its own. Nor does it deal
  // in them, or invite
  const staff = await bot("read_doc", { doc: "members" });
  expect(JSON.stringify(staff)).not.toMatch(/\/in\/|\/mcp\//);
  expect(staff.map((t: Said) => t.kind)).not.toContain("a-link");
  const members = (kind: string, body: object) => bot("add_thing", { doc: "members", kind, fields: body });
  expect(await members("a-member", { name: "Mallory", front: 1 })).toEqual({ no: "an agent doesn't invite" });
  expect(await members("a-link", { name: "another" })).toEqual({ no: "links are a person's to give" });
  expect(await bot("edit_thing", { doc: "members", kind: "a-link", key: link.key, fields: { name: "x" } })).toEqual({
    no: `there is no a-link ${link.key} in members`,
  });
  // its link is Ana's to name, replace and take away
  expect(
    (await ana.say({ doc: "members", kind: "a-link", key: link.key, fields: { name: "pos-bot" } })).fields!.name,
  ).toBe("pos-bot");
  const newLink = await ana.say({ doc: "members", kind: "a-link", key: link.key, fields: { replace: 1 } });
  expect(newLink.key).toBe(link.key);
  expect(newLink.fields!.path).not.toBe(link.fields!.path);
  expect(await bot("list_docs")).toEqual({ no: "That link opens nothing." });
  expect((await ana.say({ doc: "members", kind: "a-link", key: newLink.key, fields: null })).fields).toBeNull();
});

test("counts, voiding, dual roles, and every refusal in §5", async () => {
  const { ana, ben, page, db } = await morning();
  // an order long paid, so an order's id and its lines' ids differ
  db.run(`insert into orders (label, status) values ('yesterday', 'paid')`);
  ana.send({ open: "menu" });
  ana.send({ open: "orders" });
  ben.send({ open: "kitchen" });

  // Menu refusals
  expect(await ana.say({ doc: "menu", kind: "a-dish", fields: { name: " ", price: 100, count: 1 } })).toEqual({
    doc: "menu",
    no: "a dish needs a name",
  });
  expect(await ana.say({ doc: "menu", kind: "a-dish", fields: { name: "Tea", price: "free", count: 1 } })).toEqual({
    doc: "menu",
    no: "a price must be a whole number of pence",
  });
  expect(await ana.say({ doc: "menu", kind: "a-dish", fields: { name: "Tea", price: -1, count: 1 } })).toEqual({
    doc: "menu",
    no: "a price can't be negative",
  });
  expect(await ana.say({ doc: "menu", kind: "a-dish", fields: { name: "Tea", price: 200, count: "lots" } })).toEqual({
    doc: "menu",
    no: "a count must be a whole number",
  });
  expect(await ana.say({ doc: "menu", kind: "a-dish", fields: { name: "Tea", price: 200, count: -1 } })).toEqual({
    doc: "menu",
    no: "a count can't be negative",
  });
  const tea = await ana.say({ doc: "menu", kind: "a-dish", fields: { name: "Tea", price: 250, count: 2 } });
  const cake = await ana.say({ doc: "menu", kind: "a-dish", fields: { name: "Cake", price: 400, count: 5 } });
  expect(await ana.say({ doc: "menu", kind: "a-dish", fields: { name: "Tea", price: 250, count: 1 } })).toEqual({
    doc: "menu",
    no: "a dish with that name is already on the menu",
  });
  expect(await ana.say({ doc: "menu", kind: "a-dish", key: cake.key, fields: { name: "Tea" } })).toEqual({
    doc: "menu",
    no: "a dish with that name is already on the menu",
  });
  expect(await ana.say({ doc: "menu", kind: "a-dish", key: cake.key, fields: { count: 5 } })).toEqual({
    doc: "menu",
    no: "nothing changed",
  });

  // Order & line refusals, count restoration on reduce/void line/void order
  const o = await ana.say({ doc: "orders", kind: "an-order", fields: { label: "T1" } });
  const doc = `order/${o.key}`;
  await ana.says({ open: doc }, 1);
  expect(await ana.say({ doc, kind: "the-order", key: o.key, fields: null })).toEqual({ doc, no: "nothing changed" });
  expect(await ana.say({ doc, kind: "the-order", key: o.key, fields: { status: "in" } })).toEqual({
    doc,
    no: "an order needs at least one dish",
  });
  expect(await ana.say({ doc, kind: "the-order", key: o.key, fields: { label: "T2", status: "in" } })).toEqual({
    doc,
    no: "change the label or the status, not both",
  });
  expect(await ana.say({ doc, kind: "the-order", key: o.key, fields: { status: "run" } })).toEqual({
    doc,
    no: "it isn't up yet",
  });
  expect(await ana.say({ doc, kind: "an-order-line", fields: { dish: 999, qty: 1 } })).toEqual({
    doc,
    no: "no such dish",
  });
  expect(await ana.say({ doc, kind: "an-order-line", fields: { dish: tea.key, qty: 0 } })).toEqual({
    doc,
    no: "quantity must be at least one",
  });
  expect(await ana.say({ doc, kind: "an-order-line", fields: { dish: tea.key, qty: 3 } })).toEqual({
    doc,
    no: "not enough left",
  });

  // Take all 2 teas -> count 0 (86'd); reducing to 1 is never refused and restores count to 1
  ana.send({ doc, kind: "an-order-line", fields: { dish: tea.key, qty: 2 } });
  const added = await ana.next(4);
  const teaLine = added.find((m) => m.kind === "an-order-line")!;
  expect(added.find((m) => m.doc === "menu")!.fields!.count).toBe(0);
  expect(await ana.say({ doc, kind: "an-order-line", key: teaLine.key, fields: { qty: 3 } })).toEqual({
    doc,
    no: "that's 86'd",
  });
  ana.send({ doc, kind: "an-order-line", key: teaLine.key, fields: { qty: 1 } });
  expect((await ana.next(4)).find((m) => m.doc === "menu")!.fields!.count).toBe(1);
  expect(await ana.say({ doc, kind: "an-order-line", key: teaLine.key, fields: { qty: 3 } })).toEqual({
    doc,
    no: "not enough left",
  });
  expect(await ana.say({ doc, kind: "an-order-line", key: teaLine.key, fields: { qty: 0 } })).toEqual({
    doc,
    no: "quantity must be at least one",
  });
  expect((await ana.say({ doc: "menu", kind: "a-dish", key: cake.key, fields: null })).fields).toBeNull();

  // Ring in, then try to void the last line -> refused; voiding the order succeeds and gives count back
  ana.send({ doc, kind: "the-order", key: o.key, fields: { status: "in" } });
  await ana.next(2);
  await ben.next(2);
  expect(await ana.say({ doc, kind: "an-order-line", key: teaLine.key, fields: null })).toEqual({
    doc,
    no: "void the order instead",
  });
  expect(await ana.say({ doc, kind: "the-order", key: o.key, fields: { status: "open" } })).toEqual({
    doc,
    no: "an order doesn't go back",
  });
  ana.send({ doc, kind: "the-order", key: o.key, fields: { status: "void" } });
  const voided = await ana.next(3);
  expect(voided.find((m) => m.doc === "menu")!.fields!.count).toBe(2);
  expect((await ben.next(2)).every((m) => m.fields === null)).toBe(true);
  for (const write of [
    { doc, kind: "the-order", key: o.key, fields: { label: "Nope" } },
    { doc, kind: "the-order", key: o.key, fields: { status: "in" } },
    { doc, kind: "an-order-line", fields: { dish: tea.key, qty: 1 } },
    { doc, kind: "an-order-line", key: teaLine.key, fields: { qty: 2 } },
    { doc, kind: "an-order-line", key: teaLine.key, fields: null },
  ]) {
    expect(await ana.say(write)).toEqual({ doc, no: "that order is void" });
  }

  // Fired order can't be voided, renamed, or edited
  const o2 = await ana.say({ doc: "orders", kind: "an-order", fields: { label: "T2" } });
  const doc2 = `order/${o2.key}`;
  await ana.says({ open: doc2 }, 1);
  ana.send({ doc: doc2, kind: "an-order-line", fields: { dish: tea.key, qty: 1 } });
  const line2 = (await ana.next(4)).find((m) => m.kind === "an-order-line")!;
  ana.send({ doc: doc2, kind: "the-order", key: o2.key, fields: { status: "in" } });
  await ana.next(2);
  await ben.next(2);
  await ben.say({ doc: "kitchen", kind: "a-ticket", key: o2.key, fields: { status: "fired" } });
  await ana.next(2);
  for (const write of [
    { doc: doc2, kind: "the-order", key: o2.key, fields: { status: "void" } },
    { doc: doc2, kind: "the-order", key: o2.key, fields: { label: "Late" } },
    { doc: doc2, kind: "an-order-line", fields: { dish: tea.key, qty: 1 } },
    { doc: doc2, kind: "an-order-line", key: line2.key, fields: { qty: 2 } },
    { doc: doc2, kind: "an-order-line", key: line2.key, fields: null },
  ]) {
    expect(await ana.say(write)).toEqual({ doc: doc2, no: "that order is already fired" });
  }
  expect(await ana.say({ doc: doc2, kind: "the-order", key: o2.key, fields: { status: "in" } })).toEqual({
    doc: doc2,
    no: "an order doesn't go back",
  });

  // Member rules & dual-role member holding both front and kitchen
  expect(await ben.say({ doc: "members", kind: "a-member", fields: { name: "Dan", kitchen: 1 } })).toEqual({
    doc: "members",
    no: "only front of house invites",
  });
  expect(await ana.say({ doc: "members", kind: "a-member", fields: { name: "Dan", front: 0, kitchen: 0 } })).toEqual({
    doc: "members",
    no: "a member has a role",
  });
  expect(await ana.say({ doc: "members", kind: "a-member", fields: { name: " ", front: 1 } })).toEqual({
    doc: "members",
    no: "a member needs a name",
  });
  expect(await ana.say({ doc: "members", kind: "a-member", fields: { name: "Ben", front: 1 } })).toEqual({
    doc: "members",
    no: "somebody has that name",
  });
  expect(await ana.say({ doc: "members", kind: "a-member", key: 2, fields: { name: "C" } })).toEqual({
    doc: "members",
    no: "you name only yourself",
  });
  expect(await ana.say({ doc: "members", kind: "a-member", key: 1, fields: { replace: 1 } })).toEqual({
    doc: "members",
    no: "the first link is ROOT_TOKEN",
  });

  const sams = (await ana.say({ doc: "members", kind: "a-member", fields: { name: "Sam", front: 1, kitchen: 1 } }))
    .fields!;
  const sam = await page(sams.path.slice(4));
  await sam.says({ open: "orders" }, 1);
  const o3 = await sam.say({ doc: "orders", kind: "an-order", fields: { label: "Sam's" } });
  const doc3 = `order/${o3.key}`;
  await sam.says({ open: doc3 }, 1);
  await sam.says({ doc: doc3, kind: "an-order-line", fields: { dish: tea.key, qty: 1 } }, 3);
  await sam.says({ doc: doc3, kind: "the-order", key: o3.key, fields: { status: "in" } }, 2);
  await sam.says({ open: "kitchen" }, 4);
  const firedBySam = await sam.says({ doc: "kitchen", kind: "a-ticket", key: o3.key, fields: { status: "fired" } }, 3);
  expect(firedBySam.some((m) => m.kind === "a-ticket" && m.key === o3.key && m.fields!.status === "fired")).toBe(true);
  await ben.next(3);
  await ana.next(5);
  const replaced = await ana.say({ doc: "members", kind: "a-member", key: 4, fields: { replace: 1 } });
  expect(replaced.fields!.path).not.toBe(sams.path);
  expect((await sam.closed).code).toBe(4401);
  await ana.next(); // Sam left
  expect(await ben.say({ doc: "members", kind: "a-member", key: 1, fields: null })).toEqual({
    doc: "members",
    no: "you remove only those you invited",
  });
  expect((await ana.say({ doc: "members", kind: "a-member", key: 4, fields: null })).fields).toBeNull();
  expect(() => cafe(":memory:", 0, "")).toThrow("ROOT_TOKEN isn't set");
});

test("a store from when the café's members were its own is brought forward: roles, links and orders as they were", async () => {
  const file = `${require("node:os").tmpdir()}/catboat-cafe-old-${process.pid}.sqlite`;
  const old = new (require("bun:sqlite").Database)(file);
  old.run(`
    create table member (
      id integer primary key,
      name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
      front integer default 0 constraint "a member has a role" check (
        typeof(front) = 'integer' and front in (0, 1) and typeof(kitchen) = 'integer' and kitchen in (0, 1) and (front or kitchen)
      ),
      kitchen integer default 0,
      inviter integer references member
    );
    create table member_link (
      id integer primary key,
      token unique default (lower(hex(randomblob(16)))),
      member integer references member,
      label constraint "a link for an agent needs a name" check (label is null or trim(label) <> '')
    );
    create table dish (id integer primary key, name unique, price integer, count integer);
    create table orders (
      id integer primary key,
      label not null default '',
      status not null default 'open' check (status in ('open', 'in', 'fired', 'up', 'run', 'paid', 'void')),
      token unique default (lower(hex(randomblob(16))))
    );
    create table order_line (id integer primary key, ord integer references orders,
      dish integer references dish on delete set null, name not null, price integer not null, qty integer, unique (ord, dish));
    create index member_inviter on member (inviter);
    create index member_link_member on member_link (member);
    create unique index member_link_own on member_link (member) where label is null;
    create view asks (who, member, agent) as select id, id, 0 from member;
    create view link (token, who, label) as select token, member, label from member_link;
    create view docs (who, doc, kind, key, fields) as select m.id, 'members', 'a-member', m.id, '{}' from member m where m.front;
    -- a view of its own time, named nowhere now: the rename checks it too, so it goes as every view does
    create view document (who, name) as select id, name from member;
    insert into member (id, name, front, kitchen, inviter) values (1, 'Ana', 1, 0, null), (2, 'Ben', 0, 1, 1);
    insert into member_link (token, member, label) values ('old-root', 1, null), ('bens', 2, null), ('ana-bot', 1, 'bot');
    insert into dish (id, name, price, count) values (1, 'Croissant', 320, 5);
    insert into orders (id, label, status, token) values (1, 'Window', 'in', 'cust-tok');
    insert into order_line (ord, dish, name, price, qty) values (1, 1, 'Croissant', 320, 2);
  `);
  old.close();
  const starts = () => {
    const { db, server } = cafe(file, 0, "foo", "a key");
    stops.push(() => (server.stop(true), db.close()));
    return { db, at: `http://localhost:${server.port}` };
  };
  const { db, at } = starts();
  stops.push(() => require("node:fs").rmSync(file, { force: true }));
  // each has the role they had, and the link
  expect(db.query(`select name, front, kitchen, inviter from staff order by id`).all()).toEqual([
    { name: "Ana", front: 1, kitchen: 0, inviter: null },
    { name: "Ben", front: 0, kitchen: 1, inviter: 1 },
  ]);
  const visit = async (path: string) => (await fetch(at + path, { redirect: "manual" })).status;
  expect([await visit("/in/foo"), await visit("/in/bens"), await visit("/in/old-root")]).toEqual([302, 302, 401]);
  // a customer's link opens their order still, and nothing in the store says it
  expect(await (await fetch(`${at}/order?link=cust-tok`)).text()).toContain(`label="Window"`);
  expect(db.query(`select count(*) n from orders where token not like 'sealed.%'`).get()).toEqual({ n: 0 });
  expect(db.query(`select count(*) n from catboat_link where token not like 'sealed.%'`).get()).toEqual({ n: 0 });
  // Ana's agent rings as it did; and an order opened now has a link of its own, sealed, though the old
  // table would have kept one as it is
  const bot = async (name: string, args: object) =>
    JSON.parse(
      (
        await (
          await fetch(`${at}/mcp/ana-bot`, {
            method: "POST",
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
          })
        ).json()
      ).result.content[0].text,
    );
  const [opened] = await bot("add_thing", { doc: "orders", kind: "an-order", fields: { label: "Door" } });
  // an agent isn't told the customer's link, while the store keeps it encrypted and it opens the customer's page
  expect(opened.fields.path).toBeNull();
  const doorToken = db
    .query<{ token: string }, [number]>(`select decrypt(token) token from orders where id = ?`)
    .get(opened.key)!.token;
  expect(doorToken).toMatch(/^[0-9a-f]{32}$/);
  expect(await (await fetch(`${at}/order?link=${doorToken}`)).text()).toContain(`label="Door"`);
  // an invitation is refused, and made, as it is in a new store
  const page = new WebSocket(`ws://localhost:${new URL(at).port}/live`, {
    // @ts-expect-error Bun’s WebSocket takes headers; the page’s type doesn’t say so
    headers: { cookie: "link=bens" },
  });
  const said = new Promise<Said>((done) => (page.onmessage = (e) => done(JSON.parse(e.data))));
  page.onopen = () =>
    page.send(JSON.stringify({ doc: "members", kind: "a-member", fields: { name: "Cy", kitchen: 1 } }));
  expect(await said).toEqual({ doc: "members", no: "only front of house invites" });
  page.close();
  // started again, it is not brought forward twice
  const again = starts();
  expect(again.db.query(`select count(*) n from member`).get()).toEqual({ n: 2 });
});

test("a café whose customers' links were sealed doesn't start with another key, though only the first member is in", async () => {
  const file = `${require("node:os").tmpdir()}/catboat-cafe-key-${process.pid}.sqlite`;
  const first = cafe(file, 0, "foo", "one key");
  first.db.run(
    `insert into doc_orders (who, doc, kind, fields) values (1, 'orders', 'an-order', '{"label":"Table 4"}')`,
  );
  await first.server.stop(true);
  first.db.close();
  expect(() => cafe(file, 0, "foo", "another key")).toThrow(
    "LINK_KEY isn't the secret 1 of this store's links were sealed with",
  );
  const again = cafe(file, 0, "foo", "one key");
  expect(again.db.query(`select count(*) n from orders`).get()).toEqual({ n: 1 });
  await again.server.stop(true);
  again.db.close();
  require("node:fs").rmSync(file, { force: true });
});

test("a key said for the first time seals a customer's link where it stands, and it opens their order still", async () => {
  const file = `${require("node:os").tmpdir()}/catboat-cafe-first-key-${process.pid}.sqlite`;
  const first = cafe(file, 0, "foo");
  first.db.run(
    `insert into doc_orders (who, doc, kind, fields) values (1, 'orders', 'an-order', '{"label":"Table 4"}')`,
  );
  const { token } = first.db.query<{ token: string }, []>(`select token from orders`).get()!;
  await first.server.stop(true);
  first.db.close();
  const sealed = cafe(file, 0, "foo", "a key");
  expect([
    sealed.db.query<{ sealed: number }, []>(`select token like 'sealed.%' sealed from orders`).get()!.sealed,
    sealed.db.query<{ who: string }, [string]>(`select who from link where token = encrypt(?)`).get(token)!.who,
  ]).toEqual([1, "order/1"]);
  await sealed.server.stop(true);
  sealed.db.close();
  for (const end of ["", "-wal", "-shm"]) require("node:fs").rmSync(`${file}${end}`, { force: true });
});

test("brochure exposes public files (who = 'anyone') downloadable by name (todo 285)", async () => {
  const dir = `${tmpdir()}/catboat-cafe-brochure-${process.pid}`;
  const { db, server } = cafe(":memory:", 0, "foo", undefined, folder(dir));
  stops.push(async () => {
    await server.stop(true);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.run(
    `insert into member (id, name, inviter, said) values (2, 'Sam', 1, '{"kitchen":1}');
     insert into catboat_link (token, member) values (encrypt('sam'), 2)`,
  );
  const at = `http://localhost:${server.port}`;
  const pdf = new Uint8Array([37, 80, 68, 70]);
  const up = await fetch(`${at}/file/menu.pdf`, { method: "PUT", headers: { cookie: "link=foo" }, body: pdf });
  expect(up.status).toBe(201);
  const file = await up.text();

  // missing file refused; kitchen cannot add a brochure
  expect(() =>
    db.run(`insert into doc_brochure (who, doc, kind, fields) values (1, 'brochure', 'a-brochure', ?)`, [
      JSON.stringify({ name: "Ghost", file: `file:${"0".repeat(64)}.pdf` }),
    ]),
  ).toThrow("a file is one that was kept here");
  db.run(`insert into doc_brochure (who, doc, kind, fields) values (2, 'brochure', 'a-brochure', ?)`, [
    JSON.stringify({ name: "Kitchen copy", file }),
  ]);
  expect(db.query(`select count(*) n from brochure`).get()).toEqual({ n: 0 });

  // front of house adds the brochure; duplicate name is refused in app words; an unauthenticated visitor downloads it
  db.run(`insert into doc_brochure (who, doc, kind, fields) values (1, 'brochure', 'a-brochure', ?)`, [
    JSON.stringify({ name: "Autumn menu", file }),
  ]);
  expect(() =>
    db.run(`insert into doc_brochure (who, doc, kind, fields) values (1, 'brochure', 'a-brochure', ?)`, [
      JSON.stringify({ name: "Autumn menu", file }),
    ]),
  ).toThrow("a brochure with that name is already here");
  const pub = await fetch(`${at}/file/${file}?doc=brochure`);
  expect([pub.status, pub.headers.get("content-disposition"), new Uint8Array(await pub.arrayBuffer())]).toEqual([
    200,
    `attachment; filename="Autumn menu.pdf"; filename*=UTF-8''Autumn%20menu.pdf`,
    pdf,
  ]);
  // kitchen reads brochures added by front of house, still cannot delete; front of house can
  expect(db.query<{ name: string }, []>(`select fields ->> 'name' name from doc_brochure where who = 2`).all()).toEqual(
    [{ name: "Autumn menu" }],
  );
  db.run(`delete from doc_brochure where who = 2 and doc = 'brochure' and kind = 'a-brochure' and key = 1`);
  expect(db.query(`select count(*) n from brochure`).get()).toEqual({ n: 1 });
  db.run(`delete from doc_brochure where who = 1 and doc = 'brochure' and kind = 'a-brochure' and key = 1`);
  expect(db.query(`select count(*) n from brochure`).get()).toEqual({ n: 0 });
});
