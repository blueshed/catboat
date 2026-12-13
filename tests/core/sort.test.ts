// A view's sixth column, `sort` (`docs/12/design.md`): each thing's place in its doc. Opened, a doc's things come
// in that order whichever part says them; a thing whose place changes is told with the thing it now comes after,
// and the page moves it there. With a store of its own, and the page in happy-dom.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";

import { catboat } from "catboat";
import type { CatboatDoc } from "catboat/doc";
import { members } from "catboat/members";

import { enter, leave } from "../dom.ts";

// a list kept in the order its items are put: the open ones and the done ones are two parts, each giving its place
const sql = `
  create table if not exists item (id integer primary key, text, place real, done integer default 0);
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
members(db, sql, { root: "foo" });
db.run(`insert into item (id, text, place, done) values (1, 'milk', 1, 0), (2, 'bread', 2, 1), (3, 'eggs', 3, 0)`);
const s = catboat(db);
const keys = () => s.open(1, "list").map((t) => t.key);
const write = (key: number | null, fields: object) =>
  s.write(1, { doc: "list", kind: "an-item", key, fields }).map(({ key, fields, after }) => ({ key, fields, after }));

test("opened, a doc's things come in their places, whichever part says them", () => {
  expect(keys()).toEqual([1, 2, 3]);
});

test("a thing whose place changes is told after the thing it now follows, and the doc's order is its places", () => {
  // eggs to the front: told first of all (after none)
  expect(write(3, { place: 0 })).toEqual([{ key: 3, fields: { text: "eggs" }, after: null }]);
  expect(keys()).toEqual([3, 1, 2]);
  // milk between eggs and bread, and its words changed with it: after eggs
  expect(write(1, { place: 0.5, text: "oat milk" })).toEqual([
    { key: 1, fields: { text: "oat milk" }, after: ["an-item", 3] },
  ]);
  // bread's words, its place kept: told without a place
  expect(write(2, { text: "rye" })).toEqual([{ key: 2, fields: { text: "rye", done: 1 }, after: undefined }]);
  // bread done no more: it moves from one part to the other, its place kept, so it isn't moved on the page
  expect(write(2, { done: 0 })).toEqual([{ key: 2, fields: { text: "rye" }, after: undefined }]);
});

test("a new thing in the middle is told after the one before it", () => {
  expect(write(null, { text: "jam", place: 0.7 })).toEqual([
    { key: 4, fields: { text: "jam" }, after: ["an-item", 1] },
  ]);
  expect(keys()).toEqual([3, 1, 4, 2]);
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
