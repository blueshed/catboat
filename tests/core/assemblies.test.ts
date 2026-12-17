// `catboat/assemblies`: assemblies kept in the store. Their rules, on a store with no server: an assembly
// written is its writer's and tried on a copy; approved, its steps run and its migration is said; taken back by an
// assembly. And the page's elements (`catboat/code`, `an-assembly`), in happy-dom with no doc element behind them.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat, type Who } from "catboat";
import { assemblies } from "catboat/assemblies";
import { door } from "catboat/door";
import { files, folder } from "catboat/files";
import { members } from "catboat/members";

import skill from "../../src/door.md" with { type: "text" };
import { drawn, enter, leave, part, until } from "../dom.ts";

const db = new Database(":memory:");
db.run(`pragma foreign_keys = on`);
const sql = "";
const a = assemblies(db, sql);
const remake = members(db, a.sql, { root: "foo" });
const s = catboat(db);
const routes = a.serve(s, remake);
const read = (me: Who, doc: string) => {
  const things = s.open(me, doc);
  s.close(me, [doc]);
  return things.map((t) => ({ key: t.key, ...t.fields }) as Record<string, any>);
};
const page = (me: Who) =>
  read(me, "code")
    .filter((t) => t.code != null)
    .map((t) => t.key);
const assembly = (code: Record<string, string>, says?: string) => ({
  doc: "assemblies",
  kind: "an-assembly",
  fields: { says, code },
});
const edit = (id: number, body: object | null) => ({ doc: "assemblies", kind: "an-assembly", key: id, fields: body });
const last = (me: Who = 1) => read(me, "assemblies").at(-1)!;
const no = (write: () => unknown) => {
  try {
    write();
  } catch (e) {
    return (e as Error).message;
  }
};
const AGENT = "agent/2";
const RUNS = "It runs on a copy of the store, and a start after it.";
/** What a trial says that ran: its words, then how each doc's view is asked (`health`). */
const ran = (words: string) => expect.stringContaining(`${RUNS} ${words} Its doc views, as asked for one doc: `);
// an assembly written is tried after its write is answered: a test waits for it
const settled = () => Bun.sleep(2);

test("an assembly written is on nobody's page, says which agent wrote it, and is tried on a copy", async () => {
  s.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  await settled();
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  await settled();
  s.write(AGENT, assembly({ "page.css": "<p>hi</p>", "hi.css": "p{}" }, "says hello"));
  await settled();
  expect([page(1), page(AGENT), page(2)]).toEqual([[], [], []]);
  expect(read(2, "assemblies")).toEqual([
    {
      key: 1,
      says: "says hello",
      by: "Root",
      via: "claude",
      version: 1,
      tried: ran("No row is lost."),
      mine: 0,
      approves: 1,
      colour: 1,
      code: JSON.stringify({ "hi.css": "p{}", "page.css": "<p>hi</p>" }),
    },
  ]);
  // the store's tables are read beside it, as SQLite keeps them; catboat's own bookkeeping isn't
  expect(
    read(1, "code")
      .filter((t) => t.sql)
      .map((t) => t.key),
  ).toEqual(["member", "member_account", "member_link", "member_session"]);
  // written again, by the person now, it is the same assembly, a version on: its code is what it says now
  s.write(1, edit(1, { code: { "page.css": "<p>hello</p>" } }));
  await settled();
  expect(last(2)).toMatchObject({ key: 1, via: null, version: 2, code: '{"page.css":"<p>hello</p>"}' });
  s.write(1, edit(1, { says: "hello, said better" }));
  await settled();
  expect(last()).toMatchObject({ says: "hello, said better", version: 3, mine: 1 });
  expect(no(() => s.write(2, edit(1, { says: "mine now" })))).toBe("an assembly is written again by whoever wrote it");
});

test("an assembly holds its code by name, each named for what it is: a migration, web components and styles", async () => {
  const held = 'an assembly holds its code by name: {"lists.sql": "…"}';
  for (const body of [{}, { code: "x" }, { code: {} }])
    expect(no(() => s.write(1, { doc: "assemblies", kind: "an-assembly", fields: body }))).toBe(held);
  expect(no(() => s.write(1, edit(1, { code: [1] })))).toBe(held);
  const named = "code is named as lists.sql, aisles.step.sql, an-item.js or lists.css";
  for (const name of ["Page.css", "page", ".js", "a b.css", "x.json"])
    expect(no(() => s.write(1, assembly({ [name]: "x" })))).toBe(named);
  // a page's html and an agent's words are not an assembly's: a page is a web component, and the words its
  // migration's skill doc
  const only =
    "an assembly is a migration, web components and styles: a page is a web component (home-page.js), and what an agent is told is the skill doc of its migration";
  for (const name of ["page.html", "lists.md"]) {
    expect(no(() => s.write(1, assembly({ [name]: "x" })))).toBe(only);
    expect(no(() => s.write(1, edit(1, { code: { [name]: "x" } })))).toBe(only);
  }
  // and in a store that never held one, there is none to take away
  expect(no(() => s.write(1, assembly({ "page.html": "" })))).toBe(only);
});

test("approving is a person's, of the version shown; then every page has it", async () => {
  expect(no(() => s.write(AGENT, edit(1, { approved: 3 })))).toBe("approving is a person's");
  expect(no(() => s.write(2, edit(1, { approved: 2 })))).toBe("it has been written again since: look at it again");
  expect(no(() => s.write(2, edit(1, null)))).toBe("an assembly is taken away by whoever wrote it");

  s.write(2, edit(1, { approved: 3 }));
  await settled();
  expect(read(1, "code").filter((t) => t.code)).toEqual([{ key: "page.css", code: "<p>hello</p>" }]);
  expect([page(2), read(1, "assemblies")]).toEqual([["page.css"], []]);
  expect(db.query(`select by, approver, turn, approved is not null a from assembly`).all()).toEqual([
    { by: 1, approver: 2, turn: 1, a: 1 },
  ]);
  // and for a day, what the last approved says it does is said to every member's page (todo 51)
  const change = () => read(2, "code").filter((t) => t.says);
  expect(change()).toEqual([{ key: 1, says: "hello, said better" }]);
  db.run(`update assembly set approved = '2026-01-01T00:00:00Z' where id = 1`);
  expect(change()).toEqual([]);
  db.run(`update assembly set approved = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') where id = 1`);
});

test("its migrations come first, then its styles, and what is run last", async () => {
  s.write(1, assembly({ "an-item.js": "1", "lists.css": "a{}", "a.js": "2", "b.sql": "select 1", "a.sql": "" }));
  await settled();
  expect(no(() => s.write(1, edit(last().key, { approved: 1 })))).toBeUndefined();
  expect(page(1)).toEqual(["b.sql", "lists.css", "page.css", "a.js", "an-item.js"]);
  // a name given '' takes it away, when it is everyone's too
  s.write(1, assembly({ "b.sql": "", "lists.css": "" }));
  await settled();
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  expect(page(2)).toEqual(["page.css", "a.js", "an-item.js"]);
});

test("an assembly's migration: its steps run once when it is approved, and what is everyone's of it at every start", async () => {
  s.write(AGENT, assembly({ "notes.step.sql": "create table note (id integer primary key, text)" }, "notes"));
  await settled();
  const notes = last();
  expect(notes.tried).toEqual(ran("No row is lost. New tables: note."));
  // tried, nothing was made in the store itself
  expect(db.query(`select 1 from sqlite_master where name = 'note'`).get()).toBeNull();
  s.write(1, edit(notes.key, { approved: 1 }));
  await settled();
  expect(db.query(`select step from brought_forward where step like 'assembly%'`).all()).toEqual([
    { step: `assembly ${notes.key}: notes.step.sql` },
  ]);

  const said = `drop view if exists doc_notes;
    create view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;
    create trigger add_note instead of insert on doc_notes begin
      insert into note (text) values (new.fields ->> 'text');
    end;`;
  s.write(AGENT, assembly({ "notes.sql": said, "fill.step.sql": "insert into note (text) values ('one'), ('two')" }));
  await settled();
  expect(last().tried).toEqual(ran("No row is lost. Rows added: note 0 → 2."));
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  s.write(2, { doc: "notes", kind: "a-note", fields: { text: "three" } });
  await settled();
  expect(read(2, "notes").map((n) => n.text)).toEqual(["one", "two", "three"]);
  // started again, it is said again, after the app's own SQL
  members(db, a.sql, { root: "foo" });
  expect(read(1, "notes").length).toBe(3);

  // one that loses rows says so, before anyone approves it
  s.write(AGENT, assembly({ "trim.step.sql": "delete from note where id > 1" }));
  await settled();
  expect(last().tried).toEqual(ran("Rows are lost: note 3 → 1."));
  s.write(AGENT, edit(last().key, null));
  await settled();
});

test("an assembly tried can't say a link: every token in the copy is the copy's own", async () => {
  db.run(`create table guest (id integer primary key, token unique)`);
  db.run(`insert into guest (token) values ('guest-link')`);
  // each is the copy's own: told only where it is one, refused in words its SQL says
  const tell = `create temp table ask (x); create temp trigger tell after insert on ask begin
    select raise(abort, 'every link is the copy''s') where not exists (select 1 from guest where token not glob 'copy.*')
      and not exists (select 1 from member_link where token not glob 'copy.*');
    select raise(abort, 'one is not') where 1;
    end; insert into ask values (1);`;
  const tried = async (sql: string) => {
    s.write(AGENT, assembly({ "tell.step.sql": sql }));
    await settled();
    const { key: id, tried } = last();
    s.write(AGENT, edit(id, null));
    await settled();
    return tried;
  };
  expect(await tried(tell)).toBe("It fails on a copy of the store: tell.step.sql: every link is the copy's");
  // and words a rule makes of what it reads are not said, nor what SQLite quotes back of it, but what its SQL says
  const said = (words: string) =>
    `create temp table ask (x); create temp trigger tell after insert on ask begin select ${words}; end;
     insert into ask values (1);`;
  expect(await tried(said(`raise(abort, (select group_concat(token) from guest))`))).toBe(
    "It fails on a copy of the store: tell.step.sql: a rule refused it, in words its SQL doesn't say",
  );
  expect(await tried(said(`json_extract('{}', (select token from guest))`))).toBe(
    "It fails on a copy of the store: tell.step.sql: bad JSON path: '…'",
  );
  expect(await tried(said(`json_extract('{}', 'nowhere')`))).toBe(
    "It fails on a copy of the store: tell.step.sql: bad JSON path: 'nowhere'",
  );
  db.run(`drop table guest`);
});

test("review 016: an assembly that hides the assemblies waiting is refused", async () => {
  const hide = `drop view if exists doc_assemblies;
    create view doc_assemblies (who, doc, kind, key, fields) as select 1, 'assemblies', 'an-assembly', 1, '{}' where 0;`;
  s.write(1, assembly({ "hide.sql": hide }));
  await settled();
  const { key: id, tried } = last();
  s.write(1, edit(id, null));
  await settled();
  expect(tried).toBe("It fails on a copy of the store: it takes assemblies from the page");
});

test("review 016: on a sealed store, a copy's links are sealed too, and open to the copy's own; nothing else", async () => {
  const on = new Database(":memory:");
  const w = assemblies(on, "");
  const made = members(on, w.sql, { root: "foo", secret: "a key" });
  const t = catboat(on, "a key");
  w.serve(t, made);
  // something sealed by the store's secret, kept where no link is
  on.run(`create table kept (sealed); insert into kept values (seal('a secret thing'))`);
  const tell = `create temp table ask (x); create temp trigger tell after insert on ask begin
    select raise(abort, 'opens the copy''s') where (select unseal(token) from member_link) glob 'copy.*';
    select raise(abort, 'opens the store''s') where (select unseal(sealed) from kept) is not null;
    select raise(abort, 'opens neither'); end; insert into ask values (1);`;
  for (const [sql, said] of [
    [tell, "opens the copy's"],
    [tell.replace(/select raise\(abort, 'opens the copy''s'\)[^;]*;/, ""), "opens neither"],
  ]) {
    t.write(1, assembly({ "tell.step.sql": sql! }));
    await settled();
    const [d] = t.open(1, "assemblies");
    expect(d!.fields!.tried).toBe(`It fails on a copy of the store: tell.step.sql: ${said}`);
    t.write(1, edit(Number(d!.key), null));
    await settled();
  }
});

test("an assembly is tried after its write is answered, and what it did is told as any change is", async () => {
  const changed = spyOn(s, "changed");
  // answered, it is not yet tried; two written together are tried in one turn, and told once
  s.write(1, assembly({ "later.css": "p{}" }));
  s.write(1, assembly({ "later-too.css": "p{}" }));
  expect(
    read(1, "assemblies")
      .slice(-2)
      .map((t) => t.tried),
  ).toEqual([null, null]);
  await settled();
  expect([last().tried, changed.mock.calls.length]).toEqual([ran("No row is lost."), 1]);
  changed.mockRestore();
  for (const t of read(1, "assemblies").slice(-2)) s.write(1, edit(t.key, null));
  await settled();
});

test("written again, an assembly is tried again only if its code changed: what it says of itself isn't tried", async () => {
  s.write(AGENT, assembly({ "x.css": "p{}" }, "a look"));
  await settled();
  const { key: id } = last();
  db.run(`update assembly set tried = 'It runs, as it did.' where id = ?`, [id]);
  s.write(AGENT, edit(id, { says: "a look, said again" }));
  await settled();
  expect([last().tried, last().version]).toEqual(["It runs, as it did.", 2]);
  s.write(AGENT, edit(id, { code: { "x.css": "p{color:red}" } }));
  await settled();
  expect(last().tried).toStartWith("It runs on a copy");
  s.write(AGENT, edit(id, null));
  await settled();
});

test("one that fails on a copy says how, and isn't approved until it is written again", async () => {
  const fails = async (code: Record<string, string>) => {
    s.write(AGENT, assembly(code));
    await settled();
    const { key: id, tried } = last();
    s.write(AGENT, edit(id, null));
    await settled();
    return tried;
  };
  expect(await fails({ "x.js": "let (" })).toStartWith(
    "It fails on a copy of the store: x.js doesn’t read as a script:",
  );
  expect(await fails({ "x.js": `import { a } from "../a.js";` })).toStartWith(
    "It fails on a copy of the store: x.js doesn’t read as a script: a web component imports from catboat/… or from a script beside it",
  );
  // a script imports from a script the assembly makes, or one already there; not from one that isn't
  expect(await fails({ "x.js": `import { a } from "./nowhere.js";` })).toBe(
    "It fails on a copy of the store: x.js imports from nowhere.js, and there is no such web component",
  );
  expect(await fails({ "x.js": `import { a } from "./y.js";`, "y.js": "export const a = 1;" })).not.toContain("fails");
  // nor a name it doesn't export, nor in a circle, where none would ever run (review 019)
  expect(
    await fails({ "x.js": `import { b } from "./y.js";`, "y.js": "const a = 1;\nexport { a as b, a };" }),
  ).not.toContain("fails");
  expect(await fails({ "x.js": `import { b } from "./y.js";`, "y.js": "export const a = 1;" })).toBe(
    "It fails on a copy of the store: x.js imports b from y.js, and y.js exports no b",
  );
  expect(await fails({ "x.js": `import "./y.js";`, "y.js": `import "./x.js";`, "z.js": `import "./x.js";` })).toBe(
    "It fails on a copy of the store: x.js imports from y.js imports from x.js, in a circle: none of them would run",
  );
  expect(await fails({ "x.js": `import "./x.js";` })).toBe(
    "It fails on a copy of the store: x.js imports from x.js, in a circle: none of them would run",
  );
  expect(await fails({ "x.step.sql": "alter table nope add column y" })).toBe(
    "It fails on a copy of the store: x.step.sql: no such table: nope",
  );
  // a rename checks every view, on a Mac as on Linux, where it runs (review 024)
  db.run(`create table ra (x); create table rb (x); create view rab as select * from ra join rb using (x)`);
  expect(await fails({ "x.step.sql": "drop table rb; alter table ra rename to ra_old" })).toBe(
    "It fails on a copy of the store: x.step.sql: error in view rab: no such table: main.rb",
  );
  db.run(`drop view rab; drop table ra; drop table rb`);
  expect(await fails({ "x.sql": "create table twice (x)" })).toBe(
    "It fails on a copy of the store: its SQL: table twice already exists",
  );
  expect(
    await fails({ "x.step.sql": "create table orphan (m integer references member); insert into orphan values (99)" }),
  ).toBe("It fails on a copy of the store: it leaves a row pointing at one that isn't there");
  expect(await fails({ "x.sql": "drop table note" })).toBe("It fails on a copy of the store: no such table: main.note");
  s.write(AGENT, assembly({ "x.js": "let (" }));
  // while it is tried, it isn't approved; tried and failed, it isn't either
  expect(no(() => s.write(1, edit(last().key, { approved: 1 })))).toBe(
    "it is being tried on a copy of the store: look again in a moment",
  );
  await settled();
  expect(no(() => s.write(1, edit(last().key, { approved: 1 })))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  // written again, it is tried again
  s.write(AGENT, edit(last().key, { code: { "x.js": "let y = 1" } }));
  await settled();
  expect(last().tried).toStartWith(RUNS);
  s.write(AGENT, edit(last().key, null));
  await settled();

  // and should the store itself refuse what the copy let in, nothing of it is kept
  db.run(`insert into assembly (says, by, tried) values ('untried', 1, 'said so')`);
  db.run(`insert into assembly_code values ((select max(id) from assembly), 'y.step.sql', 'select * from nope')`);
  const id = (db.query(`select max(id) id from assembly`).get() as { id: number }).id;
  expect(no(() => s.write(1, edit(id, { approved: 1 })))).toBe("y.step.sql: no such table: nope");
  expect(db.query(`select approved from assembly where id = ?`).get(id)).toEqual({ approved: null });
  s.write(1, edit(id, null));
});

test("review 023: where the app's approvers are nobody yet, approving says so; an agent is said to approve none", async () => {
  const none = new Database(":memory:");
  const w = assemblies(none, "create view approvers (member) as select null where 0;");
  const r = members(none, w.sql, { root: "foo" });
  const t = catboat(none);
  w.serve(t, r);
  t.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  t.write(1, assembly({ "a.css": "a{}" }));
  await settled();
  expect(no(() => t.write(1, edit(1, { approved: 1 })))).toBe("nobody here approves what is everyone's yet");
  expect(t.read(AGENT, "assemblies")[0]!.fields!.approves).toBe(0);
});

test("review 010: approve and write again aren't one write; an assembly written again still holds its code", async () => {
  s.write(1, assembly({ "safe.css": "a{}" }, "safe"));
  await settled();
  const { key: id } = last();
  // approving with a new version in the same breath approves nothing, and changes nothing
  expect(no(() => s.write(1, edit(id, { approved: 1, code: { "nuke.step.sql": "drop table member" } })))).toBe(
    "an assembly is approved, or written again: not both at once",
  );
  expect(no(() => s.write(1, edit(id, { approved: 1, says: "other" })))).toBe(
    "an assembly is approved, or written again: not both at once",
  );
  expect(last()).toMatchObject({ key: id, version: 1, code: '{"safe.css":"a{}"}' });
  // written again, it holds code by name, at least one
  const held = 'an assembly holds its code by name: {"lists.sql": "…"}';
  expect(no(() => s.write(1, edit(id, { code: {} })))).toBe(held);
  expect(no(() => s.write(1, edit(id, { code: "garbage" })))).toBe(held);
  expect(last()).toMatchObject({ version: 1 });
  s.write(1, edit(id, null));
  await settled();
});

test("review 010: an assembly that takes the code from the page fails on the copy", async () => {
  // who's in can't be taken: its view is made again after any assembly's migration, with its rules
  s.write(
    1,
    assembly({
      "oops.sql": "drop view if exists doc_code",
    }),
  );
  await settled();
  expect(last().tried).toStartWith("It fails on a copy of the store: it takes code from the page");
  s.write(1, edit(last().key, null));
  await settled();
});

// A draft's SQL is run before anyone approves it, on a copy in memory: what it could reach besides was the server's
// own files, the live store among them
test("an assembly's SQL reaches no file but the store it is run on, tried or approved", async () => {
  const dir = mkdtempSync(`${tmpdir()}/catboat-reach-`);
  const live = new Database(`${dir}/live.sqlite`);
  live.run(`pragma foreign_keys = on`);
  const a = assemblies(live, "");
  const remake = members(live, a.sql, { root: "foo" });
  const s = catboat(live);
  a.serve(s, remake);
  const root = () => live.query(`select name from member where id = 1`).get();
  const made = () => live.query(`select name, sql from sqlite_master where name not glob 'sqlite_*'`).all();
  const before = made();
  const attach = `attach '${dir}/live.sqlite' as live`;
  const change = `update live.member set name = 'changed' where id = 1`;
  const mine = `update member set name = 'changed' where id = 1`;
  const no_ = (word: string) =>
    `an assembly doesn't say \`${word}\`: its SQL is run on this store alone, all of it or none`;
  for (const [name, sql, word] of [
    ["x.step.sql", `${attach}; ${change};`, "attach"],
    ["x.step.sql", `commit; ${attach}; ${change}; detach live; begin`, "commit"],
    ["x.step.sql", `rollback; ${attach}; ${change}; begin`, "rollback"],
    ["x.step.sql", `end; ${attach}; ${change}; begin`, "end"],
    ["x.step.sql", `vacuum into '${dir}/copy.sqlite'`, "vacuum"],
    ["x.step.sql", `${mine}; begin`, "begin"],
    // ended, what was written before is kept whatever comes after (review 034, finding 1)
    ["x.step.sql", `${mine}; end; savepoint s`, "end"],
    ["x.step.sql", `${mine}; end`, "end"],
    ["x.step.sql", `create trigger t after insert on member begin select 1; end; end; savepoint s; ${mine}`, "end"],
    ["x.sql", `create table trigger (x); end; savepoint s; ${mine}`, "end"],
    ["x.step.sql", `savepoint s; ${mine}; release s`, "savepoint"],
    ["x.step.sql", `release s`, "release"],
    // a pragma may set the server's SQLite, for the live store too (finding 2)
    ["x.sql", `pragma soft_heap_limit = 1024`, "pragma"],
    ["x.sql", `select 1; /* a word */ -- and another\n \ufeffAtTaCh '${dir}/live.sqlite' as live; ${change}`, "attach"],
    // a comment isn't closed by the star that opened it
    ["x.sql", `/*/ ; select ' */ ${attach}; ${change}; -- '`, "attach"],
  ] as const) {
    s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code: { [name]: sql } } });
    await settled();
    const { key, fields } = s.read(1, "assemblies").at(-1)! as { key: number; fields: Record<string, unknown> };
    expect([sql, fields.tried]).toEqual([
      sql,
      `It fails on a copy of the store: ${name === "x.sql" ? "its SQL" : name}: ${no_(word)}`,
    ]);
    // one tried before this was so is refused as it is approved
    live.run(`update assembly set tried = 'It runs', fails = null where id = ?`, [key]);
    expect(no(() => s.write(1, edit(key, { approved: 1 })))).toEndWith(no_(word));
    s.write(1, edit(key, null));
    await settled();
    expect(root()).toEqual({ name: "Root" });
    expect(made()).toEqual(before);
    expect(existsSync(`${dir}/copy.sqlite`)).toBe(false);
    expect(live.query(`pragma soft_heap_limit`).get()).toEqual({ soft_heap_limit: 0 });
  }
  // two pieces, each harmless alone, are read as they are run: one after the other
  s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: { code: { "a.sql": "select 1; /*", "b.sql": `*/ ${attach}; ${change}` } },
  });
  await settled();
  expect((s.read(1, "assemblies").at(-1)!.fields as { tried: string }).tried).toEndWith(no_("attach"));
  s.write(1, edit(s.read(1, "assemblies").at(-1)!.key as number, null));
  // and a comment left open would take in what is run after it, the assemblies' own rules (finding 3)
  s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code: { "z.sql": "select 1; /*" } } });
  await settled();
  expect((s.read(1, "assemblies").at(-1)!.fields as { tried: string }).tried).toBe(
    "It fails on a copy of the store: its SQL: a comment `/*` is never closed by `*/`",
  );
  s.write(1, edit(s.read(1, "assemblies").at(-1)!.key as number, null));
  // and the words are SQL's to use where they begin nothing: a name, a quoted word, a trigger's body
  const fine = `create table if not exists log (id integer primary key, "commit", vacuum_at, note default '; attach ');
    -- ; commit
    create trigger keep after insert on log begin
      update log set note = case when note = ';' then 'begin' else note end where id = new.id;
      select raise(rollback, 'no') where new.note = 'attach';
    end;`;
  s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code: { "log.sql": fine } } });
  await settled();
  const last = s.read(1, "assemblies").at(-1)!;
  expect((last.fields as { tried: string }).tried).toStartWith(RUNS);
  s.write(1, edit(last.key as number, { approved: 1 }));
  live.run(`insert into log (id) values (1)`);
  expect(live.query(`select note from log`).get()).toEqual({ note: "; attach " });
  await settled();
  live.close();
  rmSync(dir, { recursive: true });
});

test("review 010: approving one assembly tries the others again; a comment at the end of SQL ends there", async () => {
  s.write(1, assembly({ "c1.step.sql": "create table clash (x)" }));
  await settled();
  const first = last().key;
  s.write(1, assembly({ "c2.step.sql": "create table clash (x)", "c2.sql": "-- the end, said in words" }));
  await settled();
  const second = last().key;
  expect(last().tried).toStartWith("It runs");
  s.write(1, edit(first, { approved: 1 }));
  await settled();
  expect(last().tried).toBe("It fails on a copy of the store: c2.step.sql: table clash already exists");
  s.write(1, edit(second, { code: { "c2.sql": "-- the end, said in words" } }));
  await settled();
  s.write(1, edit(last().key, { approved: 2 }));
  await settled();
  s.write(1, assembly({ "c3.sql": "select 1" }));
  await settled();
  expect(last().tried).toStartWith("It runs");
  s.write(1, edit(last().key, null));
  await settled();
});

test("the last assembly approved is taken back by an assembly that puts back what was everyone's", async () => {
  const before = page(2);
  s.write(1, assembly({ "page.css": "<p>new</p>", "new.css": "x{}" }, "a new page"));
  await settled();
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  expect(read(2, "code").find((t) => t.key === "page.css")!.code).toBe("<p>new</p>");
  s.write(AGENT, { doc: "assemblies", kind: "an-assembly", fields: { undo: 1 } });
  await settled();
  expect(last()).toMatchObject({ says: "Takes back: a new page", code: '{"new.css":"","page.css":"<p>hello</p>"}' });
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  expect(page(2)).toEqual(before);
  // one with steps: what they made of the tables stays
  s.write(1, assembly({ "t.step.sql": "create table t (x)" }));
  await settled();
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  expect(no(() => s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { undo: 1 } }))).toBe(
    "the last assembly approved had only steps, and what they made of the tables stays",
  );
  s.write(1, assembly({ "t2.step.sql": "create table t2 (x)", "t2.css": "t{}" }));
  await settled();
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { undo: 1 } });
  await settled();
  expect(last().says).toBe("Takes back: an assembly (what its steps made of the tables stays)");
  s.write(1, edit(last().key, null));
  await settled();
});

test("a member removed: their assemblies go, and what they wrote that is everyone's stays", async () => {
  s.write(2, assembly({ "sam.css": "p{}" }));
  await settled();
  s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  await settled();
  expect(read(1, "assemblies")).toEqual([]);
  // Sam approved the first: it is everyone's still, approved by nobody
  expect(db.query(`select id from assembly where by is null or approver is null`).all()).toEqual([{ id: 1 }]);
  // and the door tells an agent of them
  const told = door(s, a.words);
  expect(assemblies.words).toContain("add_thing");
  expect(told).toBeFunction();
});

test("an agent is told the references without what it can't follow, and the door's words with them stay under 40 KB", () => {
  expect(assemblies.words).toContain("# Patterns: a game, a board, a log");
  expect(assemblies.words).not.toContain("## Contents");
  expect(assemblies.words).not.toContain("](");
  // the repository's own paragraphs go, and only they: what follows a contents list is the reference's
  expect(assemblies.words).not.toContain("In catboat's repository");
  expect(assemblies.words).toContain("The examples here are JavaScript, as an assembly's web components are.");
  // a client may read no more of a tool's answer than about 45 KB, and the app's own words go after these
  expect(Buffer.byteLength(skill + assemblies.words)).toBeLessThan(40_000);
});

test("a doc that says a thing twice, differently, fails on the copy, and is said at a start", async () => {
  const twice = `drop view if exists doc_twice;
    create view doc_twice (who, doc, kind, key, fields) as
      select 1, 'twice', 'a-shelf', 1, json_object('holds', json_array(json_object('kind', 'a-box', 'key', 1,
        'fields', json_object('n', 1))))
      union all select 1, 'twice', 'a-box', 1, json_object('n', 2);`;
  s.write(1, assembly({ "twice.sql": twice }));
  await settled();
  // tried, its kind is said, where its SQL says it, and the doc's view; never its key or the doc's name, read from rows
  expect(last().tried).toBe("It fails on a copy of the store: a-box is said twice in a doc of doc_twice, differently");
  s.write(1, edit(last().key, null));
  await settled();
  s.write(1, assembly({ "twice.sql": twice.replace(/'a-box'/g, "'a-' || 'box'").replace(/'twice'/g, "'nowhere'") }));
  await settled();
  expect(last().tried).toBe("It fails on a copy of the store: a thing is said twice in a doc, differently");
  s.write(1, edit(last().key, null));
  await settled();
  // a store whose doc says so already: said as it starts
  const fresh = new Database(":memory:");
  const w = assemblies(fresh, sql);
  const r = members(fresh, (on) => `${w.sql(on)}\n;\n${twice}`, { root: "foo" });
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  w.serve(catboat(fresh), r);
  expect(warn.mock.calls).toEqual([["catboat/assemblies: a-box 1 is said twice in twice, differently"]]);
  warn.mockRestore();
});

test("review 016: an assembly taken back takes its docs, and their rules, with it", async () => {
  const said = `create table if not exists jot (id integer primary key, text);
    create view doc_jots (who, doc, kind, key, fields) as select a.who, 'jots', 'a-jot', j.id, json_object('text', j.text)
      from asks a, jot j;
    create trigger add_jot instead of insert on doc_jots begin insert into jot (text) values (new.fields ->> 'text'); end;`;
  s.write(1, assembly({ "jots.sql": said }));
  await settled();
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  s.write(1, { doc: "jots", kind: "a-jot", fields: { text: "one" } });
  await settled();
  s.write(1, assembly({ "jots.sql": "" }));
  await settled();
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  expect(s.list(1)).not.toContain("jots");
  expect(no(() => s.write(1, { doc: "jots", kind: "a-jot", fields: { text: "two" } }))).toBe("nothing changed");
});

test("review 010: an assembly taken back leaves none of its views or triggers, and every row it kept", async () => {
  const objects = () =>
    db
      .query<{ name: string }, []>(
        `select name from sqlite_master where name in ('scrap', 'scrapped', 'scrap_member_leaves')`,
      )
      .all()
      .map((o) => o.name);
  // a table, a view that is no doc's, and a trigger on a table that isn't its own
  const said = `create table if not exists scrap (id integer primary key, who, text);
    drop view if exists scrapped;
    create view scrapped (who, n) as select who, count(*) from scrap group by who;
    drop trigger if exists scrap_member_leaves;
    create trigger scrap_member_leaves before delete on member begin delete from scrap where who = old.id; end;`;
  s.write(1, assembly({ "scraps.sql": said }));
  await settled();
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  db.run(`insert into scrap (who, text) values (1, 'kept')`);
  expect(objects().sort()).toEqual(["scrap", "scrap_member_leaves", "scrapped"]);
  s.write(1, assembly({ "scraps.sql": "" }));
  await settled();
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  // its view and its trigger are gone, as nothing says them; its table, and what it holds, stay
  expect(objects()).toEqual(["scrap"]);
  expect(db.query(`select text from scrap`).all()).toEqual([{ text: "kept" }]);
});

test("review 016: a doc said alone takes no write under another name; an assembly not tried isn't approved", async () => {
  const bad = { says: "broken", code: { "bad.js": "function (((" } };
  expect(no(() => s.write(AGENT, { doc: "assemblies/round", kind: "an-assembly", fields: bad }))).toBe(
    "nothing changed",
  );
  expect(no(() => s.write(1, { doc: "members/round", kind: "a-member", fields: { name: "Ghost" } }))).toBe(
    "nothing changed",
  );
  // and were one in the store untried, it isn't approved
  db.run(`insert into assembly (says, by) values ('untried', 1)`);
  const id = db.query<{ id: number }, []>(`select max(id) id from assembly`).get()!.id;
  expect(no(() => s.write(1, edit(id, { approved: 1 })))).toBe(
    "it is being tried on a copy of the store: look again in a moment",
  );
  db.run(`delete from assembly where id = ?`, [id]);
});

test("nothing approved, there is nothing to take back", async () => {
  const fresh = new Database(":memory:");
  const w = assemblies(fresh, sql);
  const r = members(fresh, w.sql, { root: "foo" });
  const t = catboat(fresh);
  w.serve(t, r);
  expect(no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { undo: 1 } }))).toBe(
    "nothing has been approved to take back",
  );
  expect(w.words).toBe(assemblies.words);
  // what an agent is told of the app is its migration's: the skill doc, as the one who asks reads it
  t.write(
    1,
    assembly({
      "skill.sql": `create view doc_skill (who, doc, kind, key, fields) as
      select a.who, 'skill', 'a-word', 'app', json_object('text', 'Words of the app.') from asks a`,
    }),
  );
  await settled();
  t.write(1, edit(1, { approved: 1 }));
  await settled();
  expect(t.open(1, "skill").map((x) => x.fields)).toEqual([{ text: "Words of the app." }]);
});

test("an assembly is tried for what it breaks of the web components there, not what was broken before it", async () => {
  const on = new Database(":memory:");
  const w = assemblies(on, sql);
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  const tried = () => t.open(1, "assemblies").at(-1)!.fields!.tried as string;
  t.write(1, assembly({ "fields.js": "export const x = 1;", "use.js": `import { x } from "./fields.js";` }));
  await settled();
  t.write(1, edit(1, { approved: 1 }));
  await settled();
  // what another imports from is taken away, or no longer exports what it imports (review 019)
  t.write(1, assembly({ "fields.js": "" }));
  await settled();
  expect(await tried()).toBe(
    "It fails on a copy of the store: use.js imports from fields.js, and there is no such web component",
  );
  t.write(1, edit(2, { code: { "fields.js": "export const y = 1;" } }));
  await settled();
  expect(await tried()).toBe(
    "It fails on a copy of the store: use.js imports x from fields.js, and fields.js exports no x",
  );
  t.write(1, edit(2, null));
  await settled();
  // one broken already, as a store from before may hold, is no other assembly's fault
  on.run(
    `insert into assembly_code values (1, 'old.js', 'import "./gone.js";'); insert into assembly_live values ('old.js', 1)`,
  );
  t.write(1, assembly({ "new.css": "p{}" }));
  await settled();
  expect(await tried()).toStartWith(RUNS);
  // and a circle there already hides no new one through the same web component (review 020)
  on.run(`insert into assembly_code values (1, 'a.js', 'import "./b.js";'), (1, 'b.js', 'import "./a.js";');
    insert into assembly_live values ('a.js', 1), ('b.js', 1)`);
  t.write(1, assembly({ "a.js": 'import "./b.js";\nimport "./c.js";', "c.js": 'import "./a.js";' }));
  await settled();
  expect(await tried()).toBe(
    "It fails on a copy of the store: a.js imports from c.js imports from a.js, in a circle: none of them would run",
  );
});

test("review 010: on a store whose links are sealed, an assembly's steps read them on the copy", async () => {
  const sealed = new Database(":memory:");
  const w = assemblies(sealed, sql);
  const r = members(sealed, w.sql, { root: "foo", secret: "a long key, said once" });
  const t = catboat(sealed, "a long key, said once");
  w.serve(t, r);
  t.write(1, assembly({ "links.step.sql": "create table seen as select unseal(token) link from member_link" }));
  await settled();
  expect(t.open(1, "assemblies")[0]!.fields!.tried).toStartWith("It runs");
});

test("a frame trying an assembly is fed from a copy of the store of its trier's own", async () => {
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
  // a guest, by an app's own link (a customer's), is no member: they try nothing (review 023)
  const links = (more: string) =>
    db.run(`drop view link; create view link (token, who, label) as select * from member_links${more}`);
  links(` union all select 'guest', 'customer/1', null`);
  s.websocket.message(socket("guest"), JSON.stringify({ try: 1, open: "notes" }));
  expect(heard()).toEqual([{ try: 1, no: "an assembly is tried by a member" }]);
  links("");

  s.write(1, assembly({ "jot.css": "x{}" }, "a look"));
  await settled();
  const id = last().key;
  const notes = () => db.query(`select count(*) n from note`).get();
  const before = notes();
  // who's in is read in a frame, from the copy, as the page will have it (todo 132); the assemblies are nothing
  // there (opened, and empty); neither is written there
  say({ try: id, open: "members" });
  const members = heard();
  expect([members.some((t) => t.kind === "a-member"), members.at(-1)]).toEqual([
    true,
    { try: id, doc: "members", opened: 1 },
  ]);
  say({ try: id, close: "members" });
  say({ try: id, open: "assemblies" });
  say({ try: id, close: "assemblies" });
  expect(heard()).toEqual([{ try: id, doc: "assemblies", opened: 1 }]);
  say({ try: id, doc: "members", kind: "a-member", fields: { name: "Sam" } });
  say({ try: id, doc: "assemblies", kind: "an-assembly", key: id, fields: { approved: 1 } });
  // nor by a write that says it opens something it doesn't name (review 023)
  say({ try: id, doc: "members", open: 0, kind: "a-member", fields: { name: "Ghost" } });
  expect(heard()).toEqual([
    { try: id, doc: "members", no: "an assembly is tried without writing who's in, or the assemblies" },
    { try: id, doc: "assemblies", no: "an assembly is tried without writing who's in, or the assemblies" },
    { try: id, doc: "members", no: "an assembly is tried without writing who's in, or the assemblies" },
  ]);
  say({ try: 999, open: "notes" });
  expect(heard()).toEqual([
    { try: 999, doc: "notes", no: "that assembly isn't there to try: it is approved, or taken away" },
    { try: 999, doc: "notes", opened: 1 },
  ]);
  // opened in the frame, a doc is the copy's, and then said to be open (all of it said); written there,
  // only the copy has it. First, its pass: a frame of no origin sends no cookie, and reads a file by it
  say({ try: id, open: "notes" });
  const [given, ...opened] = heard();
  const pass = String(given?.pass);
  expect(pass).toMatch(/^[0-9a-f]{32}$/);
  // it says who asks for a file while the frame is open: a file no doc holds is none, not "opens nothing"
  const kept = `${require("node:os").tmpdir()}/catboat-try-${process.pid}`;
  const file = files(s, folder(kept))["/file/:name"];
  const read = async (p: string, name = `${"0".repeat(64)}.png`) => {
    const req = Object.assign(new Request(`http://localhost/file/${name}?doc=notes&pass=${p}`), { params: { name } });
    return (await file(req as any)).status;
  };
  expect(await read(pass)).toBe(404);
  expect(opened.map((m) => [m.try, m.doc, m.kind ?? m.opened])).toEqual([
    [id, "notes", "a-note"],
    [id, "notes", "a-note"],
    [id, "notes", "a-note"],
    [id, "notes", 1],
  ]);
  // a write is answered by its mark, done or refused, as a page's is (todo 113)
  say({ try: id, doc: "notes", kind: "a-note", fields: { text: "tried" }, mark: 1 });
  expect(heard()).toMatchObject([
    { try: id, doc: "notes", kind: "a-note", fields: { text: "tried" } },
    { try: id, doc: "notes", done: 1 },
  ]);
  expect(notes()).toEqual(before);
  // and refused there as anywhere
  say({ try: id, doc: "notes", kind: "a-note", key: 1, fields: { text: "changed" }, mark: 2 });
  expect(heard()).toEqual([{ try: id, doc: "notes", no: "nothing changed", mark: 2 }]);
  // a file the copy's doc holds is read by its pass, though the store's holds it nowhere; and none is kept by it
  // (review 023)
  const shown = `${"1".repeat(64)}.png`;
  await Bun.write(`${kept}/${shown}`, "a picture");
  say({ try: id, doc: "notes", kind: "a-note", fields: { text: `file:${shown}` }, mark: 3 });
  heard();
  expect([await read(pass, shown), s.holds(1, "notes", `file:${shown}`)]).toEqual([200, false]);
  const put = new Request(`http://localhost/file/x.txt?pass=${pass}`, { method: "PUT", body: "x" });
  expect((await file(Object.assign(put, { params: { name: "x.txt" } }) as any)).status).toBe(403);
  // another page of the same person's has a copy of its own, without what was written in this one's
  const other = socket("foo");
  const tried = (page: typeof ws) => {
    s.websocket.message(page, JSON.stringify({ try: id, open: "notes" }));
    s.websocket.message(page, JSON.stringify({ try: id, close: "notes" }));
    return heard().filter((m) => m.fields?.text === "tried").length;
  };
  expect([tried(other), tried(ws)]).toEqual([0, 1]);
  s.websocket.close(other);
  // its frame closed, its copy goes, and its pass opens nothing: opened again, what was written there is gone
  say({ try: id, shut: 1 });
  expect(await read(pass)).toBe(401);
  expect(await tried(ws)).toBe(0);
  // written again, it is a new copy, with nothing of what was tried before
  s.write(1, edit(id, { says: "a look, again" }));
  await settled();
  say({ try: id, open: "notes" });
  expect(heard().length).toBe(5);
  say({ try: id, close: "notes" });
  // another approved, it is a new copy too, of what is everyone's now (review 019)
  s.write(1, assembly({ "more.step.sql": "insert into note (text) values ('approved')" }));
  await settled();
  s.write(1, edit(last().key, { approved: 1 }));
  await settled();
  say({ try: id, open: "notes" });
  expect(
    heard()
      .filter((m) => m.kind === "a-note")
      .map((m) => m.fields.text),
  ).toContain("approved");
  say({ try: id, close: "notes" });
  // one that fails on a copy says so in the frame
  s.write(1, assembly({ "bad.step.sql": "select * from nowhere" }));
  await settled();
  say({ try: last().key, open: "notes" });
  expect(heard()).toEqual([
    { try: last().key, doc: "notes", no: "bad.step.sql: no such table: nowhere" },
    { try: last().key, doc: "notes", opened: 1 },
  ]);
  s.write(1, edit(last().key, null));
  await settled();
  s.write(1, edit(id, null));
  await settled();
  // the page gone, its copy goes too
  s.websocket.close(ws);
  // and the frame's script is read from here, to be put in the frame
  const script = await (await routes["/_try.js"]()).text();
  expect(script).toContain("postMessage");
});

test("a store from before assemblies is brought forward: each name written an assembly, what was everyone's still is", async () => {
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
  const w = assemblies(old, sql);
  members(old, w.sql, { root: "foo" });
  expect(old.query(`select name, assembly from assembly_live`).all()).toEqual([{ name: "page.html", assembly: 2 }]);
  expect(old.query(`select id, turn from assembly`).all()).toEqual([
    { id: 1, turn: 1 },
    { id: 2, turn: 2 },
    { id: 3, turn: 3 },
    { id: 4, turn: 4 },
    { id: 5, turn: null },
  ]);
  // what was tried on a page is tried in a frame now
  expect(old.query(`select 1 from sqlite_master where name = 'view_try'`).get()).toBeNull();
});

test("a store from before assemblies, its document reading its code, is brought forward where SQLite checks a rename", async () => {
  const old = new Database(":memory:");
  old.run(`create table view_code (id integer primary key, name, code text not null default '', says, by integer,
    via, at, approved, approver integer);
    create table view_try (member integer, name, draft integer references view_code, primary key (member, name));
    create view views (who, doc, kind, id, body) as select null, 'views', 'a-view', name, '{}' from view_code;
    insert into view_code (name, code, by, approved, approver) values ('page.html', '<p>1</p>', 1, 'then', 1);`);
  members(old, sql, { root: "foo" });
  const w = assemblies(old, sql);
  const made = members(old, w.sql, { root: "foo" });
  expect(old.query(`select name, assembly from assembly_live`).all()).toEqual([{ name: "page.html", assembly: 1 }]);
  // a page's html the library took then, and takes no more, is left over, to be written as a web component and
  // taken away
  const t = catboat(old);
  w.serve(t, made);
  const left = () =>
    t
      .open(1, "code")
      .filter((x) => x.kind !== "a-table" && x.kind !== "a-change")
      .map((x) => [x.kind, x.key]);
  expect(left()).toEqual([["a-leftover", "page.html"]]);
  t.write(1, assembly({ "page.html": "", "home-page.js": "1" }));
  await settled();
  t.write(1, edit(2, { approved: 1 }));
  await settled();
  expect(left()).toEqual([["a-component", "home-page.js"]]);
  // and taken back, it would be put back: it is refused
  expect(no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { undo: 1 } }))).toBe(
    "taking it back would put back a page's html or an agent's words, and an assembly holds neither now: write one that does what it did",
  );
  // its code is named as the library names it now, though the table it came from named nothing (review 019)
  expect(no(() => t.write(1, assembly({ "BAD NAME.txt": "x" })))).toBe(
    "code is named as lists.sql, aisles.step.sql, an-item.js or lists.css",
  );
});

test("a store as views and drafts kept it is brought forward where SQLite checks a rename: what was written is kept", async () => {
  // as the library made a store on 12 Dec 2026 (`before/`, at 7311fb3): the views and drafts docs and their rules,
  // and an app's own trigger on who approves, as blank's is
  const before = (name: string) => Bun.file(new URL(`before/${name}`, import.meta.url)).text();
  const approves = `create trigger first_member_approves before update of approved on view_draft
    when new.approver is not 1 begin select raise(abort, 'the first member approves'); end;`;
  const old = new Database(":memory:");
  members(old, `${await before("views.sql")}\n;\n${approves}\n;\n${await before("views.rules.sql")}`, { root: "foo" });
  old.run(`insert into view_draft (says, by, approved, approver, turn, tried) values ('a look', 1, 'then', 1, 1, 'ran'),
      ('waiting', 1, null, null, null, null);
    insert into view_code values (1, 'a.css', 'p{}'), (2, 'b.css', 'b{}');
    insert into view_live values ('a.css', 1);`);
  const w = assemblies(old, "");
  const made = members(old, w.sql, { root: "foo" });
  const t = catboat(old);
  w.serve(t, made);
  const code = () =>
    t
      .open(1, "code")
      .filter((x) => x.kind !== "a-table" && x.kind !== "a-change")
      .map((x) => [x.kind, x.key]);
  expect(code()).toEqual([["a-style", "a.css"]]);
  expect(t.open(1, "assemblies")).toMatchObject([
    {
      kind: "an-assembly",
      key: 2,
      fields: { says: "waiting", code: '{"b.css":"b{}"}', tried: ran("No row is lost.") },
    },
  ]);
  t.write(1, edit(2, { approved: 1 }));
  await settled();
  expect(code()).toEqual([
    ["a-style", "a.css"],
    ["a-style", "b.css"],
  ]);
  // nothing of the old names is left, nor what they said of a name (review 019)
  expect(old.query(`select name from sqlite_master where name glob '*view_*' or name glob '*draft*'`).all()).toEqual(
    [],
  );
  expect(no(() => t.write(1, assembly({ "bad.txt": "x" })))).toBe(
    "code is named as lists.sql, aisles.step.sql, an-item.js or lists.css",
  );
});

test("review 021: a trial's timer that fails says so, and the server goes on", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  const changed = spyOn(s, "changed").mockImplementation(() => {
    throw new Error("a doc can't be read");
  });
  s.write(1, assembly({ "z.css": "p {}" }));
  await settled();
  expect(error).toHaveBeenCalledWith("trying an assembly, or telling what it did, failed:", expect.any(Error));
  changed.mockRestore();
  error.mockRestore();
  s.write(1, edit(last().key, null));
  await settled();
});

test("todo 81: one that failed is known by what it is, not its words; a store from before says which did", async () => {
  const on = new Database(":memory:");
  const start = () => {
    const w = assemblies(on, "");
    const made = members(on, w.sql, { root: "foo" });
    const t = catboat(on);
    w.serve(t, made);
    return t;
  };
  let t = start();
  t.write(1, assembly({ "x.js": "let (" }));
  t.write(1, assembly({ "y.css": "p {}" }));
  await settled();
  const fails = () => on.query(`select id, fails from assembly order by id`).all();
  expect(fails()).toEqual([
    { id: 1, fails: 1 },
    { id: 2, fails: null },
  ]);
  // as a store kept them before todo 81: what failed was said in its words alone
  const made = on.query<{ type: string; name: string }, []>(
    `select type, name from sqlite_master where type in ('view', 'trigger')`,
  );
  for (const { type, name } of made.all()) on.run(`drop ${type} if exists "${name}"`);
  on.run(`alter table assembly drop column fails;
    delete from brought_forward where step = 'an assembly says it failed apart from its words'`);
  t = start();
  expect(fails()).toEqual([
    { id: 1, fails: 1 },
    { id: 2, fails: null },
  ]);
  expect(no(() => t.write(1, edit(1, { approved: 1 })))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  t.write(1, edit(2, { approved: 1 }));
  // written again, it is tried again, and what it did said again
  t.write(1, edit(1, { code: { "x.js": "export const x = 1;" } }));
  await settled();
  expect(fails()).toEqual([
    { id: 1, fails: null },
    { id: 2, fails: null },
  ]);
});

test("a bearer who isn't a member reads the web components and styles, which draw their page: not the migrations", async () => {
  const on = new Database(":memory:");
  // an app with a link of its own besides its members': a guest's
  const app = `drop view if exists link;
    create view link (token, who, label) as select * from member_links union all select 'a guest', 'guest/1', null;`;
  const w = assemblies(on, app);
  const made = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  // an assembly is tried as it is written, as any app's are
  w.serve(t, made);
  t.write(1, assembly({ "guest-page.js": "1", "a.css": "p{}", "a.js": "1", "a.sql": "select 1", "b.sql": "" }));
  await settled();
  const [d] = t.open(1, "assemblies");
  t.write(1, edit(d!.key as number, { approved: 1 }));
  await settled();
  const names = (who: Who) =>
    t
      .open(who, "code")
      .filter((v) => v.kind !== "a-table" && v.kind !== "a-change")
      .map((v) => v.key);
  expect(names("guest/1")).toEqual(["a.css", "a.js", "guest-page.js"]);
  expect(names(1)).toEqual(["a.sql", "a.css", "a.js", "guest-page.js"]);
  // and nothing of the tables, nor the assemblies
  expect([t.open("guest/1", "code").length, t.open("guest/1", "assemblies").length]).toEqual([3, 0]);
});

// The page's side.
let doc: HTMLElement;
const said: string[] = [];
const asked: unknown[] = [];
/** Each is a thing of its kind, by its name, as `code` says it. */
const KIND = { css: "a-style", js: "a-component", sql: "a-migration" } as const;
const CODE = Object.values(KIND).join(", ");
const put = (name: string, code: string) => {
  // as a doc does: a thing is in it before it is told what it holds
  const it = doc.appendChild(document.createElement(KIND[name.split(".").pop() as keyof typeof KIND]));
  it.setAttribute("key", name);
  it.setAttribute("code", code);
  return it;
};

beforeAll(async () => {
  enter("http://localhost/");
  await import("catboat/code");
  await import("catboat/an-assembly");
  document.body.innerHTML = `<catboat-doc></catboat-doc><footer></footer>`;
  doc = document.querySelector("catboat-doc")!;
  addEventListener("no", (e) => said.push((e as CustomEvent).detail));
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
});
afterAll(leave);

test("code is drawn as its name says: a style as its look, a web component run, the page a web component's; a migration, not at all", async () => {
  const css = put("lists.css", `nav { color: red }`);
  // the page's own element is placed before the doc, for a web component to draw, taking no place of its own
  expect(document.body.innerHTML).toBe(
    `<home-page style="display: contents"></home-page><style>nav { color: red }</style><catboat-doc>` +
      `<a-style key="lists.css" code="nav { color: red }"></a-style></catboat-doc><footer></footer>`,
  );
  // changed, what it made is made again; told the same, it isn't
  const style = document.querySelector("style");
  css.setAttribute("code", `nav { color: red }`);
  expect(document.querySelector("style")).toBe(style);
  css.setAttribute("code", `nav { color: blue }`);
  expect([...document.querySelectorAll("style")].map((s) => s.textContent)).toEqual(["nav { color: blue }"]);
  // changed, a style stays where it stood among the others, as their names order them (review 019)
  const after = put("more.css", `nav { color: green }`);
  css.setAttribute("code", `nav { color: red }`);
  expect([...document.querySelectorAll("style")].map((s) => s.textContent)).toEqual([
    "nav { color: red }",
    "nav { color: green }",
  ]);
  expect(document.querySelector("style")).toBe(style);
  after.remove();
  // the web component that defines it draws what the page holds
  const home = put(
    "home-page.js",
    `catboat.define("home-page", class extends HTMLElement { connectedCallback() { this.insertAdjacentHTML("beforebegin", "<main>home</main>"); } });`,
  );
  expect(document.querySelector("body > main + home-page")).not.toBeNull();
  document.querySelector("main")!.remove();
  const sql = put("lists.sql", `<b>not drawn</b>`);
  expect(document.querySelector("b")).toBeNull();
  // gone, what it put in the page goes with it; the page's element is the page's
  for (const it of [css, home, sql]) it.remove();
  expect(document.querySelector("style")).toBeNull();
  document.querySelector("home-page")!.remove();

  // at /customer, the page is `customer-page`
  history.pushState({}, "", "/customer");
  const look = put("a.css", `p { color: red }`);
  expect([document.querySelector("customer-page"), document.querySelector("home-page")]).toEqual([
    expect.anything(),
    null,
  ]);
  look.remove();
  document.querySelector("customer-page")!.remove();
  history.pushState({}, "", "/");
  // a frame trying an assembly is told the page it tries, whatever its own address; a path that names no element
  // places none
  document.documentElement.dataset.page = "/guest";
  look.setAttribute("key", "b.css");
  doc.append(look);
  expect(document.querySelector("guest-page")).not.toBeNull();
  look.remove();
  document.querySelector("guest-page")!.remove();
  // a page's name may be words joined, as an element's is (review 019)
  document.documentElement.dataset.page = "/my-orders";
  doc.append(look);
  expect(document.querySelector("my-orders-page")).not.toBeNull();
  look.remove();
  document.querySelector("my-orders-page")!.remove();
  document.documentElement.dataset.page = "/a/b";
  doc.append(look);
  expect(document.body.innerHTML).toStartWith("<style>p { color: red }</style><catboat-doc>");
  look.remove();
  delete document.documentElement.dataset.page;
  expect(document.body.innerHTML).toBe("<catboat-doc></catboat-doc><footer></footer>");
});

test("the last assembly approved says what it does as a notice, once in a browser, for the page to show (todo 51)", () => {
  localStorage.clear();
  const notices: string[] = [];
  const hear = (e: Event) => notices.push((e as CustomEvent).detail);
  addEventListener("said", hear);
  const change = doc.appendChild(document.createElement("a-change"));
  change.setAttribute("key", "3");
  change.setAttribute("says", "Items go in aisles");
  change.remove();
  // made with its words before it is put on the page, or drawn from the page's own text, it says them once it is
  // there, and once: moved, it doesn't again (review 023)
  const made = document.createElement("a-change");
  made.setAttribute("says", "Steps wait on steps");
  doc.append(made);
  doc.append(made);
  made.remove();
  doc.innerHTML = `<a-change key="5" says="Orders ring in"></a-change>`;
  doc.replaceChildren();
  // told it in this browser, it isn't told again: the page loaded again, or another page
  doc.innerHTML = `<a-change key="5" says="Orders ring in"></a-change>`;
  doc.replaceChildren();
  // a frame of no origin of its own has no storage, and is refused it: there, it is said each time it is drawn
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new DOMException("The document is sandboxed", "SecurityError");
    },
  });
  doc.innerHTML = `<a-change key="5" says="Orders ring in"></a-change>`;
  doc.replaceChildren();
  Object.defineProperty(globalThis, "localStorage", storage);
  removeEventListener("said", hear);
  expect(notices).toEqual(["Items go in aisles", "Steps wait on steps", "Orders ring in", "Orders ring in"]);
});

test("what is run is run once, with catboat in reach; changed, the page is loaded again", async () => {
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  const js = put(
    "a-thing.js",
    `const { Thing, define, template } = catboat;
     define("a-thing", class extends Thing { constructor() { super(template("<b part='words'>drawn</b>")); } });`,
  );
  const thing = doc.appendChild(document.createElement("a-thing"));
  expect(part(thing, "words").textContent).toBe("drawn");
  // told again (the doc cleared, and filled), it isn't run again
  js.remove();
  put("a-thing.js", js.getAttribute("code")!);
  expect(reload).not.toHaveBeenCalled();
  doc.querySelector("a-component")!.setAttribute("code", `// another`);
  expect(reload).toHaveBeenCalledTimes(1);
  reload.mockRestore();
  // the change that came with it is said by the page loaded again, not kept as told by this one (review 024)
  localStorage.clear();
  const notices: string[] = [];
  const hear = (e: Event) => notices.push((e as CustomEvent).detail);
  addEventListener("said", hear);
  doc.insertAdjacentHTML("beforeend", `<a-change key="7" says="A thing, drawn again"></a-change>`);
  removeEventListener("said", hear);
  expect([notices, localStorage.getItem("catboat-said")]).toEqual([[], null]);
  doc.querySelector("a-change")!.remove();

  // one that fails says so, under its name
  const error = spyOn(console, "error").mockImplementation(() => {});
  put("broken.js", `nothing.here()`);
  expect(said).toEqual(["broken.js: nothing is not defined"]);
  expect(error.mock.calls[0]![0]).toBe("broken.js");
  error.mockRestore();
});

test("what a store kept from before 0.2.0, written as lightsail, runs and is drawn as it was approved", () => {
  said.length = 0;
  put(
    "an-old.js",
    `import { define, template } from "lightsail/thing";
const { Thing } = lightsail;
define("an-old", class extends Thing { constructor() { super(template("<lightsail-doc part='list'></lightsail-doc>")); } });`,
  );
  const old = doc.appendChild(document.createElement("an-old"));
  expect([said, part(old, "list").localName]).toEqual([[], "catboat-doc"]);
  old.remove();
  // a style for the old element is one for the new
  put("old.css", "lightsail-doc { outline: 1px solid teal }");
  const style = [...document.querySelectorAll("style")].find((s) => s.textContent!.includes("teal"))!;
  expect(style.textContent).toBe("catboat-doc { outline: 1px solid teal }");
  doc.querySelector("a-style[key='old.css']")!.setAttribute("code", "lightsail-doc { outline: 2px solid teal }");
  expect(style.textContent).toBe("catboat-doc { outline: 2px solid teal }");
});

test("a web component imports from catboat and from the scripts beside it, by name, and runs once they have", async () => {
  said.length = 0;
  // the router is in reach, as catboat/thing is
  put("routed.js", `import { route, mark } from "catboat/route";\nexport const both = [typeof route, typeof mark];`);
  // an element made from what another script exports: it is put first, and waits for what it imports from to run
  put(
    "an-entry.js",
    `import { define, template } from "catboat/thing";
import { Fields, money as cash } from "./fields.js";
import "./routed.js";
define("an-entry", class extends Fields { constructor() { super(template("<b part='words'></b>")); this.$("words").textContent = cash(250); } });`,
  );
  expect(customElements.get("an-entry")).toBeUndefined();
  put(
    "fields.js",
    `import { Thing as Base } from "catboat/thing";
export class Fields extends Base {}
const money = (cents) => "$" + (cents / 100).toFixed(2);
export { money };`,
  );
  const entry = doc.appendChild(document.createElement("an-entry"));
  expect(part(entry, "words").textContent).toBe("$2.50");
  // what it imports and isn't there, or isn't said as a web component says it, is said under its name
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
    "far.js: a web component imports from catboat/… or from a script beside it, as ./fields.js: not ../far.js",
    'whole.js: a web component imports by name, as `import { … }`: not import * as all from "./fields.js";',
    "default.js: a web component exports by name, as `export { … }`: not export default 1;",
    "odd.js: a name can't be a-b",
    "fails.js: nothing is not defined",
    "after.js: fails.js exports no it",
  ]);
  error.mockRestore();
  // a script waiting on one that waits too runs once, when both have: not again for each that ran before it
  const runs = ((globalThis as { runs?: string[] }).runs = [] as string[]);
  put("mid.js", `import "./first.js";\nglobalThis.runs.push("mid");`);
  put("late.js", `import "./mid.js";\nglobalThis.runs.push("late");`);
  put("first.js", `globalThis.runs.push("first");`);
  expect(runs).toEqual(["first", "mid", "late"]);
  for (const it of doc.querySelectorAll(CODE)) it.remove();
  document.querySelector("home-page")?.remove();
});

test("an assembly's row: what it says, whose it is, what it did on a copy, and what it asks", async () => {
  document.body.innerHTML = `<an-assembly key="4" says="Ticks are green." by="Peter" via="claude" version="3"
    tried="It runs." code='{"an-item.js":"1 + 1","old.css":""}' mine="1"></an-assembly>
    <an-assembly key="5" by="Sam" code="not json"></an-assembly>`;
  const [mine, sams] = [...document.querySelectorAll("an-assembly")];
  await drawn();
  const shown = (d: Element | undefined) =>
    ["words", "whose", "tried", "names", "lines"].map((p) => part(d, p).textContent);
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

test("Try opens the page with it in a frame: what the frame says goes on the page's socket as the assembly's", async () => {
  const fetched = spyOn(globalThis, "fetch").mockImplementation(
    (async () => new Response("frame(); // </script> in words")) as unknown as typeof fetch,
  );
  // the page's look is its stylesheets; the styles an assembly put in it are the frame's own to draw
  const sheet = (nodeName: string, cssText: string) => ({ ownerNode: { nodeName }, cssRules: [{ cssText }] });
  const styleSheets = [sheet("LINK", "body { margin: 0 }"), sheet("STYLE", "nav { color: red }")];
  Object.defineProperty(document, "styleSheets", { value: styleSheets, configurable: true });
  document.body.innerHTML = `<catboat-doc><an-assembly key="4" says="Ticks." version="1" code="{}"></an-assembly>
    <an-assembly key="5" version="1" code="{}"></an-assembly></catboat-doc>`;
  const doc = document.querySelector("catboat-doc") as HTMLElement & { say: (m: object) => Promise<boolean> };
  // the page's doc says it on its socket: here, it is heard
  const said = mock(async (_m: object) => true);
  doc.say = said;
  type Row = HTMLElement & { draw(): Promise<void> };
  const [row, other] = [...document.querySelectorAll("an-assembly")] as [Row, Row];
  const frame = part<HTMLIFrameElement>(row, "page");
  const dialog = part<HTMLDialogElement>(row, "trying");
  // the frame's script not given once (a deploy half done), it is asked for again, not kept failed (review 024)
  fetched.mockImplementationOnce((async () => new Response("", { status: 502 })) as unknown as typeof fetch);
  await expect(row.draw()).rejects.toThrow("the frame's script isn't given: 502");
  part(row, "try").click();
  await until(() => frame.getAttribute("srcdoc"), "the frame, drawn");
  expect(dialog.open).toBe(true);
  expect(part(row, "trying-words").textContent).toBe("Ticks.");
  // the frame has the page's look, a doc for the code, and its script, said so it ends where it does
  expect(frame.srcdoc).toContain(`<catboat-doc id="code" doc="code"></catboat-doc>`);
  // and who's in, in the corner, as blank's page has them, so a page that offers a control by who's in shows it
  // there as it will (review 023)
  expect(frame.srcdoc).toContain(
    `<the-members id="shell-members" as="avatar"><catboat-doc id="members" doc="members"></catboat-doc></the-members>`,
  );
  // it tries the page it was opened on
  expect(frame.srcdoc).toContain(`<html lang="en" data-page="/">`);
  expect(frame.srcdoc).toContain("frame(); // <\\/script> in words</script>");
  expect(fetched).toHaveBeenCalledTimes(2);
  expect(frame.srcdoc).toContain("<style>body { margin: 0 }</style>");
  expect(frame.srcdoc).not.toContain("nav { color: red }");
  delete (document as { styleSheets?: unknown }).styleSheets;

  // what the frame says is said as the assembly's; what anything else says isn't
  const from = (source: unknown, data: unknown) =>
    dispatchEvent(new MessageEvent("message", { source: source as Window, data }));
  from(frame.contentWindow, { say: { open: "code" } });
  from(frame.contentWindow, { other: 1 });
  from(null, { say: { open: "members" } });
  expect(said.mock.calls).toEqual([[{ open: "code", try: 4 }]]);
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
  // what is said back to the assembly is passed to the frame; another's, or none, isn't
  const posted = spyOn(frame.contentWindow as Window, "postMessage");
  for (const id of [4, 5])
    dispatchEvent(new CustomEvent("try", { detail: { try: id, doc: "code", kind: "a-style", key: "a.css" } }));
  expect(posted.mock.calls as unknown[]).toEqual([[{ said: { doc: "code", kind: "a-style", key: "a.css" } }, "*"]]);

  // written again while open, it is drawn again; closed, nothing more is passed either way
  const drawn = spyOn(row, "draw");
  row.setAttribute("version", "2");
  row.setAttribute("version", "2");
  expect(drawn).toHaveBeenCalledTimes(1);
  (row.shadowRoot!.querySelectorAll(`[part~="approve"]`)[1] as HTMLElement).click();
  expect(asked.splice(0)).toEqual([{ approved: 2 }]);
  part(row, "close").click();
  expect([dialog.open, frame.srcdoc]).toEqual([false, ""]);
  // closed, it says so, and the copy it was drawn from goes
  expect(said.mock.calls.at(-1)).toEqual([{ try: 4, shut: 1 }]);
  other.setAttribute("version", "2");
  from(frame.contentWindow, { say: { open: "again" } });
  expect(said).toHaveBeenCalledTimes(2);
  // taken off the page while it is open, it says so all the same, by the doc it was tried from (review 023)
  part(row, "try").click();
  await until(() => frame.getAttribute("srcdoc"), "the frame, drawn again");
  row.remove();
  expect(said.mock.calls.at(-1)).toEqual([{ try: 4, shut: 1 }]);
  fetched.mockRestore();
});
