// A view's sixth column, `sort` (`docs/12/design.md`): each thing's place in its doc. Opened, a doc's things come
// in that order whichever part says them; a thing whose place changes is told with the thing it now comes after,
// and the page moves it there. With a store of its own, and the page in happy-dom.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";

import type { CatboatDoc } from "catboat/doc";

import { filled } from "../../../../../src/runtime/page/dom.ts";
import { compareSort } from "../../../../../src/store/store.ts";
import { enter, leave } from "../../../../dom.ts";
import { alone } from "../../alone.ts";

// a list kept in the order its items are put: the open ones and the done ones are two parts, each giving its place
const sql = `
  drop view if exists doc_list;
  create view doc_list (who, doc, kind, key, fields, sort) as
    select m.id, 'list', 'an-item', i.id, json_object('text', i.text), i.place
    from member m, item i where not i.done
    union all
    select m.id, 'list', 'an-item', i.id, json_object('text', i.text, 'done', 1), i.place
    from member m, item i where i.done;
  create trigger if not exists list_item instead of update on doc_list
  begin
    update item set text = coalesce(new.fields ->> 'text', text), place = coalesce(new.fields ->> 'place', place),
      done = coalesce(new.fields ->> 'done', done) where id = new.key;
  end;
  create trigger if not exists list_new instead of insert on doc_list
  begin
    insert into item (text, place) values (new.fields ->> 'text', new.fields ->> 'place');
  end;`;
const db = new Database(":memory:");
db.run(`create table if not exists item (id integer primary key, text, place real, done integer default 0);`);
const s = alone(db, sql);
db.run(`insert into item (id, text, place, done) values (1, 'milk', 1, 0), (2, 'bread', 2, 1), (3, 'eggs', 3, 0)`);
const keys = async () => (await s.open(1, "list")).map((t) => t.key);
const write = async (key: number | null, fields: object) =>
  (await s.write(1, { doc: "list", kind: "an-item", key, fields })).map(({ key, fields, after }) => ({
    key,
    fields,
    after,
  }));

test("opened, a doc's things come in their places, whichever part says them", async () => {
  expect(await keys()).toEqual([1, 2, 3]);
});

test("a thing whose place changes is told after the thing it now follows, and the doc's order is its places", async () => {
  // eggs to the front: told first of all (after none)
  expect(await write(3, { place: 0 })).toEqual([{ key: 3, fields: {}, after: null }]);
  expect(await keys()).toEqual([3, 1, 2]);
  // milk between eggs and bread, and its words changed with it: after eggs
  expect(await write(1, { place: 0.5, text: "oat milk" })).toEqual([
    { key: 1, fields: { text: "oat milk" }, after: ["an-item", 3] },
  ]);
  // bread's words, its place kept: told without a place
  expect(await write(2, { text: "rye" })).toEqual([{ key: 2, fields: { text: "rye" }, after: undefined }]);
  // bread done no more: it moves from one part to the other, its place kept, so it isn't moved on the page
  expect(await write(2, { done: 0 })).toEqual([{ key: 2, fields: { done: null }, after: undefined }]);
});

test("a new thing in the middle is told after the one before it", async () => {
  expect(await write(null, { text: "jam", place: 0.7 })).toEqual([
    { key: 4, fields: { text: "jam" }, after: ["an-item", 1] },
  ]);
  expect(await keys()).toEqual([3, 1, 4, 2]);
});

test("where a thing holds another, one at the top whose place changes is told where it goes, though nothing else changed", async () => {
  // aisles in their places, each holding its items
  const shop = new Database(":memory:");
  shop.run(`create table if not exists aisle (id integer primary key, name, place real);
    create table if not exists item (id integer primary key, text, aisle integer);`);
  const t = alone(
    shop,
    `drop view if exists doc_shop;
    create view doc_shop (who, doc, kind, key, fields, sort) as
      select m.id, 'shop', 'an-aisle', a.id, json_object('name', a.name, 'items', json((select
        json_group_array(json_object('kind', 'an-item', 'key', i.id, 'fields', json_object('text', i.text)))
        from item i where i.aisle = a.id))), a.place from member m, aisle a
      union all
      select m.id, 'shop', 'an-item', i.id, json_object('text', i.text), 0 from member m, item i;
    create trigger if not exists shop_aisle instead of update on doc_shop when new.kind = 'an-aisle'
    begin
      update aisle set place = coalesce(new.fields ->> 'place', place), name = coalesce(new.fields ->> 'name', name)
      where id = new.key;
    end;`,
  );
  shop.run(`insert into aisle values (1, 'dairy', 1), (2, 'bakery', 2), (3, 'fruit', 3);
    insert into item values (1, 'milk', 1)`);
  expect((await t.open(1, "shop")).map((x) => x.key)).toEqual([1, 2, 3]);
  const told = async (key: number, fields: object) =>
    (await t.write(1, { doc: "shop", kind: "an-aisle", key, fields })).map(({ key, after }) => ({ key, after }));
  // fruit first, and dairy, with what it holds, last
  expect(await told(3, { place: 0 })).toEqual([{ key: 3, after: null }]);
  expect(await told(1, { place: 9 })).toEqual([{ key: 1, after: ["an-aisle", 2] }]);
  expect((await t.open(1, "shop")).map((x) => x.key)).toEqual([3, 2, 1]);
  // renamed where it stands: told without a place
  expect(await told(2, { name: "bread" })).toEqual([{ key: 2, after: undefined }]);
});

let doc: CatboatDoc;
beforeAll(async () => {
  enter("http://localhost/");
  await import("catboat/doc");
  document.body.innerHTML = `<catboat-doc doc="list"></catboat-doc>`;
  doc = document.querySelector("catboat-doc")!;
});
afterAll(leave);

const order = () => [...doc.children].map((el) => el.getAttribute("key"));

test("on the page, a thing told where it goes now is moved there", () => {
  doc.hear({
    doc: "list",
    kind: "",
    key: "",
    fields: null,
    things: [1, 2, 3].map((key) => ({ kind: "an-item", key, fields: { text: String(key) } })),
  });
  expect(order()).toEqual(["1", "2", "3"]);
  doc.hear({ doc: "list", kind: "an-item", key: 3, fields: { text: "3" }, after: null });
  expect(order()).toEqual(["3", "1", "2"]);
  doc.hear({ doc: "list", kind: "an-item", key: 3, fields: { text: "3" }, after: null });
  expect(order()).toEqual(["3", "1", "2"]);
  doc.hear({ doc: "list", kind: "an-item", key: 3, fields: { text: "3" }, after: ["an-item", 2] });
  expect(order()).toEqual(["1", "2", "3"]);
  // told without a place, it stays where it is
  doc.hear({ doc: "list", kind: "an-item", key: 1, fields: { text: "one" } });
  expect(order()).toEqual(["1", "2", "3"]);
});

test("a thing someone is in is never taken out of the page to be moved: the others are moved past it", () => {
  const things = (...keys: number[]) => keys.map((key) => ({ kind: "an-item", key, fields: { text: String(key) } }));
  const doc = document.body.appendChild(document.createElement("catboat-doc")) as CatboatDoc;
  const order = () => [...doc.children].map((el) => el.getAttribute("key"));
  doc.hear({ things: things(1, 2, 3, 4) } as never);
  const its = doc.querySelector<HTMLElement>('[key="2"]')!;
  its.innerHTML = "<input>";
  its.querySelector("input")!.focus();
  const seen = new MutationObserver(() => {});
  seen.observe(doc, { childList: true });
  const moved = () =>
    seen.takeRecords().flatMap((r) => [...r.removedNodes].map((el) => (el as Element).getAttribute("key")));
  // told where it goes: later, first, and where it is
  doc.hear({ kind: "an-item", key: 2, fields: { text: "2" }, after: ["an-item", 4] } as never);
  expect([order(), moved()]).toEqual([
    ["1", "3", "4", "2"],
    ["3", "4"],
  ]);
  doc.hear({ kind: "an-item", key: 2, fields: { text: "2" }, after: null } as never);
  expect([order(), moved()]).toEqual([
    ["2", "1", "3", "4"],
    ["4", "3", "1"],
  ]);
  doc.hear({ kind: "an-item", key: 2, fields: { text: "2" }, after: null } as never);
  expect([order(), moved()]).toEqual([["2", "1", "3", "4"], []]);
  // and where the doc is told whole, in another order
  doc.hear({ things: things(4, 3, 2, 1) } as never);
  expect([order(), moved().includes("2")]).toEqual([["4", "3", "2", "1"], false]);
  expect(document.activeElement).toBe(its.querySelector("input"));
  // with nobody in it, it is moved itself
  its.querySelector("input")!.blur();
  doc.hear({ kind: "an-item", key: 2, fields: { text: "2" }, after: null } as never);
  expect([order(), moved()]).toEqual([["2", "4", "3", "1"], ["2"]]);
  seen.disconnect();
  doc.remove();
});

test("a thing said twice is one element, where and as the last says it, and goes as it is told so", async () => {
  const thing = (key: number, text: string) => ({ kind: "an-item", key, fields: { text } });
  const box = { kind: "a-box", key: 1, fields: { has: [thing(7, "a"), thing(8, "b"), thing(7, "c")] } };
  const things = [thing(1, "direct"), thing(2, "other"), thing(1, "team"), box, thing(3, "last")];
  const drawn = (within: Element) =>
    [...within.children].map((el) => `${el.localName} ${el.getAttribute("key")} ${el.getAttribute("data-text")}`);
  const top = ["an-item 2 other", "an-item 1 team", "a-box 1 null", "an-item 3 last"];
  const held = ["an-item 8 b", "an-item 7 c"];

  // as the page is served, which draws nothing again where it is up to date
  const served = document.body.appendChild(document.createElement("div"));
  served.innerHTML = await filled(`<catboat-doc doc="twice"></catboat-doc>`, () =>
    Promise.resolve({ top: things, rev: "~1", parts: [], mayNest: true }),
  );
  expect(drawn(served.firstElementChild!)).toEqual(top);
  expect(drawn(served.querySelector("a-box")!)).toEqual(held);
  served.remove();

  const doc = document.body.appendChild(document.createElement("catboat-doc")) as CatboatDoc;
  doc.hear({ things } as never);
  expect(drawn(doc)).toEqual(top);
  expect(drawn(doc.querySelector("a-box")!)).toEqual(held);

  // whoever is writing in it goes on, though the doc is told whole again
  const its = doc.querySelector('[key="1"]')!;
  its.innerHTML = "<input>";
  const input = its.querySelector("input")!;
  input.focus();
  input.value = "half a wo";
  doc.hear({ things: [thing(1, "direct"), thing(3, "last"), thing(1, "team")] } as never);
  expect(drawn(doc)).toEqual(["an-item 3 last", "an-item 1 team"]);
  expect([document.activeElement === input, input.value, doc.contains(input)]).toEqual([true, "half a wo", true]);

  // every one of it goes, those of a page served by an earlier version too
  doc.append(its.cloneNode(true));
  doc.hear({ kind: "an-item", key: 1, fields: null } as never);
  expect(drawn(doc)).toEqual(["an-item 3 last"]);
  doc.remove();
});

test("a thing taken away is let go: the doc keeps no hold on it, nor on what it held", async () => {
  const gone: WeakRef<Element>[] = [];
  for (let key = 100; key < 400; key++) {
    doc.hear({ doc: "list", kind: "an-item", key, fields: { text: String(key) } });
    gone.push(new WeakRef(doc.querySelector(`an-item[key="${key}"]`)!));
    doc.hear({ doc: "list", kind: "an-item", key, fields: null });
  }
  expect(order()).toEqual(["1", "2", "3"]);
  await Bun.sleep(0);
  Bun.gc(true);
  expect(gone.filter((r) => r.deref()).length).toBeLessThan(30);
});

test("places are put in the order SQLite puts them: none, then numbers, then words", () => {
  const places = ["b", 10, null, "10", 9, "9", -1, "a", 2.5, "\uE000", "\u{10000}", "😀", "é"];
  const db = new Database(":memory:");
  const sorted = db
    .query<{ value: unknown }, [string]>(`select value from json_each(?) order by value`)
    .all(JSON.stringify(places));
  expect(places.toSorted(compareSort)).toEqual(sorted.map((r) => r.value) as never);
  db.close();
});
