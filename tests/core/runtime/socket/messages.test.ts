// What a page may send, on a real socket: what isn't a message, a write of the wrong shape, too many docs, and a socket that
// comes from elsewhere.
import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";

import { OPEN } from "../../../../src/runtime/socket/socket.ts";
import { LISTS } from "../../store/lists.ts";
import { alone, linked } from "../alone.ts";
import { pageBy } from "../heard.ts";

let stop: (() => unknown) | undefined;
afterEach(() => stop?.());

/** Two people, each with their lists open; and the first one's list, open to them, with milk on it. */
async function shopping() {
  const db = new Database(":memory:");
  const s = alone(db, LISTS, { people: 2, auth: linked() });
  db.run(`insert into list values (1, 'Shopping', 1); insert into item values (1, 1, 'milk', 0)`);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stop = () => server.stop(true);
  const [ann, ben] = [await pageBy(server, "1"), await pageBy(server, "2")];
  await ann.say({ open: "lists" });
  ben.send({ open: "lists" });
  await ann.says({ open: "list/1" }, 2);
  const milk = { doc: "list/1", kind: "an-item", key: 1, fields: { text: "milk", done: 0 } };
  return { db, s, at: server.url.origin, ann, ben, doc: "list/1", milk };
}

test("a document closed is told no more", async () => {
  const { db, s, ann, ben, doc } = await shopping();
  const list = { doc: "lists", kind: "a-list", key: 1 };
  db.run(`insert into share values (1, 2)`);
  await s.changed();
  expect(await ben.next()).toEqual([{ ...list, fields: { name: "Shopping", by: "p1" } }]);

  // one never opened closes nothing
  ben.send({ close: "nothing" });
  ben.send({ close: "lists" });
  await ann.says({ doc, kind: "the-list", key: 1, fields: { name: "Food" } }, 2);
  await ben.quiet();
  expect(await ben.say({ open: "lists" })).toEqual({ ...list, fields: { name: "Food", by: "p1" } });
});

test("a socket is held to what a page may send", async () => {
  const { db, at, ann, doc, milk } = await shopping();
  // not a message at all: said so, and the socket stays
  for (const frame of ["not json", "null", "7", "[]", new Uint8Array([1, 2, 3]).buffer]) {
    ann.raw(frame);
    expect(await ann.next()).toEqual([{ no: "that isn't a message" }]);
  }
  // a write names its doc and its kind, and its fields are named
  expect(await ann.say({ kind: "an-item", fields: { text: "x" } })).toEqual({
    no: "a write names its doc and its kind",
  });
  for (const fields of ["milk", ["milk"], 7])
    expect(await ann.say({ ...milk, fields })).toEqual({ doc, no: "fields are a set of named values" });
  // review 055, finding 2: legacy/ambiguous write shapes (`id`/`body`, missing `fields`, extra keys) are rejected
  // even against a view accepting empty inserts, so an old edit can never become an insert
  db.run(`create table empty_ok (id integer primary key, note text default 'added');
    create view doc_empty (who, doc, kind, key, fields) as select 1, 'empty', 'an-entry', id, json_object('note', note) from empty_ok;
    create trigger add_empty instead of insert on doc_empty begin insert into empty_ok (note) values ('added'); end;`);
  const badShape = "a write names doc, kind and fields or patch (and key when editing or deleting)";
  for (const bad of [
    { doc: "empty", kind: "an-entry", id: 1, body: { note: "edit" } },
    { doc: "empty", kind: "an-entry", id: 1 },
    { doc: "empty", kind: "an-entry", key: 1 },
    { doc: "empty", kind: "an-entry", fields: {}, id: 1 },
  ])
    expect(await ann.say(bad)).toEqual({ doc: "empty", no: badShape });
  expect(db.query(`select count(*) n from empty_ok`).get()).toEqual({ n: 0 });

  // a refusal the app has no words for is never said in the store's
  db.run(
    `create trigger boom instead of insert on doc_list when new.kind = 'a-boom' begin insert into nowhere values (1); end`,
  );
  const logged = spyOn(console, "error").mockImplementation(() => {});
  expect(await ann.say({ doc, kind: "a-boom", fields: {} })).toEqual({ doc, no: "that couldn't be written" });
  expect(logged.mock.calls[0]).toEqual(["a write the app has no words for:", "no such table: main.nowhere"]);
  logged.mockRestore();

  // a write is kept though nobody has open what it changed: nothing is said, and nothing is called a refusal
  ann.send({ close: doc });
  ann.send({ ...milk, fields: { done: 1 } });
  await ann.quiet();
  expect(db.query(`select done from item where id = ?`).get(milk.key)).toEqual({ done: 1 });

  // only so many docs on one page
  for (let n = 2; n <= OPEN; n++) ann.send({ open: `nothing/${n}` });
  expect(await ann.say({ open: "one too many" })).toEqual({
    doc: "one too many",
    no: "too many docs are open on this page",
  });

  // a socket comes from this site's pages alone, and only as a socket
  const live = (headers: object) => fetch(`${at}/live`, { headers: { cookie: "link=1", ...headers } });
  for (const origin of ["https://elsewhere.example", "null", "not an address"])
    expect((await live({ upgrade: "websocket", origin })).status).toBe(403);
  expect((await live({})).status).toBe(400);
});
