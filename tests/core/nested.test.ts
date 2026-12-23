// A thing in a thing (`docs/spec.md`, runtime 3 and 4): a body's field that is a thing is a child element, and
// a list of things is children. On the server, with a store of its own: drawn so in the filled page, and each
// thing told by who it is wherever it stands. On the page, in happy-dom: drawn, told, and written from inside.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import { catboat } from "catboat";
import type { CatboatDoc } from "catboat/doc";
import { members } from "catboat/members";

import { findTwice } from "../../src/assembly-sql.ts";
import { tops } from "../../src/delta.ts";
import { enter, leave } from "../dom.ts";
import { until } from "../until.ts";

// a shop: aisles referencing their items by `{ kind, key }` (todo 250). Every thing is declared once as a row of its
// own, so a write finds it; catboat fills each child's fields into its aisle, and an item in no aisle stands at the top
const items = (where: string) => `json((select json_group_array(json_object('kind', 'an-item', 'key', i.id))
  from (select id from item where ${where} order by id) i))`;
// what a write to the shop means: on its view, so made again with it
const rules = `
  create trigger if not exists shop_item instead of update on doc_shop when new.kind = 'an-item'
  begin
    update item set text = coalesce(new.fields ->> 'text', text), aisle = coalesce(new.fields ->> 'aisle', aisle)
    where id = new.key;
  end;
  create trigger if not exists shop_aisle instead of update on doc_shop when new.kind = 'an-aisle'
  begin
    update aisle set name = new.fields ->> 'name' where id = new.key;
  end;`;
const sql = `
  drop view if exists doc_shop;
  create view doc_shop (who, doc, kind, key, fields) as
    select m.id, 'shop', 'an-aisle', a.id, json_object('name', a.name, 'items', ${items("aisle = a.id")})
    from member m, aisle a
    union all
    select m.id, 'shop', 'an-item', i.id, json_object('text', i.text) from member m, item i;
  ${rules}`;
const db = new Database(":memory:");
db.run(`create table if not exists aisle (id integer primary key, name);
  create table if not exists item (id integer primary key, text, aisle integer references aisle);`);
members(db, sql, { root: "foo" });
db.run(`insert into aisle values (1, 'dairy'), (2, 'bakery');
  insert into item values (1, 'milk', 1), (2, 'cheese', 1), (3, 'bread', null)`);
const s = catboat(db);
// Bun's own socket, kept before the page's side puts happy-dom's in its place
const Socket = WebSocket;
const write = (kind: string, id: number, body: object) =>
  s
    .write(1, { doc: "shop", kind, key: id, fields: body })
    .map(({ who: _, doc: __, rev: ___, after: ____, ...told }) => told);

test("the view says things inside things, as a document does", () => {
  expect(s.open(1, "shop")).toEqual([
    {
      kind: "an-aisle",
      key: 1,
      fields: {
        name: "dairy",
        items: [
          { kind: "an-item", key: 1, fields: { text: "milk" } },
          { kind: "an-item", key: 2, fields: { text: "cheese" } },
        ],
      },
    },
    { kind: "an-aisle", key: 2, fields: { name: "bakery", items: [] } },
    { kind: "an-item", key: 3, fields: { text: "bread" } },
  ]);
});

test("a thing inside another is told by itself; what holds it, only when what it holds changes", () => {
  // milk's words: milk alone, though the aisle holds it
  expect(write("an-item", 1, { text: "oat milk" })).toEqual([
    { kind: "an-item", key: 1, fields: { text: "oat milk" }, some: 1, held: 1 },
  ]);
  // the aisle renamed: its name, and nothing of what it holds
  expect(write("an-aisle", 1, { name: "chilled" })).toEqual([
    { kind: "an-aisle", key: 1, fields: { name: "chilled" }, some: 1 },
  ]);
  // bread put in the bakery: the bakery told what it holds now, and bread never told gone (it moved)
  expect(write("an-item", 3, { aisle: 2 })).toEqual([
    {
      kind: "an-aisle",
      key: 2,
      fields: { items: [{ kind: "an-item", key: 3, fields: { text: "bread" } }] },
      some: 1,
      holds: 1,
    },
  ]);
  // cheese moved to the bakery: both aisles; cheese is no news of its own
  expect(write("an-item", 2, { aisle: 2 }).map((t) => [t.kind, t.key, t.held])).toEqual([
    ["an-aisle", 1, undefined],
    ["an-aisle", 2, undefined],
  ]);
  // jam, new at the top, then put in the dairy and named again in one write: told once, in the dairy
  db.run(`insert into item values (4, 'jam', null)`);
  expect(write("an-item", 4, { text: "jam" }).map((t) => [t.kind, t.key])).toEqual([["an-item", 4]]);
  expect(write("an-item", 4, { text: "plum jam", aisle: 1 }).map((t) => [t.kind, t.key, t.held])).toEqual([
    ["an-aisle", 1, undefined],
  ]);
  // an aisle new at the top goes after the last aisle, before salt, new there too and last
  db.run(`insert into aisle values (3, 'frozen'); insert into item values (5, 'salt', null)`);
  const told = s.write(1, { doc: "shop", kind: "an-aisle", key: 3, fields: { name: "ice" } });
  expect(told.map(({ kind, key, after }) => [kind, key, after])).toEqual([
    ["an-aisle", 3, ["an-aisle", 2]],
    ["an-item", 5, undefined],
  ]);
  db.run(`delete from aisle where id = 3; delete from item where id = 5`);
});

test("a thing deep inside, its holder inside another: told by itself, once", () => {
  // the bakery inside a shelf: the aisles and items still rows of their own, and the shelf holds an aisle
  db.run(`create table shelf (id integer primary key, aisle integer)`);
  db.run(`insert into shelf values (1, 2)`);
  db.run(`drop view doc_shop`);
  db.run(`create view doc_shop (who, doc, kind, key, fields) as
    select m.id, 'shop', 'a-shelf', s.id, json_object('aisles', json((
      select json_group_array(json_object('kind', 'an-aisle', 'key', a.id))
      from aisle a where a.id = s.aisle)))
    from member m, shelf s
    union all
    select m.id, 'shop', 'an-aisle', a.id, json_object('name', a.name, 'items', ${items("aisle = a.id")})
    from member m, aisle a
    union all
    select m.id, 'shop', 'an-item', i.id, json_object('text', i.text) from member m, item i`);
  db.run(rules);
  // what was open is asked again, as a start would: the shelf is new at the top
  s.close(1, ["shop"]);
  s.open(1, "shop");
  expect(write("an-item", 3, { text: "rye" })).toEqual([
    { kind: "an-item", key: 3, fields: { text: "rye" }, some: 1, held: 1 },
  ]);
  // the bakery renamed: the bakery, held, and nothing above it
  expect(write("an-aisle", 2, { name: "bread" }).map((t) => [t.kind, t.key, t.held])).toEqual([["an-aisle", 2, 1]]);
  // the bakery and the rye in it changed together: each by what changed of it, once
  // (todo 129)
  db.run(`update item set text = 'spelt' where id = 3`);
  const told = write("an-aisle", 2, { name: "loaves" });
  expect(told).toEqual([
    { kind: "an-aisle", key: 2, fields: { name: "loaves" }, some: 1, held: 1 },
    { kind: "an-item", key: 3, fields: { text: "spelt" }, some: 1, held: 1 },
  ]);
  // and where what the bakery holds changes too, the rye is told in it, and not again
  db.run(`update item set text = 'oat', aisle = 2 where id = 3; insert into item values (6, 'bun', 2)`);
  const held = write("an-aisle", 2, { name: "buns" });
  expect(held.map((t) => [t.kind, t.key, t.holds])).toEqual([["an-aisle", 2, 1]]);
  expect(held[0]!.fields).toMatchObject({ items: [{ key: 2 }, { key: 3, fields: { text: "oat" } }, { key: 6 }] });
  db.run(`delete from item where id = 6`);
  db.run(`update item set text = 'rye' where id = 3`);
  write("an-aisle", 2, { name: "bread" });
});

test("the filled page draws what a thing holds inside it", async () => {
  const server = Bun.serve({
    port: 0,
    routes: {
      ...s.page("/", () => new Response(`<catboat-doc doc="shop"></catboat-doc>`)),
      ...s.routes,
    },
    websocket: s.websocket,
  });
  const html = await (await fetch(`http://localhost:${server.port}/`, { headers: { cookie: "link=foo" } })).text();
  // opened by socket, a doc is sent its top whole, as the filled page has it: a held thing only in its holder
  const ws = new Socket(`ws://localhost:${server.port}/live`, {
    // @ts-expect-error Bun’s WebSocket takes headers; the page’s type doesn’t say so
    headers: { cookie: "link=foo" },
  });
  const heard: { kind?: string; key?: number }[] = [];
  // told whole, in one
  ws.onmessage = (e) => heard.push(...JSON.parse(e.data).things);
  await new Promise((open) => (ws.onopen = open));
  ws.send(JSON.stringify({ open: "shop" }));
  await until(() => heard.some((t) => t.kind === "a-shelf"));
  ws.close();
  await server.stop(true);
  expect(
    heard
      .filter((t) => t.kind)
      .map((t) => `${t.kind}:${t.key}`)
      .sort(),
  ).toEqual(["a-shelf:1", "an-aisle:1"]);
  expect(html).toContain(
    `<a-shelf key="1"><an-aisle key="2" data-name="bread"><an-item key="2" data-text="cheese"></an-item>` +
      `<an-item key="3" data-text="rye"></an-item></an-aisle></a-shelf>`,
  );
});

test("the filled page makes no element for a thing at the top whose kind isn't an element's", async () => {
  const bad = new Database(":memory:");
  members(
    bad,
    `create view doc_bad (who, doc, kind, key, fields) as
      select m.id, 'bad', k.kind, 1, json_object('text', 'x', 'in', json_object('kind', 'an-item', 'key', 2,
        'fields', json_object()))
      from member m, (select 'script' kind union all select 'img' union all select 'a-good') k`,
    { root: "foo" },
  );
  const b = catboat(bad);
  const server = Bun.serve({
    port: 0,
    routes: { ...b.page("/", () => new Response(`<catboat-doc doc="bad"></catboat-doc>`)), ...b.routes },
    websocket: b.websocket,
  });
  const html = await (await fetch(`http://localhost:${server.port}/`, { headers: { cookie: "link=foo" } })).text();
  await server.stop(true);
  expect(html).toContain(`><a-good key="1" data-text="x"><an-item key="2"></an-item></a-good></catboat-doc>`);
  expect(html).not.toMatch(/<script key|<img/);
});

// The page's side.
let doc: CatboatDoc;
const asked: unknown[] = [];
const keys = (el: Element) => [...el.children].map((c) => `${c.localName}:${c.getAttribute("key")}`);
const aisle = (id: number, name: string, items: [number, string][]) => ({
  doc: "shop",
  kind: "an-aisle",
  key: id,
  fields: { name, items: items.map(([id, text]) => ({ kind: "an-item", key: id, fields: { text } })) },
});

beforeAll(async () => {
  enter("http://localhost/");
  await import("catboat/doc");
  document.body.innerHTML = `<catboat-doc doc="shop"></catboat-doc>`;
  doc = document.querySelector("catboat-doc")!;
  doc.write = mock(async (...a: unknown[]) => (asked.push(a), ""));
});
afterAll(leave);

test("told, a thing is drawn with what it holds, in the order it says; its own fields, its attributes", () => {
  doc.hear(
    aisle(1, "dairy", [
      [1, "milk"],
      [2, "cheese"],
    ]),
  );
  doc.hear({ doc: "shop", kind: "an-item", key: 3, fields: { text: "bread", bag: { n: 1 }, none: [] } });
  expect(doc.innerHTML).toBe(
    `<an-aisle key="1" data-name="dairy"><an-item key="1" data-text="milk"></an-item><an-item key="2" data-text="cheese"></an-item>` +
      `</an-aisle><an-item key="3" data-text="bread" data-bag="{&quot;n&quot;:1}"></an-item>`,
  );
  const milk = doc.querySelector(`an-item[key="1"]`);
  // what is in it that isn't a thing is its own, and stays
  doc.querySelector("an-aisle")!.append(document.createElement("hr"));
  // told again, reordered, one gone and one come: the same elements, where it says
  doc.hear(
    aisle(1, "dairy", [
      [4, "eggs"],
      [1, "milk"],
    ]),
  );
  expect(keys(doc.querySelector("an-aisle")!)).toEqual(["an-item:4", "an-item:1", "hr:null"]);
  expect(doc.querySelector(`an-item[key="1"]`)).toBe(milk);
  doc.hear(
    aisle(1, "dairy", [
      [1, "milk"],
      [4, "eggs"],
    ]),
  );
  expect(keys(doc.querySelector("an-aisle")!)).toEqual(["an-item:1", "an-item:4", "hr:null"]);
  // a mark the page puts on a thing is its own, and stays; a field no longer said goes
  const bread = doc.querySelector(`an-item[key="3"]`)!;
  bread.setAttribute("aria-current", "true");
  doc.hear({ doc: "shop", kind: "an-item", key: 3, fields: { text: "rye" } });
  expect(bread.outerHTML).toBe(`<an-item key="3" data-text="rye" aria-current="true"></an-item>`);
});

test("a thing new at the top goes where the doc says: first, after the one it names, or last", () => {
  const top = () => [...doc.children].filter((c) => c.parentElement === doc).map((c) => c.getAttribute("key"));
  const was = top();
  const item = (key: number, after?: [string, number] | null) =>
    doc.hear({ doc: "shop", kind: "an-item", key, fields: { text: "new" }, ...(after !== undefined && { after }) });
  item(10, null);
  item(11, ["an-item", 10]);
  item(12, ["an-item", 99]); // one that isn't here: last
  item(13);
  expect(top()).toEqual(["10", "11", ...was, "12", "13"]);
  for (const key of [10, 11, 12, 13]) doc.hear({ doc: "shop", kind: "an-item", key, fields: null });
  // in a doc with no thing in it yet, first is last
  const empty = document.body.appendChild(document.createElement("catboat-doc")) as CatboatDoc;
  empty.append(document.createElement("hr"));
  empty.hear({ doc: "", kind: "an-item", key: 1, fields: { text: "one" }, after: null });
  expect(empty.innerHTML).toBe(`<hr><an-item key="1" data-text="one"></an-item>`);
  empty.remove();
});

test("a held thing is told where it stands, every place, and never put at the top; gone, its holder says so", () => {
  doc.hear(aisle(2, "fridge", [[1, "milk"]]));
  doc.hear({ doc: "shop", kind: "an-item", key: 1, fields: { text: "oat milk" }, held: 1 });
  expect([...doc.querySelectorAll(`an-item[key="1"]`)].map((e) => e.getAttribute("data-text"))).toEqual([
    "oat milk",
    "oat milk",
  ]);
  doc.hear({ doc: "shop", kind: "an-item", key: 9, fields: { text: "nowhere" }, held: 1 });
  expect(doc.querySelector(`[key="9"]`)).toBeNull();
  // gone from the top: the top's goes, not one held
  doc.hear({ doc: "shop", kind: "an-item", key: 1, fields: null });
  expect(doc.querySelectorAll(`an-item[key="1"]`).length).toBe(2);
  doc.hear(aisle(2, "fridge", []));
  expect(keys(doc.querySelector(`an-aisle[key="2"]`)!)).toEqual([]);
  // a doc inside a thing keeps its own
  doc.querySelector(`an-aisle[key="2"]`)!.innerHTML = `<catboat-doc><an-item key="1"></an-item></catboat-doc>`;
  doc.hear({ doc: "shop", kind: "an-item", key: 1, fields: { text: "milk" }, held: 1 });
  expect(doc.querySelector(`an-aisle[key="2"] an-item`)!.hasAttribute("data-text")).toBe(false);
});

test("a thing at the top, now held, is moved into what holds it: the same element, never gone", () => {
  doc.hear({ doc: "shop", kind: "an-item", key: 5, fields: { text: "eggs" } });
  const eggs = doc.querySelector(`:scope > an-item[key="5"]`)!;
  const gone = mock();
  doc.addEventListener("gone", gone);
  doc.hear(aisle(4, "farm", [[5, "eggs"]]));
  expect([doc.querySelector(`:scope > an-item[key="5"]`), doc.querySelector(`an-aisle[key="4"] > an-item`)]).toEqual([
    null,
    eggs,
  ]);
  expect(gone).not.toHaveBeenCalled();
});

test("a thing and the one it holds change places in one write: each is there once, and nothing throws (review 096)", () => {
  const doc = document.createElement("catboat-doc") as CatboatDoc;
  document.body.append(doc);
  const inner = { kind: "an-item", key: 1, fields: { text: "in" } };
  doc.hear({ things: [{ kind: "an-aisle", key: 1, fields: { name: "out", items: [inner] } }] } as never);
  // told what is new at the top, with what it holds now, before what has gone from there
  doc.hear({
    ...inner,
    fields: { text: "in", aisle: { kind: "an-aisle", key: 1, fields: { name: "out" } } },
    after: null,
  } as never);
  doc.hear({ kind: "an-aisle", key: 1, fields: null } as never);
  expect(doc.innerHTML).toBe(`<an-item key="1" data-text="in"><an-aisle key="1" data-name="out"></an-aisle></an-item>`);
  // each is still found, and drawn, where it stands
  doc.hear({ kind: "an-aisle", key: 1, fields: { name: "still" }, some: 1, held: 1 } as never);
  expect(doc.querySelector("an-item > an-aisle")!.getAttribute("data-name")).toBe("still");
  doc.remove();
});

test("an element at the top with no key is no thing: never moved for one whose key is null (todo 128)", () => {
  const other = document.body.appendChild(document.createElement("catboat-doc")) as CatboatDoc;
  other.innerHTML = `<an-item>a heading</an-item>`;
  other.hear({ doc: "", kind: "an-aisle", key: 1, fields: { items: [{ kind: "an-item", key: "null", fields: {} }] } });
  expect(other.innerHTML).toBe(
    `<an-item>a heading</an-item><an-aisle key="1"><an-item key="null"></an-item></an-aisle>`,
  );
  other.remove();
});

test("a thing held is in the page when it is drawn, so it knows its document", () => {
  const read: string[] = [];
  customElements.define(
    "a-pic",
    class extends HTMLElement {
      static observedAttributes = ["data-file"];
      attributeChangedCallback() {
        read.push(`${this.closest("catboat-doc")!.getAttribute("doc")}/${this.getAttribute("data-file")}`);
      }
    },
  );
  doc.hear({
    doc: "shop",
    kind: "an-aisle",
    key: 6,
    fields: { name: "photos", items: [{ kind: "a-pic", key: 1, fields: { file: "file:cat.png" } }] },
  });
  expect(read).toEqual(["shop/file:cat.png"]);
});

test("a person's JSON, said through as JSON, makes no other element and maps every field to data-* (todo 249)", async () => {
  const { attrs, split } = await import("../../src/attrs.ts");
  const body = {
    pic: { kind: "img src=x onerror=alert(1)", key: 1, fields: {} },
    // a kind and an id, but no body: an object of its own, not a thing
    tag: { kind: "foo-bar", key: 1 },
    onclick: "alert(2)",
    ONLOAD: "alert(3)",
    hidden: 1,
    style: "display:none",
    key: "shadowed",
    "a b": 1,
    words: "fine",
    on_order: 5,
    on: "yes",
  };
  expect(split(body).inside).toEqual([]);
  expect(attrs(1, split(body).own).map(([k]) => k)).toEqual([
    "key",
    "data-pic",
    "data-tag",
    "data-onclick",
    "data-onload",
    "data-hidden",
    "data-style",
    "data-key",
    "data-words",
    "data-on_order",
    "data-on",
  ]);
});

test("a thing at a document's top whose kind isn't an element's makes none, as one held doesn't", () => {
  const before = doc.innerHTML;
  doc.hear({ doc: "shop", kind: "script", key: 1, fields: { text: "alert(1)" } });
  // a name createElement would throw on
  doc.hear({ doc: "shop", kind: "img src=x", key: 1, fields: {} });
  doc.hear({ doc: "shop", kind: "script", key: 1, fields: null });
  expect(doc.innerHTML).toBe(before);
});

test("a thing inside another asks where it stands, by its own kind and key", () => {
  const milk = doc.querySelector(`an-aisle[key="1"] > an-item[key="1"]`)!;
  milk.dispatchEvent(new CustomEvent("write", { detail: { text: "skimmed" }, bubbles: true }));
  // what isn't a thing (no key) asks nothing
  doc.querySelector("hr")!.dispatchEvent(new CustomEvent("write", { detail: {}, bubbles: true }));
  // the doc says a refusal on the thing that asked
  const [kind, key, fields, by] = asked[0] as unknown[];
  expect([kind, key, fields, by === milk, asked.length]).toEqual(["an-item", "1", { text: "skimmed" }, true, 1]);
});

test("review 055 finding 7: case-colliding field names deduplicate identically on server HTML and live DOM", async () => {
  const { attrs } = await import("../../src/attrs.ts");
  expect(attrs(1, { Title: "A", title: "B" })).toEqual([
    ["key", "1"],
    ["data-title", "B"],
  ]);
  const caseDb = new Database(":memory:");
  members(
    caseDb,
    `create view doc_case (who, doc, kind, key, fields) as
      select 1, 'case', 'a-card', 1, json_object('Title', 'A', 'title', 'B')`,
    { root: "foo" },
  );
  const cs = catboat(caseDb);
  const srv = Bun.serve({
    port: 0,
    routes: { ...cs.page("/", () => new Response(`<catboat-doc doc="case"></catboat-doc>`)), ...cs.routes },
    websocket: cs.websocket,
  });
  const html = await (await fetch(`http://localhost:${srv.port}/`, { headers: { cookie: "link=foo" } })).text();
  await srv.stop(true);
  caseDb.close();
  expect(html).toContain(`<a-card key="1" data-title="B"></a-card>`);
  doc.hear({ doc: "shop", kind: "a-card", key: 1, fields: { Title: "A", title: "B" } });
  expect(doc.querySelector(`a-card[key="1"]`)!.getAttribute("data-title")).toBe("B");
  doc.hear({ doc: "shop", kind: "a-card", key: 1, fields: null });
});

test("todo 250: { kind, key } holder references resolve single/array/shared/missing/cyclic refs and preserve legacy inline holders", async () => {
  const { tops } = await import("../../src/delta.ts");

  // Single ref resolves from row; unmatched ref is dropped; null-fields child and memoized shared child resolve cleanly.
  const single = tops(
    JSON.stringify([
      { kind: "a-card", key: 1, fields: { lead: { kind: "an-item", key: 1 }, ghost: { kind: "an-item", key: 99 } } },
      { kind: "a-card", key: 2, fields: { lead: { kind: "an-item", key: 1 }, empty: { kind: "an-item", key: 2 } } },
      { kind: "an-item", key: 1, fields: { text: "shared" } },
      { kind: "an-item", key: 1, fields: { text: "shared" } },
      { kind: "an-item", key: 2, fields: null },
    ]),
  );
  expect(single.nested).toBe(true);
  expect(single).toEqual([
    {
      kind: "a-card",
      key: 1,
      fields: { lead: { kind: "an-item", key: 1, fields: { text: "shared" } } },
    },
    {
      kind: "a-card",
      key: 2,
      fields: {
        lead: { kind: "an-item", key: 1, fields: { text: "shared" } },
        empty: { kind: "an-item", key: 2, fields: null },
      },
    },
  ]);

  // Only an unmatched ref is dropped and leaves `inside` empty so `.nested` is not set.
  const unmatchedOnly = tops(
    JSON.stringify([{ kind: "a-card", key: 1, fields: { ref: { kind: "a-ghost", key: 7 } } }]),
  );
  expect(unmatchedOnly.nested).toBeUndefined();
  expect(unmatchedOnly).toEqual([{ kind: "a-card", key: 1, fields: {} }]);

  // Array of refs omits hidden/missing child rows cleanly.
  const filtered = tops(
    JSON.stringify([
      {
        kind: "an-aisle",
        key: 1,
        fields: {
          items: [
            { kind: "an-item", key: 1 },
            { kind: "an-item", key: 404 },
          ],
        },
      },
      { kind: "an-item", key: 1, fields: { text: "visible" } },
    ]),
  );
  expect(filtered).toEqual([
    { kind: "an-aisle", key: 1, fields: { items: [{ kind: "an-item", key: 1, fields: { text: "visible" } }] } },
  ]);

  // Cyclic refs (mutual + self-ref) terminate cleanly without poisoning non-cyclic outer refs.
  const cyclic = tops(
    JSON.stringify([
      { kind: "a-box", key: 1, fields: { next: { kind: "a-box", key: 2 } } },
      { kind: "a-box", key: 2, fields: { next: { kind: "a-box", key: 1 } } },
      { kind: "a-box", key: 3, fields: { next: { kind: "a-box", key: 2 } } },
      { kind: "a-box", key: 4, fields: { self: { kind: "a-box", key: 4 } } },
    ]),
  );
  expect(cyclic.map((t) => [t.kind, t.key])).toEqual([
    ["a-box", 3],
    ["a-box", 4],
  ]);
  expect((cyclic[0]!.fields!.next as { fields: { next: { fields: object } } }).fields.next.fields).toEqual({});

  // Legacy inline `{ kind, key, fields }` holders (both single and array, plain and containing `{ kind, key }` refs).
  const legacy = tops(
    JSON.stringify([
      {
        kind: "a-shelf",
        key: 1,
        fields: {
          plain: { kind: "a-note", key: 1, fields: { text: "ok" } },
          wrap: { kind: "a-box", key: 1, fields: { item: { kind: "an-item", key: 1 } } },
          list: [
            { kind: "a-note", key: 2, fields: { text: "inline" } },
            { kind: "a-box", key: 2, fields: { item: { kind: "an-item", key: 1 } } },
          ],
        },
      },
      { kind: "an-item", key: 1, fields: { text: "resolved" } },
    ]),
  );
  expect(legacy).toEqual([
    {
      kind: "a-shelf",
      key: 1,
      fields: {
        plain: { kind: "a-note", key: 1, fields: { text: "ok" } },
        wrap: { kind: "a-box", key: 1, fields: { item: { kind: "an-item", key: 1, fields: { text: "resolved" } } } },
        list: [
          { kind: "a-note", key: 2, fields: { text: "inline" } },
          { kind: "a-box", key: 2, fields: { item: { kind: "an-item", key: 1, fields: { text: "resolved" } } } },
        ],
      },
    },
  ]);
});

test("findTwice catches NULL vs JSON duplicate rows; tops bounds DAGs/cycles/chains and drops unmatched/cyclic refs", async () => {
  const { delta, keep } = await import("../../src/delta.ts");
  // Duplicate rows where one has SQL NULL fields
  const db = new Database(":memory:");
  try {
    db.run(
      `create view docs (who, doc, kind, key, fields) as
       select 1, 'd', 'a-card', 1, null
       union all
       select 1, 'd', 'a-card', 1, '{"a":1}'`,
    );
    expect(findTwice(db)).toBe("a-card 1 is said twice in d, differently");
    // Equal JSON values with different text encodings pass (Finding 15)
    db.run(`drop view docs;
      create view docs (who, doc, kind, key, fields) as
        select 1, 'd', 'a-card', 1, '{"n":1.0,"s":"\\u00e9"}'
        union all
        select 1, 'd', 'a-card', 1, '{"n":1,"s":"é"}';`);
    expect(findTwice(db)).toBeUndefined();
    // Trail rows carrying serialized `"fields":"..."` strings are not treated as inline children (Finding 15)
    db.run(`drop view docs;
      create view docs (who, doc, kind, key, fields) as
        select 1, 'trail', 'a-write', 1, '{"fields":"{\\"kind\\":\\"an-item\\",\\"key\\":1}"}'
        union all
        select 1, 'trail', 'an-item', 1, '{"x":2}';`);
    expect(findTwice(db)).toBeUndefined();
    // Single-pass inline check fetches rows via doc_* view when present and via docs when absent
    db.run(`drop view docs;
      create view doc_d (who, doc, kind, key, fields) as
        select 1, 'd', 'a-card', 1, '{"child":{"kind":"an-item","key":1,"fields":{"x":1}}}'
        union all
        select 1, 'd', 'an-item', 1, '{"x":2}';
      create view docs (who, doc, kind, key, fields) as select * from doc_d;`);
    expect(findTwice(db)).toBe("an-item 1 is said twice in d, differently");
    db.run(`drop view docs;
      create view docs (who, doc, kind, key, fields) as
        select 1, 'other', 'a-card', 1, '{"child":{"kind":"an-item","key":1,"fields":{"x":1}}}'
        union all
        select 1, 'other', 'an-item', 1, null;`);
    expect(findTwice(db)).toBe("an-item 1 is said twice in other, differently");
  } finally {
    db.close();
  }

  const maxDepthOf = (list: { fields: Record<string, unknown> | null }[]): number => {
    let best = 0;
    const walk = (node: { fields: Record<string, unknown> | null }, d: number) => {
      if (d > best) best = d;
      for (const v of Object.values(node.fields ?? {})) {
        if (v && typeof v === "object" && !Array.isArray(v) && "kind" in v && "fields" in v)
          walk(v as { fields: Record<string, unknown> | null }, d + 1);
      }
    };
    for (const n of list) walk(n, 1);
    return best;
  };
  const nodeCountOf = (list: { fields: Record<string, unknown> | null }[]): number => {
    let n = 0;
    const walk = (node: { fields: Record<string, unknown> | null }) => {
      n++;
      for (const v of Object.values(node.fields ?? {})) {
        if (v && typeof v === "object" && !Array.isArray(v) && "kind" in v && "fields" in v)
          walk(v as { fields: Record<string, unknown> | null });
      }
    };
    for (const x of list) walk(x);
    return n;
  };

  // Ordinary shared-subtree doc (365 meals x 40 recipes x 10 ingredients = 525 rows) expands completely uncut (Finding 1)
  const meals = [
    ...Array.from({ length: 120 }, (_, i) => ({ kind: "an-ing", key: i, fields: { name: `ing-${i}` } })),
    ...Array.from({ length: 40 }, (_, r) => ({
      kind: "a-recipe",
      key: r,
      fields: { items: Array.from({ length: 10 }, (_, j) => ({ kind: "an-ing", key: (r * 3 + j) % 120 })) },
    })),
    ...Array.from({ length: 365 }, (_, d) => ({
      kind: "a-meal",
      key: d,
      fields: { recipe: { kind: "a-recipe", key: d % 40 } },
    })),
  ];
  const warns: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => warns.push(args.join(" "));
  try {
    const mealTop = tops(JSON.stringify(meals), "meals");
    expect(mealTop).toHaveLength(365);
    expect(mealTop.every((m) => Boolean(m.fields?.recipe))).toBe(true);
    expect(warns).toEqual([]);

    // Depth-21 diamond DAG stays bounded by node budget and logs doc name (no exponential blowup)
    const dag = Array.from({ length: 22 }, (_, i) => ({
      kind: "a-node",
      key: i,
      fields: i < 21 ? { l: { kind: "a-node", key: i + 1 }, r: { kind: "a-node", key: i + 1 } } : { leaf: 1 },
    }));
    const root = tops(JSON.stringify(dag), "dag-doc");
    expect(nodeCountOf(root)).toBeLessThanOrEqual(32_768);
    expect(root[0]!.key).toBe(0);
    expect(warns.some((w) => w.includes("dag-doc"))).toBe(true);

    // Cyclic 20-row diamond terminates bounded by node budget
    const cycDag = Array.from({ length: 20 }, (_, i) => ({
      kind: "a-node",
      key: i,
      fields: { l: { kind: "a-node", key: (i + 1) % 20 }, r: { kind: "a-node", key: (i + 1) % 20 } },
    }));
    const cycRoot = tops(JSON.stringify(cycDag), "cyc-doc");
    expect(nodeCountOf(cycRoot)).toBeLessThanOrEqual(32_768);
    expect(cycRoot.length).toBeGreaterThan(0);

    // 40-reply thread stays <= 32 deep in BOTH root-first and leaf-first order (Finding 6)
    const rootFirst = Array.from({ length: 40 }, (_, i) => ({
      kind: "a-reply",
      key: i,
      fields: i < 39 ? { next: { kind: "a-reply", key: i + 1 } } : { leaf: 1 },
    }));
    const leafFirst = [...rootFirst].reverse();
    const rfTop = tops(JSON.stringify(rootFirst), "rf");
    const lfTop = tops(JSON.stringify(leafFirst), "lf");
    expect(maxDepthOf(rfTop)).toBe(32);
    expect(maxDepthOf(lfTop)).toBe(32);
    expect(rfTop.length).toBe(2);
    expect(lfTop.length).toBe(2);

    // 10,000-row plain chain completes in both tops() and delta() without RangeError
    const chain = JSON.stringify(
      Array.from({ length: 10_000 }, (_, i) => ({
        kind: "a-link",
        key: i,
        fields: i < 9_999 ? { next: { kind: "a-link", key: i + 1 } } : { leaf: 1 },
      })),
    );
    const chainTop = tops(chain, "chain");
    expect(maxDepthOf(chainTop)).toBe(32);
    expect(chainTop.length).toBe(Math.ceil(10_000 / 32));
    const [said] = delta(keep(chainTop), chain, "rev1", undefined, "chain");
    expect(said).toEqual([]);
  } finally {
    console.warn = origWarn;
  }

  // hasRef distinguishes real refs from plain "kind" fields or non-object JSON (Finding 16)
  const { hasRef } = await import("../../src/delta.ts");
  expect(hasRef(null)).toBe(false);
  expect(hasRef('{"kind":"plain","text":"hi"}')).toBe(false);
  expect(hasRef('["kind"]')).toBe(false);
  expect(hasRef('{"item":{"kind":"an-item","key":1}}')).toBe(true);
  expect(hasRef('{"items":[{"kind":"an-item","key":1}]}')).toBe(true);

  // All-unmatched array refs and self-cyclic array refs become []
  const kept = tops(
    JSON.stringify([
      { kind: "a-box", key: 1, fields: { ghosts: [{ kind: "a-ghost", key: 7 }], self: [{ kind: "a-box", key: 1 }] } },
    ]),
  );
  expect(kept).toEqual([{ kind: "a-box", key: 1, fields: { ghosts: [], self: [] } }]);

  // Doc opening with an unmatched ref stays in nested tracking so a later-appearing child nests immediately
  const mdb = new Database(":memory:");
  mdb.run(`create table card (id integer primary key, child integer);
    create table item (id integer primary key, text text not null);
    insert into card (id, child) values (1, 9);`);
  members(
    mdb,
    `create view doc_board (who, doc, kind, key, fields) as
       select 1, 'board', 'a-card', c.id, json_object('item', json_object('kind', 'an-item', 'key', c.child)) from card c
       union all
       select 1, 'board', 'an-item', i.id, json_object('text', i.text) from item i;
     create trigger add_item instead of insert on doc_board when new.kind = 'an-item' begin
       insert into item (id, text) values (9, new.fields ->> 'text');
     end;`,
    { root: "foo" },
  );
  const bs = catboat(mdb);
  expect(bs.open(1, "board")).toEqual([{ kind: "a-card", key: 1, fields: {} }]);
  const told = bs.write(1, { doc: "board", kind: "an-item", fields: { text: "Milk" } });
  expect(told).toMatchObject([
    {
      who: 1,
      doc: "board",
      kind: "a-card",
      key: 1,
      fields: { item: { kind: "an-item", key: 9, fields: { text: "Milk" } } },
    },
  ]);
  mdb.close();
});
