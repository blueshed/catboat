// examples/spec: its story (docs/spec-story.md until 12 Dec 2026; in git at 7311fb3), line by line. Peter at a page; Claude and Gemini each at the door,
// each as itself.
import { afterEach, expect, test } from "bun:test";

import { spec } from "../../examples/spec/server.ts";

/** What the door says of an edit that changed nothing. */
const same = "nothing changed: it is already so, or those fields are read, not written";

type Said = { doc?: string; kind?: string; key?: number; fields?: Record<string, any> | null; no?: string };

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function start() {
  const { db, server } = spec(":memory:", 0, "foo");
  stops.push(() => server.stop(true));
  const at = `http://localhost:${server.port}`;

  /** Someone at a page, by their link. */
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
    const closed = new Promise<number>((done) => (ws.onclose = (e) => done(e.code)));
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
      const { result, error } = (await res.json()) as any;
      if (error) return { no: error.message };
      const text = result.content[0].text;
      return result.isError ? { no: text } : name === "read_skill" ? text : JSON.parse(text);
    };
  }

  const visit = async (path: string, method = "GET") => (await fetch(at + path, { method, redirect: "manual" })).status;
  return { db, at, page, agent, visit };
}

/** Peter (the first member) at his page, a spec made, and Claude and Gemini each invited as an agent. */
async function three() {
  const app = start();
  const peter = await app.page("foo");
  await peter.say({ open: "members" });
  await peter.say({ doc: "members", kind: "a-member", key: 1, fields: { name: "Peter" } });
  const invite = async (name: string) =>
    (await peter.say({ doc: "members", kind: "a-member", fields: { name, agent: 1 } })).fields!;
  const [claudes, geminis] = [await invite("Claude"), await invite("Gemini")];
  const [claude, gemini] = [app.agent(claudes.path), app.agent(geminis.path)];
  peter.send({ open: "specs" });
  const made = await peter.say({ doc: "specs", kind: "a-spec", fields: { name: "The café" } });
  const doc = `spec/${made.key}`;
  peter.send({ close: "specs" });
  await peter.says({ open: doc }, 1);
  const point = (id: number, body: object | null) => ({ doc, kind: "a-point", key: id, fields: body });
  return { ...app, peter, claude, gemini, claudes, geminis, doc, point };
}

test("1: Peter makes a place, and gives Claude and Gemini each a link of their own", async () => {
  const { peter, claude, gemini, claudes, visit } = await three();
  // an agent's link opens the door, as itself, and no page
  expect(claudes).toEqual({
    name: "Claude",
    by: "Peter",
    me: 0,
    agent: 1,
    colour: 2,
    present: null,
    yours: 1,
    path: expect.stringMatching(/^\/mcp\/[0-9a-f]{32}$/),
  });
  expect(await visit(claudes.path.replace("/mcp/", "/in/"))).toBe(401);
  expect(await claude("list_docs")).toEqual(expect.arrayContaining(["specs", "spec/1", "members"]));
  const who = (ms: Said[]) => ms.map((m) => [m.fields!.name, m.fields!.me, m.fields!.path ?? null]);
  // an agent is told no link, its own included: whoever invited it has that
  expect(who(await claude("read_doc", { doc: "members" }))).toEqual([
    ["Peter", 0, null],
    ["Claude", 1, null],
    ["Gemini", 0, null],
  ]);
  expect(who(await gemini("read_doc", { doc: "members" }))[1]).toEqual(["Claude", 0, null]);

  const no = (words: string) => ({ doc: "members", no: words });
  const member = (id: number, body: object) => ({ doc: "members", kind: "a-member", key: id, fields: body });
  expect(await peter.say({ doc: "members", kind: "a-member", fields: { name: "Claude" } })).toEqual(
    no("somebody has that name"),
  );
  expect(await peter.say({ doc: "members", kind: "a-member", fields: { name: " " } })).toEqual(
    no("a member needs a name"),
  );
  // a person invited has a link of their own, for a page
  const sams = (await peter.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } })).fields!;
  expect(sams).toEqual({
    name: "Sam",
    by: "Peter",
    me: 0,
    agent: null,
    colour: 4,
    present: null,
    yours: 1,
    path: expect.stringMatching(/^\/in\//),
  });
  expect(await visit(sams.path)).toBe(302);
  expect(await visit("/out", "POST")).toBe(303);
  // you name yourself, and only yourself
  expect(await peter.say(member(2, { name: "Claudia" }))).toEqual(no("you name only yourself"));
  expect(await peter.say(member(1, { name: "Gemini" }))).toEqual(no("somebody has that name"));
  // an agent names nobody, itself included (todo 13)
  expect(await claude("edit_thing", member(2, { name: "Claude 2" }))).toEqual({ no: "an agent doesn't name members" });
});

test("2, 3, 4: each says what it thinks, and every point says whose it is", async () => {
  const { peter, claude, gemini, doc } = await three();
  const say = { doc, kind: "a-point" };
  const [mine] = await claude("add_thing", { ...say, fields: { text: " A who is a bearer. " } });
  // Claude's, to Claude; and it waits for the other two
  expect(mine).toEqual({
    kind: "a-point",
    key: 1,
    fields: {
      text: "A who is a bearer.",
      by: "Claude",
      mine: 1,
      ticked: 0,
      ticks: null,
      waits: "Peter, Gemini",
      agreed: null,
    },
  });
  // Peter's page hears it as it's said, and whose it is
  expect((await peter.next())[0]!.fields).toMatchObject({ text: "A who is a bearer.", by: "Claude", mine: 0 });
  await gemini("add_thing", { ...say, fields: { text: "A role is the documents you're given." } });
  await peter.next();
  expect((await peter.say({ ...say, fields: { text: "Consistency is key." } })).fields).toMatchObject({
    by: "Peter",
    mine: 1,
  });
  expect((await gemini("read_doc", { doc })).slice(1).map((p: Said) => [p.fields!.by, p.fields!.mine])).toEqual([
    ["Claude", 0],
    ["Gemini", 1],
    ["Peter", 0],
  ]);
  expect(await gemini("add_thing", { ...say, fields: { text: " " } })).toEqual({ no: "a point needs words" });
  // a spec there isn't has nothing to say a point in
  expect(await claude("add_thing", { doc: "spec/99", kind: "a-point", fields: { text: "x" } })).toEqual({
    no: "no doc called spec/99 is yours to write: see list_docs",
  });
});

test("5, 7, 8: a tick is somebody's, nobody ticks their own, and a point everyone else has ticked is agreed", async () => {
  const { peter, claude, gemini, doc, point } = await three();
  const [said] = await claude("add_thing", { doc, kind: "a-point", fields: { text: "A who is a bearer." } });
  await peter.next();
  // the specs say, to each, how many points wait for them: whose turn it is
  const waiting = async (agent: typeof claude) => (await agent("read_doc", { doc: "specs" }))[0].fields.waiting;
  expect([await waiting(claude), await waiting(gemini)]).toEqual([null, 1]);

  expect(await claude("edit_thing", point(said.key, { ticked: 1 }))).toEqual({ no: "nobody ticks their own point" });
  expect(await gemini("edit_thing", point(said.key, { ticked: "no" }))).toEqual({ no: "ticked is 0 or 1" });
  expect(await gemini("edit_thing", point(said.key, { ticked: null }))).toEqual({ no: "ticked is 0 or 1" });
  const [ticked] = await gemini("edit_thing", point(said.key, { ticked: true }));
  expect(ticked.fields).toMatchObject({ ticked: 1, ticks: "Gemini", waits: "Peter" });
  expect(await gemini("edit_thing", point(said.key, { ticked: 1 }))).toEqual({ no: same });
  expect(await waiting(gemini)).toBe(null);
  // Peter sees whose tick it is, and that it waits for him; his tick agrees it
  expect((await peter.next())[0]!.fields).toMatchObject({ ticked: 0, ticks: "Gemini", waits: "Peter" });
  expect((await peter.say(point(said.key, { ticked: 1 }))).fields).toMatchObject({
    ticks: "Peter, Gemini",
    waits: null,
  });
  // a tick is taken back by whose it is
  expect((await gemini("edit_thing", point(said.key, { ticked: 0 })))[0].fields).toMatchObject({
    ticked: 0,
    ticks: "Peter",
    waits: "Gemini",
  });
});

test("6: only who said a point changes it or takes it away, and changed it loses its ticks", async () => {
  const { db, page, claude, gemini, doc, point } = await three();
  const [said] = await claude("add_thing", { doc, kind: "a-point", fields: { text: "A who is a person." } });
  await gemini("edit_thing", point(said.key, { ticked: 1 }));
  expect(await gemini("edit_thing", point(said.key, { text: "A who is a bearer." }))).toEqual({
    no: "only who said a point changes it",
  });
  expect(await gemini("remove_thing", point(said.key, null))).toEqual({ no: "only who said a point takes it away" });
  expect(await claude("edit_thing", point(said.key, { text: " " }))).toEqual({ no: "a point needs words" });
  expect(await claude("edit_thing", point(said.key, { text: " A who is a person. " }))).toEqual({ no: same });
  const [changed] = await claude("edit_thing", point(said.key, { text: "A who is a bearer." }));
  expect(changed.fields).toMatchObject({ text: "A who is a bearer.", ticks: null, waits: "Peter, Gemini" });
  // who ticked it is told what they agreed to, through a change after (todo 29), until they tick it again
  const gemini1 = async () =>
    (await gemini("read_doc", { doc })).find((t: Said) => t.kind === "a-point" && t.key === said.key).fields;
  expect([changed.fields.agreed, (await gemini1()).agreed]).toEqual([null, "A who is a person."]);
  await claude("edit_thing", point(said.key, { text: "A who is a holder." }));
  expect((await gemini1()).agreed).toBe("A who is a person.");
  await gemini("edit_thing", point(said.key, { ticked: 1 }));
  expect((await gemini1()).agreed).toBe(null);
  await claude("edit_thing", point(said.key, { text: "A who is a bearer." }));
  expect((await gemini1()).agreed).toBe("A who is a holder.");
  expect(await claude("remove_thing", point(said.key, null))).toEqual([
    { kind: "a-point", key: said.key, fields: null },
  ]);

  // a spec is named and deleted by its maker; deleted, it takes its points and their ticks
  await claude("add_thing", { doc, kind: "a-point", fields: { text: "Another." } });
  await gemini("edit_thing", point(2, { ticked: 1 }));
  const spec = { doc, kind: "the-spec", key: 1 };
  expect(await claude("edit_thing", { ...spec, fields: { name: "Mine" } })).toEqual({
    no: "only its maker names a spec",
  });
  expect(await claude("remove_thing", spec)).toEqual({ no: "only its maker deletes a spec" });
  expect(await claude("add_thing", { doc: "specs", kind: "a-spec", fields: { name: " " } })).toEqual({
    no: "a spec needs a name",
  });
  // Peter at another page, the specs open: he hears there what he does to one
  const peter = await page("foo");
  await peter.says({ open: "specs" }, 1);
  expect((await peter.say({ ...spec, fields: { name: " The café, as a story " } })).fields!.name).toBe(
    "The café, as a story",
  );
  expect(await peter.say({ ...spec, fields: null })).toEqual({ doc: "specs", kind: "a-spec", key: 1, fields: null });
  expect(db.query(`select (select count(*) from point) + (select count(*) from tick) n`).get()).toEqual({ n: 0 });
});

test("whoever invited a member removes them: their link opens nothing, and their points and ticks go with them", async () => {
  const { db, page, claude, gemini, doc, point } = await three();
  const member = (id: number) => ({ doc: "members", kind: "a-member", key: id, fields: null });
  await gemini("add_thing", { doc, kind: "a-point", fields: { text: "Gemini's." } });
  const [said] = await claude("add_thing", { doc, kind: "a-point", fields: { text: "Claude's." } });
  await gemini("edit_thing", point(said.key, { ticked: 1 }));
  // people invite; an agent doesn't
  expect(await gemini("add_thing", { doc: "members", kind: "a-member", fields: { name: "Sam" } })).toEqual({
    no: "an agent doesn't invite",
  });
  // Dana, whom Peter invited, invited Sam
  db.run(`insert into member (id, name, inviter) values (4, 'Dana', 1), (5, 'Sam', 4)`);
  db.run(`insert into member_link (token, who) values (seal('danas'), 4), (seal('sams'), 5)`);
  // an agent removes nobody, itself included (todo 13)
  expect(await claude("remove_thing", member(3))).toEqual({ no: "an agent doesn't remove members" });
  expect(await claude("remove_thing", member(2))).toEqual({ no: "an agent doesn't remove members" });
  // Peter at another page, with only who's in open: the first member stays, and he hears Gemini go
  const root = await page("foo");
  await root.says({ open: "members" }, 5);
  expect(await root.say(member(1))).toEqual({ doc: "members", no: "you remove only those you invited" });
  expect(await root.say(member(3))).toEqual(member(3));
  // those Dana invited pass to whoever invited Dana
  await root.say(member(4));
  expect(await gemini("list_docs")).toEqual({ no: "That link opens nothing." });
  expect(db.query(`select by, text from point`).all()).toEqual([{ by: 2, text: "Claude's." }]);
  expect(db.query(`select count(*) n from tick`).get()).toEqual({ n: 0 });
  expect(db.query(`select name, inviter from member where name = 'Sam'`).get()).toEqual({ name: "Sam", inviter: 1 });
});

test("the door says what this app is, the page arrives filled, and the app doesn't start without its first link", async () => {
  const { at, claude } = await three();
  expect(await claude("read_skill")).toContain("## This app\n\nSomething worked out by several");
  const html = await (await fetch(`${at}/`, { headers: { cookie: "link=foo" } })).text();
  expect(html).toContain(`name="The café"`);
  expect(html).toContain(`name="Claude"`);
  expect(await (await fetch(`${at}/`)).text()).not.toContain("<a-spec");
  expect(() => spec(":memory:", 0, "")).toThrow("ROOT_TOKEN isn't set");
});

test("a store from when spec's members were its own is brought forward: everyone keeps their link and what they said", async () => {
  const file = `${require("node:os").tmpdir()}/catboat-spec-old-${process.pid}.sqlite`;
  const old = new (require("bun:sqlite").Database)(file);
  old.run(`
    create table member (id integer primary key, name unique, inviter integer references member);
    create table link (token unique default (lower(hex(randomblob(16)))), who integer unique references member, label);
    create table spec (id integer primary key, name, maker integer references member);
    create table point (id integer primary key, spec integer not null references spec on delete cascade,
      by integer not null references member, text);
    create table tick (point integer references point on delete cascade, by integer references member, primary key (point, by));
    create view docs (who, doc, kind, key, fields) as select who, 'members', 'a-member', who, '{}' from link;
    insert into member (id, name, inviter) values (1, 'Peter', null), (2, 'Claude', 1), (3, 'Sam', 1);
    insert into link (token, who, label) values ('old-root', 1, null), ('claudes', 2, 'agent'), ('sams', 3, null);
    insert into spec (id, name, maker) values (1, 'The café', 3);
    insert into point (id, spec, by, text) values (1, 1, 2, 'It opens at eight.');
    insert into tick (point, by) values (1, 3);
  `);
  old.close();
  const starts = () => {
    const { db, server } = spec(file, 0, "foo");
    stops.push(() => (server.stop(true), db.close()));
    return { db, at: `http://localhost:${server.port}` };
  };
  const { at } = starts();
  stops.push(() => require("node:fs").rmSync(file, { force: true }));
  const status = async (path: string, method = "GET") =>
    (await fetch(at + path, { method, body: method === "POST" ? "{}" : undefined, redirect: "manual" })).status;
  // a person's link opens their page, and an agent's the door, as each did
  expect([await status("/in/foo"), await status("/in/sams"), await status("/in/claudes")]).toEqual([302, 302, 401]);
  const claude = async (name: string, args: object) =>
    JSON.parse(
      (
        (await (
          await fetch(`${at}/mcp/claudes`, {
            method: "POST",
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
          })
        ).json()) as any
      ).result.content[0].text,
    );
  expect((await claude("read_doc", { doc: "members" })).map((m: Said) => [m.fields!.name, m.fields!.agent])).toEqual([
    ["Peter", null],
    ["Claude", 1],
    ["Sam", null],
  ]);
  // what was said, and who agreed, is as it was
  expect((await claude("read_doc", { doc: "spec/1" }))[1].fields).toMatchObject({
    text: "It opens at eight.",
    mine: 1,
    ticks: "Sam",
  });
  // started again, it is not brought forward twice
  const again = starts();
  expect(again.db.query(`select count(*) n from member_link`).get()).toEqual({ n: 3 });
  expect(again.db.query(`select step from brought_forward order by rowid limit 1`).get()).toEqual({
    step: "members are catboat's",
  });
});
