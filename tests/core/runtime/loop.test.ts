// The runtime loop from end to end, with nothing else on it: a store of lists, a server, a page that ticks an item as a
// person does, and another that hears it. Nobody is asked who they are.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";

import type { Asked } from "../../../src/runtime/page/catboat-doc.ts";
import { hooksOf, type LocalDocStore } from "../../../src/store/store.ts";
import { enter, leave, until } from "../../dom.ts";
import { LISTS } from "../store/lists.ts";
import { alone, pageOn } from "./alone.ts";

const db = new Database(":memory:");
const s = alone(db, LISTS);
db.run(`insert into list values (1, 'Food', 1); insert into item values (1, 1, 'milk', 0), (2, 1, 'bread', 0)`);
const shell = () => new Response(`<main><catboat-doc doc="list/1"></catboat-doc></main>`);
const server = Bun.serve({ port: 0, routes: { ...s.page("/", shell), ...s.routes }, websocket: s.websocket });

const item = (key: number) => document.querySelector<HTMLElement>(`an-item[key="${key}"]`)!;
const isDone = (key: number) => item(key).dataset.done === "1";

beforeAll(async () => {
  enter(server.url.href);
  // the page as it is served, and then its script
  document.body.innerHTML = await (await fetch(server.url.href)).text();
  await import("catboat/doc");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("a page is served with its doc filled in", async () => {
  const html = await (await fetch(server.url.href)).text();
  expect(html).toContain(
    `<the-list key="1" data-name="Food" data-by="p1"></the-list>` +
      `<an-item key="1" data-text="milk" data-done="0"></an-item>` +
      `<an-item key="2" data-text="bread" data-done="0"></an-item>`,
  );
});

test("an item ticked on one page is written, and told to each page that has the doc open", async () => {
  await until(() => s.heard().length === 1, "the page to open its doc");
  const other = await pageOn(server);
  await other({ open: "list/1" });

  item(1).addEventListener("click", () =>
    item(1).dispatchEvent(new CustomEvent("write", { detail: { done: 1 }, bubbles: true })),
  );
  item(1).click();

  await until(() => isDone(1), "the tick to be heard");
  expect(await other()).toEqual({
    doc: "list/1",
    kind: "an-item",
    key: 1,
    fields: { done: 1 },
    some: 1,
    rev: s.heard()[0]!.rev,
  });
  expect(isDone(2)).toBe(false);
  expect(db.query(`select done from item where id = 1`).get()).toEqual({ done: 1 });
});

test("a write the app refuses is said, in the app's words, to the page that asked, and nothing is told", async () => {
  const other = await pageOn(server);
  await other({ open: "list/1" });
  const write: Asked = new CustomEvent("write", { detail: { text: " " }, bubbles: true });
  item(2).dispatchEvent(write);
  expect(await write.answered).toBe("an item needs words");
  expect(item(2).dataset.text).toBe("bread");
  expect(other.heard).toEqual([]);
});

test("what is written straight to the database is told once the loop is asked to", async () => {
  db.run(`insert into item values (3, 1, 'jam', 0)`);
  await s.changed();
  await until(() => item(3), "the new item");
  expect(item(3).dataset.text).toBe("jam");
});

test("a doc is read, written, and told of from code as from a page", async () => {
  expect(await s.list(1)).toEqual(["list/1", "lists", "members"]);
  expect(await s.read(1, "lists")).toEqual([{ kind: "a-list", key: 1, fields: { name: "Food", by: "p1" } }]);
  const told = await s.write(1, { doc: "list/1", kind: "an-item", key: 3, fields: null });
  expect(told).toMatchObject([{ who: 1, doc: "list/1", kind: "an-item", key: 3, fields: null }]);
});

test("a write is answered with what it changed, though code wrote just before it and that isn't told yet", async () => {
  await s.open(1, "list/1");
  void (s.store as LocalDocStore).mutate((db) => void db.run(`insert into item values (7, 1, 'jam', 0)`));
  const told = await s.write(1, { doc: "list/1", kind: "an-item", key: 1, fields: { text: "oat milk" } });
  expect(told).toMatchObject([{ doc: "list/1", kind: "an-item", key: 1, fields: { text: "oat milk" } }]);
  s.close(1, ["list/1"]);
});

test("the ways in and out, where nobody is asked who they are, are the page itself", async () => {
  for (const [path, method] of [
    ["in/anything", "GET"],
    ["out", "POST"],
  ] as const) {
    const answer = await fetch(new URL(path, server.url), { method, redirect: "manual" });
    expect([answer.status, answer.headers.get("location")]).toEqual([303, "/"]);
  }
});

test("a stop that fails in one part stops the others, and lets the store go", async () => {
  const s = alone(new Database(":memory:"), "");
  const did: string[] = [];
  s.onStop(() => {
    throw new Error("the lead couldn't be given up");
  });
  s.onStop(async () => void did.push("the next"));
  hooksOf(s.store)!.close = async () => void did.push("the store");
  await expect(s.drain()).rejects.toThrow("the lead couldn't be given up");
  expect(did).toEqual(["the next", "the store"]);
});
