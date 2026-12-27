// Each doc is asked of its own view, and written through it: views whose things are of one kind, and docs of one view.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { LISTS } from "../../store/lists.ts";
import { alone, pageOn } from "../alone.ts";

test("a write goes through its own document's view: a pantry's item, ticked, is not a list's", async () => {
  const db = new Database(":memory:");
  // a second doc whose things are of the same kind as a list's, with a rule of its own
  const pantry = `create table jar (id integer primary key, text, done default 0);
    create view doc_pantry (who, doc, kind, key, fields) as
      select a.who, 'pantry', 'an-item', j.id, json_object('text', j.text, 'done', j.done) from asks a, jar j;
    create trigger tick_jar instead of update on doc_pantry when new.kind = 'an-item' begin
      update jar set done = new.fields ->> 'done' where id = old.key;
    end;`;
  const s = alone(db, `${LISTS}\n${pantry}`);
  await s.write(1, { doc: "lists", kind: "a-list", fields: { name: "Shop" } });
  await s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "milk" } });
  db.run(`insert into jar (text) values ('rice')`);
  await s.write(1, { doc: "pantry", kind: "an-item", key: 1, fields: { done: 1 } });
  expect(db.query(`select text, done from item`).all()).toEqual([{ text: "milk", done: 0 }]);
  expect(db.query(`select text, done from jar`).all()).toEqual([{ text: "rice", done: 1 }]);
});

test("three lists open are asked of their own view together, and a name no view says is asked of none", async () => {
  const db = new Database(":memory:");
  const s = alone(db, LISTS);
  db.run(`insert into list values (1, 'Food', 1), (2, 'Garden', 1), (3, 'Cellar', 1);
    insert into item values (1, 1, 'milk', 0)`);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const page = await pageOn(server);
  for (const doc of ["list/1", "list/2", "list/3"]) expect((await page({ open: doc })).doc).toBe(doc);
  for (const doc of ["nowhere/1", "nowhere/2", "nowhere/3"])
    expect(await page({ open: doc })).toEqual({ doc, rev: "~0", things: [] });
  expect(await page({ doc: "list/1", kind: "an-item", key: 1, fields: { done: 1 } })).toMatchObject({
    doc: "list/1",
    kind: "an-item",
    key: 1,
    fields: { done: 1 },
  });
  expect(page.heard).toEqual([]);
  await server.stop(true);
});
