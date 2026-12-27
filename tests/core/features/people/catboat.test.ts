import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { type Catboat, catboat, OPEN } from "catboat";
import { app, database } from "catboat/app";
import { members } from "catboat/members";
import { has, migrations } from "catboat/migrations";
import { seals } from "catboat/seal";

import { lists } from "../../../../examples/lists/server.ts";
import { enter, leave } from "../../../dom.ts";
import { until } from "../../../until.ts";

type Said = {
  doc?: string;
  kind?: string;
  key?: number;
  fields?: Record<string, any> | null;
  some?: number;
  no?: string;
  things?: Said[];
  after?: [string, number] | null;
  done?: number;
  mark?: number;
};

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/** The example on a store of its own: every test starts from nothing but the first member. */
function start(key = "", file = ":memory:") {
  const { db, server, s } = lists(file, 0, "foo", key);
  stops.push(() => server.stop(true));
  const at = `http://localhost:${server.port}`;

  /** Someone at a page, by their link: what they've heard, and a way to wait for the next thing said. */
  async function page(link: string) {
    const heard: Said[] = [];
    let seen = 0;
    let waiting: (() => void) | undefined;
    const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
      // @ts-expect-error Bun’s WebSocket takes headers; the page’s type doesn’t say so
      headers: { cookie: `link=${link}` },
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
    /** The code its socket is closed with, when the server closes it; and the words it's closed with. */
    const ended = new Promise<CloseEvent>((done) => (ws.onclose = done));
    const closed = ended.then((e) => e.code);
    const why = ended.then((e) => e.reason);
    await new Promise((open) => (ws.onopen = open));
    const send = (m: object) => ws.send(JSON.stringify(m));
    /** The next n things said. A delta is told in no promised order, so they're found by kind. */
    async function next(n = 1) {
      seen += n;
      while (heard.length < seen) await new Promise<void>((r) => (waiting = r));
      return heard.slice(seen - n, seen);
    }
    return {
      heard,
      revs,
      why,
      send,
      /** A frame as it is, not made into JSON. */
      raw: (frame: string | ArrayBuffer) => ws.send(frame),
      closed,
      next,
      /** A write, and the n things it says to them. */
      async says(m: object, n = 1) {
        send(m);
        return next(n);
      },
      /** A write, and the one thing it says to them. */
      async say(m: object) {
        send(m);
        return (await next())[0]!;
      },
      /** Nothing more was said to them: a round trip of their own comes back first. */
      async quiet() {
        send({ doc: "lists", kind: "a-list", key: 0, fields: {} });
        expect(await next()).toEqual([{ doc: "lists", no: "nothing changed" }]);
        expect(heard.length).toBe(seen);
      },
      close: () => ws.close(),
    };
  }

  /** An agent at the door, by its link. */
  function agent(path: string) {
    const rpc = async (method: string, params: object = {}) =>
      (
        await fetch(at + path, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })
      ).json();
    return {
      rpc,
      async call(name: string, args: object = {}) {
        const { result } = await rpc("tools/call", { name, arguments: args });
        const text = result.content[0].text;
        return result.isError ? { no: text } : name === "read_instructions" ? text : JSON.parse(text);
      },
    };
  }

  /** What a visit by a link answers. */
  const visit = async (path: string, method = "GET") =>
    (await fetch(at + path, { method, body: method === "POST" ? "{}" : undefined, redirect: "manual" })).status;

  return { db, s, at, page, agent, visit };
}

/** Peter (the first member) and Sam, whom he invited, each with their lists open; and Peter's list, open to
 * him, with milk on it. */
async function shopping() {
  const app = start();
  const peter = await app.page("foo");
  await peter.say({ open: "members" });
  await peter.say({ doc: "members", kind: "a-member", key: 1, fields: { name: "Peter" } });
  const invited = await peter.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const samId = invited.key!;
  const sam = await app.page(invited.fields!.path.slice(4));
  await peter.next(); // Sam is here
  peter.send({ open: "lists" });
  sam.send({ open: "lists" });
  const made = await peter.say({ doc: "lists", kind: "a-list", fields: { name: "Shopping" } });
  const doc = `list/${made.key}`;
  const list = { doc, kind: "the-list", key: made.key };
  const among = { doc: "lists", kind: "a-list", key: made.key };
  await peter.say({ open: doc });
  const milk = await peter.say({ doc, kind: "an-item", fields: { text: "milk" } });
  return { ...app, peter, sam, samId, made, doc, list, among, milk };
}
/** A list's body as its maker Peter sees it, and as Sam does, shared with her: it says whose it is. */
const his = (name: string) => ({ name, by: "Peter", mine: 1, colour: 1 });
const hers = (name: string) => ({ name, by: "Peter", mine: 0, colour: 1 });

test("a write by another connection is told to a page with its doc open, though another page opens it first", async () => {
  const file = `${require("node:os").tmpdir()}/catboat-join-${process.pid}.sqlite`;
  const { db, page } = start("", file);
  // the store closed before its files go: a page that closes after has nothing to write to
  stops.push(() => {
    db.close();
    for (const end of ["", "-wal", "-shm", ".pid"]) require("node:fs").rmSync(`${file}${end}`, { force: true });
  });
  db.run(`insert into list (id, name, maker) values (1, 'before', 1)`);
  const desk = await page("foo");
  desk.send({ open: "lists" });
  expect((await desk.next())[0]!.fields?.name).toBe("before");
  // another connection writes, and before catboat looks again (each second), another page opens the same doc
  const other = new Database(file);
  other.run(`update list set name = 'after' where id = 1`);
  other.close();
  const phone = await page("foo");
  phone.send({ open: "lists" });
  expect((await phone.next())[0]!.fields?.name).toBe("after");
  expect((await desk.next())[0]!.fields?.name).toBe("after");
});

test("no one is told nothing: a socket, a visit or the door without a link is refused", async () => {
  const { visit, page } = start();
  // a socket is let in only to be told why not, in words (a browser can't tell a page why one was refused):
  // with no link, or with one that opens nothing (replaced, say, while its page was away)
  const told = {
    "": "You need your link to come in: ask whoever invited you for it.",
    nobody: "That link opens nothing.",
  };
  for (const [link, words] of Object.entries(told)) {
    const nobody = await page(link);
    expect([await nobody.closed, await nobody.why]).toEqual([4401, words]);
    expect(nobody.heard).toEqual([]);
  }
  expect(await visit("/in/nobody")).toBe(401);
  expect(await visit("/mcp/nobody", "POST")).toBe(404);
});

test("a visit by a link signs the browser in", async () => {
  const res = await fetch(`${start().at}/in/foo`, { redirect: "manual" });
  expect(res.status).toBe(302);
  expect(res.headers.get("set-cookie")).toMatch(/^link=foo; .*HttpOnly/);
});

test("the way out signs the browser out, asked by this site's own page", async () => {
  const { at } = start();
  const out = (method: string, headers: object = {}) =>
    fetch(`${at}/out`, { method, redirect: "manual", headers: { cookie: "link=foo", ...headers } });
  const res = await out("POST", { origin: at });
  expect([res.status, res.headers.get("location")]).toEqual([303, "/"]);
  // the browser is told to forget its link, which still opens what it did
  expect(res.headers.get("set-cookie")).toMatch(/^link=; .*(Max-Age=0|Expires=Thu, 01 Jan 1970)/);
  // it is done, not fetched: a link to it, or a picture of it on another site's page, signs nobody out
  const get = await out("GET");
  expect([get.status, get.headers.get("allow"), get.headers.get("set-cookie")]).toEqual([405, "POST", null]);
  const elsewhere = await out("POST", { origin: "https://elsewhere.example" });
  expect([elsewhere.status, elsewhere.headers.get("set-cookie")]).toEqual([403, null]);
});

test("the trust network is a document: inviting, links, and removing", async () => {
  const { db, page, visit } = start();
  const root = await page("foo");
  // each member has a colour, one of six, by the order they joined
  const member = (id: number, body: object | null) => ({
    doc: "members",
    kind: "a-member",
    key: id,
    fields: body && { present: null, ...body, agent: null, colour: ((id - 1) % 6) + 1 },
  });
  /** One told by what changed of it. */
  const some = (id: number, fields: object) => ({ doc: "members", kind: "a-member", key: id, fields, some: 1 });
  const link = expect.stringMatching(/^\/in\/[0-9a-f]{32}$/);
  // a member is one thing: who they are, and their link where it's mine to see
  expect(await root.say({ open: "members" })).toEqual(
    member(1, { name: "Root", by: null, me: 1, yours: 0, path: "/in/foo", present: 1 }),
  );

  // you name yourself
  expect((await root.say(member(1, { name: "Peter" }))).fields!.name).toBe("Peter");
  const no = (words: string) => ({ doc: "members", no: words });
  // named what they're named, spaces or no, nothing is changed; named nothing is refused
  expect(await root.say(member(1, { name: " Peter " }))).toEqual(no("nothing changed"));
  expect(await root.say(member(1, { name: "  " }))).toEqual(no("a member needs a name"));

  // an invitation is a member, and their link is seen by whoever invited them
  const sams = await root.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } });
  expect(sams).toEqual(member(2, { name: "Sam", by: "Peter", me: 0, yours: 1, path: link }));
  expect(await root.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } })).toEqual(
    no("somebody has that name"),
  );
  expect(await root.say({ doc: "members", kind: "a-member", fields: { name: " " } })).toEqual(
    no("a member needs a name"),
  );
  expect(await root.say({ doc: "members", kind: "a-link", fields: {} })).toEqual(
    no("a link for an agent needs a name"),
  );

  // Sam comes in by it and sees her own link, not Peter's; Peter hears she is here; a second tab stays silent,
  // closing one keeps her here, closing both says she left
  let sam = await page(sams.fields!.path.slice(4));
  expect(await root.next()).toEqual([some(2, { present: 1 })]);
  const sam2 = await page(sams.fields!.path.slice(4));
  await root.quiet();
  sam2.close();
  await sam2.closed;
  await root.quiet();
  sam.close();
  await sam.closed;
  expect(await root.next()).toEqual([some(2, { present: null })]);
  // Sam comes back; she invites Luke and sees his; Peter doesn't
  sam = await page(sams.fields!.path.slice(4));
  expect(await root.next()).toEqual([some(2, { present: 1 })]);
  expect(await sam.says({ open: "members" }, 2)).toEqual([
    member(1, { name: "Peter", by: null, me: 0, yours: 0, path: null, present: 1 }),
    member(2, { name: "Sam", by: "Peter", me: 1, yours: 0, path: sams.fields!.path, present: 1 }),
  ]);
  const lukes = await sam.say({ doc: "members", kind: "a-member", fields: { name: "Luke" } });
  expect(lukes).toEqual(member(3, { name: "Luke", by: "Sam", me: 0, yours: 1, path: link }));
  // the first member may remove anyone
  expect(await root.next()).toEqual([member(3, { name: "Luke", by: "Sam", me: 0, yours: 1, path: null })]);
  await root.quiet();

  // the rules, in the app's words
  expect(await sam.say(member(1, { name: "Mine" }))).toEqual(no("you name only yourself"));
  for (const id of [1, 2]) expect(await sam.say(member(id, null))).toEqual(no("you remove only those you invited"));
  expect(await root.say(member(1, { replace: 1 }))).toEqual(no("the first link is ROOT_TOKEN"));
  expect(await sam.say(member(1, { replace: 1 }))).toEqual(no("you replace only your own link, or one you gave"));
  expect(await root.say(member(3, { replace: 1 }))).toEqual(no("you replace only your own link, or one you gave"));
  // `path` is read-only; non-1 `replace` is refused
  expect(await sam.say(member(3, { path: "" }))).toEqual(no("nothing changed"));
  expect(await sam.say(member(3, { replace: "x" }))).toEqual(no("write { replace: 1 } to replace a link"));
  expect(await sam.say(member(3, { replace: 0 }))).toEqual(no("write { replace: 1 } to replace a link"));

  // a link replaced: the old one opens nothing, the new one does
  const replaced = await sam.say(member(3, { replace: 1 }));
  expect(replaced.fields!.path).not.toBe(lukes.fields!.path);
  expect(await visit(lukes.fields!.path)).toBe(401);
  expect(await visit(replaced.fields!.path)).toBe(302);
  await root.quiet(); // it was never Peter's to see

  // her own link replaced by Sam: the page that asked stays in, by the new one, and hears it (to go in by
  // it); another page of hers, still on the old one, is closed
  const other = await page(sams.fields!.path.slice(4));
  await other.says({ open: "members" }, 3); // the same doc, as the same person: it would hear the same
  const mine = await sam.say(member(2, { replace: 1 }));
  expect(mine.fields).toEqual({ path: link });
  expect(mine.fields!.path).not.toBe(sams.fields!.path);
  expect(await other.closed).toBe(4401);
  expect(other.heard.length).toBe(3); // and was told nothing of it
  expect(await visit(sams.fields!.path)).toBe(401);
  expect(await visit(mine.fields!.path)).toBe(302);
  expect((await root.next())[0]!.fields!.path).toBe(mine.fields!.path);
  sams.fields!.path = mine.fields!.path;

  // Sam removed by Peter: Luke, his link, and what Sam made, move up to Peter; Sam's page is closed
  sam.send({ open: "lists" });
  await sam.say({ doc: "lists", kind: "a-list", fields: { name: "Sam's" } });
  root.send({ open: "lists" });
  expect(await root.says(member(2, null), 3)).toEqual(
    expect.arrayContaining([
      member(2, null),
      some(3, { by: "Peter", path: replaced.fields!.path }),
      { doc: "lists", kind: "a-list", key: 1, fields: his("Sam's") },
    ]),
  );
  expect(await sam.closed).toBe(4401);
  expect(await visit(sams.fields!.path)).toBe(401);
  expect(db.query(`select name, inviter from member order by id`).all()).toEqual([
    { name: "Peter", inviter: null },
    { name: "Luke", inviter: 1 },
  ]);
});

test("a write goes through the document, and those who can read it hear it", async () => {
  const { db, s, peter, sam, samId, made, doc, list, among, milk } = await shopping();
  // adding has no id; a list says whose it is
  expect(made).toEqual({ doc: "lists", kind: "a-list", key: expect.any(Number), fields: his("Shopping") });
  expect(milk).toEqual({
    doc,
    kind: "an-item",
    key: expect.any(Number),
    fields: { text: "milk", done: 0, file: null },
  });
  await sam.quiet(); // it isn't Sam's to see

  // Sam can't read it, so can't write it or add to it
  sam.send({ open: doc });
  expect(await sam.say({ doc, kind: "an-item", fields: { text: "gin" } })).toEqual({ doc, no: "nothing changed" });
  expect(await sam.say({ ...list, fields: { name: "Sam's" } })).toEqual({ doc, no: "nothing changed" });

  // changing who can is heard like any other change: Sam hears the list, and all that's in it
  expect(await peter.say({ doc, kind: "a-share", fields: { name: "Sam" } })).toEqual({
    doc,
    kind: "a-share",
    key: samId,
    fields: { name: "Sam", mine: 1, colour: 2 },
    // who it's shared with stands before its items, as it is drawn
    after: ["the-list", 1],
  });
  // each new in the list says where it goes there: the list first, and each after the one before it, but the last
  expect(await sam.next(4)).toEqual(
    expect.arrayContaining([
      { ...among, fields: hers("Shopping") },
      { ...list, fields: hers("Shopping"), after: null },
      { doc, kind: "a-share", key: samId, fields: { name: "Sam", mine: 0, colour: 2 }, after: ["the-list", list.key] },
      milk,
    ]),
  );

  // a change says only what changed, and both hear that alone
  // (its id as a page sends it, from an attribute)
  const done = { ...milk, fields: { done: 1 }, some: 1 };
  expect(await sam.say({ doc, kind: "an-item", key: String(milk.key), fields: { done: 1 } })).toEqual(done);
  expect(await peter.next()).toEqual([done]);

  // may read but not write: refused in the app's own words, to the writer alone
  expect(await sam.say({ ...list, fields: { name: "Sam's" } })).toEqual({ doc, no: "only its maker names a list" });
  expect(await sam.say({ doc, kind: "a-share", key: samId, fields: null })).toEqual({
    doc,
    no: "only its maker stops sharing a list",
  });
  expect(await sam.say({ doc, kind: "a-share", fields: { name: "Peter" } })).toEqual({
    doc,
    no: "only its maker shares a list",
  });
  expect(await peter.say({ doc, kind: "a-share", fields: { name: " Sam " } })).toEqual({
    doc,
    no: "it is shared with them already",
  });
  for (const done of ["nope", null, 2])
    expect(await peter.say({ ...milk, fields: { done } })).toEqual({ doc, no: "an item is done or it isn't" });
  // written as it already is, a thing isn't changed: nobody is told, and the writer is told so
  expect(await peter.say({ ...milk, fields: { text: " milk ", done: 1 } })).toEqual({ doc, no: "nothing changed" });
  expect(await peter.say({ ...list, fields: { name: "Shopping" } })).toEqual({ doc, no: "nothing changed" });
  await sam.quiet();
  // a rule on a table refuses by its name
  expect(await peter.say({ ...list, fields: { name: " " } })).toEqual({ doc, no: "a list needs a name" });
  expect(await peter.say({ ...milk, fields: { text: "" } })).toEqual({ doc, no: "an item needs words" });
  expect(await peter.say({ doc, kind: "an-item", fields: {} })).toEqual({ doc, no: "an item needs words" });
  expect(await peter.say({ doc, kind: "a-share", fields: { name: "Nobody" } })).toEqual({
    doc,
    no: "nobody of that name",
  });

  // one row, two docs: its maker names it, and it's heard in both
  await peter.says({ ...list, fields: { name: "Food" } }, 2);
  expect(await sam.next(2)).toEqual(
    expect.arrayContaining([
      { ...among, fields: { name: "Food" }, some: 1 },
      { ...list, fields: { name: "Food" }, some: 1 },
    ]),
  );

  // a list reset is anyone's it's shared with, as a tick is, and both hear it; with nothing ticked, nothing changed;
  // and a reset doesn't carry a name past its maker
  const unticked = { ...milk, fields: { done: 0 }, some: 1 };
  expect(await sam.say({ ...list, fields: { reset: 1 } })).toEqual(unticked);
  expect(await peter.next()).toEqual([unticked]);
  expect(await sam.say({ ...list, fields: { reset: 1 } })).toEqual({ doc, no: "nothing changed" });
  expect(await sam.say({ ...list, fields: { name: "Sam's", reset: 1 } })).toEqual({
    doc,
    no: "only its maker names a list",
  });

  // a write with a mark of the page's own is answered with it, to the writer alone: done once what changed is
  // heard, or refused; a mark that isn't a number is no mark
  expect(await peter.says({ ...milk, fields: { done: 1 }, mark: 7 }, 2)).toEqual([
    { ...milk, fields: { done: 1 }, some: 1 },
    { doc, done: 7 },
  ]);
  expect(await sam.next()).toEqual([{ ...milk, fields: { done: 1 }, some: 1 }]);
  expect(await peter.say({ ...list, fields: { name: " " }, mark: 8 })).toEqual({
    doc,
    no: "a list needs a name",
    mark: 8,
  });
  expect(await peter.say({ ...list, fields: { name: " " }, mark: "8" })).toEqual({ doc, no: "a list needs a name" });
  await sam.quiet();

  // deleting: no body
  expect(await sam.say({ ...milk, fields: null })).toEqual({ ...milk, fields: null });
  expect(await peter.next()).toEqual([{ ...milk, fields: null }]);

  // unshared, Sam is told everything of it has gone
  peter.send({ doc, kind: "a-share", key: samId, fields: null });
  expect(await sam.next(3)).toEqual(
    expect.arrayContaining([
      { ...among, fields: null },
      { ...list, fields: null },
      { doc, kind: "a-share", key: samId, fields: null },
    ]),
  );

  // who can is data that can be asked
  expect(db.query(`select distinct who from docs where doc = ?`).all(doc)).toEqual([{ who: 1 }]);

  // closed, nothing is kept of what they had open
  peter.close();
  sam.close();
  while (s.heard().length) await Bun.sleep(5);
});

test("a list is deleted by its maker, with all that's on it", async () => {
  const { db, peter, sam, samId, doc, list, among, milk } = await shopping();
  await peter.say({ doc, kind: "a-share", fields: { name: "Sam" } });
  await sam.next();
  await sam.says({ open: doc }, 3);
  expect(await sam.say({ ...list, fields: null })).toEqual({ doc, no: "only its maker deletes a list" });

  const gone = [
    { ...among, fields: null },
    { ...list, fields: null },
    { ...milk, fields: null },
    { doc, kind: "a-share", key: samId, fields: null },
  ];
  expect(await peter.says({ ...list, fields: null }, 4)).toEqual(expect.arrayContaining(gone));
  expect(await sam.next(4)).toEqual(expect.arrayContaining(gone));
  expect(
    db.query(`select (select count(*) from list) + (select count(*) from item) + (select count(*) from share) n`).get(),
  ).toEqual({ n: 0 });
});

test("a document closed is told no more", async () => {
  const { peter, sam, doc, list, among } = await shopping();
  await peter.say({ doc, kind: "a-share", fields: { name: "Sam" } });
  expect(await sam.next()).toEqual([{ ...among, fields: hers("Shopping") }]);

  // one never opened closes nothing
  sam.send({ close: "nothing" });
  sam.send({ close: "lists" });
  await peter.says({ ...list, fields: { name: "Food" } }, 2);
  await sam.quiet();
  expect(await sam.say({ open: "lists" })).toEqual({ ...among, fields: hers("Food") });
});

test("a write by a link that no longer opens isn't made, on a store in this process too", async () => {
  const db = database(":memory:");
  db.run(`create table note (id integer primary key, text)`);
  const { s } = app(
    db,
    `create view doc_notes (who, doc, kind, key, fields) as
       select who, 'notes', 'a-note', note.id, json_object('text', text) from asks, note;
     create trigger note_add instead of insert on doc_notes begin insert into note (text) values (new.fields ->> 'text'); end;`,
    { root: "foo" },
  );
  s.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  const link = db
    .query<{ id: number; token: string }, []>(`select id, token from catboat_link where label = 'claude'`)
    .get()!;
  const note = (text: string) =>
    s.writeAsync(`agent/${link.id}`, { doc: "notes", kind: "a-note", fields: { text } }, undefined, link.token);
  await note("kept");
  s.write(1, { doc: "members", kind: "a-link", key: link.id, fields: null });
  await expect(note("not")).rejects.toThrow("revoked before write");
  expect(db.query(`select text from note`).all()).toEqual([{ text: "kept" }]);
  await s.drain();
});

test("a link replaced while a message to the door is on its way opens nothing when it comes", async () => {
  const { s, at, page } = start();
  const peter = await page("foo");
  peter.send({ open: "members" });
  await peter.next();
  const link = await peter.say({ doc: "members", kind: "a-link", fields: { name: "claude" } });
  const whose = spyOn(s, "whoAsync");
  let send!: (text: string) => void;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (send = (text) => (c.enqueue(new TextEncoder().encode(text)), c.close())),
  });
  const asked = fetch(at + link.fields!.path, { method: "POST", body, duplex: "half" } as RequestInit);
  await until(() => whose.mock.calls.length, "the door, asked whose link it is");
  await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { replace: 1 } });
  send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
  expect((await asked).status).toBe(404);
});

test("an agent comes through the door by a link of its member's own", async () => {
  const { db, at, agent, visit, peter, doc, milk, made } = await shopping();
  const link = await peter.say({ doc: "members", kind: "a-link", fields: { name: "claude" } });
  expect(link.fields).toEqual({
    name: "claude",
    colour: 1,
    path: expect.stringMatching(/^\/mcp\/[0-9a-f]{32}$/),
    until: null,
    ended: null,
  });
  // its name is changed as any name is; a change to its path replaces it: the old has gone, a new one has come
  expect(
    (await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { name: "claude code" } })).fields,
  ).toEqual({ name: "claude code" });
  await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { name: "claude" } });
  for (const [name, words] of [
    [" claude ", "nothing changed"],
    ["  ", "a link for an agent needs a name"],
  ])
    expect(await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { name } })).toEqual({
      doc: "members",
      no: words,
    });
  // `path` is read-only; non-1 `replace` is refused
  expect(await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { path: "" } })).toEqual({
    doc: "members",
    no: "nothing changed",
  });
  for (const bad of ["x", 0])
    expect(await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { replace: bad } })).toEqual({
      doc: "members",
      no: "write { replace: 1 } to replace a link",
    });
  // replaced in place (keeping `key` / `agent/<id>` stable), and named in the same write
  const again = await peter.say({
    doc: "members",
    kind: "a-link",
    key: link.key,
    fields: { name: "Claude", replace: 1 },
  });
  expect([again.key, again.fields!.name]).toEqual([link.key, "Claude"]);
  expect(again.fields!.path).not.toBe(link.fields!.path);
  expect(await visit(link.fields!.path, "POST")).toBe(404);
  Object.assign(link, again);
  const claude = agent(link.fields!.path);
  // a link opens its own way in and no other: an agent's no page, a person's no door
  expect(await visit(link.fields!.path.replace("/mcp/", "/in/"))).toBe(401);
  expect(await visit("/mcp/foo", "POST")).toBe(404);

  const hello = await claude.rpc("initialize", { protocolVersion: "2025-06-18" });
  expect(hello.result.protocolVersion).toBe("2025-06-18");
  // it says who you are and where to read the rest, once: the app's words are in instructions
  expect(hello.result.instructions).toBe(
    `Docs, read and written by name. Your who here is agent/${link.key}. Before anything else, read_instructions: it says how this endpoint is used and what this app is, and lists what more it says, each read by read_instructions with its name.`,
  );
  expect((await claude.rpc("tools/list")).result.tools.map((t: any) => t.name)).toEqual([
    "read_instructions",
    "list_docs",
    "read_doc",
    "add_thing",
    "edit_thing",
    "remove_thing",
    "file_path", // lists keeps files, so its door says where
  ]);
  // the instructions, and the app's own words after them
  const skill = await claude.call("read_instructions");
  expect(skill).toContain("# Working in this app");
  expect(skill).toContain("## This app\n\nLists, shared by their maker.");
  // the door is POST alone, one message at a time; a notification is taken and not answered
  const post = (body: string) => fetch(at + link.fields!.path, { method: "POST", body });
  expect((await fetch(at + link.fields!.path)).status).toBe(405);
  expect((await post("not json")).status).toBe(400);
  expect((await post("[]")).status).toBe(400);
  expect((await post(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }))).status).toBe(202);
  expect((await claude.rpc("ping")).result).toEqual({});
  expect((await claude.rpc("initialize", { protocolVersion: "2025-11-25" })).result.protocolVersion).toBe("2025-11-25");
  expect((await claude.rpc("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion).toBe("2025-11-25");
  expect(await claude.call("list_docs")).toEqual(expect.arrayContaining(["lists", doc, "members"]));
  expect(await claude.call("read_doc", { doc })).toEqual(
    expect.arrayContaining([{ kind: "an-item", key: milk.key, fields: milk.fields }]),
  );

  // its write is heard on a page by what changed, and answered with the thing it changed, whole: an agent keeps no page
  const [bread] = await claude.call("add_thing", { doc, kind: "an-item", fields: { text: "bread" } });
  expect(bread).toEqual({ kind: "an-item", key: expect.any(Number), fields: { text: "bread", done: 0, file: null } });
  expect(await peter.next()).toEqual([{ doc, ...bread }]);
  const ticked = { ...bread, fields: { text: "bread", done: 1, file: null } };
  expect(await claude.call("edit_thing", { doc, kind: "an-item", key: bread.key, fields: { done: 1 } })).toEqual([
    ticked,
  ]);
  expect(await claude.call("remove_thing", { doc, kind: "an-item", key: bread.key })).toEqual([
    { ...bread, fields: null },
  ]);
  expect(await peter.next(2)).toEqual([
    { doc, ...bread, fields: { done: 1 }, some: 1 },
    { doc, ...bread, fields: null },
  ]);

  // refused as a page is; and a verb without what it needs says so, and never does another's work
  const edit = (args: object) => claude.call("edit_thing", { doc, kind: "an-item", ...args });
  // a write that did nothing says which nothing: no such thing, already so, no such doc, not a thing
  // that doc takes, not taken away there
  expect(await edit({ key: 999, fields: { done: 1 } })).toEqual({ no: `there is no an-item 999 in ${doc}` });
  expect(await edit({ key: milk.key, fields: { text: milk.fields!.text } })).toEqual({
    no: "nothing changed: it is already so, or those fields are read, not written",
  });
  expect(await claude.call("add_thing", { doc: "list/999", kind: "an-item", fields: { text: "x" } })).toEqual({
    no: "no doc called list/999 is yours to write: see list_docs",
  });
  expect(await claude.call("add_thing", { doc, kind: "a-note", fields: { text: "x" } })).toEqual({
    no: `nothing was added: ${doc} takes no such a-note from you`,
  });
  expect(await claude.call("remove_thing", { doc: "lists", kind: "a-list", key: made.key })).toEqual({
    no: `a-list ${made.key} isn't taken away through lists`,
  });
  expect(await edit({ key: milk.key, fields: { text: "" } })).toEqual({ no: "an item needs words" });
  expect(await edit({ fields: { text: "not an add" } })).toEqual({ no: "edit_thing needs key" });
  // the words from before key and fields are no tool's: an edit by them is never an add
  expect(await edit({ id: milk.key, body: { text: "not an add" } })).toEqual({ no: "edit_thing needs key" });
  expect(await claude.call("read_doc", { doc: 7 })).toEqual({ no: "a doc is named in words" });
  // a doc with no view is no doc; one whose view has nothing for you is empty
  expect(await claude.call("read_doc", { doc: "note/1" })).toEqual({ no: "no doc called note/1: see list_docs" });
  expect(await claude.call("add_thing", { doc: "../lists", kind: "a-list", fields: {} })).toEqual({
    no: "no doc called ../lists: see list_docs",
  });
  expect(await claude.call("read_doc", { doc: "list/999" })).toEqual([]);
  expect(await claude.call("lift_thing")).toEqual({ no: "no tool called lift_thing" });
  // an app's own refusal is its own, whatever its words: the door knows a write that wrote nothing by what it is,
  // not by its words
  db.run(`create view doc_quiet (who, doc, kind, key, fields) as select who, 'quiet', 'a-hush', 1, '{}' from asks;
    create trigger hush instead of insert on doc_quiet begin select raise(abort, 'nothing changed'); end;`);
  expect(await claude.call("add_thing", { doc: "quiet", kind: "a-hush", fields: {} })).toEqual({
    no: "nothing changed",
  });
  // and one that wrote nothing is still said for what it is
  expect(await claude.call("edit_thing", { doc: "quiet", kind: "a-hush", key: 1, fields: {} })).toEqual({
    no: "nothing changed: it is already so, or those fields are read, not written",
  });
  expect((await claude.rpc("resources/list")).error.message).toBe("no method called resources/list");
  await peter.quiet();

  // an agent stands for its member, and is told no link: not its member's own, not one its member gave,
  // not another agent's. Nor does it deal in them: links are a person's to give
  const seen = await claude.call("read_doc", { doc: "members" });
  expect(seen.map((t: Said) => [t.kind, t.fields!.name, t.fields!.me, t.fields!.path ?? null])).toEqual([
    ["a-member", "Peter", 1, null],
    ["a-member", "Sam", 0, null],
  ]);
  const members = (kind: string, body: object, id?: number) =>
    claude.call(id ? "edit_thing" : "add_thing", { doc: "members", kind, fields: body, ...(id ? { key: id } : {}) });
  expect(await members("a-member", { name: "Mallory" })).toEqual({ no: "an agent doesn't invite" });
  expect(await members("a-link", { name: "another" })).toEqual({ no: "links are a person's to give" });
  expect(await members("a-member", { replace: 1 }, 1)).toEqual({
    no: "you replace only your own link, or one you gave",
  });
  // what it makes is its member's: a list it makes is Peter's
  const [mine] = await claude.call("add_thing", { doc: "lists", kind: "a-list", fields: { name: "By claude" } });
  expect(mine.fields).toEqual({ name: "By claude", by: "Peter", mine: 1, colour: 1 });
  expect((await peter.next())[0]!.fields).toEqual(mine.fields); // Peter's page hears it, as his own
  // it names nobody, not even Peter, and removes nobody, though Peter may
  expect(seen.map((t: Said) => t.fields!.yours)).toEqual([0, 0]);
  expect(await members("a-member", { name: "Samantha" }, 2)).toEqual({ no: "an agent doesn't name members" });
  expect(await members("a-member", { name: "Pete" }, 1)).toEqual({ no: "an agent doesn't name members" });
  expect(await claude.call("remove_thing", { doc: "members", kind: "a-member", key: 2 })).toEqual({
    no: "an agent doesn't remove members",
  });
  expect(await members("a-member", { name: " Peter " }, 1)).toEqual({
    no: "nothing changed: it is already so, or those fields are read, not written",
  });

  // the link taken away, the door is shut; a new link after it never reuses its id
  const deletedId = link.key;
  const gone = { doc: "members", kind: "a-link", key: link.key, fields: null };
  expect(await peter.say(gone)).toEqual(gone);
  expect(await visit(link.fields!.path, "POST")).toBe(404);
  const nextLink = await peter.say({ doc: "members", kind: "a-link", fields: { name: "fresh" } });
  expect(nextLink.key).toBeGreaterThan(deletedId!);
});

test("a socket is held to what a page may send", async () => {
  const { db, at, peter, doc, milk } = await shopping();
  // not a message at all: said so, and the socket stays
  for (const frame of ["not json", "null", "7", "[]", new Uint8Array([1, 2, 3]).buffer]) {
    peter.raw(frame);
    expect(await peter.next()).toEqual([{ no: "that isn't a message" }]);
  }
  // a write names its doc and its kind, and its fields are named
  expect(await peter.say({ kind: "an-item", fields: { text: "x" } })).toEqual({
    no: "a write names its doc and its kind",
  });
  for (const fields of ["milk", ["milk"], 7])
    expect(await peter.say({ ...milk, fields })).toEqual({ doc, no: "fields are a set of named values" });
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
    expect(await peter.say(bad)).toEqual({ doc: "empty", no: badShape });
  expect(db.query(`select count(*) n from empty_ok`).get()).toEqual({ n: 0 });

  // a refusal the app has no words for is never said in the store's
  db.run(
    `create trigger boom instead of insert on doc_list when new.kind = 'a-boom' begin insert into nowhere values (1); end`,
  );
  const logged = spyOn(console, "error").mockImplementation(() => {});
  expect(await peter.say({ doc, kind: "a-boom", fields: {} })).toEqual({ doc, no: "that couldn't be written" });
  expect(logged.mock.calls[0]).toEqual(["a write the app has no words for:", "no such table: main.nowhere"]);
  logged.mockRestore();

  // a write is kept though nobody has open what it changed: nothing is said, and nothing is called a refusal
  peter.send({ close: doc });
  peter.send({ ...milk, fields: { done: 1 } });
  await peter.quiet();
  expect(db.query(`select done from item where id = ?`).get(milk.key!)).toEqual({ done: 1 });

  // only so many docs on one page
  for (let n = 3; n <= OPEN; n++) peter.send({ open: `nothing/${n}` });
  expect(await peter.say({ open: "one too many" })).toEqual({
    doc: "one too many",
    no: "too many docs are open on this page",
  });

  // a socket comes from this site's pages alone, and only as a socket
  const live = (headers: object) => fetch(`${at}/live`, { headers: { cookie: "link=foo", ...headers } });
  for (const origin of ["https://elsewhere.example", "null", "not an address"])
    expect((await live({ upgrade: "websocket", origin })).status).toBe(403);
  expect((await live({})).status).toBe(400);
});

test("a page still open is closed once its link opens nothing", async () => {
  const { db, visit, page, peter } = await shopping();
  const invite = (name: string) => peter.say({ doc: "members", kind: "a-member", fields: { name } });
  // a link replaced: the page it opened is closed before it can hear the new one, though it sends nothing
  const lukes = await invite("Luke");
  const luke = await page(lukes.fields!.path.slice(4));
  await peter.next(); // Luke is here
  await luke.says({ open: "members" }, 2);
  const replaced = await peter.say({ doc: "members", kind: "a-member", key: lukes.key, fields: { replace: 1 } });
  expect(await luke.closed).toBe(4401);
  expect(JSON.stringify(luke.heard)).not.toContain(replaced.fields!.path);
  expect(await visit(lukes.fields!.path)).toBe(401);

  // a link that goes by no write of anyone's: what its page sends next closes it, unwritten
  const mos = await invite("Mo");
  const mo = await page(mos.fields!.path.slice(4));
  db.run(`delete from catboat_link where member = ?`, [mos.key!]);
  mo.send({ doc: "members", kind: "a-member", fields: { name: "Mallory" } });
  expect(await mo.closed).toBe(4401);
  expect(db.query(`select name from member order by id`).all()).toEqual([
    { name: "Peter" },
    { name: "Sam" },
    { name: "Luke" },
    { name: "Mo" },
  ]);
});

test("a visit behind a proxy that ends TLS keeps its cookie to https", async () => {
  const { at } = start();
  const res = await fetch(`${at}/in/foo`, { redirect: "manual", headers: { "x-forwarded-proto": "https" } });
  expect(res.headers.get("set-cookie")).toMatch(/; Secure/);
});

test("with a key said, a link is kept sealed: the store holds none as it is, and without the key none is opened", async () => {
  const { db, page } = start("a key");
  const root = await page("foo");
  await root.say({ open: "members" });
  const sams = await root.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const link = sams.fields!.path.slice(4);
  // all that's in the store, as a copy of its file would have it, says neither link
  const copy = Buffer.from(db.serialize()).toString("latin1");
  expect([copy.includes(link), copy.includes("foo"), copy.includes("sealed.")]).toEqual([false, false, true]);
  const kept = db.query<{ token: string }, []>(`select token from catboat_link where member = 2`).get()!.token;
  expect(
    db
      .query(`select decrypt(?) link, encrypt(?) kept, encrypt(null) none, unseal(?) aliasLink, seal(?) aliasKept`)
      .get(kept, link, kept, link),
  ).toEqual({
    link,
    kept,
    none: null,
    aliasLink: link,
    aliasKept: kept,
  });
  // another key opens nothing, and nor is anything opened that was never sealed
  const other = seals(new Database(":memory:"), "another key");
  expect([other.unseal(kept), other.unseal("sealed.AAAA"), other.unseal(link), other.unseal(null)]).toEqual([
    null,
    null,
    null,
    null,
  ]);
  expect(other.seal(link)).not.toBe(kept);
  // sealed as it was when catboat was named lightsail: a store sealed then opens its links (0.2.0)
  const then = "sealed.bUrY2pbLk5qbhpU1stPWiZ7OXAU9wAGgSk6F2w";
  const fixed = seals(new Database(":memory:"), "a fixed key");
  expect([fixed.seal("a fixed link"), fixed.unseal(then)]).toEqual([then, "a fixed link"]);
  // however a link is made, it isn't kept as it is
  expect(() => db.run(`insert into catboat_link (token, member, label) values ('as it is', 1, 'plain')`)).toThrow(
    "a link is kept encrypted",
  );
  expect(() => db.run(`update catboat_link set token = 'as it is' where member = 2`)).toThrow(
    "a link is kept encrypted",
  );
});

test("a link made for an agent may have an end", async () => {
  const { agent, peter } = await shopping();
  const no = (words: string) => ({ doc: "members", no: words });
  const greets = async (path: string) => (await agent(path).rpc("initialize")).result?.serverInfo.name ?? null;
  // an end is a moment, said whole
  expect(await peter.say({ doc: "members", kind: "a-link", fields: { name: "claude", until: "tomorrow" } })).toEqual(
    no("until is a moment, as 2027-01-31T00:00:00Z"),
  );
  // made with its end already past, it opens nothing, and says it has ended
  const link = await peter.say({
    doc: "members",
    kind: "a-link",
    fields: { name: "claude", until: "2000-01-01T00:00:00Z" },
  });
  expect(link.fields).toMatchObject({ until: "2000-01-01T00:00:00Z", ended: 1 });
  expect(await greets(link.fields!.path)).toBeNull();
  // given a later end it opens again; an end that is no moment is refused
  const edit = (body: object) => peter.say({ doc: "members", kind: "a-link", key: link.key, fields: body });
  expect((await edit({ until: "2999-01-01T00:00:00Z" })).fields).toMatchObject({ ended: null });
  expect(await greets(link.fields!.path)).toBe("catboat");
  expect(await edit({ until: "2999-01-01" })).toEqual(no("until is a moment, as 2027-01-31T00:00:00Z"));
  // replaced in place, it keeps its key, and its end isn't told, for it is as it was; with none, it doesn't end
  const anew = await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { replace: 1 } });
  expect([anew.key, Object.keys(anew.fields!)]).toEqual([link.key, ["path"]]);
  expect(anew.fields!.path).not.toBe(link.fields!.path);
  expect((await peter.say({ doc: "members", kind: "a-link", key: anew.key, fields: { until: null } })).fields).toEqual({
    until: null,
  });
  expect(await greets(anew.fields!.path)).toBe("catboat");
  // and says which version it is, as package.json does
  expect((await agent(anew.fields!.path).rpc("initialize")).result.serverInfo).toEqual({
    name: "catboat",
    version: (await import("../../../../package.json")).version,
  });
});

test("an invitation may be an agent's: a member itself, who comes in by the door and is told no link", async () => {
  const { agent, visit, peter } = await shopping();
  const bot = await peter.say({ doc: "members", kind: "a-member", fields: { name: "Robin", agent: 1 } });
  const path: string = bot.fields!.path;
  expect(bot.fields).toMatchObject({ name: "Robin", agent: 1, by: "Peter" });
  expect(path).toMatch(/^\/mcp\/[0-9a-f]{32}$/);
  expect(await visit(path.replace("/mcp/", "/in/"))).toBe(401);
  const robin = agent(path);
  const seen = (await robin.call("read_doc", { doc: "members" })) as Said[];
  expect(seen.map((m) => [m.fields!.name, m.fields!.me, m.fields!.path])).toEqual([
    ["Peter", 0, null],
    ["Sam", 0, null],
    ["Robin", 1, null],
  ]);
  // it is a member: what it makes is its own; and it invites nobody, and gives no link
  const [made] = await robin.call("add_thing", { doc: "lists", kind: "a-list", fields: { name: "Robin's" } });
  expect(made.fields).toMatchObject({ by: "Robin", mine: 1 });
  const members = (kind: string) => robin.call("add_thing", { doc: "members", kind, fields: { name: "another" } });
  expect(await members("a-member")).toEqual({ no: "an agent doesn't invite" });
  expect(await members("a-link")).toEqual({ no: "links are a person's to give" });
});

test("another key than a store's links were sealed with is said at the start; a member with no link is given one", async () => {
  const file = `${require("node:os").tmpdir()}/catboat-key-${process.pid}.sqlite`;
  stops.push(() => require("node:fs").rmSync(file, { force: true }));
  const first = lists(file, 0, "foo", "one key");
  first.db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1)`);
  first.db.run(`insert into catboat_link (token, member) values (encrypt('sams'), 2)`);
  await first.server.stop(true);
  first.db.close();
  expect(() => lists(file, 0, "foo", "another key")).toThrow(
    "LINK_KEY isn't the secret 2 of this store's links were sealed with",
  );
  // the key lost, the links it sealed are taken out, and each member has a new one
  const store = new Database(file);
  store.run(`delete from catboat_link`);
  store.close();
  const { db, server } = lists(file, 0, "foo", "another key");
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });
  expect(db.query(`select member, decrypt(token) link from catboat_link order by member`).all()).toEqual([
    { member: 1, link: "foo" },
    { member: 2, link: expect.stringMatching(/^[0-9a-f]{32}$/) },
  ]);
});

test("a key said once a store has links seals them all, one past its end too, which opens given its days again", async () => {
  const file = `${require("node:os").tmpdir()}/catboat-ended-${process.pid}.sqlite`;
  stops.push(() => require("node:fs").rmSync(file, { force: true }));
  const plain = lists(file, 0, "foo");
  plain.db.run(
    `insert into catboat_link (token, member, label, until) values ('old-bot', 1, 'OldBot', '2000-01-01T00:00:00Z')`,
  );
  await plain.server.stop(true);
  plain.db.close();
  const { db, server } = lists(file, 0, "foo", "a key");
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });
  const kept = () =>
    db.query<{ token: string }, []>(`select token from catboat_link where label = 'OldBot'`).get()!.token;
  const opens = () => db.query(`select 1 from link where decrypt(token) = 'old-bot'`).get() != null;
  expect([kept().startsWith("sealed."), opens()]).toEqual([true, false]);
  db.run(`update catboat_link set until = null where label = 'OldBot'`);
  expect(opens()).toBe(true);
});

test("a store is brought forward a step at a time: each run once, kept with its record, or not at all", () => {
  const old = new Database(":memory:");
  old.run(`create table thing (id integer primary key, name)`);
  old.run(`insert into thing (name) values ('one')`);
  const step = migrations(old);
  let runs = 0;
  const steps = () => {
    step("a thing has a colour", `alter table thing add column colour default 'red'`);
    step("and is counted", () => void runs++);
  };
  steps();
  steps(); // asked again, as at every start: nothing is run twice
  expect([has(old, "thing", "colour"), has(old, "thing", "size"), has(old, "nothing"), runs]).toEqual([
    true,
    false,
    false,
    1,
  ]);
  expect(old.query(`select name from catboat_forward order by rowid`).all()).toEqual([
    { name: "a thing has a colour" },
    { name: "and is counted" },
  ]);
  // a step that fails leaves the store as it stood, and isn't recorded: it is tried again at the next start
  const fails = () =>
    step("a thing is renamed", () => {
      old.run(`update thing set name = 'two'`);
      old.run(`alter table missing add column x`);
    });
  expect(fails).toThrow("no such table");
  expect(old.query(`select name from thing`).get()).toEqual({ name: "one" });
  expect(old.query(`select count(*) n from catboat_forward`).get()).toEqual({ n: 2 });
  // while a step runs a row may point at one that isn't there yet; once it's done, none may
  old.run(`pragma foreign_keys = on`);
  old.run(`create table part (id integer primary key, thing integer references thing)`);
  old.run(`insert into part (thing) values (1)`);
  expect(() => step("things are made again", `delete from thing`)).toThrow(
    `"things are made again" leaves a row pointing at one that isn't there`,
  );
  step("things are made again", `delete from thing; insert into thing (id, name) values (1, 'one again')`);
  expect(old.query(`pragma foreign_keys`).get()).toEqual({ foreign_keys: 1 });
  expect(old.query(`select name from thing`).get()).toEqual({ name: "one again" });

  // a new store has every step too, in order, each once: one that asks the store's shape does nothing there
  const fresh = new Database(":memory:");
  const first = migrations(fresh);
  const second = migrations(fresh); // an app's own, and the members' after it: one record for both
  first("a thing has a colour", () => {
    if (has(fresh, "thing") && !has(fresh, "thing", "colour")) fresh.run(`alter table thing add column colour`);
  });
  second("links are kept sealed", () => void runs++);
  second("links are kept sealed", () => void runs++);
  expect([runs, fresh.query(`select name from catboat_forward order by rowid`).values()]).toEqual([
    2,
    [["a thing has a colour"], ["links are kept sealed"]],
  ]);
});

test("an app's SQL given as a function reads catboat's views in the store, a new one too", () => {
  const db = database(":memory:");
  const asked: number[] = [];
  app(
    db,
    (on) => {
      asked.push(on.query(`select * from asks`).all().length);
      return "";
    },
    { root: "foo", secret: "" },
  );
  expect(asked.length).toBeGreaterThan(0);
});

test("a secret is said once for a store: asked again it is the same, and said two ways it stops", async () => {
  const { plain } = await import("catboat/seal");
  const sql = "";
  // said to the members, the join has it without being told
  const sealed = new Database(":memory:");
  members(sealed, sql, { secret: "a key", root: "foo" });
  expect(catboat(sealed).who("foo")).toBe(1);
  expect(catboat(sealed, "a key").who("foo")).toBe(1);
  // half an app sealing and half not would open nothing and say nothing: it says so, either way round
  expect(() => catboat(sealed, "another")).toThrow("this one was told two things");
  expect(() => catboat(sealed, "")).toThrow("this one was told two things");
  const open = new Database(":memory:");
  members(open, sql, { root: "foo" });
  expect(catboat(open).who("foo")).toBe(1);
  expect(() => catboat(open, "a key")).toThrow("this one was told two things");
  // SQL as it reads with no key: `encrypt`/`decrypt` (and legacy `seal`/`unseal`) gone, whatever is inside left
  expect(plain("values (encrypt(lower(hex(randomblob(16)))), 1); select decrypt(l.token), reencrypt(x) from t")).toBe(
    "values ((lower(hex(randomblob(16)))), 1); select (l.token), reencrypt(x) from t",
  );
  expect(plain("values (ENCRYPT (x), DECRYPT(y), SEAL (z), UnSeal(w))")).toBe("values ((x), (y), (z), (w))");
  expect(plain("values (seal(lower(hex(randomblob(16)))), 1); select unseal(l.token), reseal(x) from t")).toBe(
    "values ((lower(hex(randomblob(16)))), 1); select (l.token), reseal(x) from t",
  );
  // words that only mention one, in a string or a comment, are kept; one left open ends, as SQLite will say
  const kept = `select 'use seal(x) here', "unseal(" -- seal(
  /* unseal( */ from t`;
  expect(plain(kept)).toBe(kept);
  expect(plain("select seal(token from t")).toBe("select (token from t");
});

test("an app's words for its door are its `instructions` document, as the asker reads it, then what is said to all", async () => {
  const { mcp } = await import("catboat/mcp");
  // instructions are written for their reader: here, by their name; a member named Nobody is told nothing of their own
  const sql = `drop view if exists doc_instructions; create view doc_instructions (who, doc, kind, key, fields) as
    select a.who, 'instructions', 'a-word', 1, json_object('text', 'You work for ' || m.name || '.')
    from asks a join member m on m.id = a.member where m.name <> 'Nobody' union all
    select a.who, 'instructions', 'a-word', 2, json_object('text', 'They may do anything.')
    from asks a join member m on m.id = a.member where m.name <> 'Nobody';`;
  const db = new Database(":memory:");
  members(db, sql, { root: "foo" });
  const s = catboat(db);
  // Root makes a link for an agent, as the members' panel does: the agent reads as Root
  s.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  const path = s.open(1, "members").find((t) => t.kind === "a-link")!.fields!.path as string;
  s.close(1, ["members"]);
  const skill = async (said: string) => {
    const server = Bun.serve({ port: 0, routes: { "/mcp/:token": mcp(s, said) } });
    try {
      const res = await fetch(`${server.url.origin}${path}`, {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "read_instructions", arguments: {} },
        }),
      });
      return (await res.json()).result.content[0].text as string;
    } finally {
      await server.stop(true);
    }
  };
  expect(await skill("Lists, shared.")).toEndWith(
    "## This app\n\nYou work for Root.\n\nThey may do anything.\n\nLists, shared.\n",
  );
  // nothing written for them: what is said to all; and nothing at all, the door's own words alone
  db.run(`update member set name = 'Nobody' where id = 1`);
  expect(await skill("Lists, shared.")).toEndWith("## This app\n\nLists, shared.\n");
  expect(await skill("")).not.toContain("## This app");
  // read, it is closed again: nobody is left hearing it
  expect(s.list(1)).toContain("members");
});

test("review 042: read_instructions lists server references by heading and returns each whole by name", async () => {
  const { mcp } = await import("catboat/mcp");
  const sql = `drop view if exists doc_instructions; create view doc_instructions (who, doc, kind, key, fields) as
    select a.who, 'instructions', 'a-word', 'notes', json_object('text', 'Notes, kept by each.') from asks a;`;
  const db = new Database(":memory:");
  members(db, sql, { root: "foo" });
  const s = catboat(db);
  s.write(1, { doc: "members", kind: "a-link", fields: { name: "agent" } });
  const path = s.read(1, "members").find((t) => t.kind === "a-link")!.fields!.path as string;
  const reference = "# One reference\n\nIts words, whole.";
  const server = Bun.serve({
    port: 0,
    routes: {
      "/mcp/:token": mcp(s, { instructions: "To everyone.", named: { one: reference } }),
      "/plain/:token": mcp(s, "Plain words."),
    },
  });
  const rpc = async (url: string, method: string, params: object) =>
    await (
      await fetch(`${server.url.origin}${url}`, {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      })
    ).json();
  const read = async (url: string, args?: object) => {
    const { result } = await rpc(url, "tools/call", { name: "read_instructions", arguments: args });
    return result.isError ? { no: result.content[0].text as string } : (result.content[0].text as string);
  };
  const plain = path.replace("/mcp/", "/plain/");
  try {
    // name is optional on read_instructions alone
    const tools = (await rpc(path, "tools/list", {})).result.tools;
    expect(tools[0].inputSchema).toEqual({
      type: "object",
      properties: {
        name: { type: "string", description: "a name its first answer lists; leave it out for the first answer" },
      },
      required: [],
    });
    expect(await read(path)).toEndWith(
      '## This app\n\nNotes, kept by each.\n\nTo everyone.\n\nEach of these is read by its name (`read_instructions` with `{"name": "…"}`):\n\n- `one`: One reference\n',
    );
    expect(await read(path)).not.toContain("Its words, whole.");
    expect(await read(path, { name: "one" })).toBe(reference);
    expect(await read(path, { name: "missing" })).toEqual({
      no: "no instructions called missing: read_instructions names one; without a name it says how this app works",
    });
    expect(await read(path, { name: "constructor" })).toEqual({
      no: "no instructions called constructor: read_instructions names one; without a name it says how this app works",
    });
    expect(await read(plain, { name: "one" })).toEqual({
      no: "no instructions called one: read_instructions names none; without a name it says how this app works",
    });
    // null or empty name counts as omitted (some tool-callers emit null for optional args)
    for (const name of [null, ""]) expect(await read(path, { name })).toBe(await read(path));
    // non-string values are still refused
    for (const name of [3, ["one"]])
      expect(await read(path, { name })).toEqual({
        no: "read_instructions takes a name as its list says it, in words",
      });
  } finally {
    await server.stop(true);
  }
  // a reference is listed by its heading
  expect(() => mcp(s, { instructions: "", named: { x: "No heading." } })).toThrow(
    "a reference is listed by its # heading, and x has none",
  );
});

test("todo 305: add_thing on code redirects to assemblies only when assemblies is open to writes", async () => {
  const { mcp } = await import("catboat/mcp");
  const db = new Database(":memory:");
  members(db, "", { root: "foo" });
  db.run(
    `create view doc_code (who, doc, kind, key, fields) as select who, 'code', 'a-plan', 'plan', '{}' from asks;
     create view doc_assemblies (who, doc, kind, key, fields) as select a.who, 'assemblies', 'an-assembly', 1, '{}' from asks a where 0`,
  );
  const s = catboat(db);
  s.write(1, { doc: "members", kind: "a-link", fields: { name: "agent" } });
  const annPath = s.read(1, "members").find((t) => t.kind === "a-link")!.fields!.path as string;
  const server = Bun.serve({ port: 0, routes: { "/mcp/:token": mcp(s) } });
  const addCode = async (url: string) => {
    const body = await (
      await fetch(`${server.url.origin}${url}`, {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "add_thing", arguments: { doc: "code", kind: "a-migration", fields: { code: "" } } },
        }),
      })
    ).json();
    return { isError: body.result.isError, text: body.result.content[0].text as string };
  };
  try {
    // agent in asks sees the redirect even when assemblies has no pending drafts (s.list(me) omits empty docs)
    expect(await addCode(annPath)).toEqual({
      isError: true,
      text: "nothing was added: code is read, not written; a change to the app is an an-assembly added to assemblies",
    });
    // without doc_assemblies, standard refusal applies
    db.run(`drop view doc_assemblies`);
    expect(await addCode(annPath)).toEqual({
      isError: true,
      text: "nothing was added: code takes no such a-migration from you",
    });
  } finally {
    await server.stop(true);
  }
});

test("with no key said a store is plain SQLite: read by anything that reads SQLite; sealed, it needs catboat", async () => {
  const dir = require("node:os").tmpdir();
  const read = async (key: string) => {
    const file = `${dir}/catboat-plain-${process.pid}-${key || "none"}.sqlite`;
    const { db, server } = lists(file, 0, "foo", key);
    db.run(`insert into doc_members (who, doc, kind, fields) values (1, 'members', 'a-member', '{"name":"Sam"}')`);
    await server.stop(true);
    db.close();
    // another connection, as `sqlite3` or a backup tool would be: it knows nothing of catboat
    const other = new Database(file);
    try {
      return other.query(`select count(*) n from docs where who = 1 and doc = 'members'`).get();
    } finally {
      other.close();
      require("node:fs").rmSync(file, { force: true });
    }
  };
  expect(await read("")).toEqual({ n: 2 });
  await expect(read("a key")).rejects.toThrow("no such function: decrypt");
});

test("the example doesn't start without its first link", () => {
  expect(() => lists(":memory:", 0, "")).toThrow("ROOT_TOKEN isn't set");
});

test("with no key said a link is kept as it is; a key said later seals each where it stands; and then it is needed", async () => {
  const file = `${require("node:os").tmpdir()}/catboat-nokey-${process.pid}.sqlite`;
  const door = async (port: number, link: string) =>
    (await fetch(`http://localhost:${port}/mcp/${link}`, { method: "POST", body: "{}" })).status;
  // no key: among people who trust each other, a link is kept as it is, and SQL's `encrypt` says what it's given
  const plain = lists(file, 0, "foo");
  plain.db.run(`insert into doc_members (who, doc, kind, fields) values (1, 'members', 'a-link', '{"name":"claude"}')`);
  const { token } = plain.db
    .query<{ token: string }, []>(`select token from catboat_link where label = 'claude'`)
    .get()!;
  expect(token).toMatch(/^[0-9a-f]{32}$/);
  expect(
    plain.db.query(`select encrypt('x') e, decrypt('x') d, seal('x') s, unseal('x') u, encrypt(null) n`).get(),
  ).toEqual({ e: "x", d: "x", s: "x", u: "x", n: null });
  expect(plain.db.query(`select token from catboat_link where member = 1 and label is null`).get()).toEqual({
    token: "foo",
  });
  expect(await door(plain.server.port!, token)).toBe(202);
  await plain.server.stop(true);
  plain.db.close();
  // a key said for the first time: each link is sealed where it stands, and opens what it did
  const kept = lists(file, 0, "foo", "a key");
  expect(kept.db.query(`select count(*) n from catboat_link where token not like 'sealed.%'`).get()).toEqual({ n: 0 });
  expect(await door(kept.server.port!, token)).toBe(202);
  expect(() => kept.db.run(`insert into catboat_link (token, member, label) values ('as it is', 1, 'plain')`)).toThrow(
    "a link is kept encrypted",
  );
  await kept.server.stop(true);
  kept.db.close();
  // and from then on it is needed: without it, nothing would open, so it doesn't start
  expect(() => lists(file, 0, "foo")).toThrow("This store's links are sealed: say LINK_KEY");
  require("node:fs").rmSync(file, { force: true });
});

test("the page arrives with its documents filled, for its viewer alone, and rev skips resending", async () => {
  const { db, at, page, peter, made } = await shopping();
  const samToken = db
    .query<{ token: string }, []>(`select decrypt(token) token from catboat_link where member = 2 and label is null`)
    .get()!.token;
  const tricky = `Say "hi" & <b>bold</b> &amp;`;
  const second = await peter.say({ doc: "lists", kind: "a-list", fields: { name: tricky } });
  await peter.say({ doc: "members", kind: "a-link", fields: { name: "claude" } });

  const get = async (link?: string) => {
    const res = await fetch(`${at}/`, link ? { headers: { cookie: `link=${link}` } } : undefined);
    return { res, html: await res.text() };
  };
  const revs = (html: string) => {
    const out: Record<string, string | null> = {};
    new HTMLRewriter()
      .on("catboat-doc", {
        element(el) {
          out[el.getAttribute("id")!] = el.getAttribute("rev");
        },
      })
      .transform(html);
    return out;
  };

  // no link or a link that opens nothing gets the bare shell
  for (const link of [undefined, "nobody"]) {
    const { html } = await get(link);
    expect(revs(html)).toEqual({ lists: null, members: null, list: null, undo: null });
    expect(html).not.toContain("<a-list");
    expect(html).not.toContain("<a-member");
  }

  // Peter's HTML holds his lists, members, agent link, and revs; the hash-named open list is left empty
  const p = await get("foo");
  expect(p.res.headers.get("cache-control")).toBe("no-store");
  const pRevs = revs(p.html);
  expect([typeof pRevs.lists, typeof pRevs.members, pRevs.list]).toEqual(["string", "string", null]);
  expect(p.html).toContain(`key="${made.key}"`);
  expect(p.html).toContain(`name="Shopping"`);
  expect(p.html).toContain(`name="Say &quot;hi&quot; &amp; &lt;b&gt;bold&lt;/b&gt; &amp;amp;"`);
  expect(p.html).toContain(`name="claude"`);

  // Sam's HTML holds none of Peter's lists, none of Peter's links
  const s = await get(samToken);
  expect(revs(s.html).lists).toEqual(expect.any(String));
  expect(s.html).not.toContain("Shopping");
  expect(s.html).not.toContain("/in/foo");
  expect(s.html).not.toContain("claude");
  expect(s.html).toContain(`name="Sam"`);

  // matching rev: registers open and sends nothing, yet hears what changes after; filled, then opened by its
  // socket, the doc was asked once
  const asks = spyOn(db, "query");
  const filled = await get("foo");
  const fresh = await page("foo");
  fresh.send({ open: "lists", rev: revs(filled.html).lists });
  await fresh.quiet();
  expect(asks.mock.calls.filter(([q]) => q.startsWith("/* doc_lists */")).length).toBe(1);
  asks.mockRestore();
  const third = await peter.say({ doc: "lists", kind: "a-list", fields: { name: "Later" } });
  expect(await fresh.next()).toEqual([third]);

  // a change ends with the doc's rev as it is now
  const now = fresh.revs.get("lists")!;
  expect(now).not.toBe(pRevs.lists);
  // stale rev: the doc's top, whole, in one, with its rev, for the page to put right where it stands
  const stale = await page("foo");
  expect(await stale.says({ open: "lists", rev: "~stale" }, 3)).toEqual([made, second, third]);
  expect(stale.revs.get("lists")).toBe(now);
  // asked with the rev a change ended with, as a page whose socket came back is, it is told nothing
  const back = await page("foo");
  back.send({ open: "lists", rev: now });
  await back.quiet();

  // in production (`fresh = false`) the shell is fetched once and kept
  let shells = 0;
  const prod = catboat(db);
  const srv = Bun.serve({
    port: 0,
    routes: {
      ...prod.page("/", () => {
        shells++;
        return new Response(`<catboat-doc doc="lists"></catboat-doc>`, {
          headers: { "content-type": "text/html" },
        });
      }),
    },
    websocket: prod.websocket,
  });
  stops.push(() => srv.stop(true));
  expect(await (await fetch(srv.url, { headers: { cookie: "link=foo" } })).text()).toContain("Shopping");
  expect(await (await fetch(srv.url, { headers: { cookie: "link=foo" } })).text()).toContain("Shopping");
  expect(shells).toBe(1);
});

test("a page asks in a dialog of its own, never the browser's", async () => {
  // confirm, alert and prompt aren't shown everywhere (a WebView, a browser pane): there they answer nothing,
  // unseen. Every page test is held to it: a page that asks by one is refused as it's left (tests/dom.ts).
  enter("http://localhost/");
  expect([confirm("Drop it?"), alert("Dropped"), prompt("Its name?")]).toEqual([undefined, undefined, undefined]);
  await expect(leave()).rejects.toThrow("the page asked by confirm, alert, prompt: it asks in a <dialog> of its own");
  enter("http://localhost/");
  await leave();
});

test("what a query inside a query makes is said to be JSON where another's JSON holds it", async () => {
  // SQLite needn't carry what a value is out of a subquery: 3.54.0 (macOS's) does and 3.54.1 (Linux's) doesn't, so a
  // list said without json(…) is a list on one and its text on the other
  const bare: string[] = [];
  for (const dir of ["src", "examples"])
    for (const file of new Bun.Glob("**/*.sql").scanSync({
      cwd: new URL(`../../../../${dir}`, import.meta.url).pathname,
    }))
      for (const [said] of (await Bun.file(new URL(`../../../../${dir}/${file}`, import.meta.url)).text()).matchAll(
        /'\w+',\s*\(select json_\w+/g,
      ))
        bare.push(`${dir}/${file}: ${said}`);
  expect(bare).toEqual([]);
});

test("an element that gives itself children or attributes as it is made is refused in a page test, as by a browser", async () => {
  // a browser reports it, and the page has one that does nothing; every page test is held to
  // it (tests/dom.ts)
  enter("http://localhost/");
  customElements.define(
    "full-made",
    class extends HTMLElement {
      constructor() {
        super();
        this.append("words");
      }
    },
  );
  customElements.define(
    "shadow-made",
    class extends HTMLElement {
      constructor() {
        super();
        this.attachShadow({ mode: "open" }).append("words");
      }
    },
  );
  expect(() => document.createElement("full-made")).toThrow("<full-made> has children or attributes as it is made");
  // its own shadow is its to fill
  expect(document.createElement("shadow-made").shadowRoot!.textContent).toBe("words");
  await leave();
});

test("catboat runs on Bun alone: no runtime dependency, and only Bun's types and happy-dom to develop it", async () => {
  const pkg = await Bun.file(new URL("../../../../package.json", import.meta.url)).json();
  expect(pkg.dependencies).toBeUndefined();
  expect(Object.keys(pkg.devDependencies).sort()).toEqual(["@happy-dom/global-registrator", "@types/bun"]);
});

test("every `bun run` a README tells a visitor to try is a script", async () => {
  const pkg = await Bun.file(new URL("../../../../package.json", import.meta.url)).json();
  for (const page of ["README.md", "examples/README.md", "examples/lists/README.md"]) {
    const text = await Bun.file(new URL(`../../../../${page}`, import.meta.url)).text();
    const named = [...text.matchAll(/bun run ([\w:-]+)/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((n) => !(n in pkg.scripts))).toEqual([]);
  }
});

test("a write goes through its own document's view: a pantry's item, ticked, is not a list's", () => {
  const db = new Database(":memory:");
  const { fileTables } = require("catboat/files");
  const sql = require("node:fs").readFileSync(
    new URL("../../../../examples/lists/lists.migration.sql", import.meta.url),
    "utf8",
  );
  // a second doc whose things are of the same kind as a list's, with a rule of its own
  const pantry = `drop view if exists doc_pantry;
    create view doc_pantry (who, doc, kind, key, fields) as
      select a.who, 'pantry', 'an-item', j.id, json_object('text', j.text, 'done', j.done) from asks a, jar j;
    create trigger tick_jar instead of update on doc_pantry when new.kind = 'an-item' begin
      update jar set done = new.fields ->> 'done' where id = old.key;
    end;`;
  fileTables(db);
  db.run(`create table if not exists jar (id integer primary key, text, done default 0);`);
  members(db, `${sql}\n${pantry}`, { root: "foo" });
  const s = catboat(db);
  s.write(1, { doc: "lists", kind: "a-list", fields: { name: "Shop" } });
  s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "milk" } });
  db.run(`insert into jar (text) values ('rice')`);
  s.write(1, { doc: "pantry", kind: "an-item", key: 1, fields: { done: 1 } });
  expect(db.query(`select text, done from item`).all()).toEqual([{ text: "milk", done: 0 }]);
  expect(db.query(`select text, done from jar`).all()).toEqual([{ text: "rice", done: 1 }]);
});

test("three lists open are asked of their own view together, and a name no view says is asked of none", async () => {
  const { peter, doc, milk } = await shopping();
  for (const name of ["Garden", "Cellar"]) {
    const { key: id } = await peter.say({ doc: "lists", kind: "a-list", fields: { name } });
    await peter.say({ open: `list/${id}` });
  }
  for (const nowhere of ["nowhere/1", "nowhere/2", "nowhere/3"]) peter.send({ open: nowhere });
  const done = { ...milk, fields: { done: 1 }, some: 1 };
  expect(await peter.say({ doc, kind: "an-item", key: milk.key, fields: { done: 1 } })).toEqual(done);
  await peter.quiet();
});

test("catboat_* namespace, app table/trigger freedom, link (token, who, agent) and guest-table encryption", async () => {
  const { mcp } = await import("catboat/mcp");

  // an app's own 1-column `present (who)` table keeps its rows untouched
  const oneCol = new Database(":memory:");
  oneCol.run(`create table present (who); insert into present values (1), (2);`);
  members(oneCol, "", { root: "foo" });
  catboat(oneCol);
  expect(oneCol.query(`select who from present order by who`).all()).toEqual([{ who: 1 }, { who: 2 }]);
  oneCol.close();

  // an ambiguous `present (who not null primary key) without rowid` without old member tables is refused in words
  const ambig = new Database(":memory:");
  ambig.run(`create table present (who not null primary key) without rowid; insert into present values (1), (2);`);
  expect(() => members(ambig, "", { root: "foo" })).toThrow(
    `"present" has the same shape as catboat's old presence table: rename or drop it before starting`,
  );
  expect(ambig.query(`select who from present order by who`).all()).toEqual([{ who: 1 }, { who: 2 }]);
  ambig.close();

  // an app's own `present` table (with rows) and `invite` trigger coexist cleanly with catboat
  const db = new Database(":memory:");
  db.run(`create table present (id integer primary key, gift text);
    insert into present values (1, 'scarf');
    create table guest (id integer primary key, token unique not null);`);
  members(
    db,
    `create view doc_present (who, doc, kind, key, fields) as
       select m.id, 'present', 'a-present', p.id, json_object('gift', p.gift) from member m, present p;
     create trigger invite instead of insert on doc_present begin
       insert into present (gift) values (new.fields ->> 'gift');
     end;
     -- no drop view link needed: default link is created last if absent;
     -- reading catboat_session inside link must never attach link-encryption triggers to catboat_session
     create view link (token, who, agent) as
       select token, who, agent from member_links where not exists (select 1 from catboat_session where token = 'never')
       union all
       select token, 'guest/' || id, 0 from guest;`,
    { root: "foo", secret: "a key" },
  );
  // app's `present` rows are untouched
  expect(db.query(`select * from present`).all()).toEqual([{ id: 1, gift: "scarf" }]);
  // encrypted store refuses plaintext tokens on BOTH `catboat_link` and the app's guest table,
  // while `catboat_session` (which holds hashes, not encrypted links) stays unaffected
  expect(
    db
      .query(
        `select name from temp.sqlite_master where type = 'trigger' and name glob 'catboat_encrypted_catboat_session*'`,
      )
      .all(),
  ).toEqual([]);
  expect(() => db.run(`insert into guest (token) values ('plain-guest')`)).toThrow("a link is kept encrypted");
  db.run(`insert into guest (token) values (encrypt('guest-tok'))`);
  expect(() => db.run(`update guest set token = 'plain-guest' where id = 1`)).toThrow("a link is kept encrypted");
  expect(() => db.run(`insert into catboat_session (token, member, made) values ('a-hash', 1, 0)`)).not.toThrow();

  // a token that `link` reads and doesn't give opens nothing, and is kept as it is
  const phones = new Database(":memory:");
  phones.run(`create table phone (token text unique, member integer)`);
  members(
    phones,
    `create view link (token, who, agent) as select token, who, agent from member_links
       where not exists (select 1 from phone where token = 'none')`,
    { root: "foo", secret: "a key" },
  );
  phones.run(`insert into phone values ('a-push-token', 1)`);
  expect(phones.query(`select token from phone`).get()).toEqual({ token: "a-push-token" });

  // but one that a change to its row has `link` give is kept encrypted, or that change is refused
  const guests = new Database(":memory:");
  guests.run(`create table guest (id integer primary key, token unique, active)`);
  members(
    guests,
    `create view link (token, who, agent) as select token, who, agent from member_links
       union all select token, 'guest/' || id, 0 from guest where active`,
    { root: "foo", secret: "a key" },
  );
  guests.run(`insert into guest values (1, 'as it is', 0), (2, encrypt('hidden'), 0)`);
  expect(() => guests.run(`update guest set active = 1 where id = 1`)).toThrow("a link is kept encrypted");
  guests.run(`update guest set active = 1 where id = 2`);

  // guest link (agent = 0) opens a page, never /mcp/:link
  const s = catboat(db, "a key");
  expect([s.who("guest-tok"), s.who("guest-tok", true)]).toEqual(["guest/1", null]);
  const server = Bun.serve({ port: 0, routes: { ...s.routes, "/mcp/:token": mcp(s) }, websocket: s.websocket });
  stops.push(() => (server.stop(true), db.close()));
  expect((await fetch(`${server.url}mcp/guest-tok`, { method: "POST", body: "{}" })).status).toBe(404);

  // an app may say `link` itself: without what opens a page nobody would get in, so it stops
  const shut = new Database(":memory:");
  expect(() =>
    members(shut, `create view link (token, who) as select token, who from member_links;`, { root: "foo" }),
  ).toThrow(`"link" does not have the columns catboat expects (token, who, agent)`);
  shut.close();

  // bare catboat() without a provider checks `link (token, who, agent)` in words
  const bare = new Database(":memory:");
  bare.run(`create view link (token, who, label) as select 't', 1, null`);
  expect(() => catboat(bare)).toThrow(`"link" does not have the columns catboat expects (token, who, agent)`);
  bare.close();
});

test("SQL statements() parses views, triggers, unclosed comments/quotes, and viewsLeft tracks drops/renames", async () => {
  const { statements, unmade } = await import("../../../../src/store/sqlite/sql.ts");

  const valid = `
    -- comment only statement;
    drop view if exists doc_demo;
    drop trigger if exists demo_tr;
    create view doc_demo (who, doc, kind, key, fields) as select 1, 'demo', 'a-demo', 1, '{}';
    create trigger demo_tr instead of insert on doc_demo when new.fields ->> 'x' <> 'begin' begin
      select raise(abort, 'no') where new.fields ->> 'x' = 'end';
      insert into demo (v) values (case when new.fields ->> 'x' = 'a' then 1 else 2 end);
      update demo set v = 3 where v = 1;
      delete from demo where v = 2;
      -- trailing comment before closing end
    end;
    create trigger demo_final after insert on demo begin select 1; end
  `;
  expect(statements(valid).every(({ head }) => unmade(head) === undefined)).toBe(true);
  expect(statements("")).toEqual([]);
  // a temp trigger's body is its own, as any trigger's
  for (const temp of ["", "temp ", "temporary "])
    expect(
      statements(`create ${temp}trigger tr after insert on t begin select 1; select 2; end; select 3`).length,
    ).toBe(2);
  expect(statements("  ; -- just comments\n /* block */ ; ")).toEqual([]);

  // unmade() identifies non-view/non-trigger statements (still used by 0.3.x upgrade carry)
  for (const [sql, bad] of [
    ["create table t (id integer primary key);", "create table"],
    ["create temp table t (id);", "create temp table"],
    ["create temporary table t (id);", "create temporary table"],
    ["create temp view v as select 1;", "create temp view"],
    ["create temporary view v as select 1;", "create temporary view"],
    ["create temp trigger tr after insert on t begin select 1; end;", "create temp trigger"],
    ["create temporary trigger tr after insert on t begin select 1; end;", "create temporary trigger"],
    ["create virtual table t using fts5(x);", "create virtual table"],
    ["create index idx on t (id);", "create index"],
    ["create unique index idx on t (id);", "create unique index"],
    ["alter table t add column b;", "alter table"],
    ["drop table t;", "drop table"],
    ["drop index idx;", "drop index"],
    ["insert into t values (1);", "insert"],
    ["update t set x = 1;", "update"],
    ["delete from t;", "delete"],
    ["replace into t values (1);", "replace"],
    ["with cte as (select 1) select * from cte;", "with"],
    ["select 1;", "select"],
    ["pragma foreign_keys = off;", "pragma"],
    ["explain select 1;", "explain"],
    ["analyze;", "analyze"],
    ["reindex;", "reindex"],
    ["'select' 1;", "that statement"],
    ['"select" 1;', '"select"'],
    ['create "foo" view v as select 1;', 'create "foo"'],
    ["create view temp.test_v as select 1;", "create view temp.…"],
    ['create view if not exists "temp".test_v as select 1;', "create view temp.…"],
    ["create trigger [temp].tr after insert on t begin select 1; end;", "create trigger temp.…"],
    ["create view aux.test_v as select 1;", "create view aux.…"],
    ["drop view if exists temp.test_v;", "drop view temp.…"],
    ["drop trigger `temp`.tr;", "drop trigger temp.…"],
    ["create trigger ok after insert on t begin insert into t values (1); end; insert into t values (2);", "insert"],
    ["create trigger broken; create table evil (x);", "create table"],
  ] as const) {
    const found = statements(sql)
      .map(({ head }) => unmade(head))
      .find((w) => w !== undefined);
    expect(found, sql).toBe(bad);
  }
  expect(
    statements('create view main.ok as select 1; create view if not exists "main".ok2 as select 2;').every(
      ({ head }) => unmade(head) === undefined,
    ),
  ).toBe(true);
  // unclosed quotes, bracketed identifiers, and block comments are refused
  expect(() => statements("create view v as select 1; /* unclosed")).toThrow("a comment `/*` is never closed by `*/`");
  expect(() => statements("create view v as select 'abc")).toThrow("a quoted token `'` is never closed");
  expect(() => statements('create view "unclosed as select 1')).toThrow('a quoted token `"` is never closed');
  expect(() => statements("create view `unclosed as select 1")).toThrow("a quoted token ``` is never closed");
  expect(() => statements("create view [unclosed as select 1")).toThrow("an identifier `[` is never closed by `]`");

  // viewsLeft follows multi-view drops, renames, dollar-quoted strings, and dialect identifier casing
  const { past, tokens, viewsLeft } = await import("../../../../src/store/sqlite/sql.ts");
  const dollarSkip = (sql: string, i: number) => {
    if (sql[i] === "$") {
      const m = /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(i));
      if (m) {
        const end = sql.indexOf(m[0], i + m[0].length);
        return end < 0 ? sql.length : end + m[0].length;
      }
    }
    return past(sql, i);
  };
  const pgLike = { skip: dollarSkip, bodies: false, remade: ["view", "function", "trigger"], foldQuoted: false };
  expect([
    ...viewsLeft(
      [
        `create view a as select 1; create view "Keep" as select 1; create view c as select 1;
         drop view if exists public.a, c cascade; alter view "Keep" rename to "Kept";`,
      ],
      pgLike,
    ),
  ]).toEqual(["Kept"]);
  expect([...viewsLeft([`create view a as select 1; create view b as select 2; drop view a, b restrict;`])]).toEqual(
    [],
  );
  expect(
    [...tokens(`select $$a''b$$, $tag$don't''stop$tag$`, dollarSkip)]
      .filter((t) => t.kind === "string")
      .map((t) => t.value),
  ).toEqual(["a''b", "don't''stop"]);
});

test("an app is its migrations: each is run once, what it made stays, and a change is another", async () => {
  const { app, database } = await import("catboat/app");
  const file = `${mkdtempSync(`${tmpdir()}/catboat-`)}/notes.sqlite`;
  const notes = `create table note (id integer primary key, text);
    create view doc_notes (who, doc, kind, key, fields) as
      select m.id, 'notes', 'a-note', n.id, json_object('text', n.text) from member m, note n;
    create trigger add_note instead of insert on doc_notes begin insert into note (text) values (new.fields ->> 'text'); end;
    create trigger member_leaves before delete on member begin delete from note; end;`;
  const due = `alter table note add column due;
    drop view doc_notes;
    create view "doc_notes" (who, doc, kind, key, fields) as
      select m.id, 'notes', 'a-note', n.id, json_object('text', n.text, 'due', n.due) from member m, note n;
    create trigger add_note instead of insert on doc_notes
      begin insert into note (text, due) values (new.fields ->> 'text', new.fields ->> 'due'); end;`;
  const start = (sql: string | Record<string, string>, options = {}) => {
    const db = database(file);
    return { db, s: app(db, sql, { root: "foo", secret: "", ...options }).s };
  };
  const made = (db: Database) =>
    db.query(`select name from sqlite_master where type in ('view', 'trigger') order by name`).values().flat();

  const one = start({ notes }, { undo: true, trail: true });
  one.s.write(1, { doc: "notes", kind: "a-note", fields: { text: "milk" } });
  expect(made(one.db)).toContain("doc_undo");
  one.db.close();
  // started again without undo or the trail: theirs are gone, the app's are as its migration made them
  const two = start({ notes });
  expect(two.s.read(1, "notes")).toEqual([{ kind: "a-note", key: 1, fields: { text: "milk" } }]);
  expect(made(two.db)).toEqual(expect.arrayContaining(["add_note", "doc_notes", "member_leaves"]));
  expect(made(two.db)).not.toContain("doc_undo");
  expect(made(two.db)).not.toContain("trail");
  two.db.close();
  // a change is another migration, and what was kept is there
  const three = start({ notes, "a note has a day": due });
  three.s.write(1, { doc: "notes", kind: "a-note", fields: { text: "bread", due: "2026-12-24" } });
  expect(three.s.read(1, "notes").map((n) => n.fields)).toEqual([
    { text: "milk", due: null },
    { text: "bread", due: "2026-12-24" },
  ]);
  three.db.close();
  // one that fails changes nothing, and is tried again at the next start
  expect(() => start({ notes, "a note has a day": due, wrong: "create table extra (id); create nonsense" })).toThrow();
  const four = start({ notes, "a note has a day": due, wrong: "create table extra (id)" });
  expect(four.s.read(1, "notes")).toHaveLength(2);
  four.db.close();
});

test("an app put back to the version before a migration, and forward again, finds what the migration made", () => {
  const file = `${mkdtempSync(`${tmpdir()}/catboat-`)}/back.sqlite`;
  const view = (fields: string) => `create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes', 'a-note', n.id, json_object(${fields}) from asks a, note n;`;
  const first = `create table if not exists note (id integer primary key, text); ${view("'text', n.text")}`;
  const due = `alter table note add column due; drop view doc_notes; ${view("'text', n.text, 'due', n.due")}
    create table pen (id integer primary key, ink);
    create view doc_pens (who, doc, kind, key, fields) as
      select a.who, 'pens', 'a-pen', p.id, json_object('ink', p.ink) from asks a, pen p;
    create trigger add_pen instead of insert on doc_pens begin insert into pen (ink) values (new.fields ->> 'ink'); end;
    -- a doc that catboat makes where the app doesn't, and a rule of the app's on it
    create view doc_members (who, doc, kind, key, fields) as select * from members;
    create trigger no_guests instead of insert on doc_members when new.fields ->> 'name' = 'guest'
      begin select raise(abort, 'no guests'); end;`;
  const start = (sql: string | Record<string, string>, look: (s: Catboat, db: Database) => void) => {
    const db = database(file);
    look(app(db, sql, { root: "foo", secret: "" }).s, db);
    db.close();
  };
  const newest = (inks: string[]) => (s: Catboat) => {
    expect(s.read(1, "notes").map((n) => n.fields)).toEqual([{ text: "milk", due: null }]);
    s.write(1, { doc: "pens", kind: "a-pen", fields: { ink: "blue" } });
    expect(s.read(1, "pens").map((n) => (n.fields as { ink: string }).ink)).toEqual(inks);
    expect(() => s.write(1, { doc: "members", kind: "a-member", fields: { name: "guest" } })).toThrow("no guests");
  };
  start({ first }, (_s, db) => db.run(`insert into note (text) values ('milk')`));
  start({ first, due }, newest(["blue"]));
  start({ first }, (s) => expect(s.read(1, "notes")).toHaveLength(1));
  start({ first, due }, newest(["blue", "blue"]));
});

test("a start drops what the last one made, and never touches what a migration did", () => {
  const db = new Database(":memory:");
  const notes = `create table note (id integer primary key, text); create view shouted as select upper(text) text from note;
    create trigger kept after insert on note begin select 1; end;`;
  const start = (sql: string | Record<string, string>) => app(db, sql, { root: "foo", secret: "", trail: true });
  start({ notes });
  // SQLite keeps a view's place in its schema for as long as it stands
  const place = () =>
    db.query(`select rowid, name from sqlite_master where name in ('shouted', 'kept') order by name`).values();
  const was = place();
  start({ notes });
  expect(place()).toEqual(was);
  // SQL run at every start may read what a migration made, and may not take it away or say it another way
  const say = "drop view shouted; create view shouted as select lower(text) text from note";
  const every = (sql: string) => members(db, sql, { root: "foo", secret: "", migrations: { notes } });
  every("create view loud as select text || '!' text from shouted");
  expect(() => every(say)).toThrow("shouted was made by a migration, so it is changed by another (*.sql)");
  expect(() => every("drop trigger kept")).toThrow("kept was made by a migration");
  expect(place()).toEqual(was);
  db.close();
});

test("a start that fails, whatever it is that fails, leaves the store as it was", () => {
  const db = new Database(":memory:");
  const start = (once: Record<string, string>, sql = "") =>
    members(db, sql, { root: "foo", secret: "", migrations: once });
  const notes = "create table note (id integer primary key, text)";
  start({ notes }, "create view loud as select upper(text) text from note");
  const before = db.serialize();
  // its migration can run, and what is made at every start then can't
  const loud = "create view loud as select text from note";
  expect(() => start({ notes, loud }, "create view loud as select upper(text) text from note")).toThrow(
    "already exists",
  );
  expect(db.serialize()).toEqual(before);
  db.close();
});

test("what an app's migrations made is left at each start as the last step left it, whatever that step was", () => {
  const file = `${mkdtempSync(`${tmpdir()}/catboat-`)}/steps.sqlite`;
  const once: Record<string, string> = {
    notes: `create table note (id integer primary key, text); insert into note (text) values ('milk');
      create view shouted as select upper(text) text from note;
      create view recursive as select 42 as n;
      create trigger recursion after insert on note begin select 1; end;`,
    // a name is a name, though it is empty
    "": "create view unnamed as select 1 as n",
    // what catboat says where the app doesn't
    members: `create view doc_members (who, doc, kind, key, fields) as
      select who, doc, kind, key, json_set(fields, '$.of', 'the app') from members;`,
  };
  const start = (look: (db: Database, s: Catboat) => void) => {
    const db = database(file);
    look(db, app(db, once, { root: "foo", secret: "" }).s);
    db.close();
  };
  const looks = (db: Database, s: Catboat) => {
    expect(["shouted", "recursive", "unnamed"].map((view) => db.query(`select * from ${view}`).values())).toEqual([
      [["MILK"]],
      [[42]],
      [[1]],
    ]);
    expect(db.query(`select 1 from sqlite_master where name = 'recursion'`).values()).toEqual([[1]]);
    expect(s.read(1, "members")[0]!.fields).toMatchObject({ of: "the app" });
  };
  start(looks);
  // one run after `app()` changes what its views read, and SQLite those: they stay as they are now
  start((db) => migrations(db)("a note is on paper", "alter table note rename to paper"));
  start(looks);
  // and one it takes away is gone
  start((db) => migrations(db)("no more shouting", "drop view shouted"));
  start((db) => expect(db.query(`select 1 from sqlite_master where name = 'shouted'`).all()).toEqual([]));
  // and one it makes stays
  start((db) => migrations(db)("whispering", "create view whispered as select lower(text) text from paper"));
  start((db) => expect(db.query("select * from whispered").values()).toEqual([["milk"]]));
});

test("a later migration is run on a new store as on one that had those before it, and both end the same", async () => {
  const { app } = await import("catboat/app");
  const notes = `create table note (id integer primary key, text, by, token); create table pen (id integer primary key, ink);
    create view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;
    create trigger add_note instead of insert on doc_notes begin insert into note (text) values (new.fields ->> 'text'); end;`;
  const again = (table: string) => `create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, ${table} n;`;
  const start = (db: Database, later = {}) => {
    const { s } = app(db, { notes, ...later }, { root: "foo", secret: "", trail: true, undo: true, compute: true });
    return s;
  };
  const made = (db: Database) => db.query(`select type, name, sql from sqlite_master order by type, name`).values();
  for (const change of [
    // a rename and a dropped column have SQLite read every view, those that read catboat's too
    "alter table pen rename to brush",
    "alter table note rename to paper; alter table paper rename column by to writer",
    "alter table note drop column by",
    // a view is dropped, and its table changed
    `drop view doc_notes; alter table note drop column text; alter table note rename column by to text; ${again("note")}`,
    `drop view doc_notes; create table paper (id integer primary key, text not null);
      insert into paper select id, text from note; drop table note; ${again("paper")} alter table pen rename to brush`,
    "drop view doc_notes; alter table pen rename to brush",
    // what catboat says where the app doesn't is the app's to say later
    `create view link (token, who, agent) as select token, who, agent from member_links
      union all select token, 'guest/' || id, 0 from note where token is not null`,
    "create view auditors (member) as select id from member; alter table pen rename to brush",
    `create view doc_members (who, doc, kind, key, fields) as select * from members where who = 1;
      create view doc_trail (who, doc, kind, key, fields, sort) as select * from trail where who = 1`,
  ]) {
    const [fresh, old] = [new Database(":memory:"), new Database(":memory:")];
    start(old);
    for (const db of [fresh, old]) start(db, { change });
    expect(made(fresh), change).toEqual(made(old));
    for (const db of [fresh, old]) db.close();
  }
  // put before one that has run, it is run still, and what that one made stays
  const db = new Database(":memory:");
  start(db);
  const { s } = app(db, { first: "create table ink (id integer primary key)", notes }, { root: "foo", secret: "" });
  s.write(1, { doc: "notes", kind: "a-note", fields: { text: "milk" } });
  expect(s.read(1, "notes")).toHaveLength(1);
  db.close();
});

test("a store whose app's SQL was run at every start takes it as a migration", async () => {
  const { app } = await import("catboat/app");
  const sql = `create table if not exists note (id integer primary key, text);
    create view doc_notes (who, doc, kind, key, fields) as
      select m.id, 'notes', 'a-note', n.id, json_object('text', n.text) from member m, note n;
    create trigger add_note instead of insert on doc_notes begin insert into note (text) values (new.fields ->> 'text'); end;`;
  const db = new Database(":memory:");
  app(db, sql, { root: "foo", secret: "" }).s.write(1, { doc: "notes", kind: "a-note", fields: { text: "milk" } });
  const { s } = app(db, { notes: sql }, { root: "foo", secret: "" });
  expect(s.read(1, "notes")).toHaveLength(1);
});

test("an app's SQL given by a function is asked for again at each remake, and one that fails leaves what was there", async () => {
  // callback returning valid SQL first, then replaced/removed across remakes, then disallowed on remake() & parts()
  const dbCb = new Database(":memory:");
  dbCb.run(`create table log (v)`);
  let currentSql = `
    create view doc_box (who, doc, kind, key, fields) as select 1, 'box', 'a-box', 1, json_object('v', 'v1');
    create trigger box_tr instead of insert on doc_box begin insert into log values ('v1'); end`;
  const remakeCb = members(dbCb, () => currentSql, { root: "foo" });
  expect(catboat(dbCb).read(1, "box")).toEqual([{ kind: "a-box", key: 1, fields: { v: "v1" } }]);
  expect(remakeCb.parts(dbCb)).toHaveLength(3);
  // replace view + trigger on same connection
  currentSql = `
    create view doc_box (who, doc, kind, key, fields) as select 1, 'box', 'a-box', 1, json_object('v', 'v2');
    create trigger box_tr instead of insert on doc_box begin insert into log values ('v2'); end`;
  remakeCb(dbCb);
  expect(catboat(dbCb).read(1, "box")).toEqual([{ kind: "a-box", key: 1, fields: { v: "v2" } }]);
  // remove view + trigger on same connection: neither survives
  currentSql = "";
  remakeCb(dbCb);
  expect(dbCb.query(`select name from sqlite_master where name in ('doc_box', 'box_tr')`).all()).toEqual([]);
  // malformed SQL fails the whole remake transaction and leaves previous views, rows and history intact
  currentSql = `create view doc_ok (who, doc, kind, key, fields) as select 1, 'ok', 'a-ok', 1, '{}'`;
  remakeCb(dbCb);
  const viewsBefore = dbCb.query(`select name from sqlite_master where type = 'view' order by name`).all();
  const histBefore = dbCb.query(`select name, at from catboat_forward order by name`).all();
  for (const broken of [
    "create trigger unclosed after insert on log begin select 1;",
    "create view v as select 'unterminated",
    "create view v as select 1 insert into log values ('nope')",
  ]) {
    currentSql = broken;
    expect(() => remakeCb(dbCb), broken).toThrow();
    expect(dbCb.query(`select name from sqlite_master where type = 'view' order by name`).all()).toEqual(viewsBefore);
    expect(dbCb.query(`select name, at from catboat_forward order by name`).all()).toEqual(histBefore);
    expect(dbCb.query(`select count(*) n from log`).get()).toEqual({ n: 0 });
  }
  dbCb.close();
});

test("Stage 9 MCP spec alignment: tool annotations, outputSchema/structuredContent, 404 on bad token, and bounded image blocks in read_doc", async () => {
  const { app } = await import("catboat/app");
  const { folder } = await import("catboat/files");
  const dir = mkdtempSync(`${tmpdir()}/catboat-mcp-277-`);
  const on = new Database(":memory:");
  on.run(`create table pic (id integer primary key, file text, hidden integer default 0)`);
  const picSql = `
    create view doc_pics (who, doc, kind, key, fields) as
    select a.who, 'pics', 'a-pic', p.id, json_object('file', p.file) from asks a join pic p where p.hidden = 0;
    create trigger add_pic instead of insert on doc_pics when new.kind = 'a-pic' begin
      insert into pic (file) values (new.fields ->> 'file');
    end;
    create trigger edit_pic instead of update on doc_pics when new.kind = 'a-pic' begin
      update pic set file = coalesce(new.fields ->> 'file', file), hidden = coalesce(new.fields ->> 'hidden', hidden) where id = old.key;
    end;
    create trigger del_pic instead of delete on doc_pics when old.kind = 'a-pic' begin
      delete from pic where id = old.key;
    end;`;

  // Minimal strict JSON Schema validator matching our advertised outputSchema forms
  const matchesSchema = (val: unknown, schema: any): boolean => {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const kindOf =
      val === null
        ? "null"
        : Array.isArray(val)
          ? "array"
          : typeof val === "number" && Number.isInteger(val)
            ? "integer"
            : typeof val;
    if (!types.includes(kindOf)) return false;
    if (kindOf === "array" && schema.items) return (val as unknown[]).every((v) => matchesSchema(v, schema.items));
    if (kindOf === "object") {
      const obj = val as Record<string, unknown>;
      for (const req of schema.required ?? []) if (!(req in obj)) return false;
      for (const [k, sub] of Object.entries(schema.properties ?? {}))
        if (k in obj && !matchesSchema(obj[k], sub)) return false;
    }
    return true;
  };

  // Instrument Store to count bytes read, inject one failing stream, and simulate an oversized multi-chunk object
  const disk = folder(dir);
  const bytesRead = new Map<string, number>();
  let failingKey = "";
  let giantKey = "";
  const store: import("catboat/files").Store = {
    file(name) {
      if (name === failingKey) {
        return {
          exists: async () => true,
          write: async () => 0,
          delete: async () => {},
          stream: () =>
            new ReadableStream({
              start(ctrl) {
                ctrl.error(new Error("SECRET_BUCKET_INTERNAL_ERROR"));
              },
            }),
        };
      }
      if (name === giantKey) {
        return {
          exists: async () => true,
          write: async () => 0,
          delete: async () => {},
          stream: () => {
            let sent = 0;
            const chunk = new Uint8Array(64 * 1024);
            return new ReadableStream({
              pull(ctrl) {
                if (sent >= 10 * 1024 * 1024) return ctrl.close();
                sent += chunk.byteLength;
                bytesRead.set(name, (bytesRead.get(name) ?? 0) + chunk.byteLength);
                ctrl.enqueue(chunk);
              },
            });
          },
        };
      }
      const real = disk.file(name);
      return {
        exists: () => real.exists(),
        write: (d, o) => real.write(d, o),
        delete: () => real.delete(),
        stream: () => {
          const reader = (real.stream() as ReadableStream<Uint8Array>).getReader();
          return new ReadableStream({
            async pull(ctrl) {
              const { done, value } = await reader.read();
              if (done) return ctrl.close();
              bytesRead.set(name, (bytesRead.get(name) ?? 0) + value.byteLength);
              ctrl.enqueue(value);
            },
            async cancel() {
              await reader.cancel();
            },
          });
        },
      };
    },
  };

  const { s } = app(on, picSql, { root: "root-tok", files: store, mcp: "Pics app" });
  on.run(`insert into catboat_link (token, member, label) values (encrypt('agent-tok'), 1, 'Agent')`);
  const srv = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const rpc = async (token: string, method: string, params?: object, headers?: Record<string, string>) => {
    const res = await fetch(`${srv.url}mcp/${token}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    // 1. Unknown token returns HTTP 404; unsupported version returns 400 (-32022); mismatched headers return 400 (-32020); cross-origin Origin returns 403
    expect((await rpc("nope", "ping")).status).toBe(404);
    const badHeaderProto = await rpc("agent-tok", "ping", undefined, { "mcp-protocol-version": "2099-01-01" });
    expect(badHeaderProto.status).toBe(400);
    expect(badHeaderProto.body).toEqual({
      jsonrpc: "2.0",
      id: 1,
      error: {
        code: -32022,
        message: "Unsupported protocol version",
        data: {
          supported: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"],
          requested: "2099-01-01",
        },
      },
    });
    const badMetaProto = await rpc("agent-tok", "server/discover", {
      _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" },
    });
    expect([badMetaProto.status, badMetaProto.body.error.code, badMetaProto.body.error.data.requested]).toEqual([
      400,
      -32022,
      "2099-01-01",
    ]);
    expect(
      (
        await rpc(
          "agent-tok",
          "server/discover",
          { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
          { "mcp-protocol-version": "2025-11-25" },
        )
      ).body.error.code,
    ).toBe(-32020);
    expect((await rpc("agent-tok", "server/discover", undefined, { "mcp-method": "tools/list" })).body.error.code).toBe(
      -32020,
    );
    expect(
      (await rpc("agent-tok", "tools/call", { name: "list_docs" }, { "mcp-name": "read_doc" })).body.error.code,
    ).toBe(-32020);
    expect((await rpc("agent-tok", "ping", undefined, { "mcp-protocol-version": "2025-06-18" })).status).toBe(200);
    expect((await rpc("agent-tok", "ping", undefined, { "mcp-protocol-version": "2025-11-25" })).status).toBe(200);
    expect((await rpc("agent-tok", "ping", undefined, { origin: "https://evil.example" })).status).toBe(403);
    expect((await rpc("agent-tok", "ping", undefined, { origin: srv.url.origin })).status).toBe(200);

    // 1b. MCP 2026-07-28 stateless discovery, required headers, cached private tools/list, complete tools/call, and retired initialize/ping
    const modernMeta = { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } };
    const modernHeaders = { "mcp-protocol-version": "2026-07-28" };
    // unsupported version on a notification still answers 400 (-32022, id: null)
    const badNotif = await fetch(`${srv.url}mcp/agent-tok`, {
      method: "POST",
      headers: { "mcp-protocol-version": "2099-01-01" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    expect([badNotif.status, (await badNotif.json()).error.code]).toEqual([400, -32022]);
    // missing required headers / _meta version on 2026-07-28 requests
    const noHeaderProto = await rpc("agent-tok", "server/discover", modernMeta);
    expect([noHeaderProto.status, noHeaderProto.body.error.code]).toEqual([400, -32020]);
    const noMetaProto = await rpc("agent-tok", "server/discover", undefined, {
      ...modernHeaders,
      "mcp-method": "server/discover",
    });
    expect([noMetaProto.status, noMetaProto.body.error.code]).toEqual([400, -32602]);
    const noMethod = await rpc("agent-tok", "server/discover", modernMeta, modernHeaders);
    expect([noMethod.status, noMethod.body.error.code]).toEqual([400, -32020]);
    const noName = await rpc(
      "agent-tok",
      "tools/call",
      { ...modernMeta, name: "list_docs" },
      {
        ...modernHeaders,
        "mcp-method": "tools/call",
      },
    );
    expect([noName.status, noName.body.error.code]).toEqual([400, -32020]);
    const disc = await rpc("agent-tok", "server/discover", modernMeta, {
      ...modernHeaders,
      "mcp-method": "server/discover",
    });
    expect(disc.status).toBe(200);
    expect(disc.body.result).toMatchObject({
      resultType: "complete",
      supportedVersions: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"],
      capabilities: { tools: {} },
      instructions: expect.stringContaining("Your who here is agent/"),
      _meta: { "io.modelcontextprotocol/serverInfo": { name: "catboat", version: expect.any(String) } },
      ttlMs: expect.any(Number),
      cacheScope: "private",
    });
    expect(disc.body.result.serverInfo).toBeUndefined();
    expect(disc.body.result.protocolVersion).toBeUndefined();
    const modernInit = await rpc("agent-tok", "initialize", modernMeta, {
      ...modernHeaders,
      "mcp-method": "initialize",
    });
    expect([modernInit.status, modernInit.body.error.code]).toEqual([404, -32601]);
    const modernPing = await rpc("agent-tok", "ping", modernMeta, { ...modernHeaders, "mcp-method": "ping" });
    expect([modernPing.status, modernPing.body.error.code]).toEqual([404, -32601]);
    const modernList = await rpc("agent-tok", "tools/list", modernMeta, {
      ...modernHeaders,
      "mcp-method": "tools/list",
    });
    expect(modernList.body.result).toMatchObject({
      resultType: "complete",
      ttlMs: expect.any(Number),
      cacheScope: "private",
    });
    const modernCall = await rpc(
      "agent-tok",
      "tools/call",
      { ...modernMeta, name: "list_docs", arguments: {} },
      { ...modernHeaders, "mcp-method": "tools/call", "mcp-name": "list_docs" },
    );
    expect(modernCall.body.result.resultType).toBe("complete");
    expect(modernCall.body.result.structuredContent).toEqual({ docs: ["members"] });
    const modernErr = await rpc(
      "agent-tok",
      "tools/call",
      { ...modernMeta, name: "no_such_tool", arguments: {} },
      { ...modernHeaders, "mcp-method": "tools/call", "mcp-name": "no_such_tool" },
    );
    expect([modernErr.body.result.resultType, modernErr.body.result.isError]).toEqual(["complete", true]);

    // 2. tools/list includes accurate annotations (no destructiveHint: false on unconstrained writes) and outputSchema on every tool
    const listed = (await rpc("agent-tok", "tools/list")).body.result.tools as any[];
    const byName = Object.fromEntries(listed.map((t) => [t.name, t]));
    expect(byName.read_instructions.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.list_docs.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.read_doc.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.file_path.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.add_thing.annotations).toEqual({ openWorldHint: false });
    expect(byName.edit_thing.annotations).toEqual({ openWorldHint: false });
    expect(byName.remove_thing.annotations).toEqual({ destructiveHint: true, openWorldHint: false });
    for (const t of listed) expect(t.outputSchema).toBeDefined();

    // 3. Validate EVERY tool's actual structuredContent against its advertised outputSchema (including removals & vanishing edits!)
    const callChecked = async (name: string, args: object = {}) => {
      const res = (await rpc("agent-tok", "tools/call", { name, arguments: args })).body.result;
      expect(res.isError).toBeUndefined();
      expect(matchesSchema(res.structuredContent, byName[name].outputSchema)).toBe(true);
      return res;
    };
    const instr = await callChecked("read_instructions");
    expect(instr.structuredContent).toEqual({ text: expect.stringContaining("Pics app") });
    const docs = await callChecked("list_docs");
    expect(docs.structuredContent).toEqual({ docs: ["members"] });
    const fp = await callChecked("file_path");
    const keepUrl = fp.structuredContent.keep as string;
    expect(keepUrl).toContain("/file/NAME?pass=");

    // 4. Test exact 1 MiB, 1 MiB + 1 byte, 10 MiB giant stream cancellation, staged .sweeping fallback, failing stream isolation, non-image ref, and duplicate dedup
    const putFile = async (filename: string, bytes: Uint8Array) =>
      await (await fetch(keepUrl.replace("NAME", filename), { method: "PUT", body: Buffer.from(bytes) })).text();
    const exact1MiB = new Uint8Array(1024 * 1024);
    exact1MiB.set([137, 80, 78, 71, 13, 10, 26, 10, 1]);
    const over1MiB = new Uint8Array(1024 * 1024 + 1);
    over1MiB.set([137, 80, 78, 71, 13, 10, 26, 10, 2]);
    const smallBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 3, 4, 5]);
    const stagedBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 6, 7, 8]);
    const exactName = await putFile("exact.png", exact1MiB);
    const overName = await putFile("over.png", over1MiB);
    const smallName = await putFile("small.png", smallBytes);
    const pdfName = await putFile("doc.pdf", new TextEncoder().encode("%PDF-1.4"));
    const stagedKey = `${"b".repeat(64)}.png`;
    writeFileSync(`${dir}/${stagedKey}.sweeping`, stagedBytes);
    const stagedName = `file:${stagedKey}`;
    failingKey = `${"c".repeat(64)}.png`;
    const failingName = `file:${failingKey}`;
    giantKey = `${"d".repeat(64)}.png`;
    const giantName = `file:${giantKey}`;
    const missingName = `file:${"a".repeat(64)}.png`;

    for (const file of [
      failingName,
      giantName,
      overName,
      pdfName,
      missingName,
      smallName,
      smallName,
      stagedName,
      exactName,
    ]) {
      await callChecked("add_thing", { doc: "pics", kind: "a-pic", fields: { file } });
    }
    const read = await callChecked("read_doc", { doc: "pics" });
    expect(read.structuredContent.things).toHaveLength(9);
    // Backend stream error never leaked; giant 10 MiB stream was cancelled right after crossing 1 MiB; small read once; staged .sweeping + exact 1 MiB attached
    expect(JSON.stringify(read)).not.toContain("SECRET_BUCKET_INTERNAL_ERROR");
    expect(bytesRead.get(giantKey)!).toBeLessThanOrEqual(1024 * 1024 + 64 * 1024);
    expect(bytesRead.get(smallName.slice(5))).toBe(smallBytes.byteLength);
    expect(read.content).toEqual([
      { type: "text", text: expect.any(String) },
      { type: "image", data: Buffer.from(smallBytes).toString("base64"), mimeType: "image/png" },
      { type: "image", data: Buffer.from(stagedBytes).toString("base64"), mimeType: "image/png" },
      { type: "image", data: Buffer.from(exact1MiB).toString("base64"), mimeType: "image/png" },
    ]);

    // 5. edit_thing making a row disappear from the view (fields: null) and remove_thing (fields: null) both conform to outputSchema!
    const vanishing = await callChecked("edit_thing", { doc: "pics", kind: "a-pic", key: 1, fields: { hidden: 1 } });
    expect(vanishing.structuredContent.things).toEqual([{ kind: "a-pic", key: 1, fields: null }]);
    const removed = await callChecked("remove_thing", { doc: "pics", kind: "a-pic", key: 2 });
    expect(removed.structuredContent.things).toEqual([{ kind: "a-pic", key: 2, fields: null }]);

    // 6. Many distinct images are capped by aggregate byte budget (2 MiB) and max attempt count (8)
    on.run(`delete from pic`);
    const medium = new Uint8Array(600 * 1024);
    for (let i = 0; i < 10; i++) {
      medium[0] = i;
      const n = await putFile(`m${i}.png`, medium);
      on.run(`insert into pic (file) values (?)`, [n]);
    }
    const gallery = await callChecked("read_doc", { doc: "pics" });
    // 3 × 600 KiB = 1.8 MiB fits under 2 MiB; the 4th (2.4 MiB) is cancelled/skipped; attempts stop at 8
    expect(gallery.content.filter((c: any) => c.type === "image")).toHaveLength(3);
  } finally {
    await srv.stop(true);
    on.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a sorted doc transitioning between nested and flat computes moved deltas and keeps flat state cleanly", async () => {
  const on = new Database(":memory:");
  on.run(`
    create table group_t (id integer primary key, name text, ord integer);
    create table child_t (id integer primary key, grp integer, name text);
    create view link (token, who, agent) as select 'tok', 1, 0;
    create view doc_board (who, doc, kind, key, fields, sort) as
      select 1, 'board', 'a-group', g.id,
        case when exists (select 1 from child_t c where c.grp = g.id)
          then json_object('name', g.name, 'items', json((
            select json_group_array(json_object('kind', 'a-child', 'key', c.id, 'fields', json_object('name', c.name)))
            from child_t c where c.grp = g.id
          )))
          else json_object('name', g.name)
        end,
        g.ord
      from group_t g
      union all
      select 1, 'board', 'a-child', c.id, json_object('name', c.name), c.id
      from child_t c;
    insert into group_t (id, name, ord) values (1, 'A', 1), (2, 'B', 2);
  `);
  const s = catboat(on);
  const srv = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  try {
    const ws = new WebSocket(`ws://localhost:${srv.port}/live`, {
      headers: { cookie: "link=tok" },
    } as unknown as string[]);
    const inbox: Record<string, unknown>[] = [];
    ws.onmessage = (e) => inbox.push(JSON.parse(String(e.data)));
    await new Promise<void>((res, rej) => {
      ws.onopen = () => res();
      ws.onerror = () => rej(new Error("ws failed"));
    });
    // Open flat (no nested children yet -> o.kept is undefined)
    ws.send(JSON.stringify({ open: "board" }));
    await until(() => inbox.some((m) => Array.isArray(m.things)));
    inbox.length = 0;

    // Transition flat -> nested (exercises o.parts.flatMap in src/runtime/catboat.ts)
    on.run(`insert into child_t (id, grp, name) values (10, 1, 'one')`);
    s.changed();
    await until(() => inbox.some((m) => m.kind === "a-group" && m.key === 1));
    inbox.length = 0;

    // Reorder while nested (exercises sort-order move check callback on nested delta)
    on.run(`update group_t set ord = 3 where id = 1`);
    s.changed();
    await until(() => inbox.some((m) => m.kind === "a-group" && m.after !== undefined));
    inbox.length = 0;

    // Transition nested -> flat (exercises non-nested keep() in src/runtime/tell/compare.ts)
    on.run(`delete from child_t`);
    s.changed();
    await until(() => inbox.some((m) => m.kind === "a-group" && m.key === 1));
    expect(inbox.find((m) => m.kind === "a-group" && m.key === 1)).toMatchObject({ some: 1, holds: 1 });
    ws.close();
  } finally {
    await srv.stop(true);
    on.close();
  }
});

test("MCP write tools advertise openWorldHint when compute can fetch, and edit_thing schema enforces fields xor patch", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  let fetches = 0;
  const fakeFetch = async () => {
    fetches++;
    return new Response(JSON.stringify({ temp: 18 }), { headers: { "content-type": "application/json" } });
  };
  const { s, door } = app(on, "", {
    root: "foo",
    assemblies: true,
    mcp: true,
    agent: { name: "bot", token: "bot-tok" },
    compute: { net: { fetch: fakeFetch, lookup: async () => [{ address: "93.184.216.34" }] } },
  });
  const srv = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const rpc = async (method: string, params?: object): Promise<any> =>
    (
      await fetch(`http://127.0.0.1:${srv.port}${door}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      })
    ).json();
  try {
    const listed = (await rpc("tools/list")).result.tools as any[];
    const byName = Object.fromEntries(listed.map((t) => [t.name, t]));
    // Read tools remain closed-world; write tools advertise openWorldHint: true with compute on
    expect(byName.read_instructions.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.list_docs.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.read_doc.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.add_thing.annotations).toEqual({ openWorldHint: true });
    expect(byName.edit_thing.annotations).toEqual({ openWorldHint: true });
    expect(byName.remove_thing.annotations).toEqual({ destructiveHint: true, openWorldHint: true });
    expect(byName.add_thing.description).toContain("outbound HTTP");
    expect(byName.edit_thing.description).toContain("exactly one of fields or patch");
    expect(byName.edit_thing.inputSchema.oneOf).toEqual([
      { required: ["fields"], not: { required: ["patch"] } },
      { required: ["patch"], not: { required: ["fields"] } },
    ]);

    // edit_thing refuses neither and both, and accepts either fields or patch
    const addCell = await rpc("tools/call", {
      name: "add_thing",
      arguments: { doc: "cells", kind: "a-cell", fields: { name: "note", json: '"a"' } },
    });
    expect(addCell.result.isError).toBeUndefined();
    const neither = await rpc("tools/call", {
      name: "edit_thing",
      arguments: { doc: "cells", kind: "a-cell", key: "note" },
    });
    expect(neither.result.isError).toBe(true);
    const both = await rpc("tools/call", {
      name: "edit_thing",
      arguments: {
        doc: "cells",
        kind: "a-cell",
        key: "note",
        fields: { json: '"b"' },
        patch: [{ op: "replace", path: "/json", value: '"c"' }],
      },
    });
    expect(both.result.isError).toBe(true);
    const byFields = await rpc("tools/call", {
      name: "edit_thing",
      arguments: { doc: "cells", kind: "a-cell", key: "note", fields: { json: '"b"' } },
    });
    expect(byFields.result.isError).toBeUndefined();
    const byPatch = await rpc("tools/call", {
      name: "edit_thing",
      arguments: {
        doc: "cells",
        kind: "a-cell",
        key: "note",
        patch: [{ op: "replace", path: "/json", value: '"c"' }],
      },
    });
    expect(byPatch.result.isError).toBeUndefined();

    // Adding and triggering a fetch source via MCP write tools makes outbound HTTP calls
    await rpc("tools/call", {
      name: "add_thing",
      arguments: {
        doc: "cells",
        kind: "a-cell",
        fields: {
          name: "sources/weather",
          json: JSON.stringify({ kind: "fetch", url: "https://example.com/w", every: 60000, into: "~/weather" }),
        },
      },
    });
    await until(() => fetches >= 1);
    const beforeRun = fetches;
    await rpc("tools/call", {
      name: "edit_thing",
      arguments: { doc: "cells", kind: "a-cell", key: "sources/weather", fields: { run: true } },
    });
    await until(() => fetches > beforeRun);
    expect(fetches).toBeGreaterThanOrEqual(2);
  } finally {
    await srv.stop(true);
    await s.drain();
    on.close();
  }
});
