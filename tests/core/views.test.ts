// `lightsail/views`: views kept in the store, as changes. Their rules, on a store with no server: a change
// written is its writer's and tried on a copy; approved, its steps run and its SQL is said; taken back by a
// change. And the page's two elements (`a-view`, `a-draft`), in happy-dom with no document element behind them.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";

import { lightsail, type Who } from "lightsail";
import { door } from "lightsail/door";
import { members } from "lightsail/members";
import { views } from "lightsail/views";

import { drawn, enter, leave, part, until } from "../dom.ts";

const db = new Database(":memory:");
db.run(`pragma foreign_keys = on`);
const sql = "";
const v = views(db, sql);
const remake = members(db, v.sql, { root: "foo" });
const s = lightsail(db);
const routes = v.serve(s, remake);
const read = (me: Who, doc: string) => {
  const things = s.open(me, doc);
  s.close(me, [doc]);
  return things.map((t) => ({ id: t.id, ...t.body }) as Record<string, any>);
};
const page = (me: Who) =>
  read(me, "views")
    .filter((t) => t.code != null)
    .map((t) => t.id);
const change = (code: Record<string, string>, says?: string) => ({
  doc: "drafts",
  kind: "a-draft",
  body: { says, code },
});
const draft = (id: number, body: object | null) => ({ doc: "drafts", kind: "a-draft", id, body });
const last = (me: Who = 1) => read(me, "drafts").at(-1)!;
const no = (write: () => unknown) => {
  try {
    write();
  } catch (e) {
    return (e as Error).message;
  }
};
const AGENT = "agent/2";
const RUNS = "It runs on a copy of the store, and a start after it.";

test("a change written is on nobody's page, says which agent wrote it, and is tried on a copy", () => {
  s.write(1, { doc: "members", kind: "a-link", body: { name: "claude" } });
  s.write(1, { doc: "members", kind: "a-member", body: { name: "Sam" } });
  s.write(AGENT, change({ "page.html": "<p>hi</p>", "hi.css": "p{}" }, "says hello"));
  expect([page(1), page(AGENT), page(2)]).toEqual([[], [], []]);
  expect(read(2, "drafts")).toEqual([
    {
      id: 1,
      says: "says hello",
      by: "Root",
      via: "claude",
      version: 1,
      tried: `${RUNS} No row is lost.`,
      mine: 0,
      colour: 1,
      code: JSON.stringify({ "hi.css": "p{}", "page.html": "<p>hi</p>" }),
    },
  ]);
  // the store's tables are read beside it, as SQLite keeps them; lightsail's own bookkeeping isn't
  expect(
    read(1, "views")
      .filter((t) => t.sql)
      .map((t) => t.id),
  ).toEqual(["member", "member_link"]);
  // written again, by the person now, it is the same change, a version on: its views are what it says now
  s.write(1, draft(1, { code: { "page.html": "<p>hello</p>" } }));
  expect(last(2)).toMatchObject({ id: 1, via: null, version: 2, code: '{"page.html":"<p>hello</p>"}' });
  s.write(1, draft(1, { says: "hello, said better" }));
  expect(last()).toMatchObject({ says: "hello, said better", version: 3, mine: 1 });
  expect(no(() => s.write(2, draft(1, { says: "mine now" })))).toBe("a change is written again by whoever wrote it");
});

test("a change holds its views by name, each named for what it is", () => {
  const held = 'a change holds its views by name: {"page.html": "…"}';
  for (const body of [{}, { code: "x" }, { code: {} }])
    expect(no(() => s.write(1, { doc: "drafts", kind: "a-draft", body }))).toBe(held);
  expect(no(() => s.write(1, draft(1, { code: [1] })))).toBe(held);
  const named = "a view is named as page.html, lists.css, an-item.js, lists.sql, aisles.step.sql or lists.md";
  for (const name of ["Page.html", "page", ".js", "a b.css", "x.json"])
    expect(no(() => s.write(1, change({ [name]: "x" })))).toBe(named);
});

test("approving is a person's, of the version shown; then every page has it", () => {
  expect(no(() => s.write(AGENT, draft(1, { approved: 3 })))).toBe("approving is a person's");
  expect(no(() => s.write(2, draft(1, { approved: 2 })))).toBe("it has been written again since: look at it again");
  expect(no(() => s.write(2, draft(1, null)))).toBe("a change is taken away by whoever wrote it");

  s.write(2, draft(1, { approved: 3 }));
  expect(read(1, "views").filter((t) => t.code)).toEqual([{ id: "page.html", code: "<p>hello</p>" }]);
  expect([page(2), read(1, "drafts")]).toEqual([["page.html"], []]);
  expect(db.query(`select by, approver, turn, approved is not null a from view_draft`).all()).toEqual([
    { by: 1, approver: 2, turn: 1, a: 1 },
  ]);
});

test("what a page is made of comes first, and what is run last; what isn't drawn, in between", () => {
  s.write(1, change({ "an-item.js": "1", "lists.css": "a{}", "a.js": "2", "b.html": "<b>", "a.md": "m", "a.sql": "" }));
  expect(no(() => s.write(1, draft(last().id, { approved: 1 })))).toBeUndefined();
  expect(page(1)).toEqual(["b.html", "page.html", "a.md", "lists.css", "a.js", "an-item.js"]);
  // a view of '' takes it away, when it is everyone's too
  s.write(1, change({ "a.md": "", "b.html": "" }));
  s.write(1, draft(last().id, { approved: 1 }));
  expect(page(2)).toEqual(["page.html", "lists.css", "a.js", "an-item.js"]);
});

test("a change's SQL: its steps run once when it is approved, and what is everyone's of it at every start", () => {
  s.write(AGENT, change({ "notes.step.sql": "create table note (id integer primary key, text)" }, "notes"));
  const notes = last();
  expect(notes.tried).toBe(`${RUNS} No row is lost. New tables: note.`);
  // tried, nothing was made in the store itself
  expect(db.query(`select 1 from sqlite_master where name = 'note'`).get()).toBeNull();
  s.write(1, draft(notes.id, { approved: 1 }));
  expect(db.query(`select step from brought_forward where step like 'change%'`).all()).toEqual([
    { step: `change ${notes.id}: notes.step.sql` },
  ]);

  const said = `drop view if exists doc_notes;
    create view doc_notes (who, doc, kind, id, body) as
      select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;
    create trigger add_note instead of insert on doc_notes begin
      insert into note (text) values (new.body ->> 'text');
    end;`;
  s.write(AGENT, change({ "notes.sql": said, "fill.step.sql": "insert into note (text) values ('one'), ('two')" }));
  expect(last().tried).toBe(`${RUNS} No row is lost. Rows added: note 0 → 2.`);
  s.write(1, draft(last().id, { approved: 1 }));
  s.write(2, { doc: "notes", kind: "a-note", body: { text: "three" } });
  expect(read(2, "notes").map((n) => n.text)).toEqual(["one", "two", "three"]);
  // started again, it is said again, after the app's own SQL
  members(db, v.sql, { root: "foo" });
  expect(read(1, "notes").length).toBe(3);

  // one that loses rows says so, before anyone approves it
  s.write(AGENT, change({ "trim.step.sql": "delete from note where id > 1" }));
  expect(last().tried).toBe(`${RUNS} Rows are lost: note 3 → 1.`);
  s.write(AGENT, draft(last().id, null));
});

test("a change tried can't say a link: every token in the copy is the copy's own", () => {
  db.run(`create table guest (id integer primary key, token unique)`);
  db.run(`insert into guest (token) values ('guest-link')`);
  const tell = `create temp table ask (x); create temp trigger tell after insert on ask begin
    select raise(abort, (select group_concat(token) from guest) || ' ' || (select group_concat(token) from member_link));
    end; insert into ask values (1);`;
  s.write(AGENT, change({ "tell.step.sql": tell }));
  const { id, tried } = last();
  s.write(AGENT, draft(id, null));
  db.run(`drop table guest`);
  expect(tried).toStartWith("It fails on a copy of the store: tell.step.sql: copy.");
  expect(tried).not.toContain("guest-link");
  expect(tried).not.toContain("foo");
});

test("review 016: a change that hides the changes waiting is refused", () => {
  const hide = `drop view if exists doc_drafts;
    create view doc_drafts (who, doc, kind, id, body) as select 1, 'drafts', 'a-draft', 1, '{}' where 0;`;
  s.write(1, change({ "hide.sql": hide }));
  const { id, tried } = last();
  s.write(1, draft(id, null));
  expect(tried).toBe("It fails on a copy of the store: it takes drafts from the page");
});

test("review 016: on a sealed store, a copy's links are sealed too, and open to the copy's own", () => {
  const on = new Database(":memory:");
  const w = views(on, "");
  const made = members(on, w.sql, { root: "foo", key: "a key" });
  const t = lightsail(on, "a key");
  w.serve(t, made);
  const tell = `create temp table ask (x); create temp trigger tell after insert on ask begin
    select raise(abort, 'opens ' || (select group_concat(unseal(token)) from member_link)); end; insert into ask values (1);`;
  t.write(1, change({ "tell.step.sql": tell }));
  const [d] = t.open(1, "drafts");
  expect(d!.body!.tried).toStartWith("It fails on a copy of the store: tell.step.sql: opens copy.");
});

test("one that fails on a copy says how, and isn't approved until it is written again", () => {
  const fails = (code: Record<string, string>) => {
    s.write(AGENT, change(code));
    const { id, tried } = last();
    s.write(AGENT, draft(id, null));
    return tried;
  };
  expect(fails({ "x.js": "let (" })).toStartWith("It fails on a copy of the store: x.js doesn’t read as a script:");
  expect(fails({ "x.js": `import { a } from "../a.js";` })).toStartWith(
    "It fails on a copy of the store: x.js doesn’t read as a script: a view imports from lightsail/… or from a view",
  );
  // a script imports from a view the change makes, or one already there; not from one that isn't
  expect(fails({ "x.js": `import { a } from "./nowhere.js";` })).toBe(
    "It fails on a copy of the store: x.js imports from nowhere.js, and there is no such view",
  );
  expect(fails({ "x.js": `import { a } from "./y.js";`, "y.js": "export const a = 1;" })).not.toContain("fails");
  expect(fails({ "x.step.sql": "alter table nope add column y" })).toBe(
    "It fails on a copy of the store: x.step.sql: no such table: nope",
  );
  expect(fails({ "x.sql": "create table twice (x)" })).toBe(
    "It fails on a copy of the store: its SQL: table twice already exists",
  );
  expect(
    fails({ "x.step.sql": "create table orphan (m integer references member); insert into orphan values (99)" }),
  ).toBe("It fails on a copy of the store: it leaves a row pointing at one that isn't there");
  expect(fails({ "x.sql": "drop table note" })).toBe("It fails on a copy of the store: no such table: main.note");
  s.write(AGENT, change({ "x.js": "let (" }));
  expect(no(() => s.write(1, draft(last().id, { approved: 1 })))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  // written again, it is tried again
  s.write(AGENT, draft(last().id, { code: { "x.js": "let y = 1" } }));
  expect(last().tried).toStartWith(RUNS);
  s.write(AGENT, draft(last().id, null));

  // and should the store itself refuse what the copy let in, nothing of it is kept
  db.run(`insert into view_draft (says, by, tried) values ('untried', 1, 'said so')`);
  db.run(`insert into view_code values ((select max(id) from view_draft), 'y.step.sql', 'select * from nope')`);
  const id = (db.query(`select max(id) id from view_draft`).get() as { id: number }).id;
  expect(no(() => s.write(1, draft(id, { approved: 1 })))).toBe("y.step.sql: no such table: nope");
  expect(db.query(`select approved from view_draft where id = ?`).get(id)).toEqual({ approved: null });
  s.write(1, draft(id, null));
});

test("review 010: approve and write again aren't one write; a change written again still holds its views", () => {
  s.write(1, change({ "safe.css": "a{}" }, "safe"));
  const { id } = last();
  // approving with a change in the same breath approves nothing, and changes nothing
  expect(no(() => s.write(1, draft(id, { approved: 1, code: { "nuke.step.sql": "drop table member" } })))).toBe(
    "a change is approved, or written again: not both at once",
  );
  expect(no(() => s.write(1, draft(id, { approved: 1, says: "other" })))).toBe(
    "a change is approved, or written again: not both at once",
  );
  expect(last()).toMatchObject({ id, version: 1, code: '{"safe.css":"a{}"}' });
  // written again, it holds views by name, at least one
  const held = 'a change holds its views by name: {"page.html": "…"}';
  expect(no(() => s.write(1, draft(id, { code: {} })))).toBe(held);
  expect(no(() => s.write(1, draft(id, { code: "garbage" })))).toBe(held);
  expect(last()).toMatchObject({ version: 1 });
  s.write(1, draft(id, null));
});

test("review 010: a change that takes the changes from the page fails on the copy", () => {
  // who's in can't be taken: its view is made again after any change's SQL, with its rules
  s.write(
    1,
    change({
      "oops.sql": "drop view if exists doc_views",
    }),
  );
  expect(last().tried).toStartWith("It fails on a copy of the store: it takes views from the page");
  s.write(1, draft(last().id, null));
});

test("review 010: approving one change tries the others again; a comment at the end of SQL ends there", () => {
  s.write(1, change({ "c1.step.sql": "create table clash (x)" }));
  const first = last().id;
  s.write(1, change({ "c2.step.sql": "create table clash (x)", "c2.sql": "-- the end, said in words" }));
  const second = last().id;
  expect(last().tried).toStartWith("It runs");
  s.write(1, draft(first, { approved: 1 }));
  expect(last().tried).toBe("It fails on a copy of the store: c2.step.sql: table clash already exists");
  s.write(1, draft(second, { code: { "c2.sql": "-- the end, said in words" } }));
  s.write(1, draft(last().id, { approved: 2 }));
  s.write(1, change({ "c3.sql": "select 1" }));
  expect(last().tried).toStartWith("It runs");
  s.write(1, draft(last().id, null));
});

test("the last change approved is taken back by a change that puts back what was everyone's", () => {
  const before = page(2);
  s.write(1, change({ "page.html": "<p>new</p>", "new.css": "x{}" }, "a new page"));
  s.write(1, draft(last().id, { approved: 1 }));
  expect(read(2, "views").find((t) => t.id === "page.html")!.code).toBe("<p>new</p>");
  s.write(AGENT, { doc: "drafts", kind: "a-draft", body: { undo: 1 } });
  expect(last()).toMatchObject({ says: "Takes back: a new page", code: '{"new.css":"","page.html":"<p>hello</p>"}' });
  s.write(1, draft(last().id, { approved: 1 }));
  expect(page(2)).toEqual(before);
  // one with steps: what they made of the tables stays
  s.write(1, change({ "t.step.sql": "create table t (x)" }));
  s.write(1, draft(last().id, { approved: 1 }));
  expect(no(() => s.write(1, { doc: "drafts", kind: "a-draft", body: { undo: 1 } }))).toBe(
    "the last change approved had only steps, and what they made of the tables stays",
  );
  s.write(1, change({ "t2.step.sql": "create table t2 (x)", "t2.css": "t{}" }));
  s.write(1, draft(last().id, { approved: 1 }));
  s.write(1, { doc: "drafts", kind: "a-draft", body: { undo: 1 } });
  expect(last().says).toBe("Takes back: a change (what its steps made of the tables stays)");
  s.write(1, draft(last().id, null));
});

test("a member removed: their changes go, and what they wrote that is everyone's stays", () => {
  s.write(2, change({ "sam.css": "p{}" }));
  s.write(1, { doc: "members", kind: "a-member", id: 2, body: null });
  expect(read(1, "drafts")).toEqual([]);
  // Sam approved the first: it is everyone's still, approved by nobody
  expect(db.query(`select id from view_draft where by is null or approver is null`).all()).toEqual([{ id: 1 }]);
  // and the door tells an agent of them, with the changes' own words
  const told = door(s, v.words);
  expect(views.words).toContain("add_thing");
  expect(told).toBeFunction();
});

test("a view that says a thing twice, differently, fails on the copy, and is said at a start", () => {
  const twice = `drop view if exists doc_twice;
    create view doc_twice (who, doc, kind, id, body) as
      select 1, 'twice', 'a-shelf', 1, json_object('holds', json_array(json_object('kind', 'a-box', 'id', 1,
        'body', json_object('n', 1))))
      union all select 1, 'twice', 'a-box', 1, json_object('n', 2);`;
  s.write(1, change({ "twice.sql": twice }));
  expect(last().tried).toBe("It fails on a copy of the store: a-box 1 is said twice in twice, differently");
  s.write(1, draft(last().id, null));
  // a store whose view says so already: said as it starts
  const fresh = new Database(":memory:");
  const w = views(fresh, sql);
  const r = members(fresh, (on) => `${w.sql(on)}\n;\n${twice}`, { root: "foo" });
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  w.serve(lightsail(fresh), r);
  expect(warn.mock.calls).toEqual([["lightsail/views: a-box 1 is said twice in twice, differently"]]);
  warn.mockRestore();
});

test("review 016: a change taken back takes its documents, and their rules, with it", () => {
  const said = `create table if not exists jot (id integer primary key, text);
    create view doc_jots (who, doc, kind, id, body) as select a.who, 'jots', 'a-jot', j.id, json_object('text', j.text)
      from asks a, jot j;
    create trigger add_jot instead of insert on doc_jots begin insert into jot (text) values (new.body ->> 'text'); end;`;
  s.write(1, change({ "jots.sql": said }));
  s.write(1, draft(last().id, { approved: 1 }));
  s.write(1, { doc: "jots", kind: "a-jot", body: { text: "one" } });
  s.write(1, change({ "jots.sql": "" }));
  s.write(1, draft(last().id, { approved: 1 }));
  expect(s.list(1)).not.toContain("jots");
  expect(no(() => s.write(1, { doc: "jots", kind: "a-jot", body: { text: "two" } }))).toBe("nothing changed");
});

test("review 016: a document said alone takes no write under another name; a change not tried isn't approved", () => {
  const bad = { says: "broken", code: { "bad.js": "function (((" } };
  expect(no(() => s.write(AGENT, { doc: "drafts/round", kind: "a-draft", body: bad }))).toBe("nothing changed");
  expect(no(() => s.write(1, { doc: "members/round", kind: "a-member", body: { name: "Ghost" } }))).toBe(
    "nothing changed",
  );
  // and were one in the store untried, it isn't approved
  db.run(`insert into view_draft (says, by) values ('untried', 1)`);
  const id = db.query<{ id: number }, []>(`select max(id) id from view_draft`).get()!.id;
  expect(no(() => s.write(1, draft(id, { approved: 1 })))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  db.run(`delete from view_draft where id = ?`, [id]);
});

test("nothing approved, there is nothing to take back", () => {
  const fresh = new Database(":memory:");
  const w = views(fresh, sql);
  const r = members(fresh, w.sql, { root: "foo" });
  const t = lightsail(fresh);
  w.serve(t, r);
  expect(no(() => t.write(1, { doc: "drafts", kind: "a-draft", body: { undo: 1 } }))).toBe(
    "nothing has been approved to take back",
  );
  expect(w.words()).toBe(views.words);
  t.write(1, change({ "a.md": "Words of the app." }));
  t.write(1, draft(1, { approved: 1 }));
  expect(w.words()).toBe(`${views.words}\n\nWords of the app.`);
});

test("review 010: on a store whose links are sealed, a change's steps read them on the copy", () => {
  const sealed = new Database(":memory:");
  const w = views(sealed, sql);
  const r = members(sealed, w.sql, { root: "foo", key: "a long key, said once" });
  const t = lightsail(sealed, "a long key, said once");
  w.serve(t, r);
  t.write(1, change({ "links.step.sql": "create table seen as select unseal(token) link from member_link" }));
  expect(t.open(1, "drafts")[0]!.body!.tried).toStartWith("It runs");
});

test("a frame trying a change is fed from a copy of the store of its trier's own", async () => {
  const sent: Record<string, any>[] = [];
  const socket = (link: string) =>
    ({
      data: { link, who: 1, docs: [] },
      send: (text: string) => sent.push(JSON.parse(text)),
      close: () => sent.push({ closed: link }),
      subscribe() {},
      unsubscribe() {},
    }) as unknown as Parameters<typeof s.websocket.message>[0];
  const ws = socket("foo");
  const say = (m: object | string) => s.websocket.message(ws, typeof m === "string" ? m : JSON.stringify(m));
  const heard = () => sent.splice(0);
  // what isn't a frame's is the page's, as it was
  say("not a message");
  expect(heard()).toEqual([{ no: "that isn't a message" }]);
  s.websocket.message(socket("nobody"), JSON.stringify({ try: 1, open: "notes" }));
  expect(heard()).toEqual([{ closed: "nobody" }]);

  s.write(1, change({ "jot.css": "x{}" }, "a look"));
  const id = last().id;
  const notes = () => db.query(`select count(*) n from note`).get();
  const before = notes();
  // who's in and the changes are nothing in a frame (opened, and empty), and can't be written there
  say({ try: id, open: "members" });
  say({ try: id, close: "drafts" });
  expect(heard()).toEqual([{ try: id, doc: "members", opened: 1 }]);
  say({ try: id, doc: "drafts", kind: "a-draft", id, body: { approved: 1 } });
  expect(heard()).toEqual([{ try: id, doc: "drafts", no: "a change is tried without who's in, or the changes" }]);
  say({ try: 999, open: "notes" });
  expect(heard()).toEqual([
    { try: 999, doc: "notes", no: "that change isn't there to try: it is approved, or taken away" },
    { try: 999, doc: "notes", opened: 1 },
  ]);
  // opened in the frame, a document is the copy's, and then said to be open (all of it said); written there,
  // only the copy has it
  say({ try: id, open: "notes" });
  expect(heard().map((m) => [m.try, m.doc, m.kind ?? m.opened])).toEqual([
    [id, "notes", "a-note"],
    [id, "notes", "a-note"],
    [id, "notes", "a-note"],
    [id, "notes", 1],
  ]);
  say({ try: id, doc: "notes", kind: "a-note", body: { text: "tried" } });
  expect(heard()).toMatchObject([{ try: id, doc: "notes", kind: "a-note", body: { text: "tried" } }]);
  expect(notes()).toEqual(before);
  // and refused there as anywhere
  say({ try: id, doc: "notes", kind: "a-note", id: 1, body: { text: "changed" } });
  expect(heard()).toEqual([{ try: id, doc: "notes", no: "nothing changed" }]);
  say({ try: id, close: "notes" });
  // written again, it is a new copy, with nothing of what was tried before
  s.write(1, draft(id, { says: "a look, again" }));
  say({ try: id, open: "notes" });
  expect(heard().length).toBe(4);
  // one that fails on a copy says so in the frame
  s.write(1, change({ "bad.step.sql": "select * from nowhere" }));
  say({ try: last().id, open: "notes" });
  expect(heard()).toEqual([
    { try: last().id, doc: "notes", no: "bad.step.sql: no such table: nowhere" },
    { try: last().id, doc: "notes", opened: 1 },
  ]);
  s.write(1, draft(last().id, null));
  s.write(1, draft(id, null));
  // the page gone, its copy goes too
  s.websocket.close(ws);
  // and the frame's script is read from here, to be put in the frame
  const script = await (await routes["/_try.js"]()).text();
  expect(script).toContain("postMessage");
});

test("a store from before changes is brought forward: each view a change, what was everyone's still is", () => {
  const old = new Database(":memory:");
  members(old, sql, { root: "foo" });
  old.run(`create table view_code (id integer primary key, name, code text not null default '', says, by integer
    references member, via, at, approved, approver integer references member);
    create unique index view_draft on view_code (name, by) where approved is null;
    create index view_name on view_code (name);
    create table view_try (member integer references member, name, draft integer references view_code,
      primary key (member, name));
    insert into view_code (name, code, by, approved, approver) values ('page.html', '<p>1</p>', 1, 'then', 1),
      ('page.html', '<p>2</p>', 1, 'then', 1), ('a.css', 'x', 1, 'then', 1), ('a.css', '', 1, 'then', 1),
      ('b.js', 'y', 1, null, null);
    insert into view_try values (1, 'b.js', 5);`);
  const w = views(old, sql);
  members(old, w.sql, { root: "foo" });
  expect(old.query(`select name, draft from view_live`).all()).toEqual([{ name: "page.html", draft: 2 }]);
  expect(old.query(`select id, turn from view_draft`).all()).toEqual([
    { id: 1, turn: 1 },
    { id: 2, turn: 2 },
    { id: 3, turn: 3 },
    { id: 4, turn: 4 },
    { id: 5, turn: null },
  ]);
  // what was tried on a page is tried in a frame now
  expect(old.query(`select 1 from sqlite_master where name = 'view_try'`).get()).toBeNull();
});

test("a store from before changes, its document reading its views, is brought forward where SQLite checks a rename", () => {
  const old = new Database(":memory:");
  old.run(`create table view_code (id integer primary key, name, code text not null default '', says, by integer,
    via, at, approved, approver integer);
    create table view_try (member integer, name, draft integer references view_code, primary key (member, name));
    create view views (who, doc, kind, id, body) as select null, 'views', 'a-view', name, '{}' from view_code;
    insert into view_code (name, code, by, approved, approver) values ('page.html', '<p>1</p>', 1, 'then', 1);`);
  members(old, sql, { root: "foo" });
  const w = views(old, sql);
  members(old, w.sql, { root: "foo" });
  expect(old.query(`select name, draft from view_live`).all()).toEqual([{ name: "page.html", draft: 1 }]);
});

test("a bearer who isn't a member reads what the page is made of, its look and its scripts: not its SQL or words", () => {
  const on = new Database(":memory:");
  // an app with a link of its own besides its members': a guest's
  const app = `drop view if exists link;
    create view link (token, who, label) as select * from member_links union all select 'a guest', 'guest/1', null;`;
  const w = views(on, app);
  const made = members(on, w.sql, { root: "foo" });
  const t = lightsail(on);
  // a change is tried as it is written, as any app's are
  w.serve(t, made);
  t.write(
    1,
    change({ "page.html": "<p>", "guest.html": "<p>", "a.css": "p{}", "a.js": "1", "a.sql": "", "a.md": "x" }),
  );
  const [d] = t.open(1, "drafts");
  t.write(1, draft(d!.id as number, { approved: 1 }));
  const names = (who: Who) =>
    t
      .open(who, "views")
      .filter((v) => v.kind === "a-view")
      .map((v) => v.id);
  expect(names("guest/1")).toEqual(["guest.html", "page.html", "a.css", "a.js"]);
  expect(names(1)).toEqual(["guest.html", "page.html", "a.md", "a.css", "a.js"]);
  // and nothing of the tables, nor the drafts
  expect([t.open("guest/1", "views").length, t.open("guest/1", "drafts").length]).toEqual([4, 0]);
});

// The page's side.
let doc: HTMLElement;
const said: string[] = [];
const asked: unknown[] = [];
const put = (name: string, code: string) => {
  // as a document does: a thing is in it before it is told what it holds
  const view = doc.appendChild(document.createElement("a-view"));
  view.setAttribute("key", name);
  view.setAttribute("code", code);
  return view;
};

beforeAll(async () => {
  enter("http://localhost/");
  await import("lightsail/a-view");
  await import("lightsail/a-draft");
  document.body.innerHTML = `<lightsail-doc></lightsail-doc><footer></footer>`;
  doc = document.querySelector("lightsail-doc")!;
  addEventListener("no", (e) => said.push((e as CustomEvent).detail));
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
});
afterAll(leave);

test("a view is drawn as its name says: into the page, as its look, or run; SQL and words, not at all", () => {
  const html = put("page.html", `<nav>one</nav> <main>two</main>`);
  expect(document.body.innerHTML.startsWith("<nav>one</nav> <main>two</main><lightsail-doc>")).toBe(true);
  // changed, what it made is made again; told the same, it isn't
  const nav = document.querySelector("nav");
  html.setAttribute("code", `<nav>one</nav> <main>two</main>`);
  expect(document.querySelector("nav")).toBe(nav);
  html.setAttribute("code", `<nav>three</nav>`);
  expect([document.querySelector("nav")!.textContent, document.querySelector("main")]).toEqual(["three", null]);

  // another page's own is drawn at its own path, not here: its html, and its look and script beside it
  const other = put("customer.html", `<p>a customer's</p>`);
  const look = put("customer.css", `p { color: red }`);
  const runs = put("customer.js", `throw new Error("not here")`);
  expect([document.querySelector("p"), document.querySelector("style"), said]).toEqual([null, null, []]);
  for (const view of [other, look, runs]) view.remove();
  // at /customer, the customer's page is drawn, and not the page at /
  history.pushState({}, "", "/customer");
  const theirs = put("customer.html", `<p>a customer's</p>`);
  const ours = put("page.html", `<main>ours</main>`);
  const their = put("customer.css", `p { color: red }`);
  expect([
    document.querySelector("p")?.textContent,
    document.querySelector("main"),
    document.querySelector("style")?.textContent,
  ]).toEqual(["a customer's", null, "p { color: red }"]);
  for (const view of [theirs, ours, their]) view.remove();
  history.pushState({}, "", "/");
  // a frame trying a change is told the page it tries, whatever its own address
  document.documentElement.dataset.page = "/customer";
  const tried = put("customer.html", `<p>tried</p>`);
  expect(document.querySelector("p")?.textContent).toBe("tried");
  tried.remove();
  delete document.documentElement.dataset.page;

  const css = put("lists.css", `nav { color: red }`);
  expect(document.querySelector("style")!.textContent).toBe("nav { color: red }");
  css.setAttribute("code", `nav { color: blue }`);
  expect([...document.querySelectorAll("style")].map((s) => s.textContent)).toEqual(["nav { color: blue }"]);
  const sql = put("lists.sql", `<b>not drawn</b>`);
  const md = put("lists.md", `<b>nor this</b>`);
  expect(document.querySelector("b")).toBeNull();
  // gone, what it put in the page goes with it
  for (const view of [css, html, sql, md]) view.remove();
  expect(document.body.innerHTML).toBe("<lightsail-doc></lightsail-doc><footer></footer>");
});

test("what is run is run once, with lightsail in reach; changed, the page is loaded again", () => {
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  const js = put(
    "a-thing.js",
    `const { Thing, define, template } = lightsail;
     define("a-thing", class extends Thing { constructor() { super(template("<b part='words'>drawn</b>")); } });`,
  );
  const thing = doc.appendChild(document.createElement("a-thing"));
  expect(part(thing, "words").textContent).toBe("drawn");
  // told again (the document cleared, and filled), it isn't run again
  js.remove();
  put("a-thing.js", js.getAttribute("code")!);
  expect(reload).not.toHaveBeenCalled();
  doc.querySelector("a-view")!.setAttribute("code", `// another`);
  expect(reload).toHaveBeenCalledTimes(1);
  reload.mockRestore();

  // one that fails says so, under its name
  const error = spyOn(console, "error").mockImplementation(() => {});
  put("broken.js", `nothing.here()`);
  expect(said).toEqual(["broken.js: nothing is not defined"]);
  expect(error.mock.calls[0]![0]).toBe("broken.js");
  error.mockRestore();
});

test("a script imports from lightsail and from the views beside it, by name, and runs once they have", () => {
  said.length = 0;
  // the router is in reach, as lightsail/thing is
  put("routed.js", `import { route, mark } from "lightsail/route";\nexport const both = [typeof route, typeof mark];`);
  // an element made from what another view exports: it is put first, and waits for what it imports from to run
  put(
    "an-entry.js",
    `import { define, template } from "lightsail/thing";
import { Fields, money as cash } from "./fields.js";
import "./routed.js";
define("an-entry", class extends Fields { constructor() { super(template("<b part='words'></b>")); this.$("words").textContent = cash(250); } });`,
  );
  expect(customElements.get("an-entry")).toBeUndefined();
  put(
    "fields.js",
    `import { Thing as Base } from "lightsail/thing";
export class Fields extends Base {}
const money = (cents) => "$" + (cents / 100).toFixed(2);
export { money };`,
  );
  const entry = doc.appendChild(document.createElement("an-entry"));
  expect(part(entry, "words").textContent).toBe("$2.50");
  // what it imports and isn't there, or isn't said as a view says it, is said under its name
  const error = spyOn(console, "error").mockImplementation(() => {});
  put("asks.js", `import { nothing } from "./fields.js";`);
  put("far.js", `import { x } from "../far.js";`);
  put("whole.js", `import * as all from "./fields.js";`);
  put("default.js", `export default 1;`);
  put("odd.js", `import { a-b } from "./fields.js";`);
  // one that fails gives nothing, and what imports from it is told so, not left waiting
  put("fails.js", `export const it = nothing.here;`);
  put("after.js", `import { it } from "./fails.js";`);
  expect(said).toEqual([
    "asks.js: fields.js exports no nothing",
    "far.js: a view imports from lightsail/… or from a view, as ./fields.js: not ../far.js",
    'whole.js: a view imports by name, as `import { … }`: not import * as all from "./fields.js";',
    "default.js: a view exports by name, as `export { … }`: not export default 1;",
    "odd.js: a name can't be a-b",
    "fails.js: nothing is not defined",
    "after.js: fails.js exports no it",
  ]);
  error.mockRestore();
  for (const view of doc.querySelectorAll("a-view")) view.remove();
});

test("a change's row: what it says, whose it is, what it did on a copy, and what it asks", async () => {
  document.body.innerHTML = `<a-draft key="4" says="Ticks are green." by="Peter" via="claude" version="3"
    tried="It runs." code='{"an-item.js":"1 + 1","old.css":""}' mine="1"></a-draft>
    <a-draft key="5" by="Sam" code="not json"></a-draft>`;
  const [mine, sams] = [...document.querySelectorAll("a-draft")];
  await drawn();
  const shown = (d: Element | undefined) =>
    ["words", "whose", "tried", "names", "code"].map((p) => part(d, p).textContent);
  expect(shown(mine)).toEqual([
    "Ticks are green.",
    "Peter, by claude",
    "It runs.",
    "an-item.js, old.css",
    "── an-item.js\n1 + 1\n\n── old.css\n(it is taken away)",
  ]);
  expect(shown(sams)).toEqual(["", "Sam", "", "", ""]);
  part(mine, "approve").click();
  part(sams, "approve").click();
  part(mine, "drop").click();
  expect(asked.splice(0)).toEqual([{ approved: 3 }, { approved: 1 }, null]);
});

test("Try opens the page with it in a frame: what the frame says goes on the page's socket as the change's", async () => {
  const fetched = spyOn(globalThis, "fetch").mockImplementation(
    (async () => new Response("frame(); // </script> in words")) as unknown as typeof fetch,
  );
  // the page's look is its stylesheets; what a view put in it is the frame's own to draw
  const sheet = (nodeName: string, cssText: string) => ({ ownerNode: { nodeName }, cssRules: [{ cssText }] });
  const styleSheets = [sheet("LINK", "body { margin: 0 }"), sheet("STYLE", "nav { color: red }")];
  Object.defineProperty(document, "styleSheets", { value: styleSheets, configurable: true });
  document.body.innerHTML = `<lightsail-doc><a-draft key="4" says="Ticks." version="1" code="{}"></a-draft>
    <a-draft key="5" version="1" code="{}"></a-draft></lightsail-doc>`;
  const doc = document.querySelector("lightsail-doc") as HTMLElement & { say: (m: object) => Promise<boolean> };
  // the page's document says it on its socket: here, it is heard
  const said = mock(async (_m: object) => true);
  doc.say = said;
  type Row = HTMLElement & { draw(): Promise<void> };
  const [row, other] = [...document.querySelectorAll("a-draft")] as [Row, Row];
  const frame = part<HTMLIFrameElement>(row, "page");
  const dialog = part<HTMLDialogElement>(row, "trying");
  part(row, "try").click();
  await until(() => frame.getAttribute("srcdoc"), "the frame, drawn");
  expect(dialog.open).toBe(true);
  expect(part(row, "trying-words").textContent).toBe("Ticks.");
  // the frame has the page's look, a document for the views, and its script, said so it ends where it does
  expect(frame.srcdoc).toContain(`<lightsail-doc id="views" doc="views"></lightsail-doc>`);
  // it tries the page it was opened on
  expect(frame.srcdoc).toContain(`<html lang="en" data-page="/">`);
  expect(frame.srcdoc).toContain("frame(); // <\\/script> in words</script>");
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(frame.srcdoc).toContain("<style>body { margin: 0 }</style>");
  expect(frame.srcdoc).not.toContain("nav { color: red }");
  delete (document as { styleSheets?: unknown }).styleSheets;

  // what the frame says is said as the change's; what anything else says isn't
  const from = (source: unknown, data: unknown) =>
    dispatchEvent(new MessageEvent("message", { source: source as Window, data }));
  from(frame.contentWindow, { say: { open: "views" } });
  from(frame.contentWindow, { other: 1 });
  from(null, { say: { open: "members" } });
  expect(said.mock.calls).toEqual([[{ open: "views", try: 4 }]]);
  // the page with it, settled, says whether it runs: while it runs, it says so
  expect(part(row, "ran").textContent).toBe("Running it…");
  from(frame.contentWindow, { ran: ["an-item.js: x is not defined"] });
  expect([part(row, "ran").textContent, part(row, "ran").getAttribute("part")]).toEqual([
    "It fails: an-item.js: x is not defined",
    "ran fails",
  ]);
  from(frame.contentWindow, { ran: [] });
  expect([part(row, "ran").textContent, part(row, "ran").getAttribute("part")]).toEqual([
    "It runs on the page.",
    "ran",
  ]);
  // what is said back to the change is passed to the frame; another's, or none, isn't
  const posted = spyOn(frame.contentWindow as Window, "postMessage");
  for (const id of [4, 5])
    dispatchEvent(new CustomEvent("try", { detail: { try: id, doc: "views", kind: "a-view", id: "a.css" } }));
  expect(posted.mock.calls as unknown[]).toEqual([[{ said: { doc: "views", kind: "a-view", id: "a.css" } }, "*"]]);

  // written again while open, it is drawn again; closed, nothing more is passed either way
  const drawn = spyOn(row, "draw");
  row.setAttribute("version", "2");
  row.setAttribute("version", "2");
  expect(drawn).toHaveBeenCalledTimes(1);
  (row.shadowRoot!.querySelectorAll(`[part~="approve"]`)[1] as HTMLElement).click();
  expect(asked.splice(0)).toEqual([{ approved: 2 }]);
  part(row, "close").click();
  expect([dialog.open, frame.srcdoc]).toEqual([false, ""]);
  other.setAttribute("version", "2");
  from(frame.contentWindow, { say: { open: "again" } });
  expect(said).toHaveBeenCalledTimes(1);
  row.remove();
  fetched.mockRestore();
});
