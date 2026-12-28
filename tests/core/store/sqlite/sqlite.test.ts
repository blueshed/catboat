// A store on SQLite (`src/store/sqlite/`), alone, on a store of lists: a doc written through its view, what is done around a
// write and with it, and who is told which tables it changed.
import { Database } from "bun:sqlite";
import { beforeEach, expect, spyOn, test } from "bun:test";

import { sqliteDocStore } from "../../../../src/store/sqlite/sqlite.ts";
import { hooksOf, type LocalDocStore } from "../../../../src/store/store.ts";
import { write } from "../../../write.ts";
import { LISTS } from "../lists.ts";

const milk = { doc: "list/1", kind: "an-item", key: 1 };
let db: Database;
let store: LocalDocStore;
/** The tables of each write watchers were told of. */
let told: string[][];

beforeEach(() => {
  db = new Database(":memory:");
  db.run(LISTS);
  db.run(`insert into member values (1, 'Ann'); insert into list values (1, 'Food', 1);
    insert into item values (1, 1, 'milk', 0)`);
  store = sqliteDocStore(db);
  told = [];
  store.watch((tables) => told.push(tables));
});

const items = () => db.query(`select text, done from item order by id`).all();

test("a write goes through its doc's view, and watchers are told the tables it changed", async () => {
  expect(await write(store, { doc: "list/1", kind: "an-item", fields: { text: "bread" } })).toEqual(["item"]);
  expect(await write(store, { ...milk, fields: { done: 1 } })).toEqual(["item"]);
  expect(items()).toEqual([
    { text: "milk", done: 1 },
    { text: "bread", done: 0 },
  ]);
  expect(await write(store, { ...milk, fields: null })).toEqual(["item"]);
  expect(items()).toEqual([{ text: "bread", done: 0 }]);
  expect(told).toEqual([["item"], ["item"], ["item"]]);
});

test("a patch is applied to the thing as it is", async () => {
  expect(await write(store, { ...milk, patch: [{ op: "replace", path: "/text", value: "oat milk" }] })).toEqual([
    "item",
  ]);
  expect(items()).toEqual([{ text: "oat milk", done: 0 }]);
});

test("a write that changes nothing tells nobody", async () => {
  expect(await write(store, { ...milk, fields: { text: "milk" } })).toEqual([]);
  expect(await write(store, { doc: "nowhere", kind: "a-thing", fields: {} })).toEqual([]);
  expect(await write(store, { doc: "members", kind: "a-member", key: 1, fields: { name: "Bo" } })).toEqual([]);
  expect(told).toEqual([]);
});

test("a write the app refuses is answered in its words; one that fails is thrown", async () => {
  expect(await write(store, { ...milk, fields: { text: " " } })).toBe("an item needs words");
  db.run(`create trigger lost instead of insert on doc_members begin select missing(); end`);
  await expect(write(store, { doc: "members", kind: "a-member", fields: {} })).rejects.toThrow("missing");
  expect(told).toEqual([]);
});

test("work outside a doc is kept whole or not at all, and told", async () => {
  await store.mutate((db) => db.run(`insert into item values (2, 1, 'jam', 0)`));
  expect(told).toEqual([["item"]]);
  await expect(
    store.mutate((db) => {
      db.run(`insert into item values (3, 1, 'tea', 0)`);
      throw new Error("stopped");
    }),
  ).rejects.toThrow("stopped");
  await expect(store.mutate(async () => {})).rejects.toThrow("mutate() must be synchronous");
  expect(items().length).toBe(2);
});

test("what is done around a write, and with it, is kept with it, and not where the write is refused", async () => {
  db.run(`create table log (said text)`);
  store.around((_me, write, run, db) => {
    run();
    db.run(`insert into log values (?)`, [`around ${write.kind}`]);
  });
  store.recorded((me, write, db) => () => void db.run(`insert into log values (?)`, [`${me} wrote ${write.kind}`]));
  expect(await write(store, { ...milk, fields: { text: " " } })).toBe("an item needs words");
  expect(db.query(`select said from log`).values()).toEqual([]);
  expect(await write(store, { ...milk, fields: { done: 1 } })).toEqual(["item", "log"]);
  expect(db.query(`select said from log`).values().flat()).toEqual(["1 wrote an-item", "around an-item"]);
});

test("one watcher that fails leaves the others to be told, and one that has stopped is told no more", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  const stop = store.watch(() => {
    throw new Error("boom");
  });
  const heard: string[][] = [];
  store.watch((tables) => heard.push(tables));
  await write(store, { ...milk, fields: { done: 1 } });
  stop();
  await write(store, { ...milk, fields: { done: 0 } });
  expect(heard).toEqual([["item"], ["item"]]);
  expect(error).toHaveBeenCalledTimes(1);
  error.mockRestore();
});

test("a store says which docs someone has, and what one of them holds", async () => {
  const asks = hooksOf(store)!;
  expect(await asks.list("1")).toEqual(["list/1", "lists", "members"]);
  expect([await asks.hasView("list/1"), await asks.hasView("nowhere")]).toEqual([true, false]);
  expect([await asks.holds(1, "list/1", "milk"), await asks.holds(1, "list/1", "tea")]).toEqual([true, false]);
  expect([await asks.holds(1, "nowhere", "milk"), await asks.called(1, "nowhere", "milk")]).toEqual([false, null]);
  expect(await asks.called(1, "lists", "Ann")).toBe("Food");
});

test("a write is kept, and said to be, though its page can't be given its new link", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  const said: string[] = [];
  const writer = {
    kept: () => void said.push("kept"),
    renew() {
      throw new Error("no link");
    },
  };
  expect(await hooksOf(store)!.write(1, { ...milk, fields: { done: 1 } }, () => {}, writer)).toMatchObject({
    wrote: { tables: ["item"] },
  });
  expect([said, items(), error.mock.calls[0]![0]]).toEqual([
    ["kept"],
    [{ text: "milk", done: 1 }],
    "a page couldn't be given its new link:",
  ]);
  error.mockRestore();
});
