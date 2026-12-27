// The names `catboat()` answered by before every call answered a promise (`src/runtime/old-names.ts`).
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { alone } from "./alone.ts";

const s = alone(
  new Database(":memory:"),
  `create table note (id integer primary key, text text);
   create view doc_notes (who, doc, kind, key, fields) as
     select m.id, 'notes', 'a-note', n.id, json_object('text', n.text) from member m, note n;
   create trigger note_added instead of insert on doc_notes begin
     insert into note (text) values (new.fields ->> 'text');
   end`,
);

test("an app that calls by an Async name goes on as it was", async () => {
  await s.writeAsync(1, { doc: "notes", kind: "a-note", fields: { text: "milk" } });
  expect(await s.readAsync(1, "notes")).toEqual([{ kind: "a-note", key: 1, fields: { text: "milk" } }]);
  expect([await s.whoAsync("any"), await s.hasViewAsync("notes")]).toEqual([1, true]);
  expect([s.openAsync, s.changedAsync, s.listAsync, s.holdsAsync]).toEqual([s.open, s.changed, s.list, s.holds]);
  expect([s.calledAsync, s.hasAssembliesForAsync, s.whoOfAsync]).toEqual([s.called, s.hasAssembliesFor, s.whoOf]);
});

test("a call that says who may come in fails where it is made by its old name, and lets nobody in", () => {
  expect(() => s.who("a-link") == null).toThrow("s.who(link) is now s.whoHas(link), which answers a promise: await it");
  expect(() => s.current({})).toThrow("s.current(ws) is now s.whoIs(ws), which answers a promise: await it");
});
