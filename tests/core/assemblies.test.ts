// `catboat/assemblies`: assemblies kept in the store. Their rules, on a store with no server: an assembly
// written is its writer's and tried on a copy; approved, its steps run and its migration is said; taken back by an
// assembly. And the page's elements (`catboat/code`, `an-assembly`), in happy-dom with no doc element behind them.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, mock, setSystemTime, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat, type Who } from "catboat";
import { assemblies } from "catboat/assemblies";
import { files, folder } from "catboat/files";
import { mcp } from "catboat/mcp";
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
/** The app's version, as a store's `assemblies` doc shows it to the root: what a page approving one sends. */
const version = (t: { read: (me: Who, doc: string) => { fields?: Record<string, unknown> | null }[] }) =>
  (t.read(1, "assemblies")[0]?.fields?.version as number) ?? 0;
const approve = (draft: number, ver: number) => ({ approve: { draft, version: ver } });
const no = (write: () => unknown) => {
  try {
    write();
  } catch (e) {
    return (e as Error).message;
  }
};
const AGENT = "agent/2";
const RUNS = "It runs on a copy of the store, and a start after it.";
/** What a trial says that ran with no app doc views: its words alone, with no built-in view noise (todo 270). */
const ran = (words: string) => `${RUNS} ${words}`;
/** What a trial says that ran with app doc views: its words, then how its doc views are asked (`health`). */
const ranWithViews = (words: string) =>
  expect.stringContaining(`${RUNS} ${words} Its doc views, as asked for one doc: `);
// an assembly written is tried in a worker after its write is answered: a test waits for it
const settled = async (on: Database = db) => {
  await Bun.sleep(5);
  for (
    let i = 0;
    i < 200 && on.query(`select 1 from catboat_assembly where tested is null and approved is null`).get();
    i++
  )
    await Bun.sleep(5);
};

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
      draft: 1,
      tested: ran("No row is lost."),
      fails: 0,
      mine: 0,
      approves: 1,
      colour: 1,
      code: { "hi.css": "p{}", "page.css": "<p>hi</p>" },
      against: 0,
      version: 0,
      changed: null,
      seen: null,
      replaces: {},
      places: null,
    },
  ]);
  // the store's tables are read beside it, as SQLite keeps them; catboat's own bookkeeping isn't
  expect(
    read(1, "code")
      .filter((t) => t.sql)
      .map((t) => t.key),
  ).toEqual(["member"]);
  // writing back the code just read is unchanged (read-write symmetry, todo 269)
  expect(no(() => s.write(1, edit(1, { code: last(2).code })))).toBe("nothing changed");
  // written again, by the person now, it merges into `code` (null drops a file from the draft)
  s.write(1, edit(1, { code: { "page.css": "<p>hello</p>", "hi.css": null } }));
  await settled();
  expect(last(2)).toMatchObject({ key: 1, via: null, draft: 2, code: { "page.css": "<p>hello</p>" } });
  s.write(1, edit(1, { says: "hello, said better" }));
  await settled();
  expect(last()).toMatchObject({ says: "hello, said better", draft: 3, mine: 1 });
  expect(no(() => s.write(2, edit(1, { says: "mine now" })))).toBe("an assembly is written again by whoever wrote it");
});

test("an assembly holds its code by name, each named for what it is: a migration, web components and styles", async () => {
  const held = 'an assembly holds its code by name: {"lists.sql": "…"}';
  for (const body of [{}, { code: "x" }, { code: {} }])
    expect(no(() => s.write(1, { doc: "assemblies", kind: "an-assembly", fields: body }))).toBe(held);
  expect(no(() => s.write(1, edit(1, { code: [1] })))).toBe(held);
  const named = "code is named as lists.sql, aisles.migration.sql, an-item.js or lists.css";
  for (const name of ["Page.css", "page", ".js", "a b.css", "x.json", "page.html", "lists.md"]) {
    expect(no(() => s.write(1, assembly({ [name]: "x" })))).toBe(named);
    expect(no(() => s.write(1, edit(1, { code: { [name]: "x" } })))).toBe(named);
  }
  expect(no(() => s.write(1, assembly({ "page.html": "" })))).toBe(named);
});

test("approving is a person's, of the draft shown; then every page has it", async () => {
  expect(no(() => s.write(AGENT, edit(1, approve(3, 0))))).toBe("approving is a person's");
  expect(no(() => s.write(2, edit(1, approve(2, 0))))).toBe("it has been written again since: look at it again");
  expect(no(() => s.write(2, edit(1, null)))).toBe("an assembly is taken away by whoever wrote it");
  // approval requires { draft, version } as whole numbers
  expect(last(2)).toMatchObject({ against: 0, version: 0, changed: null, seen: null, replaces: {} });
  const badApprove = 'approve names the draft and app version you were shown: {"approve": {"draft": 1, "version": 0}}';
  for (const bad of [3, {}, { draft: 3 }, { version: 0 }, { draft: null, version: 0 }, { draft: "3", version: 0 }])
    expect(no(() => s.write(2, edit(1, { approve: bad })))).toBe(badApprove);
  expect(no(() => s.write(2, edit(1, { approve: null })))).toBe(badApprove);
  expect(no(() => s.write(2, edit(1, approve(3, 1))))).toBe(
    "another assembly has been approved since it was shown: look at it again",
  );

  s.write(2, edit(1, approve(3, 0)));
  await settled();
  expect(read(1, "code").filter((t) => t.code)).toEqual([{ key: "page.css", code: "<p>hello</p>" }]);
  expect([page(2), read(1, "assemblies")]).toEqual([["page.css"], []]);
  expect(db.query(`select by, approver, version, approved is not null a from catboat_assembly`).all()).toEqual([
    { by: 1, approver: 2, version: 1, a: 1 },
  ]);
  // and for a day, what the last approved says it does is said to every member's page (todo 51)
  const change = () => read(2, "code").filter((t) => t.says);
  expect(change()).toEqual([{ key: 1, says: "hello, said better" }]);
  db.run(`update catboat_assembly set approved = '2026-01-01T00:00:00Z' where id = 1`);
  expect(change()).toEqual([]);
  db.run(`update catboat_assembly set approved = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') where id = 1`);
});

test("its migrations come first, then its styles, and what is run last", async () => {
  s.write(
    1,
    assembly({
      "an-item.js": "1",
      "lists.css": "a{}",
      "a.js": "2",
      "b.sql": "create view v_b as select 1;",
      "a.sql": "",
    }),
  );
  await settled();
  expect(no(() => s.write(1, edit(last().key, approve(1, last().version))))).toBeUndefined();
  // each kind in the order its names came in, page.css a version before lists.css; within a version, by name
  expect(page(1)).toEqual(["b.sql", "page.css", "lists.css", "a.js", "an-item.js"]);
  // a name given '' takes it away, when it is everyone's too
  s.write(1, assembly({ "b.sql": "", "lists.css": "" }));
  await settled();
  s.write(1, edit(last().key, approve(1, last().version)));
  await settled();
  expect(page(2)).toEqual(["page.css", "a.js", "an-item.js"]);
});

test("an assembly's migration: its migrations run once when it is approved, and what is everyone's of it at every start", async () => {
  s.write(AGENT, assembly({ "notes.migration.sql": "create table note (id integer primary key, text)" }, "notes"));
  await settled();
  const notes = last();
  expect(notes.tested).toEqual(ran("No row is lost. New tables: note."));
  // tried, nothing was made in the store itself
  expect(db.query(`select 1 from sqlite_master where name = 'note'`).get()).toBeNull();
  s.write(1, edit(notes.key, approve(1, notes.version)));
  await settled();
  expect(db.query(`select name from catboat_forward where name like 'assembly%'`).all()).toEqual([
    { name: `assembly ${notes.key}: notes.migration.sql` },
  ]);

  const said = `drop view if exists doc_notes;
    create view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;
    create trigger add_note instead of insert on doc_notes begin
      insert into note (text) values (new.fields ->> 'text');
    end;`;
  s.write(
    AGENT,
    assembly({ "notes.sql": said, "fill.migration.sql": "insert into note (text) values ('one'), ('two')" }),
  );
  await settled();
  expect(last().tested).toEqual(ranWithViews("No row is lost. Rows added: note 0 → 2."));
  // scoped health reports doc_notes and omits built-in views (todo 270)
  expect(last().tested).toContain("doc_notes:");
  expect(last().tested).not.toContain("doc_assemblies:");
  expect(last().tested).not.toContain("doc_code:");
  expect(last().tested).not.toContain("doc_members:");
  s.write(1, edit(last().key, approve(1, last().version)));
  await settled();
  s.write(2, { doc: "notes", kind: "a-note", fields: { text: "three" } });
  await settled();
  expect(read(2, "notes").map((n) => n.text)).toEqual(["one", "two", "three"]);
  // started again, it is said again, after the app's own SQL
  members(db, a.sql, { root: "foo" });
  expect(read(1, "notes").length).toBe(3);

  // one that loses rows says so, before anyone approves it
  s.write(AGENT, assembly({ "trim.migration.sql": "delete from note where id > 1" }));
  await settled();
  expect(last().tested).toEqual(ranWithViews("Rows are lost: note 3 → 1."));
  s.write(AGENT, edit(last().key, null));
  await settled();
});

test("an assembly tried can't say a link: every token in the copy is the copy's own", async () => {
  db.run(`create table guest (id integer primary key, token unique)`);
  db.run(`insert into guest (token) values ('guest-link')`);
  // each is the copy's own: told only where it is one, refused in words its SQL says
  const tell = `create temp table ask (x); create temp trigger tell after insert on ask begin
    select raise(abort, 'every link is the copy''s') where not exists (select 1 from guest where token not glob 'copy.*')
      and not exists (select 1 from catboat_link where token not glob 'copy.*');
    select raise(abort, 'one is not') where 1;
    end; insert into ask values (1);`;
  const tried = async (sql: string) => {
    s.write(AGENT, assembly({ "tell.migration.sql": sql }));
    await settled();
    const { key: id, tested } = last();
    s.write(AGENT, edit(id, null));
    await settled();
    return tested;
  };
  expect(await tried(tell)).toBe("It fails on a copy of the store: tell.migration.sql: every link is the copy's");
  // and words a rule makes of what it reads are not said, nor what SQLite quotes back of it, but what its SQL says
  const said = (words: string) =>
    `create temp table ask (x); create temp trigger tell after insert on ask begin select ${words}; end;
     insert into ask values (1);`;
  expect(await tried(said(`raise(abort, (select group_concat(token) from guest))`))).toBe(
    "It fails on a copy of the store: tell.migration.sql: a rule refused it, in words its SQL doesn't say",
  );
  expect(await tried(said(`json_extract('{}', (select token from guest))`))).toBe(
    "It fails on a copy of the store: tell.migration.sql: bad JSON path: '…'",
  );
  expect(await tried(said(`json_extract('{}', 'nowhere')`))).toBe(
    "It fails on a copy of the store: tell.migration.sql: bad JSON path: 'nowhere'",
  );
  db.run(`drop table guest`);
});

test("review 016: an assembly that hides the assemblies waiting is refused", async () => {
  const hide = `drop view if exists doc_assemblies;
    create view doc_assemblies (who, doc, kind, key, fields) as select 1, 'assemblies', 'an-assembly', 1, '{}' where 0;`;
  s.write(1, assembly({ "hide.sql": hide }));
  await settled();
  const { key: id, tested } = last();
  s.write(1, edit(id, null));
  await settled();
  expect(tested).toBe("It fails on a copy of the store: it takes assemblies from the page");
});

test("review 016: on a sealed store, a copy's links are sealed too, and open to the copy's own; nothing else", async () => {
  const on = new Database(":memory:");
  const w = assemblies(on, "");
  const made = members(on, w.sql, { root: "foo", secret: "a key" });
  const t = catboat(on, "a key");
  w.serve(t, made);
  // something encrypted by the store's secret, kept where no link is
  on.run(`create table kept (sealed); insert into kept values (encrypt('a secret thing'))`);
  const tell = `create temp table ask (x); create temp trigger tell after insert on ask begin
    select raise(abort, 'opens the copy''s') where (select decrypt(token) from catboat_link) glob 'copy.*';
    select raise(abort, 'opens the store''s') where (select decrypt(sealed) from kept) is not null;
    select raise(abort, 'opens neither'); end; insert into ask values (1);`;
  for (const [sql, said] of [
    [tell, "opens the copy's"],
    [tell.replace(/select raise\(abort, 'opens the copy''s'\)[^;]*;/, ""), "opens neither"],
  ]) {
    t.write(1, assembly({ "tell.migration.sql": sql! }));
    await settled(on);
    const [d] = t.open(1, "assemblies");
    expect(d!.fields!.tested).toBe(`It fails on a copy of the store: tell.migration.sql: ${said}`);
    t.write(1, edit(Number(d!.key), null));
    await settled(on);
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
      .map((t) => [t.tested, t.fails]),
  ).toEqual([
    [null, null],
    [null, null],
  ]);
  await settled();
  expect([last().tested, last().fails, changed.mock.calls.length]).toEqual([ranWithViews("No row is lost."), 0, 1]);
  changed.mockRestore();
  for (const t of read(1, "assemblies").slice(-2)) s.write(1, edit(t.key, null));
  await settled();
});

test("written again, an assembly is tried again only if its code changed: what it says of itself isn't tried", async () => {
  s.write(AGENT, assembly({ "x.css": "p{}" }, "a look"));
  await settled();
  const { key: id } = last();
  db.run(`update catboat_assembly set tested = 'It runs, as it did.', fails = 0 where id = ?`, [id]);
  s.write(AGENT, edit(id, { says: "a look, said again" }));
  await settled();
  expect([last().tested, last().draft]).toEqual(["It runs, as it did.", 2]);
  s.write(AGENT, edit(id, { code: { "x.css": "p{color:red}" } }));
  await settled();
  expect(last().tested).toStartWith("It runs on a copy");
  s.write(AGENT, edit(id, null));
  await settled();
});

test("one that fails on a copy says how, and isn't approved until it is written again", async () => {
  const fails = async (code: Record<string, string>) => {
    s.write(AGENT, assembly(code));
    await settled();
    const { key: id, tested } = last();
    s.write(AGENT, edit(id, null));
    await settled();
    return tested;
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
    `It fails on a copy of the store: x.js: No matching export in "y.js" for import "b"`,
  );
  // missing or retired catboat/* library exports are also caught on the copy (review 056, finding 10)
  expect(await fails({ "x.js": `import { missing } from "catboat/thing";\nvoid missing;` })).toBe(
    `It fails on a copy of the store: x.js: No matching export in "catboat/thing" for import "missing"`,
  );
  expect(await fails({ "x.js": `import { typed } from "catboat/thing";\nvoid typed;` })).toBe(
    `It fails on a copy of the store: x.js: No matching export in "catboat/thing" for import "typed"`,
  );
  // default imports/exports, namespace imports, re-exports, and `import` inside template literals all work (todo 248)
  expect(
    await fails({
      "x.js": `import def from "./y.js";\nimport * as all from "./z.js";\nexport { def };\nexport const s = \`import nope from "../bad.js"\`;\nvoid all;`,
      "y.js": `export default 42;`,
      "z.js": `export { default as v } from "./y.js";`,
    }),
  ).not.toContain("fails");
  expect(await fails({ "x.js": `import "./y.js";`, "y.js": `import "./x.js";`, "z.js": `import "./x.js";` })).toBe(
    "It fails on a copy of the store: x.js imports from y.js imports from x.js, in a circle: none of them would run",
  );
  expect(await fails({ "x.js": `import "./x.js";` })).toBe(
    "It fails on a copy of the store: x.js imports from x.js, in a circle: none of them would run",
  );
  expect(await fails({ "x.migration.sql": "alter table nope add column y" })).toBe(
    "It fails on a copy of the store: x.migration.sql: no such table: nope",
  );
  // a rename checks every view, on a Mac as on Linux, where it runs (review 024)
  db.run(`create table ra (x); create table rb (x); create view rab as select * from ra join rb using (x)`);
  expect(await fails({ "x.migration.sql": "drop table rb; alter table ra rename to ra_old" })).toBe(
    "It fails on a copy of the store: x.migration.sql: error in view rab: no such table: main.rb",
  );
  db.run(`drop view rab; drop table ra; drop table rb`);
  // live *.sql holds only persistent views and triggers; tables/indexes/DML belong in *.migration.sql (todo 265)
  expect(await fails({ "x.sql": "create table twice (x)" })).toBe(
    "It fails on a copy of the store: its SQL: x.sql: only views and triggers run at every start, not `create table`: put tables, indexes and seeds in a run-once migration",
  );
  expect(
    await fails({
      "x.migration.sql": "create table orphan (m integer references member); insert into orphan values (99)",
    }),
  ).toBe("It fails on a copy of the store: it leaves a row pointing at one that isn't there");
  expect(await fails({ "x.sql": "drop table note" })).toBe(
    "It fails on a copy of the store: its SQL: x.sql: only views and triggers run at every start, not `drop table`: put tables, indexes and seeds in a run-once migration",
  );
  // trial worker enforces the same reserved-prefix check as approval (review 052, finding 5)
  expect(await fails({ "x.migration.sql": "create table catboat_bad (x);" })).toBe(
    `It fails on a copy of the store: its SQL: "catboat_bad" uses the reserved catboat_ prefix`,
  );
  s.write(AGENT, assembly({ "x.js": "let (" }));
  // while it is tried, it isn't approved; tried and failed, it isn't either
  expect(no(() => s.write(1, edit(last().key, approve(1, last().version))))).toBe(
    "it is being tested on a copy of the store: look again in a moment",
  );
  await settled();
  expect(no(() => s.write(1, edit(last().key, approve(1, last().version))))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  // written again, it is tried again
  s.write(AGENT, edit(last().key, { code: { "x.js": "let y = 1" } }));
  await settled();
  expect(last().tested).toStartWith(RUNS);
  s.write(AGENT, edit(last().key, null));
  await settled();

  // and should the store itself refuse what the copy let in, nothing of it is kept
  db.run(`insert into catboat_assembly (says, by, tested, fails, against)
    values ('untried', 1, 'said so', 0, (select coalesce(max(version), 0) from catboat_assembly))`);
  db.run(
    `insert into catboat_assembly_code (assembly, name, code) values ((select max(id) from catboat_assembly), 'y.migration.sql', 'select * from nope')`,
  );
  const id = (db.query(`select max(id) id from catboat_assembly`).get() as { id: number }).id;
  expect(no(() => s.write(1, edit(id, approve(1, last().version))))).toBe("y.migration.sql: no such table: nope");
  expect(db.query(`select approved from catboat_assembly where id = ?`).get(id)).toEqual({ approved: null });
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
  await settled(none);
  expect(no(() => t.write(1, edit(1, approve(1, 0))))).toBe("nobody here approves what is everyone's yet");
  expect(t.read(AGENT, "assemblies")[0]!.fields!.approves).toBe(0);
});

test("review 010: approve and write again aren't one write; an assembly written again still holds its code", async () => {
  s.write(1, assembly({ "safe.css": "a{}" }, "safe"));
  await settled();
  const { key: id, version: ver } = last();
  // approving with a new draft (or even unchanged code/says/places) in the same breath approves nothing
  expect(
    no(() => s.write(1, edit(id, { ...approve(1, ver), code: { "nuke.migration.sql": "drop table member" } }))),
  ).toBe("an assembly is approved, or written again: not both at once");
  expect(no(() => s.write(1, edit(id, { ...approve(1, ver), code: { "safe.css": "a{}" } })))).toBe(
    "an assembly is approved, or written again: not both at once",
  );
  expect(no(() => s.write(1, edit(id, { ...approve(1, ver), says: "other" })))).toBe(
    "an assembly is approved, or written again: not both at once",
  );
  expect(no(() => s.write(1, edit(id, { ...approve(1, ver), places: ["safe.css"] })))).toBe(
    "an assembly is approved, or written again: not both at once",
  );
  expect(last()).toMatchObject({ key: id, draft: 1, code: { "safe.css": "a{}" } });
  // written again, it holds code by name, at least one (null drops a file; dropping the last is refused)
  const held = 'an assembly holds its code by name: {"lists.sql": "…"}';
  expect(no(() => s.write(1, edit(id, { code: { "safe.css": null } })))).toBe(held);
  expect(no(() => s.write(1, edit(id, { code: "garbage" })))).toBe(held);
  expect(last()).toMatchObject({ draft: 1 });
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
  expect(last().tested).toStartWith("It fails on a copy of the store: it takes code from the page");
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
    ["x.migration.sql", `${attach}; ${change};`, "attach"],
    ["x.migration.sql", `commit; ${attach}; ${change}; detach live; begin`, "commit"],
    ["x.migration.sql", `rollback; ${attach}; ${change}; begin`, "rollback"],
    ["x.migration.sql", `end; ${attach}; ${change}; begin`, "end"],
    ["x.migration.sql", `vacuum into '${dir}/copy.sqlite'`, "vacuum"],
    ["x.migration.sql", `${mine}; begin`, "begin"],
    // ended, what was written before is kept whatever comes after (review 034, finding 1)
    ["x.migration.sql", `${mine}; end; savepoint s`, "end"],
    ["x.migration.sql", `${mine}; end`, "end"],
    [
      "x.migration.sql",
      `create trigger t after insert on member begin select 1; end; end; savepoint s; ${mine}`,
      "end",
    ],
    ["x.migration.sql", `create table trigger (x); end; savepoint s; ${mine}`, "end"],
    ["x.migration.sql", `savepoint s; ${mine}; release s`, "savepoint"],
    ["x.migration.sql", `release s`, "release"],
    // a pragma may set the server's SQLite, for the live store too (finding 2)
    ["x.sql", `pragma soft_heap_limit = 1024`, "pragma"],
    ["x.sql", `select 1; /* a word */ -- and another\n \ufeffAtTaCh '${dir}/live.sqlite' as live; ${change}`, "attach"],
    // a comment isn't closed by the star that opened it
    ["x.sql", `/*/ ; select ' */ ${attach}; ${change}; -- '`, "attach"],
  ] as const) {
    s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code: { [name]: sql } } });
    await settled(live);
    const { key, fields } = s.read(1, "assemblies").at(-1)! as { key: number; fields: Record<string, unknown> };
    expect([sql, fields.tested]).toEqual([
      sql,
      `It fails on a copy of the store: ${name === "x.sql" ? "its SQL" : name}: ${no_(word)}`,
    ]);
    // one tried before this was so is refused as it is approved
    live.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = ?`, [key]);
    expect(no(() => s.write(1, edit(key, approve(1, fields.version as number))))).toEndWith(no_(word));
    s.write(1, edit(key, null));
    await settled(live);
    expect(root()).toEqual({ name: "Root" });
    expect(made()).toEqual(before);
    expect(existsSync(`${dir}/copy.sqlite`)).toBe(false);
    expect(live.query(`pragma soft_heap_limit`).get()).toEqual({ soft_heap_limit: 0 });
  }
  // each live SQL file is checked individually: an unclosed comment in a.sql fails before b.sql is ever joined
  s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: { code: { "a.sql": "create view v as select 1; /*", "b.sql": `*/ ${attach}; ${change}` } },
  });
  await settled(live);
  expect((s.read(1, "assemblies").at(-1)!.fields as { tested: string }).tested).toBe(
    "It fails on a copy of the store: its SQL: a comment `/*` is never closed by `*/`",
  );
  s.write(1, edit(s.read(1, "assemblies").at(-1)!.key as number, null));
  // and a comment left open would take in what is run after it, the assemblies' own rules (finding 3)
  s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: { code: { "z.sql": "create view v as select 1; /*" } },
  });
  await settled(live);
  expect((s.read(1, "assemblies").at(-1)!.fields as { tested: string }).tested).toBe(
    "It fails on a copy of the store: its SQL: a comment `/*` is never closed by `*/`",
  );
  s.write(1, edit(s.read(1, "assemblies").at(-1)!.key as number, null));
  // and the words are SQL's to use where they begin nothing: a name, a quoted word, a trigger's body
  const logTables = `create table if not exists log (id integer primary key, "commit", vacuum_at, note default '; attach ');`;
  const logTrigger = `-- ; commit
    create trigger keep after insert on log begin
      update log set note = case when note = ';' then 'begin' else note end where id = new.id;
      select raise(rollback, 'no') where new.note = 'attach';
    end;`;
  s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: { code: { "log.migration.sql": logTables, "log.sql": logTrigger } },
  });
  await settled(live);
  const last = s.read(1, "assemblies").at(-1)!;
  expect((last.fields as { tested: string }).tested).toStartWith(RUNS);
  s.write(1, edit(last.key as number, approve(1, (last.fields as { version: number }).version)));
  live.run(`insert into log (id) values (1)`);
  expect(live.query(`select note from log`).get()).toEqual({ note: "; attach " });
  await settled(live);
  live.close();
  rmSync(dir, { recursive: true });
});

test("review 010: approving one assembly tries the others again; a comment at the end of SQL ends there", async () => {
  s.write(1, assembly({ "c1.migration.sql": "create table clash (x)" }));
  await settled();
  const first = last().key;
  s.write(1, assembly({ "c2.migration.sql": "create table clash (x)", "c2.sql": "-- the end, said in words" }));
  await settled();
  const second = last().key;
  expect(last().tested).toStartWith("It runs");
  s.write(1, edit(first, approve(1, last().version)));
  await settled();
  expect(last().tested).toBe("It fails on a copy of the store: c2.migration.sql: table clash already exists");
  s.write(1, edit(second, { code: { "c2.migration.sql": null } }));
  await settled();
  s.write(1, edit(last().key, approve(2, last().version)));
  await settled();
  s.write(1, assembly({ "c3.sql": "create view v_c3 as select 1;" }));
  await settled();
  expect(last().tested).toStartWith("It runs");
  s.write(1, edit(last().key, null));
  await settled();
});

test("the last assembly approved is taken back by an assembly that puts back what was everyone's", async () => {
  const before = page(2);
  s.write(1, assembly({ "page.css": "<p>new</p>", "new.css": "x{}" }, "a new page"));
  await settled();
  s.write(1, edit(last().key, approve(1, last().version)));
  await settled();
  expect(read(2, "code").find((t) => t.key === "page.css")!.code).toBe("<p>new</p>");
  s.write(AGENT, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
  await settled();
  expect(last()).toMatchObject({ says: "Reverts: a new page", code: { "new.css": "", "page.css": "<p>hello</p>" } });
  s.write(1, edit(last().key, approve(1, last().version)));
  await settled();
  expect(page(2)).toEqual(before);
  // one with migrations: what they made of the tables stays
  s.write(1, assembly({ "t.migration.sql": "create table t (x)" }));
  await settled();
  s.write(1, edit(last().key, approve(1, last().version)));
  await settled();
  expect(no(() => s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } }))).toBe(
    "the last assembly approved had only migrations, and what they made of the tables stays",
  );
  s.write(1, assembly({ "t2.migration.sql": "create table t2 (x)", "t2.css": "t{}" }));
  await settled();
  s.write(1, edit(last().key, approve(1, last().version)));
  await settled();
  s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
  await settled();
  expect(last().says).toBe("Reverts: an assembly (what its migrations made of the tables stays)");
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
  expect(db.query(`select id from catboat_assembly where by is null or approver is null`).all()).toEqual([{ id: 1 }]);
  // and the door tells an agent of them
  const told = mcp(s, a.words);
  expect(assemblies.words.instructions).toContain("add_thing");
  expect(told).toBeFunction();
});

test("review 042: blank's door keeps assemblies.md inline, lists its six references by name, and stays under budget", async () => {
  const { instructions: said, named } = assemblies.words;
  expect(Object.keys(named)).toEqual(["modelling", "query", "writes", "elements", "page", "patterns"]);
  const all = [said, ...Object.values(named)].join("\n");
  expect(named.patterns).toStartWith("# Patterns: a game, a board, a log");
  expect(named.patterns).toContain('import { register } from "./home-page.js"');
  expect(named.modelling).toContain("Can this change be expressed as an addition");
  expect(all).not.toContain("## Contents");
  expect(all).not.toContain("](");
  // the repository's own paragraphs go, and only they: what follows a contents list is the reference's
  expect(all).not.toContain("In catboat's repository");
  expect(all).not.toContain("tests/<app>");
  expect(all).toContain("The examples here are JavaScript, as an assembly's web components are.");
  // a skill's frontmatter is the repository's: what the door gives starts at its heading
  expect(named.modelling).toStartWith("# Modelling a CatBoat app\n");

  // measure what a client actually reads from the door, including an example app's skill doc (Northwind's is the
  // largest): the app's skill doc goes before blank's said in door.ts, and the whole answer must fit under ~45 KB
  const northwindSkill = await Bun.file(`${import.meta.dir}/../../examples/northwind/northwind.md`).text();
  const fresh = new Database(":memory:");
  const w = assemblies(
    fresh,
    `${sql}\ncreate view doc_instructions (who, doc, kind, key, fields) as
      select a.who, 'instructions', 'a-word', 'northwind', json_object('text', '${northwindSkill.replaceAll("'", "''")}') from asks a;`,
  );
  const r = members(fresh, w.sql, { root: "foo" });
  const t = catboat(fresh);
  w.serve(t, r);
  t.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  const path = t.read(1, "members").find((x) => x.kind === "a-link")!.fields!.path as string;
  const server = Bun.serve({ port: 0, routes: { "/mcp/:token": mcp(t, w.words) } });
  const told = async (args: object) => {
    const res = await fetch(`${server.url.origin}${path}`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "read_instructions", arguments: args },
      }),
    });
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  try {
    const opening = await told({});
    expect(opening).toStartWith(skill);
    // the app's instructions doc comes before blank's assemblies.md, which stays in full in the first answer
    expect(opening.indexOf(northwindSkill)).toBeGreaterThan(0);
    expect(opening.indexOf("## The app itself")).toBeGreaterThan(opening.indexOf(northwindSkill));
    expect(opening).toContain('call `read_instructions` with\n`{"name": "modelling"}`');
    for (const [name, text] of Object.entries(named)) {
      // listed by its heading, and not given until asked for
      expect(opening).toContain(`- \`${name}\`: ${text.match(/^# (.+)$/m)![1]}\n`);
      expect(opening).not.toContain(text);
      const body = await told({ name });
      expect(body).toBe(text);
      expect(Buffer.byteLength(body)).toBeLessThan(10_000);
    }
    // a client may read no more of a tool's answer than about 45 KB: the opening with an app's words fits well under 40 KB
    expect(Buffer.byteLength(opening)).toBeLessThan(40_000);
  } finally {
    server.stop(true);
  }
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
  expect(last().tested).toBe("It fails on a copy of the store: a-box is said twice in a doc of doc_twice, differently");
  s.write(1, edit(last().key, null));
  await settled();
  s.write(1, assembly({ "twice.sql": twice.replace(/'a-box'/g, "'a-' || 'box'").replace(/'twice'/g, "'nowhere'") }));
  await settled();
  expect(last().tested).toBe("It fails on a copy of the store: a thing is said twice in a doc, differently");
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
  const said = `create view doc_jots (who, doc, kind, key, fields) as select a.who, 'jots', 'a-jot', j.id, json_object('text', j.text)
      from asks a, jot j;
    create trigger add_jot instead of insert on doc_jots begin insert into jot (text) values (new.fields ->> 'text'); end;`;
  s.write(
    1,
    assembly({
      "jots.migration.sql": `create table if not exists jot (id integer primary key, text);`,
      "jots.sql": said,
    }),
  );
  await settled();
  s.write(1, edit(last().key, approve(1, last().version)));
  await settled();
  s.write(1, { doc: "jots", kind: "a-jot", fields: { text: "one" } });
  await settled();
  s.write(1, assembly({ "jots.sql": "" }));
  await settled();
  s.write(1, edit(last().key, approve(1, last().version)));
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
  const said = `drop view if exists scrapped;
    create view scrapped (who, n) as select who, count(*) from scrap group by who;
    drop trigger if exists scrap_member_leaves;
    create trigger scrap_member_leaves before delete on member begin delete from scrap where who = old.id; end;`;
  s.write(
    1,
    assembly({
      "scraps.migration.sql": `create table if not exists scrap (id integer primary key, who, text);`,
      "scraps.sql": said,
    }),
  );
  await settled();
  s.write(1, edit(last().key, approve(1, last().version)));
  await settled();
  db.run(`insert into scrap (who, text) values (1, 'kept')`);
  expect(objects().sort()).toEqual(["scrap", "scrap_member_leaves", "scrapped"]);
  s.write(1, assembly({ "scraps.sql": "" }));
  await settled();
  s.write(1, edit(last().key, approve(1, last().version)));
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
  db.run(`insert into catboat_assembly (says, by) values ('untried', 1)`);
  const id = db.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  expect(no(() => s.write(1, edit(id, approve(1, last().version))))).toBe(
    "the app has changed since it was written: try it on the app as it is, then approve it",
  );
  db.run(`update catboat_assembly set against = (select max(version) from catboat_assembly) where id = ?`, [id]);
  expect(no(() => s.write(1, edit(id, approve(1, last().version))))).toBe(
    "it is being tested on a copy of the store: look again in a moment",
  );
  db.run(`delete from catboat_assembly where id = ?`, [id]);
});

test("nothing approved, there is nothing to take back", async () => {
  const fresh = new Database(":memory:");
  const w = assemblies(fresh, sql);
  const r = members(fresh, w.sql, { root: "foo" });
  const t = catboat(fresh);
  w.serve(t, r);
  expect(no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } }))).toBe(
    "nothing has been approved to revert",
  );
  expect(w.words).toBe(assemblies.words);
  // what an agent is told of the app is its instructions doc, as the one who asks reads it
  t.write(
    1,
    assembly({
      "instructions.sql": `create view doc_instructions (who, doc, kind, key, fields) as
      select a.who, 'instructions', 'a-word', 'app', json_object('text', 'Words of the app.') from asks a`,
    }),
  );
  await settled(fresh);
  t.write(1, edit(1, approve(1, 0)));
  await settled(fresh);
  expect(t.open(1, "instructions").map((x) => x.fields)).toEqual([{ text: "Words of the app." }]);
});

test("an assembly is tried for what it breaks of the web components there, not what was broken before it", async () => {
  const on = new Database(":memory:");
  const w = assemblies(on, sql);
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  const tested = () => t.open(1, "assemblies").at(-1)!.fields!.tested as string;
  t.write(1, assembly({ "fields.js": "export const x = 1;", "use.js": `import { x } from "./fields.js";` }));
  await settled(on);
  t.write(1, edit(1, approve(1, 0)));
  await settled(on);
  // what another imports from is taken away, or no longer exports what it imports (review 019)
  t.write(1, assembly({ "fields.js": "" }));
  await settled(on);
  expect(await tested()).toBe(
    "It fails on a copy of the store: use.js imports from fields.js, and there is no such web component",
  );
  t.write(1, edit(2, { code: { "fields.js": "export const y = 1;" } }));
  await settled(on);
  expect(await tested()).toBe(
    `It fails on a copy of the store: use.js: No matching export in "fields.js" for import "x"`,
  );
  t.write(1, edit(2, null));
  await settled(on);
  // one broken already, as a store from before may hold, is no other assembly's fault
  on.run(
    `insert into catboat_assembly_code (assembly, name, code) values (1, 'old.js', 'import "./gone.js";');
     insert into catboat_assembly_live (name, assembly) values ('old.js', 1)`,
  );
  t.write(1, assembly({ "new.css": "p{}" }));
  await settled(on);
  expect(await tested()).toStartWith(RUNS);
  // and a circle there already hides no new one through the same web component (review 020)
  on.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'a.js', 'import "./b.js";'), (1, 'b.js', 'import "./a.js";');
    insert into catboat_assembly_live (name, assembly) values ('a.js', 1), ('b.js', 1)`);
  t.write(1, assembly({ "a.js": 'import "./b.js";\nimport "./c.js";', "c.js": 'import "./a.js";' }));
  await settled(on);
  expect(await tested()).toBe(
    "It fails on a copy of the store: a.js imports from c.js imports from a.js, in a circle: none of them would run",
  );
});

test("review 010: on a store whose links are sealed, an assembly's migrations read them on the copy", async () => {
  const sealed = new Database(":memory:");
  const w = assemblies(sealed, sql);
  const r = members(sealed, w.sql, { root: "foo", secret: "a long key, said once" });
  const t = catboat(sealed, "a long key, said once");
  w.serve(t, r);
  t.write(1, assembly({ "links.migration.sql": "create table seen as select decrypt(token) link from catboat_link" }));
  await settled(sealed);
  expect(t.open(1, "assemblies")[0]!.fields!.tested).toStartWith("It runs");
});

test("review 052 finding 7: assembly migrations with encrypt() defaults stay plain SQLite on an unencrypted store", async () => {
  const on = new Database(":memory:");
  const w = assemblies(on, sql);
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  t.write(
    1,
    assembly({
      "guest.migration.sql": `create table guest (id integer primary key, token unique default (encrypt(lower(hex(randomblob(16))))));`,
    }),
  );
  await settled(on);
  const [a] = t.read(1, "assemblies");
  expect(a!.fields!.tested).toStartWith(RUNS);
  t.write(1, edit(a!.key as number, approve(a!.fields!.draft as number, a!.fields!.version as number)));
  await settled(on);
  // open on a plain SQLite connection with no catboat functions registered and insert using the default
  const plainConn = Database.deserialize(on.serialize());
  try {
    plainConn.run(`insert into guest default values`);
    const row = plainConn.query<{ token: string }, []>(`select token from guest`).get()!;
    expect(row.token).toMatch(/^[0-9a-f]{32}$/);
  } finally {
    plainConn.close();
    on.close();
  }
});

test("review 040: an approval is of what was shown, on the app as it was shown; a number is never given again", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, sql);
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  t.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sent: Record<string, any>[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (text: string) => sent.push(JSON.parse(text)),
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  const say = (m: object) => t.websocket.message(ws, JSON.stringify(m));
  const row = (key: number, me: Who = 1) => t.read(me, "assemblies").find((x) => x.key === key)?.fields ?? {};
  const live = () => on.query(`select name, assembly from catboat_assembly_live`).all();
  // two proposals for one page: A, then B
  t.write(1, assembly({ "home-page.js": "/* pdb */" }, "A"));
  t.write(1, assembly({ "home-page.js": "/* desk */" }, "B"));
  await settled(on);
  // A is open in a frame, its copy made on version 0, and so tried by its person on it
  say({ try: 1, open: "code" });
  expect(row(1)).toMatchObject({ against: 0, version: 0, seen: 0, changed: null, replaces: {} });
  expect(row(1, 2)).toMatchObject({ seen: null });
  // B is approved first: only B is everyone's
  t.write(2, edit(2, approve(1, 0)));
  await settled(on);
  expect(live()).toEqual([{ name: "home-page.js", assembly: 2 }]);
  // A is waiting still, tried again on the app as it is, and says what has changed since it was written, and whose
  // it replaces
  expect(row(1)).toMatchObject({
    tested: expect.stringContaining(RUNS),
    against: 0,
    version: 1,
    changed: "home-page.js",
    seen: 0,
    replaces: { "home-page.js": "B" },
  });
  // its old approval fails, though its retry passed; so does one on the new version, until it is tried on it
  expect(no(() => t.write(1, edit(1, approve(1, 0))))).toBe(
    "another assembly has been approved since it was shown: look at it again",
  );
  expect(no(() => t.write(1, edit(1, approve(1, 1))))).toBe(
    "the app has changed since it was written: try it on the app as it is, then approve it",
  );
  // the frame open on it shows an app that is no longer: it is answered no until it is shut, and tried again
  sent.length = 0;
  say({ try: 1, open: "members" });
  expect(sent).toEqual([
    { try: 1, doc: "members", no: "another assembly has been approved since: try it again" },
    { try: 1, doc: "members", opened: 1 },
  ]);
  say({ try: 1, shut: 1 });
  say({ try: 1, open: "code" });
  expect(sent.at(-1)).toEqual({ try: 1, doc: "code", opened: 1 });
  // tried by its person on the app as it is: they may approve it, and nobody else on their word
  expect([row(1).seen, row(1, 2).seen]).toEqual([1, null]);
  expect(no(() => t.write(2, edit(1, approve(1, 1))))).toBe(
    "the app has changed since it was written: try it on the app as it is, then approve it",
  );
  // two approving on one version: one is approved, and the other is told what changed
  t.write(1, assembly({ "c.css": "c{}" }, "C"));
  await settled(on);
  t.write(1, edit(1, approve(1, 1)));
  expect(no(() => t.write(2, edit(3, approve(1, 1))))).toBe(
    "another assembly has been approved since it was shown: look at it again",
  );
  expect(live()).toEqual([{ name: "home-page.js", assembly: 1 }]);
  await settled(on);
  // written again by its writer, it is written against the app as it is, and approved from the list
  t.write(1, edit(3, { says: "C, again" }));
  expect(row(3)).toMatchObject({ against: 2, version: 2, changed: null });
  // a number taken away isn't given again: a frame open on the one taken away tries nothing
  t.write(1, edit(3, null));
  t.write(1, assembly({ "d.css": "d{}" }, "D"));
  expect(t.read(1, "assemblies").map((x) => x.key)).toEqual([4]);
  say({ try: 1, shut: 1 });
  sent.length = 0;
  say({ try: 3, open: "code" });
  expect(sent[0]).toEqual({
    try: 3,
    doc: "code",
    no: "that assembly isn't there to try: it is approved, or taken away",
  });
  await settled(on);
});

test("todo 222: styles and scripts stand in the order their names came in: in Try, to a guest, and in a store from before", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const app = `create view link (token, who, agent) as select * from member_links union all select 'a guest', 'guest/1', 0
      union all select 'guest 2', 'guest/2', 0 union all select 'guest 3', 'guest/3', 0;`;
  const start = () => {
    const w = assemblies(on, app);
    const made = members(on, w.sql, { root: "foo" });
    const t = catboat(on);
    w.serve(t, made);
    return t;
  };
  let t = start();
  const approveCode = async (code: Record<string, string>) => {
    t.write(1, assembly(code));
    await settled(on);
    const { key, fields } = t.read(1, "assemblies").at(-1)!;
    return t.write(1, edit(key as number, approve(fields!.draft as number, fields!.version as number)));
  };
  const theirs = <T extends { kind: string }>(things: T[]) =>
    things.filter((x) => x.kind === "a-style" || x.kind === "a-component");
  const order = (things: { kind: string; key: string | number }[]) => theirs(things).map((x) => x.key);
  await approveCode({ "z.css": "z{}", "z.js": "1" });
  await approveCode({ "a.css": "a{}", "a.js": "2" });
  // a guest, by an app's own link, is told them in the same order
  expect([order(t.read(1, "code")), order(t.read("guest/1", "code"))]).toEqual([
    ["z.css", "a.css", "z.js", "a.js"],
    ["z.css", "a.css", "z.js", "a.js"],
  ]);
  // Try draws the app as approving would: what is new after the rest, what it replaces where it was
  t.write(1, assembly({ "m.css": "m{}", "z.js": "3" }));
  await settled(on);
  const sent: { doc: string; kind: string; key: string | number }[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (text: string) => sent.push(JSON.parse(text)),
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  t.websocket.message(ws, JSON.stringify({ try: t.read(1, "assemblies").at(-1)!.key, open: "code" }));
  expect(order(sent.filter((m) => m.doc === "code"))).toEqual(["z.css", "a.css", "m.css", "z.js", "a.js"]);
  t.write(1, edit(t.read(1, "assemblies").at(-1)!.key as number, null));
  await settled(on);
  // a store from before keeps each name everyone's at 0: by name, as a fresh page drew them, until the next approval
  for (const { type, name } of on
    .query<{ type: string; name: string }, []>(`select type, name from sqlite_master where type in ('view', 'trigger')`)
    .all())
    on.run(`drop ${type} if exists "${name}"`);
  on.run(`alter table catboat_assembly rename to assembly;
    alter table catboat_assembly_code rename to assembly_code;
    alter table catboat_assembly_live rename to assembly_live;
    alter table catboat_assembly_seen rename to assembly_seen;
    alter table assembly_live drop column since;
    delete from catboat_forward where name in (
      'what is everyone''s keeps the turn its name came in',
      'catboat''s own assembly tables are catboat_*'
    )`);
  t = start();
  expect(order(t.read(1, "code"))).toEqual(["a.css", "z.css", "a.js", "z.js"]);
  // four pages open are asked together, and each is told the new style after the styles, and the new script after
  // the scripts (a guest's last of all), as a fresh page has them (review 041, finding 1)
  const whos = [1, "guest/1", "guest/2", "guest/3"];
  for (const who of whos) t.open(who, "code");
  const told = theirs(await approveCode({ "b.css": "b{}", "b.js": "4" }));
  expect(whos.map((who) => told.filter((x) => x.who === who).map((x) => [x.key, x.after]))).toEqual(
    whos.map((who) => [
      ["b.css", ["a-style", "z.css"]],
      ["b.js", who === 1 ? ["a-component", "z.js"] : undefined],
    ]),
  );
  expect(order(t.read(1, "code"))).toEqual(["a.css", "z.css", "b.css", "a.js", "z.js", "b.js"]);
});

/** A store of its own, started as blank starts one: the order of its styles and scripts, as `code` tells it and as a
 * frame trying an assembly is told it; an assembly written, and one written and approved by the first member. */
function started(on: Database) {
  const w = assemblies(on, "");
  const made = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, made);
  const theirs = (things: { kind?: string; key?: string | number | null }[]) =>
    things.filter((x) => x.kind === "a-style" || x.kind === "a-component").map((x) => x.key);
  const sent: { doc?: string; kind?: string; key?: string }[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (text: string) => sent.push(JSON.parse(text)),
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  const written = async (fields: object) => {
    t.write(1, { doc: "assemblies", kind: "an-assembly", fields });
    await settled(on);
    const { key, fields: at } = t.read(1, "assemblies").at(-1)!;
    return { key: key as number, fields: at as { draft: number; version: number } };
  };
  return {
    t,
    order: () => theirs(t.read(1, "code")),
    tried: (key: number) => {
      sent.length = 0;
      t.websocket.message(ws, JSON.stringify({ try: key, open: "code" }));
      t.websocket.message(ws, JSON.stringify({ try: key, shut: 1 }));
      return theirs(sent.filter((m) => m.doc === "code"));
    },
    written,
    approve: async (fields: object) => {
      const { key, fields: at } = await written(fields);
      t.write(1, edit(key, approve(at.draft, at.version)));
      await settled(on);
    },
  };
}

test("todo 225: taken back, each name stands where it stood, in Try as once approved; a name new still comes in last", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const { t, order, tried, written, approve: approveAs } = started(on);
  await approveAs({ code: { "p.css": "p{}", "q.css": "q{}", "p.js": "1" } });
  // p.css taken away, r.css new, p.js replaced where it stands
  await approveAs({ code: { "p.css": "", "r.css": "r{}", "p.js": "2" } });
  expect(order()).toEqual(["q.css", "r.css", "p.js"]);
  // taken back: p.css where it stood, before q.css, as a frame trying it shows it; r.css gone; p.js as it was
  const back = await written({ revert: 1 });
  expect(tried(back.key)).toEqual(["p.css", "q.css", "p.js"]);
  // rewriting a revert keeps each restored name's captured place
  t.write(1, edit(back.key, { code: { "p.js": "1 /* edited */" } }));
  await settled(on);
  const revised = t.read(1, "assemblies").find((x) => x.key === back.key)!.fields as {
    draft: number;
    version: number;
  };
  expect(tried(back.key)).toEqual(["p.css", "q.css", "p.js"]);
  t.write(1, edit(back.key, approve(revised.draft, revised.version)));
  await settled(on);
  const restored = t.read(1, "code").find((x) => x.key === "p.js")!.fields!.code;
  expect([order(), restored]).toEqual([["p.css", "q.css", "p.js"], "1 /* edited */"]);
  // the take-back taken back: r.css where it stood, after q.css
  await approveAs({ revert: 1 });
  expect(order()).toEqual(["q.css", "r.css", "p.js"]);
  // a name new comes in after every one, wherever a name taken back stands
  await approveAs({ code: { "a.css": "a{}" } });
  expect(order()).toEqual(["q.css", "r.css", "a.css", "p.js"]);
  on.close();
});

test("todo 225: an assembly may give its names' order, as a folder carried does; else they come in by name", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const { t, order, tried, written, approve: approveAs } = started(on);
  expect(
    no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code: { "x.css": "x{}" }, places: "x" } })),
  ).toBe(`an assembly gives its names' order as a list of them: ["z.css", "a.css"]`);
  expect(
    no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code: { "x.css": "x{}" }, places: [1] } })),
  ).toBe(`an assembly gives its names' order as a list of them: ["z.css", "a.css"]`);
  // the names it gives first, in its order; those it doesn't give after, by name
  const code = { "a.css": "a{}", "m.css": "m{}", "z.css": "z{}", "a.js": "1", "b.js": "2" };
  const given = await written({ code, places: ["z.css", "b.js", "a.css", "gone.css"] });
  expect(tried(given.key)).toEqual(["z.css", "a.css", "m.css", "b.js", "a.js"]);
  // rewriting places updates Try and approval order, and refuses non-text entries
  expect(no(() => t.write(1, edit(given.key, { places: [1] })))).toBe(
    `an assembly gives its names' order as a list of them: ["z.css", "a.css"]`,
  );
  t.write(1, edit(given.key, { places: ["m.css", "z.css", "b.js", "a.css"] }));
  await settled(on);
  const reordered = t.read(1, "assemblies").find((x) => x.key === given.key)!.fields as {
    draft: number;
    version: number;
  };
  expect(tried(given.key)).toEqual(["m.css", "z.css", "a.css", "b.js", "a.js"]);
  t.write(1, edit(given.key, approve(reordered.draft, reordered.version)));
  await settled(on);
  expect(order()).toEqual(["m.css", "z.css", "a.css", "b.js", "a.js"]);
  // and one that gives none, by name, after the rest
  await approveAs({ code: { "d.css": "d{}", "c.css": "c{}" } });
  expect(order()).toEqual(["m.css", "z.css", "a.css", "c.css", "d.css", "b.js", "a.js"]);
  on.close();
});

test("todo 225: a store 0.3.15 made is brought forward where SQLite checks a rename: a name taken away then is put back where every name stood, by name", async () => {
  const on = new Database(":memory:");
  // as a Mac's SQLite has it: the steps turn it off, as Linux, where it runs live, has it
  on.run(`pragma foreign_keys = on; pragma legacy_alter_table = on`);
  const before0315 = await Bun.file(new URL("before/assemblies-0.3.15.sql", import.meta.url)).text();
  members(on, "", { root: "foo" });
  on.run(before0315);
  // a.css and z.css, then m.css, then a.css taken away
  on.run(`insert into assembly (id, says, by, approved, approver, turn, tried) values
      (1, 'a and z', 1, 'then', 1, 1, 'It runs.'), (2, 'm', 1, 'then', 1, 2, 'It runs.'),
      (3, 'a away', 1, 'then', 1, 3, 'It runs.');
    insert into assembly_code (assembly, name, code) values
      (1, 'a.css', 'a{}'), (1, 'z.css', 'z{}'), (2, 'm.css', 'm{}'), (3, 'a.css', '');
    insert into assembly_live (name, assembly) values ('z.css', 1), ('m.css', 2);`);
  const { order, approve: approveAs } = started(on);
  expect(on.query(`select name, since from catboat_assembly_code where code = '' and since is not null`).all()).toEqual(
    [{ name: "a.css", since: 0 }],
  );
  // what is everyone's stands by name, as a fresh page drew it then
  expect(order()).toEqual(["m.css", "z.css"]);
  // taken back, a.css is where every name stood: by name, first
  await approveAs({ revert: 1 });
  expect(order()).toEqual(["a.css", "m.css", "z.css"]);
  await approveAs({ code: { "b.css": "b{}" } });
  expect(order()).toEqual(["a.css", "m.css", "z.css", "b.css"]);
  on.close();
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
    db.run(`drop view link; create view link (token, who, agent) as select * from member_links${more}`);
  links(` union all select 'guest', 'customer/1', 0`);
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
  say({ try: id, doc: "assemblies", kind: "an-assembly", key: id, fields: approve(1, 0) });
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
  const read = async (p: string, name = `file:${"0".repeat(64)}.png`) => {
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
  expect([await read(pass, `file:${shown}`), s.holds(1, "notes", `file:${shown}`)]).toEqual([200, false]);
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
  s.write(1, assembly({ "more.migration.sql": "insert into note (text) values ('approved')" }));
  await settled();
  s.write(1, edit(last().key, approve(1, last().version)));
  await settled();
  // once its frame is shut and tried again (review 040)
  say({ try: id, shut: 1 });
  say({ try: id, open: "notes" });
  expect(
    heard()
      .filter((m) => m.kind === "a-note")
      .map((m) => m.fields.text),
  ).toContain("approved");
  say({ try: id, close: "notes" });
  // one that fails on a copy says so in the frame
  s.write(1, assembly({ "bad.migration.sql": "select * from nowhere" }));
  await settled();
  say({ try: last().key, open: "notes" });
  expect(heard()).toEqual([
    { try: last().key, doc: "notes", no: "bad.migration.sql: no such table: nowhere" },
    { try: last().key, doc: "notes", opened: 1 },
  ]);
  s.write(1, edit(last().key, null));
  await settled();
  s.write(1, edit(id, null));
  await settled();
  // the page gone, its copy goes too
  s.websocket.close(ws);
  // and the frame's script is served as a browser ES module from `/_catboat/frame.js`
  const frameReq = Object.assign(new Request("http://localhost/_catboat/frame.js"), { params: { name: "frame.js" } });
  const script = await (await routes["/_catboat/:name"](frameReq as never)).text();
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
    insert into view_code (name, code, by, approved, approver) values ('home-page.js', '1', 1, 'then', 1),
      ('home-page.js', '2', 1, 'then', 1), ('a.css', 'x', 1, 'then', 1), ('a.css', '', 1, 'then', 1),
      ('b.js', 'y', 1, null, null);
    insert into view_try values (1, 'b.js', 5);`);
  const w = assemblies(old, sql);
  members(old, w.sql, { root: "foo" });
  expect(old.query(`select name, assembly from catboat_assembly_live`).all()).toEqual([
    { name: "home-page.js", assembly: 2 },
  ]);
  expect(old.query(`select id, version from catboat_assembly`).all()).toEqual([
    { id: 1, version: 1 },
    { id: 2, version: 2 },
    { id: 3, version: 3 },
    { id: 4, version: 4 },
    { id: 5, version: null },
  ]);
  // what was tried on a page is tried in a frame now
  expect(old.query(`select 1 from sqlite_master where name = 'view_try'`).get()).toBeNull();
});

test("a store from before assemblies, its document reading its code, is brought forward where SQLite checks a rename; .html/.md leftovers are refused (todo 274)", async () => {
  const old = new Database(":memory:");
  old.run(`create table view_code (id integer primary key, name, code text not null default '', says, by integer,
    via, at, approved, approver integer);
    create table view_try (member integer, name, draft integer references view_code, primary key (member, name));
    create view views (who, doc, kind, id, body) as select null, 'views', 'a-view', name, '{}' from view_code;
    insert into view_code (name, code, by, approved, approver) values ('home-page.js', '1', 1, 'then', 1);`);
  members(old, sql, { root: "foo" });
  const w = assemblies(old, sql);
  const made = members(old, w.sql, { root: "foo" });
  expect(old.query(`select name, assembly from catboat_assembly_live`).all()).toEqual([
    { name: "home-page.js", assembly: 1 },
  ]);
  const t = catboat(old);
  w.serve(t, made);
  // its code is named as the library names it now, though the table it came from named nothing (review 019)
  expect(no(() => t.write(1, assembly({ "BAD NAME.txt": "x" })))).toBe(
    "code is named as lists.sql, aisles.migration.sql, an-item.js or lists.css",
  );
  // a pre-0.4 store retaining .html or .md leftovers is refused on upgrade (todo 274)
  for (const legacy of ["page.html", "lists.md"]) {
    const stuck = new Database(":memory:");
    members(stuck, sql, { root: "foo" });
    stuck.run(`create table view_code (id integer primary key, name, code text not null default '', says, by integer,
      via, at, approved, approver integer);
      create table view_try (member integer, name, draft integer references view_code, primary key (member, name));
      insert into view_code (name, code, by, approved, approver) values ('${legacy}', 'x', 1, 'then', 1);`);
    expect(() => assemblies(stuck, sql)).toThrow(`${legacy}: pre-0.2.0 .html/.md leftover`);
    stuck.close();
  }
});

test("a store as views and drafts kept it is brought forward where SQLite checks a rename: what was written is kept", async () => {
  // as the library made a store on 12 Dec 2026 (`before/`, at 7311fb3): the views and drafts docs and their rules,
  // and an app's own trigger on who approves, as blank's is
  const before = (name: string) => Bun.file(new URL(`before/${name}`, import.meta.url)).text();
  const approves = `create trigger first_member_approves before update of approved on view_draft
    when new.approver is not 1 begin select raise(abort, 'the first member approves'); end;`;
  const old = new Database(":memory:");
  const legacyViews = `${await before("views.sql")}\n;\n${approves}\n;\n${await before("views.rules.sql")}`;
  members(old, "", { root: "foo" });
  old.run(legacyViews);
  old.run(`insert into view_draft (says, by, approved, approver, turn, tried) values ('a look', 1, 'then', 1, 1, 'ran'),
      ('waiting', 1, null, null, null, null);
    insert into view_code values (1, 'a.css', 'p{}'), (2, 'b.css', 'b{}');
    insert into view_live values ('a.css', 1);`);
  const w = assemblies(old, "");
  const made = members(old, w.sql, { root: "foo" });
  const t = catboat(old);
  w.serve(t, made);
  await settled(old);
  const code = () =>
    t
      .open(1, "code")
      .filter((x) => !["a-table", "a-change", "a-plan"].includes(x.kind))
      .map((x) => [x.kind, x.key]);
  expect(code()).toEqual([["a-style", "a.css"]]);
  expect(t.open(1, "assemblies")).toMatchObject([
    {
      kind: "an-assembly",
      key: 2,
      fields: { says: "waiting", code: { "b.css": "b{}" }, tested: ran("No row is lost."), against: 0, version: 1 },
    },
  ]);
  // written before the app's first version was approved, the app has moved past it: its writer writes it again, on the
  // app as it is
  expect(no(() => t.write(1, edit(2, approve(1, 1))))).toBe(
    "the app has changed since it was written: try it on the app as it is, then approve it",
  );
  t.write(1, edit(2, { says: "waiting, on the app as it is" }));
  t.write(1, edit(2, approve(2, 1)));
  await settled(old);
  expect(code()).toEqual([
    ["a-style", "a.css"],
    ["a-style", "b.css"],
  ]);
  // nothing of the old names is left, nor what they said of a name (review 019)
  expect(old.query(`select name from sqlite_master where name glob '*view_*' or name glob '*draft*'`).all()).toEqual(
    [],
  );
  expect(no(() => t.write(1, assembly({ "bad.txt": "x" })))).toBe(
    "code is named as lists.sql, aisles.migration.sql, an-item.js or lists.css",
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
  await settled(on);
  const fails = () => on.query(`select id, fails from catboat_assembly order by id`).all();
  expect(fails()).toEqual([
    { id: 1, fails: 1 },
    { id: 2, fails: 0 },
  ]);
  // as a store kept them before todo 81: what failed was said in its words alone
  const made = on.query<{ type: string; name: string }, []>(
    `select type, name from sqlite_master where type in ('view', 'trigger')`,
  );
  for (const { type, name } of made.all()) on.run(`drop ${type} if exists "${name}"`);
  on.run(`alter table catboat_assembly rename to assembly;
    alter table catboat_assembly_code rename to assembly_code;
    alter table catboat_assembly_live rename to assembly_live;
    alter table catboat_assembly_seen rename to assembly_seen;
    alter table assembly rename column version to turn;
    alter table assembly rename column draft to version;
    alter table assembly rename column tested to tried;
    alter table assembly_seen rename column version to turn;
    alter table assembly_seen rename column draft to version;
    alter table assembly drop column fails;
    delete from catboat_forward where name in (
      'an assembly says it failed apart from its words',
      'catboat''s own assembly tables are catboat_*',
      'assemblies use draft, version, tested, and migrations'
    )`);
  t = start();
  expect(fails()).toEqual([
    { id: 1, fails: 1 },
    { id: 2, fails: 0 },
  ]);
  expect(no(() => t.write(1, edit(1, approve(1, 0))))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  t.write(1, edit(2, approve(1, 0)));
  // written again, it is tried again, and what it did said again
  t.write(1, edit(1, { code: { "x.js": "export const x = 1;" } }));
  await settled(on);
  expect(fails()).toEqual([
    { id: 1, fails: 0 },
    { id: 2, fails: 0 },
  ]);
});

test("a bearer who isn't a member reads the web components and styles, which draw their page: not the migrations", async () => {
  const on = new Database(":memory:");
  // an app with a link of its own besides its members': a guest's
  const app = `create view link (token, who, agent) as select * from member_links union all select 'a guest', 'guest/1', 0;`;
  const w = assemblies(on, app);
  const made = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  // an assembly is tried as it is written, as any app's are
  w.serve(t, made);
  t.write(
    1,
    assembly({
      "guest-page.js": "1",
      "a.css": "p{}",
      "a.js": "1",
      "a.sql": "create view v_a as select 1;",
      "b.sql": "",
    }),
  );
  await settled(on);
  const [d] = t.open(1, "assemblies");
  t.write(1, edit(d!.key as number, approve(1, version(t))));
  await settled(on);
  const names = (who: Who) =>
    t
      .open(who, "code")
      .filter((v) => v.kind !== "a-table" && v.kind !== "a-change")
      .map((v) => v.key);
  expect(names("guest/1")).toEqual(["a.css", "scripts", "a.js", "guest-page.js"]);
  expect(names(1)).toEqual(["a.sql", "a.css", "scripts", "a.js", "guest-page.js"]);
  // the plan of its scripts is theirs too: each in its place, with the assembly its code is from, and the app's version
  // (todo 223); and each script says that assembly
  const guest = t.open("guest/1", "code");
  expect(guest.find((v) => v.kind === "a-plan")!.fields).toEqual({
    scripts: [
      ["a.js", d!.key],
      ["guest-page.js", d!.key],
    ],
    version: 1,
  });
  expect(guest.find((v) => v.key === "a.js")!.fields).toEqual({ code: "1", assembly: d!.key });
  // and nothing of the tables, nor the assemblies
  expect([guest.length, t.open("guest/1", "assemblies").length]).toEqual([4, 0]);
});

test("review 043: a guest link can't add code to, revert, or run the migrations of a waiting assembly (todos 240, 241)", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on; create table if not exists note (id integer primary key, text);`);
  const app = `create view link (token, who, agent) as select * from member_links union all select 'cust', 'customer/1', 0;`;
  const w = assemblies(on, app);
  const made = members(on, w.sql, { root: "foo" });
  on.run(`insert into note values (1, 'kept')`);
  const t = catboat(on);
  w.serve(t, made);
  // approve version 1 so revert has a target, then leave a waiting assembly with a destructive migration
  t.write(1, assembly({ "a.css": "p{}" }, "first"));
  await settled(on);
  t.write(1, edit(1, approve(1, 0)));
  await settled(on);
  t.write(1, assembly({ "tidy.migration.sql": "delete from note;", "b.css": "b{}" }, "waiting"));
  await settled(on);
  const waitingCode = () =>
    on.query(`select name, code from catboat_assembly_code where assembly = 2 order by name`).all();
  const before = waitingCode();
  // todo 240: a non-member's add or revert changes nothing and injects nothing into assembly 2
  expect(no(() => t.write("customer/1", assembly({ "evil.js": "alert(1)" })))).toBe("nothing changed");
  expect(no(() => t.write("customer/1", { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } }))).toBe(
    "nothing changed",
  );
  expect(waitingCode()).toEqual(before);
  // todo 241: a non-member's approval runs no migration, records no migration, and leaves rows intact
  const schemaBefore = on.query<{ schema_version: number }, []>(`pragma schema_version`).get()!.schema_version;
  expect(no(() => t.write("customer/1", edit(2, approve(1, 1))))).toBe("nothing changed");
  expect(on.query(`select count(*) n from note`).get()).toEqual({ n: 1 });
  expect(on.query(`select 1 from catboat_forward where name like 'assembly 2:%'`).get()).toBeNull();
  // and approving a key that isn't pending (999, or already-approved 1) remakes nothing
  expect(no(() => t.write(1, edit(999, approve(1, 1))))).toBe("nothing changed");
  expect(no(() => t.write(1, edit(1, approve(1, 1))))).toBe("nothing changed");
  expect(on.query<{ schema_version: number }, []>(`pragma schema_version`).get()!.schema_version).toBe(schemaBefore);
  // the real member can still approve assembly 2 cleanly
  t.write(1, edit(2, approve(1, 1)));
  await settled(on);
  expect(on.query(`select count(*) n from note`).get()).toEqual({ n: 0 });
  // multi-file write and multi-file revert on id > 1 attach every file to the new assembly, never an earlier one
  t.write(1, assembly({ "m1.css": "a{}", "m2.css": "b{}", "m3.css": "c{}" }, "multi"));
  await settled(on);
  const multiId = on.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  expect(
    on.query(`select assembly, name from catboat_assembly_code where name like 'm%.css' order by name`).all(),
  ).toEqual([
    { assembly: multiId, name: "m1.css" },
    { assembly: multiId, name: "m2.css" },
    { assembly: multiId, name: "m3.css" },
  ]);
  t.write(1, edit(multiId, approve(1, 2)));
  await settled(on);
  t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
  await settled(on);
  const undoId = on.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  expect(
    on.query(`select assembly, name from catboat_assembly_code where assembly = ? order by name`).all(undoId),
  ).toEqual([
    { assembly: undoId, name: "m1.css" },
    { assembly: undoId, name: "m2.css" },
    { assembly: undoId, name: "m3.css" },
  ]);
  t.write(1, edit(undoId, null));
  await settled(on);
  // approving a pre-stamped assembly still enforces made()'s FK, page-doc, and error-redaction guards on the live store
  const stamp = (code: Record<string, string>) => {
    t.write(1, assembly(code));
    const key = on.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
    on.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = ?`, [key]);
    return { key, version: on.query<{ v: number }, []>(`select max(version) v from catboat_assembly`).get()!.v };
  };
  for (const [code, want] of [
    [
      { "fk.migration.sql": "create table child (n references note); insert into child values (999);" },
      "it leaves a row pointing at one that isn't there",
    ],
    [
      {
        "hide.sql":
          "create view doc_members (who, doc, kind, key, fields) as select 1, 'members', 'a-member', 1, '{}' where 0;",
      },
      "it takes members from the page",
    ],
    [
      {
        "known.migration.sql":
          "create table g (x); create trigger g_no before insert on g begin select raise(abort, 'known'); end; insert into g values (1);",
      },
      "known.migration.sql: known",
    ],
    [
      {
        "secret.migration.sql":
          "create table g (x); create trigger g_no before insert on g begin select raise(abort, 's' || 'ecret'); end; insert into g values (1);",
      },
      "secret.migration.sql: a rule refused it, in words its SQL doesn't say",
    ],
    [
      { "path1.migration.sql": "select json_extract('{}', 'badpath');" },
      "path1.migration.sql: bad JSON path: 'badpath'",
    ],
    [
      { "path2.migration.sql": "select json_extract('{}', 'bad' || 'path');" },
      "path2.migration.sql: bad JSON path: '…'",
    ],
    [{ "open.sql": "create view v as select 1; /*" }, "its SQL: a comment `/*` is never closed by `*/`"],
  ] as [Record<string, string>, string][]) {
    const { key, version: ver } = stamp(code);
    expect(no(() => t.write(1, edit(key, approve(1, ver))))).toBe(want);
    t.write(1, edit(key, null));
  }
  await settled(on);
  on.close();
});

test("review 043: a trial that never ends is killed in its child process, Try refuses it, and private errors stay redacted (todo 242)", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on;
    create table if not exists secret (val);
    insert or ignore into secret values ('topsecret');`);
  const loop = `create view doc_loop (who, doc, kind, key, fields) as
    with recursive r (n) as (select 1 union all select n + 1 from r)
    select 1, 'loop', 'a-row', n, '{}' from r;`;
  const w = assemblies(on, "", {
    timeout: 120,
  });
  const made = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, made);
  const out: any[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (s: string) => out.push(JSON.parse(s)),
    close() {},
    subscribe() {},
    unsubscribe() {},
  } as any;
  t.websocket.open(ws);
  out.length = 0;
  // write a hanging assembly, plus a second healthy assembly while the first is draining (concurrent schedule)
  t.write(1, assembly({ "loop.sql": loop }, "hangs"));
  // Try refuses an assembly still being tried, without running its SQL on the server thread
  t.websocket.message(ws, JSON.stringify({ try: 1, open: "loop" }));
  expect(out.splice(0)).toEqual([
    { try: 1, doc: "loop", no: "it is being tested on a copy of the store: look again in a moment" },
    { try: 1, doc: "loop", opened: 1 },
  ]);
  await Bun.sleep(20);
  // server stays responsive while the hanging trial runs in its child process
  t.write(1, assembly({ "ok.css": "p{}" }, "healthy"));
  // also trigger a concurrent child process on a second store to exercise non-idle process disposal
  const other = new Database(":memory:");
  const w2 = assemblies(other, "", { timeout: 120 });
  const made2 = members(other, w2.sql, { root: "foo" });
  const t2 = catboat(other);
  w2.serve(t2, made2);
  t2.write(1, assembly({ "x.css": "x{}" }, "other"));
  await Promise.all([settled(on), settled(other)]);
  const rows = on
    .query<{ id: number; tested: string; fails: number | null }, []>(
      `select id, tested, fails from catboat_assembly order by id`,
    )
    .all();
  expect(rows[0]).toEqual({
    id: 1,
    tested: "It fails on a copy of the store: it didn't end in 0.12 seconds",
    fails: 1,
  });
  expect(rows[1]!.fails).toBe(0);
  expect(rows[1]!.tested).toStartWith(RUNS);
  // Try refuses a timed-out assembly without running its SQL on the server thread
  t.websocket.message(ws, JSON.stringify({ try: 1, open: "loop" }));
  expect(out.splice(0)).toEqual([
    { try: 1, doc: "loop", no: "it didn't end in 0.12 seconds" },
    { try: 1, doc: "loop", opened: 1 },
  ]);
  // a doc view error derived from a private row is redacted by fit() in the trial result
  t.write(
    1,
    assembly(
      {
        "leak.sql":
          "create view doc_leak (who, doc, kind, key, fields) as select 1, 'leak', 'a-row', 1, json_extract('{}', val) from secret;",
      },
      "leak",
    ),
  );
  // a migration that modifies catboat_assembly_code is seen when remake re-reads live SQL after migrations run
  t.write(
    1,
    assembly(
      {
        "a.sql": "create view doc_ok (who, doc, kind, key, fields) as select 1, 'ok', 'a-row', 1, '{}';",
        "b.migration.sql": "update catboat_assembly_code set code = 'pragma user_version = 1;' where name = 'a.sql';",
      },
      "mutates-code",
    ),
  );
  await settled(on);
  const leakRow = on
    .query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 3`)
    .get()!;
  expect(leakRow.fails).toBe(1);
  expect(leakRow.tested).not.toContain("topsecret");
  expect(leakRow.tested).toContain("'…'");
  const mutRow = on
    .query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 4`)
    .get()!;
  expect(mutRow.fails).toBe(1);
  expect(mutRow.tested).toContain("an assembly doesn't say `pragma`");
  // defense-in-depth: a pre-stamped failing assembly still fails safely inside Try's copyFor
  on.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = 4`);
  t.websocket.message(ws, JSON.stringify({ try: 4, open: "ok" }));
  expect(out.splice(0)[0].no).toContain("an assembly doesn't say `pragma`");
  t.websocket.close(ws);
  // a restart with the untried hanging assembly in the store returns immediately and kills it in a child process
  on.run(`update catboat_assembly set tested = null, fails = null where id = 1`);
  const t0 = performance.now();
  const w3 = assemblies(on, "", { timeout: 120 });
  const made3 = members(on, w3.sql, { root: "foo" });
  const t3 = catboat(on);
  w3.serve(t3, made3);
  expect(performance.now() - t0).toBeLessThan(80);
  await settled(on);
  expect(
    on.query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 1`).get(),
  ).toEqual({
    tested: "It fails on a copy of the store: it didn't end in 0.12 seconds",
    fails: 1,
  });
  other.close();
  on.close();
});

// The page's side.
let doc: HTMLElement;
const said: string[] = [];
const asked: unknown[] = [];
/** Each is a thing of its kind, by its name, as `code` says it. */
const KIND = { css: "a-style", js: "a-component", sql: "a-migration" } as const;
const CODE = Object.values(KIND).join(", ");
/** The scripts' own doc: a script run stays on the page, as the plan names it, while the styles beside it come and go. */
let scripts: HTMLElement;
/** Mock module server for ES module imports in happy-dom (todos 248, 289). */
const modules = new Map<string, string>();
let modServer: ReturnType<typeof Bun.serve>;
let lastModPath = "";
/** What the plan names, in order: each script put, after those before it, its code from assembly 1. */
const plan: string[] = [];
const planned = (...names: string[]) => {
  plan.push(...names.filter((n) => !plan.includes(n)));
  const it = scripts.querySelector("a-plan") ?? scripts.appendChild(document.createElement("a-plan"));
  it.setAttribute("data-version", "1");
  it.setAttribute("data-scripts", JSON.stringify(plan.map((n) => [n, 1])));
};
const put = (name: string, code: string) => {
  if (name.endsWith(".js")) {
    modules.set(name, code);
    planned(name);
    return scripts.querySelector("a-plan")!;
  }
  const it = doc.appendChild(document.createElement(KIND[name.split(".").pop() as keyof typeof KIND]));
  it.setAttribute("key", name);
  it.setAttribute("data-code", code);
  return it;
};

beforeAll(async () => {
  modServer = Bun.serve({
    port: 0,
    fetch(req) {
      lastModPath = new URL(req.url).pathname;
      const name = lastModPath.split("/").pop()!;
      const body = modules.get(name);
      if (body == null) return new Response("not found", { status: 404 });
      return new Response(body, { headers: { "content-type": "text/javascript; charset=utf-8" } });
    },
  });
  enter(`http://localhost:${modServer.port}/`);
  const { resetCode } = await import("catboat/code");
  resetCode();
  await import("catboat/an-assembly");
  document.body.innerHTML = `<catboat-doc></catboat-doc><footer></footer>`;
  doc = document.querySelector("catboat-doc")!;
  scripts = document.head.appendChild(document.createElement("catboat-doc"));
  addEventListener("no", (e) => said.push((e as CustomEvent).detail));
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
});
afterAll(async () => {
  await leave();
  modServer.stop(true);
});

test("code is drawn as its name says: a style as its look, a web component run, the page a web component's; a migration, not at all", async () => {
  const { ready } = await import("catboat/code");
  const css = put("lists.css", `nav { color: red }`);
  // the page's own element is placed before the doc, for a web component to draw, taking no place of its own; a
  // style's sheet is inside it (review 041)
  expect(document.body.innerHTML).toBe(
    `<home-page style="display: contents"></home-page><catboat-doc>` +
      `<a-style key="lists.css" data-code="nav { color: red }"><style>nav { color: red }</style></a-style></catboat-doc>` +
      `<footer></footer>`,
  );
  // changed, what it made is made again; told the same, it isn't
  const style = document.querySelector("style");
  css.setAttribute("data-code", `nav { color: red }`);
  expect(document.querySelector("style")).toBe(style);
  css.setAttribute("data-code", `nav { color: blue }`);
  expect([...document.querySelectorAll("style")].map((s) => s.textContent)).toEqual(["nav { color: blue }"]);
  // changed, a style stays where it stood among the others, as the doc orders them (review 019)
  const after = put("more.css", `nav { color: green }`);
  css.setAttribute("data-code", `nav { color: red }`);
  const sheets = () => [...document.querySelectorAll("style")].map((s) => s.textContent);
  expect(sheets()).toEqual(["nav { color: red }", "nav { color: green }"]);
  expect(document.querySelector("style")).toBe(style);
  // moved in the doc, its sheet moves with it, not drawn again (review 041)
  doc.prepend(after);
  expect([sheets(), css.querySelector("style")]).toEqual([["nav { color: green }", "nav { color: red }"], style]);
  after.remove();
  // the web component that defines it draws what the page holds (as a native ES module)
  put(
    "home-page.js",
    `import { define } from "catboat/thing";
     define("home-page", class extends HTMLElement { connectedCallback() { this.insertAdjacentHTML("beforebegin", "<main>home</main>"); } });`,
  );
  await Bun.sleep(0);
  await ready();
  expect(document.querySelector("body > main + home-page")).not.toBeNull();
  document.querySelector("main")!.remove();
  const sql = put("lists.sql", `<b>not drawn</b>`);
  expect(document.querySelector("b")).toBeNull();
  // gone, what it put in the page goes with it; the page's element is the page's
  for (const it of [css, sql]) it.remove();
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
  expect(document.body.innerHTML).toStartWith("<catboat-doc>");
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
  change.setAttribute("data-says", "Items go in aisles");
  change.remove();
  // made with its words before it is put on the page, or drawn from the page's own text, it says them once it is
  // there, and once: moved, it doesn't again (review 023)
  const made = document.createElement("a-change");
  made.setAttribute("data-says", "Steps wait on steps");
  doc.append(made);
  doc.append(made);
  made.remove();
  doc.innerHTML = `<a-change key="5" data-says="Orders ring in"></a-change>`;
  doc.replaceChildren();
  // told it in this browser, it isn't told again: the page loaded again, or another page
  doc.innerHTML = `<a-change key="5" data-says="Orders ring in"></a-change>`;
  doc.replaceChildren();
  // a frame of no origin of its own has no storage, and is refused it: there, it is said each time it is drawn
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new DOMException("The document is sandboxed", "SecurityError");
    },
  });
  doc.innerHTML = `<a-change key="5" data-says="Orders ring in"></a-change>`;
  doc.replaceChildren();
  Object.defineProperty(globalThis, "localStorage", storage);
  removeEventListener("said", hear);
  expect(notices).toEqual(["Items go in aisles", "Steps wait on steps", "Orders ring in", "Orders ring in"]);
});

test("what is run is run once as a native ES module, with no global catboat", async () => {
  const { ready } = await import("catboat/code");
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  put(
    "a-thing.js",
    `import { Thing, define, template } from "catboat/thing";
     globalThis.__hasGlobalCatboat = "catboat" in globalThis;
     define("a-thing", class extends Thing { constructor() { super(template("<b part='words'>drawn</b>")); } });`,
  );
  await Bun.sleep(0);
  await ready();
  const thing = doc.appendChild(document.createElement("a-thing"));
  expect([
    part(thing, "words").textContent,
    (globalThis as { __hasGlobalCatboat?: boolean }).__hasGlobalCatboat,
  ]).toEqual(["drawn", false]);
  // told the same plan again, it isn't run again nor reloaded
  planned("a-thing.js");
  await Bun.sleep(0);
  await ready();
  expect(reload).not.toHaveBeenCalled();
  reload.mockRestore();

  // one that fails says so, under its name; throwing a non-Error value reports it cleanly without stopping others
  // in the same batch; appending onto a failed prefix reloads coherently (review 056, finding 2)
  const { resetCode } = await import("catboat/code");
  const error = spyOn(console, "error").mockImplementation(() => {});
  put("broken.js", `nothing.here()`);
  await Bun.sleep(0);
  await ready();
  expect(said).toEqual([expect.stringContaining("broken.js:")]);
  expect(error.mock.calls[0]![0]).toBe("broken.js");
  // appending after a failed module triggers a coherent reload rather than skipping the broken prefix
  const reloadFailed = spyOn(location, "reload").mockImplementation(() => {});
  modules.set("after-broken.js", "globalThis.__afterBroken = true;");
  planned("after-broken.js");
  await Bun.sleep(0);
  await ready();
  expect([reloadFailed.mock.calls.length, (globalThis as { __afterBroken?: boolean }).__afterBroken]).toEqual([
    1,
    undefined,
  ]);
  reloadFailed.mockRestore();
  // reset for independent non-Error throw + native import() fallback assertions
  resetCode();
  plan.length = 0;
  said.length = 0;
  modules.set("null-throw.js", "throw null;");
  modules.set("after-null.js", "globalThis.__afterNull = true;");
  planned("null-throw.js", "after-null.js");
  await Bun.sleep(0);
  await ready();
  expect([said, (globalThis as { __afterNull?: boolean }).__afterNull]).toEqual([["null-throw.js: null"], true]);
  resetCode();
  plan.length = 0;
  // native import() fallback when __catboatImport hook is absent (real browser path)
  const savedImport = (globalThis as { __catboatImport?: unknown }).__catboatImport;
  delete (globalThis as { __catboatImport?: unknown }).__catboatImport;
  try {
    said.length = 0;
    planned("native-fallback.js");
    await Bun.sleep(0);
    await ready();
    expect(said).toEqual([expect.stringContaining("native-fallback.js:")]);
  } finally {
    (globalThis as { __catboatImport?: unknown }).__catboatImport = savedImport;
  }
  resetCode();
  plan.length = 0;
  error.mockRestore();
});

test("a web component imports from catboat and from the scripts beside it (named, default, namespace, re-export) in ES module order", async () => {
  said.length = 0;
  const { order, ready } = await import("catboat/code");
  const before = order().length;
  modules.set("routed.js", `import { route, mark } from "catboat/route";\nexport default [typeof route, typeof mark];`);
  modules.set(
    "fields.js",
    `import { Thing as Base } from "catboat/thing";
export class Fields extends Base {}
const money = (cents) => "$" + (cents / 100).toFixed(2);
export { money };`,
  );
  modules.set(
    "an-entry.js",
    `import { define, template } from "catboat/thing";
import * as F from "./fields.js";
import routed from "./routed.js";
globalThis.__routedTypes = routed;
define("an-entry", class extends F.Fields { constructor() { super(template("<b part='words'></b>")); this.$("words").textContent = F.money(250); } });`,
  );
  planned("routed.js", "an-entry.js", "fields.js");
  await Bun.sleep(0);
  await ready();
  const entry = doc.appendChild(document.createElement("an-entry"));
  expect([part(entry, "words").textContent, (globalThis as { __routedTypes?: string[] }).__routedTypes]).toEqual([
    "$2.50",
    ["function", "function"],
  ]);
  expect(order().slice(before)).toEqual(["routed.js", "an-entry.js", "fields.js"]);

  // a failing module or missing relative import is reported under its name without stopping independent scripts
  const { resetCode } = await import("catboat/code");
  const error = spyOn(console, "error").mockImplementation(() => {});
  modules.set("fails.js", `export const it = nothing.here;`);
  modules.set("lost.js", `import "./gone.js";`);
  planned("fails.js", "lost.js");
  await Bun.sleep(0);
  await ready();
  expect(said).toEqual([expect.stringContaining("fails.js:"), expect.stringContaining("lost.js:")]);
  error.mockRestore();
  resetCode();
  plan.length = 0;

  // native ES module evaluation order: shared dependency runs once before every importer
  const runs = ((globalThis as { runs?: string[] }).runs = [] as string[]);
  modules.set("three.js", `globalThis.runs.push("three");`);
  modules.set("one.js", `import "./three.js";\nglobalThis.runs.push("one");`);
  modules.set("two.js", `import "./three.js";\nglobalThis.runs.push("two");`);
  planned("one.js", "two.js", "three.js");
  await Bun.sleep(0);
  await ready();
  expect(runs).toEqual(["three", "one", "two"]);

  // guest ?link= page awaits codePass and requests /code/p/<pass>/v/<version>/<name> (todo 289)
  history.pushState({}, "", "/?link=guest-tok");
  modules.set("guest-mod.js", `globalThis.__guestLoaded = true;`);
  planned("guest-mod.js");
  await Bun.sleep(5);
  expect((globalThis as { __guestLoaded?: boolean }).__guestLoaded).toBeUndefined();
  document.documentElement.dataset.codePass = "live-code-pass";
  dispatchEvent(new Event("code-pass"));
  await ready();
  expect([(globalThis as { __guestLoaded?: boolean }).__guestLoaded, lastModPath]).toEqual([
    true,
    "/code/p/live-code-pass/v/1/guest-mod.js",
  ]);
  // a subsequent guest module reuses the already-stored codePass immediately
  modules.set("guest-mod2.js", `globalThis.__guestLoaded2 = true;`);
  planned("guest-mod2.js");
  await Bun.sleep(0);
  await ready();
  expect((globalThis as { __guestLoaded2?: boolean }).__guestLoaded2).toBe(true);
  // reconnecting with a rotated codePass triggers a coherent reload rather than splitting module identity (review 056, finding 2)
  const guestReload = spyOn(location, "reload").mockImplementation(() => {});
  document.documentElement.dataset.codePass = "rotated-code-pass";
  modules.set("guest-mod3.js", `globalThis.__guestLoaded3 = true;`);
  planned("guest-mod3.js");
  await Bun.sleep(0);
  await ready();
  expect([guestReload.mock.calls.length, (globalThis as { __guestLoaded3?: boolean }).__guestLoaded3]).toEqual([
    1,
    undefined,
  ]);
  guestReload.mockRestore();
  delete document.documentElement.dataset.codePass;
  history.pushState({}, "", "/");
  resetCode();
  plan.length = 0;

  for (const it of doc.querySelectorAll(CODE)) it.remove();
});

test("an open page told a new plan runs only what follows what ran, unchanged; else it is loaded again, once, running none of it first (todo 224)", async () => {
  const { ready } = await import("catboat/code");
  const runs = ((globalThis as { runs?: string[] }).runs = [] as string[]);
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  // what is new after what ran, unchanged, runs: what it imports first, with no reload
  modules.set("five.js", `globalThis.runs.push("five");`);
  modules.set("four.js", `import "./five.js";\nglobalThis.runs.push("four");`);
  planned("four.js", "five.js");
  await Bun.sleep(0);
  await ready();
  expect([runs, reload.mock.calls.length]).toEqual([["five", "four"], 0]);
  // a plan naming a script replaced, from another assembly, and one new after it: reloads once and never loads six.js
  modules.set("six.js", `globalThis.runs.push("six");`);
  const told = scripts.querySelector("a-plan")!;
  told.setAttribute("data-scripts", JSON.stringify([...plan.map((n) => [n, n === "four.js" ? 2 : 1]), ["six.js", 1]]));
  told.setAttribute("data-version", "2");
  await Bun.sleep(0);
  await ready();
  expect([runs, reload.mock.calls.length]).toEqual([["five", "four"], 1]);
  told.setAttribute("data-scripts", JSON.stringify([["six.js", 1]]));
  await Bun.sleep(0);
  expect(reload).toHaveBeenCalledTimes(1);
  reload.mockRestore();
  // the change that came with it is said by the page loaded again, not kept as told by this one (review 024)
  localStorage.clear();
  const notices: string[] = [];
  const hear = (e: Event) => notices.push((e as CustomEvent).detail);
  addEventListener("said", hear);
  doc.insertAdjacentHTML("beforeend", `<a-change key="7" data-says="A thing, drawn again"></a-change>`);
  removeEventListener("said", hear);
  expect([notices, localStorage.getItem("catboat-said")]).toEqual([[], null]);
  doc.querySelector("a-change")!.remove();
  document.querySelector("home-page")?.remove();
  // the page is being loaded again: its scripts' doc goes
  scripts.remove();
});

test("an assembly's row: what it says, whose it is, what it did on a copy, and what it asks", async () => {
  document.body.innerHTML = `<an-assembly key="4" data-says="Ticks are green." data-by="Peter" data-via="claude" data-draft="3"
    data-tested="It runs." data-fails="0" data-code='{"an-item.js":"1 + 1","old.css":""}' data-mine="1" data-against="0" data-version="0"></an-assembly>
    <an-assembly key="5" data-by="Sam" data-code="not json" data-against="0"></an-assembly>`;
  const [mine, sams] = [...document.querySelectorAll("an-assembly")];
  await drawn();
  const shown = (d: Element | undefined) =>
    ["words", "whose", "tested", "names", "lines"].map((p) => part(d, p).textContent);
  expect(shown(mine)).toEqual([
    "Ticks are green.",
    "Peter, by claude",
    "It runs.",
    "an-item.js, old.css",
    "── an-item.js\n1 + 1\n\n── old.css\n(it is taken away)",
  ]);
  expect(shown(sams)).toEqual(["", "Sam", "", "", ""]);
  // pending row has list Approve disabled until its store trial passes (todo 258; review 056)
  expect(part<HTMLButtonElement>(sams, "approve").disabled).toBe(true);
  sams!.setAttribute("data-tested", "It fails on a copy.");
  sams!.setAttribute("data-fails", "1");
  await drawn();
  expect(part<HTMLButtonElement>(sams, "approve").disabled).toBe(true);
  sams!.setAttribute("data-tested", "It runs.");
  sams!.setAttribute("data-fails", "0");
  await drawn();
  expect(part<HTMLButtonElement>(sams, "approve").disabled).toBe(false);
  part(mine, "approve").click();
  part(sams, "approve").click();
  // × is tapped twice: the first asks, in its own words, and writes nothing; the second takes it away
  const drop = part(mine, "drop");
  drop.click();
  expect([drop.textContent, drop.getAttribute("aria-label"), asked.length]).toEqual(["Remove?", "Remove?", 2]);
  drop.click();
  expect([drop.textContent, drop.getAttribute("aria-label")]).toEqual(["×", "Remove this assembly"]);
  expect(asked.splice(0)).toEqual([approve(3, 0), approve(1, 0), null]);
});

test("the Agent panel: offered while there is a trial ID, which its words and its button copy; shut with the ID, and by a click in the frame (review 067)", async () => {
  document.body.innerHTML = `<an-assembly key="6" data-says="A desk." data-draft="1" data-version="0" data-tested="It runs." data-fails="0"></an-assembly>`;
  await drawn();
  const row = document.querySelector("an-assembly") as HTMLElement & { show(): void; hide(): void };
  const [toggle, panel] = [part<HTMLButtonElement>(row, "agent-toggle"), part(row, "agent")];
  const [id, copy, says] = [part(row, "trial"), part<HTMLButtonElement>(row, "trial-copy"), part(row, "copied")];
  // happy-dom has no popover: open or not is as the test says, and it is shut as the browser would be asked to
  let open = false;
  const shut = mock(() => void (open = false));
  panel.matches = ((q: string) => q === ":popover-open" && open) as typeof panel.matches;
  panel.hidePopover = shut;
  row.show();
  // Agent is offered only while there is an ID to give; its panel is no menu, and its button is named for what it
  // does (findings 1 and 2)
  expect([toggle.hidden, toggle.hasAttribute("aria-haspopup"), copy.getAttribute("aria-label")]).toEqual([
    true,
    false,
    "Copy the trial ID",
  ]);
  const told = (detail: object) => dispatchEvent(new CustomEvent("try", { detail: { try: 6, ...detail } }));
  told({ trial: "t-1" });
  expect([toggle.hidden, id.textContent]).toEqual([false, "t-1"]);
  // a click on the ID's words copies it, as one on its button does, and the panel says so
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (t) => void copied.push(t));
  // the clipboard answers in turns of the same task: a wait by the clock would let happy-dom's frame load again, which
  // Preview takes for the draft leaving (review 060), and shuts
  const answered = async () => {
    for (let turn = 0; turn < 4; turn++) await Promise.resolve();
  };
  id.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await answered();
  expect([copied.splice(0), says.textContent]).toEqual([["t-1"], "Copied: paste it to your agent"]);
  // opened or closed again, the panel says nothing of the last copy
  panel.dispatchEvent(new Event("toggle"));
  expect(says.textContent).toBe("");
  // a browser that refuses says so, as one with no clipboard does
  clipboard.mockImplementation(() => Promise.reject(new Error("not allowed")));
  copy.click();
  await answered();
  expect(says.textContent).toBe("It couldn’t be copied here: select it, and copy it");
  clipboard.mockRestore();
  // the window's keys lost to another window leave the panel open, to paste the ID where the agent is; lost to the
  // frame, by a click in it, they shut it (finding 3)
  open = true;
  dispatchEvent(new Event("blur"));
  expect([shut.mock.calls.length, open]).toEqual([0, true]);
  const frame = part<HTMLIFrameElement>(row, "page");
  Object.defineProperty(row.shadowRoot, "activeElement", { configurable: true, get: () => frame });
  dispatchEvent(new Event("blur"));
  expect([shut.mock.calls.length, open]).toEqual([1, false]);
  // the copy ended: its ID is no longer given, nor what was said of copying it, and the panel is shut (finding 1)
  open = true;
  told({ expired: 1 });
  expect([toggle.hidden, id.textContent, says.textContent, open]).toEqual([true, "", "", false]);
  row.hide();
});

test("review 040: a row says what it adds, replaces and takes away, and where it stands against the app's version", async () => {
  document.body.innerHTML = `<an-assembly key="6" data-says="A desk." data-draft="2" data-against="1" data-version="3"
    data-tested="It runs." data-fails="0" data-changed="home-page.js, old.css" data-replaces='{"home-page.js":"Workings.","old.css":""}'
    data-code='{"home-page.js":"1","cal.js":"2","old.css":"","dates.migration.sql":"create table d (x)"}'></an-assembly>`;
  const row = document.querySelector("an-assembly")!;
  await drawn();
  const approveBtn = part<HTMLButtonElement>(row, "approve");
  expect([part(row, "account").textContent, part(row, "trying-account").textContent]).toEqual([
    "Adds cal.js. Replaces home-page.js, from “Workings”. Takes away old.css. Runs once: dates.migration.sql.",
    "Adds cal.js. Replaces home-page.js, from “Workings”. Takes away old.css. Runs once: dates.migration.sql.",
  ]);
  // the app moved on since it was written: it is tried on the app as it is before it is approved from the list
  expect([part(row, "version").textContent, approveBtn.disabled]).toEqual([
    "Since it was written, the app has moved from version 1 to version 3, changing home-page.js, old.css. Try it on the app as it is before approving it.",
    true,
  ]);
  row.setAttribute("data-seen", "3");
  await drawn();
  expect([part(row, "version").textContent, approveBtn.disabled]).toEqual([
    "Since it was written, the app has moved from version 1 to version 3, changing home-page.js, old.css. You have tried it on the app as it is.",
    false,
  ]);
  approveBtn.click();
  expect(asked.splice(0)).toEqual([approve(2, 3)]);
  // written on the app as it is, it says only that it was tried by whoever asks; with nothing to say, nothing shows
  row.setAttribute("data-against", "3");
  await drawn();
  expect([part(row, "version").textContent, part(row, "version").hidden]).toEqual([
    "You have tried it on the app as it is.",
    false,
  ]);
  row.setAttribute("data-seen", "2");
  await drawn();
  expect([part(row, "version").hidden, approveBtn.disabled]).toEqual([true, false]);
});

test("Preview opens a CSP-locked frame with link stylesheets, pure-JS SHA-256 import map, per-draw nonce, and trial progress (todos 243, 258, 272; review 056)", async () => {
  // pure-JS SHA-256 matches WebCrypto/Bun.CryptoHasher so Preview works on plain HTTP LAN without crypto.subtle (review 056, finding 8)
  const { sha256Base64 } = await import("catboat/an-assembly");
  for (const sample of ["", "abc", `{"imports":{"catboat/thing":"http://192.168.1.5:3433/_catboat/thing.js"}}`])
    expect(sha256Base64(sample)).toBe(new Bun.CryptoHasher("sha256").update(sample).digest("base64"));

  // host page's external stylesheet is forwarded as a `<link rel="stylesheet">` (todo 272)
  const linkEl = document.head.appendChild(document.createElement("link"));
  linkEl.setAttribute("rel", "stylesheet");
  linkEl.setAttribute("href", "/style.css");
  document.body.innerHTML = `<catboat-doc><an-assembly key="4" data-says="Ticks." data-draft="1" data-tested="It runs." data-fails="0" data-code="{}"></an-assembly>
    <an-assembly key="5" data-draft="1" data-code="{}"></an-assembly></catboat-doc>`;
  const doc = document.querySelector("catboat-doc") as HTMLElement & { say: (m: object) => Promise<boolean> };
  const said = mock(async (_m: object) => true);
  doc.say = said;
  type Row = HTMLElement & { draw(): void };
  const [row, pending] = [...document.querySelectorAll("an-assembly")] as [Row, Row];
  const frame = part<HTMLIFrameElement>(row, "page");
  const dialog = part<HTMLDialogElement>(row, "trying");
  const origin = location.origin;

  part(row, "try").click();
  await drawn();
  expect(dialog.open).toBe(true);
  expect(part(row, "trying-words").textContent).toBe("Ticks.");
  // strict CSP with importmap SHA-256 hash, <link> stylesheet, import map, per-draw nonce, and /_catboat/frame.js
  expect(frame.srcdoc).toContain(
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${origin}/_catboat/ ${origin}/code/ 'sha256-`,
  );
  // a worker from a Blob alone (todo 314): the frame's origin is its own, so none starts from an address
  expect(frame.srcdoc).toContain(
    `'; worker-src blob:; style-src ${origin} 'unsafe-inline'; img-src ${origin}/file/ data:; media-src ${origin}/file/ data:; connect-src 'none'; form-action 'none'`,
  );
  // the trial ID for an agent is a panel over the page, opened by the bar's Agent button, as who's in is
  const agent = part(row, "agent");
  expect(part<HTMLButtonElement>(row, "agent-toggle").popoverTargetElement).toBe(agent);
  expect(agent.getAttribute("popover")).toBe("auto");
  expect(frame.srcdoc).toContain(`<link rel="stylesheet" href="${origin}/style.css">`);
  expect(frame.srcdoc).toContain(`<script type="importmap">`);
  expect(frame.srcdoc).toContain(`"catboat/thing":"${origin}/_catboat/thing.js"`);
  expect(frame.srcdoc).toContain(`<script type="module" src="${origin}/_catboat/frame.js"></script>`);
  expect(frame.srcdoc).toContain(`<catboat-doc id="code" doc="code"></catboat-doc>`);
  expect(frame.srcdoc).toContain(
    `<the-members id="shell-members" as="avatar"><catboat-doc id="members" doc="members"></catboat-doc></the-members>`,
  );
  const drawMatch = /<html lang="en" data-page="\/" data-origin="[^"]+" data-draw="([^"]+)">/.exec(frame.srcdoc);
  expect(drawMatch).not.toBeNull();
  const draw1 = drawMatch![1]!;
  expect(frame.srcdoc).toContain(`<html lang="en" data-page="/" data-origin="${origin}" data-draw="${draw1}">`);

  // what the frame says is said as the assembly's ONLY when matching the active draw nonce (review 056, finding 7)
  const from = (source: unknown, data: unknown) =>
    dispatchEvent(new MessageEvent("message", { source: source as Window, data }));
  from(frame.contentWindow, { draw: "stale-draw", say: { open: "code" } });
  from(frame.contentWindow, { draw: draw1, say: { open: "code" } });
  from(frame.contentWindow, { draw: draw1, other: 1 });
  from(null, { draw: draw1, say: { open: "members" } });
  expect(said.mock.calls).toEqual([[{ open: "code", try: 4 }]]);
  // the page with it, settled, says whether it runs: while it runs, it says so; stale draw reports are dropped
  expect(part(row, "ran").textContent).toBe("Running it…");
  from(frame.contentWindow, { draw: "stale-draw", ran: ["old fault"] });
  expect(part(row, "ran").textContent).toBe("Running it…");
  from(frame.contentWindow, { draw: draw1, ran: ["an-item.js: x is not defined"] });
  expect([part(row, "ran").textContent, part(row, "ran").getAttribute("part")]).toEqual([
    "It fails: an-item.js: x is not defined.",
    "ran fails",
  ]);
  from(frame.contentWindow, { draw: draw1, ran: [] });
  expect([part(row, "ran").textContent, part(row, "ran").getAttribute("part")]).toEqual([
    "It runs on the page.",
    "ran",
  ]);
  // and where its scripts loaded, in plan load order (todo 223; review 056, finding 12)
  from(frame.contentWindow, { draw: draw1, ran: [], order: ["c.js", "a.js", "b.js"] });
  expect(part(row, "ran").textContent).toBe("It runs on the page. Its scripts loaded in plan order: c.js, a.js, b.js.");
  from(frame.contentWindow, {
    draw: draw1,
    ran: ["b.js: it imports from d.js, and there is no such web component"],
    order: ["b.js"],
  });
  expect(part(row, "ran").textContent).toBe(
    "It fails: b.js: it imports from d.js, and there is no such web component. Its scripts loaded in plan order: b.js.",
  );
  // what is said back to the assembly is passed to the frame with the active draw nonce; another's, or none, isn't
  const posted = spyOn(frame.contentWindow as Window, "postMessage");
  for (const id of [4, 5])
    dispatchEvent(new CustomEvent("try", { detail: { try: id, doc: "code", kind: "a-style", key: "a.css" } }));
  expect(posted.mock.calls as unknown[]).toEqual([
    [{ draw: draw1, said: { doc: "code", kind: "a-style", key: "a.css" } }, "*"],
  ]);

  // written again while open, it is drawn again with a fresh draw nonce (old draw1 messages are now ignored!)
  const drawSpy = spyOn(row, "draw");
  row.setAttribute("data-draft", "2");
  row.setAttribute("data-draft", "2");
  await drawn();
  expect([drawSpy.mock.calls.length, said.mock.calls.at(-1)]).toEqual([1, [{ try: 4, shut: 1 }]]);
  const draw2 = /data-draw="([^"]+)"/.exec(frame.srcdoc)![1]!;
  expect(draw2).not.toBe(draw1);
  from(frame.contentWindow, { draw: draw1, ran: ["delayed result from prior draft"] });
  expect(part(row, "ran").textContent).toBe("Running it…");
  const framed = row.shadowRoot!.querySelectorAll(`[part~="approve"]`)[1] as HTMLButtonElement;
  framed.click();
  expect(asked.splice(0)).toEqual([approve(2, 0)]);
  // another approved while it is open: what it shows is an app that is no longer, and isn't approved from it, nor
  // is what it says of that app heard; tried again, it is drawn anew, its copy let go first (review 040)
  expect(part(row, "again").hidden).toBe(true);
  row.setAttribute("data-version", "1");
  await drawn();
  expect([framed.disabled, part(row, "again").hidden, part(row, "ran").textContent]).toEqual([
    true,
    false,
    "Another assembly has been approved since this was drawn. Preview again to see it on the app as it is: what you did here goes.",
  ]);
  framed.click();
  from(frame.contentWindow, { draw: draw2, ran: [] });
  expect(asked.splice(0)).toEqual([]);
  expect(part(row, "ran").textContent).toStartWith("Another");
  part(row, "again").click();
  expect(said.mock.calls.at(-1)).toEqual([{ try: 4, shut: 1 }]);
  expect(framed.disabled).toBe(false);
  framed.click();
  expect(asked.splice(0)).toEqual([approve(2, 1)]);
  // expired preview: server `expired: 1` event or framed Approve after 24h disables Approve and offers Preview again (todo 301)
  dispatchEvent(new CustomEvent("try", { detail: { try: 99, expired: 1 } }));
  expect(framed.disabled).toBe(false);
  dispatchEvent(new CustomEvent("try", { detail: { try: 4, expired: 1, no: "Server says preview ended." } }));
  expect([framed.disabled, part(row, "again").hidden, part(row, "ran").textContent]).toEqual([
    true,
    false,
    "Server says preview ended.",
  ]);
  part(row, "again").click();
  expect(framed.disabled).toBe(false);
  dispatchEvent(new CustomEvent("try", { detail: { try: 4, expired: 1 } }));
  expect(part(row, "ran").textContent).toBe(
    "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
  );
  part(row, "again").click();
  try {
    const expiresAt = Date.now() + 24 * 60 * 60_000;
    dispatchEvent(new CustomEvent("try", { detail: { try: 4, trial: "t-1", expiresAt } }));
    setSystemTime(expiresAt + 1);
    framed.click();
    expect(asked.splice(0)).toEqual([]);
    expect([framed.disabled, part(row, "again").hidden, part(row, "ran").textContent]).toEqual([
      true,
      false,
      "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
    ]);
  } finally {
    setSystemTime();
  }
  part(row, "again").click();
  // so too when it is written again then: its copy let go first, it is drawn anew on the app as it is (review 041)
  row.setAttribute("data-version", "2");
  row.setAttribute("data-draft", "3");
  await drawn();
  expect([said.mock.calls.at(-1), part(row, "again").hidden, framed.disabled]).toEqual([
    [{ try: 4, shut: 1 }],
    true,
    false,
  ]);
  framed.click();
  expect(asked.splice(0)).toEqual([approve(3, 2)]);
  part(row, "close").click();
  expect([dialog.open, frame.srcdoc]).toEqual([false, ""]);
  // closed, it says so, and the copy it was drawn from goes
  expect(said.mock.calls.at(-1)).toEqual([{ try: 4, shut: 1 }]);
  pending.setAttribute("data-draft", "2");
  await drawn();
  from(frame.contentWindow, { draw: draw2, say: { open: "again" } });
  expect(said).toHaveBeenCalledTimes(8);
  // taken off the page while it is open, it says so all the same, by the doc it was tried from (review 023)
  part(row, "try").click();
  expect(frame.srcdoc).toContain("/_catboat/frame.js");
  row.remove();
  expect(said.mock.calls.at(-1)).toEqual([{ try: 4, shut: 1 }]);

  // pending-trial progress UI (todo 258): opening Preview before `tested` arrives waits without drawing a broken frame
  const pFrame = part<HTMLIFrameElement>(pending, "page");
  const pApprove = pending.shadowRoot!.querySelectorAll(`[part~="approve"]`)[1] as HTMLButtonElement;
  part(pending, "try").click();
  await drawn();
  expect([part(pending, "ran").textContent, pApprove.disabled, pFrame.srcdoc]).toEqual([
    "Testing on a copy of the store…",
    true,
    "",
  ]);
  // replies dispatched while no frame is active are dropped
  dispatchEvent(new CustomEvent("try", { detail: { try: 5, doc: "code" } }));
  // failed trial arrives: shows the trial error, leaves Approve disabled and frame empty
  pending.setAttribute("data-fails", "1");
  pending.setAttribute("data-tested", "It fails on a copy of the store: bad sql");
  await drawn();
  expect([
    part(pending, "ran").textContent,
    part(pending, "ran").getAttribute("part"),
    pApprove.disabled,
    pFrame.srcdoc,
  ]).toEqual(["It fails on a copy of the store: bad sql", "ran fails", true, ""]);
  // redrafted & pending again, then succeeds: frame draws automatically
  pending.removeAttribute("data-tested");
  pending.removeAttribute("data-fails");
  pending.setAttribute("data-draft", "3");
  await drawn();
  expect([part(pending, "ran").textContent, pApprove.disabled, pFrame.srcdoc]).toEqual([
    "Testing on a copy of the store…",
    true,
    "",
  ]);
  pending.setAttribute("data-fails", "0");
  pending.setAttribute("data-tested", "It runs.");
  await drawn();
  expect([pApprove.disabled, pFrame.srcdoc]).toEqual([false, expect.stringContaining("/_catboat/frame.js")]);
  // Review 060 finding 3: initial srcdoc load keeps Preview open; any subsequent load (draft self-navigation) tears it down
  pFrame.dispatchEvent(new Event("load"));
  expect([pApprove.disabled, pFrame.srcdoc]).toEqual([false, expect.stringContaining("/_catboat/frame.js")]);
  pFrame.dispatchEvent(new Event("load"));
  expect([pFrame.srcdoc, pApprove.disabled, part(pending, "ran").textContent, part(pending, "again").hidden]).toEqual([
    "",
    true,
    "Preview closed: the draft navigated away.",
    false,
  ]);
  // Load while no frame is shown is ignored
  pFrame.dispatchEvent(new Event("load"));
  part(pending, "close").click();
  linkEl.remove();
});

test("Stage 8 HTTP routes: /_catboat/:name, /code/v/:version/:name, /code/p/:pass/v/:version/:name, and /code/try/:pass/:name (todos 248, 272, 289, 293; review 056)", async () => {
  const { files, folder, paths } = await import("catboat/files");
  const on = new Database(":memory:");
  const w = assemblies(on, sql);
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  const fileRoutes = files(t, folder(`${tmpdir()}/catboat-stage8-routes-${process.pid}`));
  const routes = { ...fileRoutes, ...w.serve(t, r) };
  const srv = Bun.serve({ port: 0, routes });
  const base = `http://localhost:${srv.port}`;

  // 1. /_catboat/:name serves bundled browser modules with CORS, ETag + no-cache on entrypoints, immutable on chunks,
  //    every relative chunk resolving cleanly, and transient build failure not poisoning the cache (review 056, finding 11)
  const { browserModules } = await import("../../src/browser-modules.ts");
  // No library or example source file may use Bun macros: Bun refuses to run macros from inside `node_modules`,
  // which breaks consumers such as `blueshed/blank`.
  const noMacros = new Bun.Transpiler({ loader: "ts", macro: false as never });
  for (const dir of ["src", "examples"]) {
    for (const rel of new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../../${dir}` })) {
      const text = await Bun.file(`${import.meta.dir}/../../${dir}/${rel}`).text();
      expect(() => noMacros.transformSync(text), `${dir}/${rel} uses a Bun macro`).not.toThrow();
    }
  }
  await expect(browserModules((async () => Promise.reject(new Error("transient"))) as never)).rejects.toThrow(
    "transient",
  );
  const allMods = await browserModules();
  let chunkName = "";
  for (const [modName, mod] of allMods) {
    if (mod.chunk) chunkName = modName;
    expect(mod.code).not.toMatch(/["']\/chunk-/);
    for (const [, rel] of mod.code.matchAll(/["']\.\/([^"']+\.js)["']/g)) {
      expect(allMods.has(rel!)).toBe(true);
      expect(modName).toBeTruthy();
    }
  }
  const modRes = await fetch(`${base}/_catboat/frame.js`);
  const etag = modRes.headers.get("etag")!;
  expect([
    modRes.status,
    modRes.headers.get("access-control-allow-origin"),
    modRes.headers.get("cache-control"),
    modRes.headers.get("content-type"),
    etag.startsWith('"cb-'),
  ]).toEqual([200, "*", "public, no-cache", "text/javascript; charset=utf-8", true]);
  expect(await modRes.text()).toContain("Relay");
  // ETag revalidation returns 304 Not Modified on stable entrypoints
  const notMod = await fetch(`${base}/_catboat/frame.js`, { headers: { "if-none-match": etag } });
  expect([notMod.status, notMod.headers.get("etag"), notMod.headers.get("cache-control")]).toEqual([
    304,
    etag,
    "public, no-cache",
  ]);
  // Content-hashed split chunks are immutable
  const chunkRes = await fetch(`${base}/_catboat/${chunkName}`);
  expect([chunkRes.status, chunkRes.headers.get("cache-control")]).toEqual([
    200,
    "public, max-age=31536000, immutable",
  ]);
  expect((await fetch(`${base}/_catboat/missing.js`)).status).toBe(404);

  // Approve assembly 1 (a.js), assembly 2 (replaces a.js, adds b.js v2), assembly 3 (replaces b.js v3, removes a.js),
  // assembly 4 (restores a.js v4), plus draft assembly 5 (c.js)
  t.write(1, assembly({ "a.js": "export const v = 1;" }));
  await settled(on);
  t.write(1, edit(1, approve(1, 0)));
  await settled(on);
  t.write(1, assembly({ "a.js": "export const v = 2;", "b.js": "export const b = 2;" }));
  await settled(on);
  t.write(1, edit(2, approve(1, 1)));
  await settled(on);
  t.write(1, assembly({ "a.js": "", "b.js": "export const b = 3;" }));
  await settled(on);
  t.write(1, edit(3, approve(1, 2)));
  await settled(on);
  t.write(1, assembly({ "a.js": "export const v = 4;" }));
  await settled(on);
  t.write(1, edit(4, approve(1, 3)));
  await settled(on);
  t.write(1, assembly({ "c.js": "export const c = 5;" }));
  await settled(on);

  // 2. /code/v/:version/:name requires auth, rejects future versions, serves exact immutable historical snapshots,
  //    serves exact firstAfter on hot-append (never mixing v3 into v1->v2!), and handles delete-then-restore (review 056, finding 1)
  expect((await fetch(`${base}/code/v/1/a.js`)).status).toBe(401);
  const auth = { headers: { cookie: "link=foo" } };
  expect((await fetch(`${base}/code/v/99/a.js`, auth)).status).toBe(404);
  const snap1 = await fetch(`${base}/code/v/1/a.js`, auth);
  expect([snap1.status, snap1.headers.get("cache-control"), await snap1.text()]).toEqual([
    200,
    "private, max-age=31536000, immutable",
    "export const v = 1;",
  ]);
  // b.js was added at v2 and replaced at v3 -> /code/v/1/b.js serves exact v2 bytes (firstAfter), never v3!
  const hot = await fetch(`${base}/code/v/1/b.js`, auth);
  expect([hot.status, hot.headers.get("cache-control"), await hot.text()]).toEqual([
    200,
    "private, max-age=31536000, immutable",
    "export const b = 2;",
  ]);
  // a.js was tombstoned at v3 and restored at v4 -> /code/v/3/a.js serves restored v4 bytes (firstAfter), not 404!
  const restored = await fetch(`${base}/code/v/3/a.js`, auth);
  expect([restored.status, await restored.text()]).toEqual([200, "export const v = 4;"]);
  expect((await fetch(`${base}/code/v/4/missing.js`, auth)).status).toBe(404);
  expect((await fetch(`${base}/code/v/4/lists.css`, auth)).status).toBe(404);
  expect((await fetch(`${base}/code/v/bad/a.js`, auth)).status).toBe(404);

  // 3. Explicit pass scope isolation across file, code, and try passes (review 056, finding 6)
  //    a) code-scoped pass from socket open:"code" (and renewed if expired, review 056 finding 2)
  const liveMsg: Record<string, unknown>[] = [];
  const liveWs = {
    data: { link: "foo", who: 1, docs: [] },
    send: (m: string) => void liveMsg.push(JSON.parse(m)),
    close() {},
    subscribe() {},
    unsubscribe() {},
  };
  t.websocket.open(liveWs as never);
  t.websocket.message(liveWs as never, JSON.stringify({ open: "code" }));
  const codePass = liveMsg.find((m) => typeof m.codePass === "string")!.codePass as string;
  expect((await fetch(`${base}/code/p/bogus/v/1/a.js`)).status).toBe(401);
  const byPass = await fetch(`${base}/code/p/${codePass}/v/1/a.js`);
  expect([byPass.status, await byPass.text()]).toEqual([200, "export const v = 1;"]);
  // codePass is rejected on /file/:name (PUT & GET) and /code/try/:pass/:name
  expect((await fetch(`${base}/file/anything.txt?pass=${codePass}`, { method: "PUT", body: "x" })).status).toBe(401);
  expect((await fetch(`${base}/code/try/${codePass}/c.js`)).status).toBe(401);
  // expired codePass renews cleanly on next open:"code"
  const realNow = Date.now;
  Date.now = () => realNow() + 25 * 60 * 60_000;
  try {
    liveMsg.length = 0;
    t.websocket.message(liveWs as never, JSON.stringify({ open: "code" }));
    const renewed = liveMsg.find((m) => typeof m.codePass === "string")!.codePass as string;
    expect(renewed).not.toBe(codePass);
    expect((await fetch(`${base}/code/p/${codePass}/v/1/a.js`)).status).toBe(401);
    expect((await fetch(`${base}/code/p/${renewed}/v/1/a.js`)).status).toBe(200);
  } finally {
    Date.now = realNow;
  }

  //    b) file-scoped pass from door `paths()` is rejected on both /code/p and /code/try
  const filePassUrl = paths(t)(1, base, "foo").keep;
  const filePass = new URL(filePassUrl).searchParams.get("pass")!;
  expect((await fetch(`${base}/code/p/${filePass}/v/1/a.js`)).status).toBe(401);
  expect((await fetch(`${base}/code/try/${filePass}/c.js`)).status).toBe(401);

  //    c) try-scoped pass from Preview is accepted on /code/try (and copy-bound /file GET) and rejected on /code/p
  const tryMsg: Record<string, unknown>[] = [];
  const tryWs = {
    data: { link: "foo", who: 1, docs: [] },
    send: (m: string) => void tryMsg.push(JSON.parse(m)),
    close() {},
    subscribe() {},
    unsubscribe() {},
  };
  t.websocket.open(tryWs as never);
  t.websocket.message(tryWs as never, JSON.stringify({ open: "code", try: 5 }));
  const tryPass = tryMsg.find((m) => typeof m.pass === "string")!.pass as string;
  expect((await fetch(`${base}/code/p/${tryPass}/v/2/a.js`)).status).toBe(401);
  expect((await fetch(`${base}/file/x.txt?pass=${tryPass}`, { method: "PUT", body: "x" })).status).toBe(403);
  const tryRes = await fetch(`${base}/code/try/${tryPass}/c.js`);
  expect([
    tryRes.status,
    tryRes.headers.get("access-control-allow-origin"),
    tryRes.headers.get("cache-control"),
    await tryRes.text(),
  ]).toEqual([200, "*", "no-store", "export const c = 5;"]);
  expect((await fetch(`${base}/code/try/${tryPass}/missing.js`)).status).toBe(404);
  expect((await fetch(`${base}/code/try/${tryPass}/bad.css`)).status).toBe(404);

  // closing sockets revokes both passes immediately
  t.websocket.close(liveWs as never);
  t.websocket.close(tryWs as never);
  expect((await fetch(`${base}/code/p/${codePass}/v/1/a.js`)).status).toBe(401);
  expect((await fetch(`${base}/code/try/${tryPass}/c.js`)).status).toBe(401);

  srv.stop(true);
  on.close();
});

test("Stage 6: revert validation, lost-instructions notice with safe redaction, scoped health, per-file remade, and single-binary trial args (todos 265, 268, 269, 270, 287, 293)", async () => {
  const { liveSql, runTrialInMemory, runTrialStdin, trialSpawnArgs } = await import("../../src/assembly-sql.ts");

  // 1. Single-binary trial worker args and stdin runner (todo 293, review 060)
  expect(trialSpawnArgs("file:///Users/me/catboat/src/try.ts", "/opt/bun")).toEqual([
    "/opt/bun",
    "--no-env-file",
    "/Users/me/catboat/src/try.ts",
  ]);
  expect(trialSpawnArgs("file:///$bunfs/root/try.ts", "/app/blank")).toEqual(["/app/blank"]);
  const framePayload = (meta: object, bytes: Uint8Array) => {
    const head = new TextEncoder().encode(JSON.stringify(meta));
    const buf = new Uint8Array(4 + head.length + bytes.length);
    new DataView(buf.buffer).setUint32(0, head.length);
    buf.set(head, 4);
    buf.set(bytes, 4 + head.length);
    return buf;
  };
  const stdinSpy = spyOn(Bun.stdin, "bytes").mockResolvedValueOnce(
    framePayload({ assembly: 1, parts: [], mark: "__MARK__" }, new Uint8Array()),
  );
  const stdoutChunks: string[] = [];
  const stdoutSpy = spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
    stdoutChunks.push(chunk);
    return true;
  }) as typeof process.stdout.write);
  let exited: number | undefined;
  await runTrialStdin((code) => {
    exited = code;
  });
  stdinSpy.mockRestore();
  stdoutSpy.mockRestore();
  expect(exited).toBe(0);
  expect(JSON.parse(stdoutChunks.join(""))).toMatchObject({ fails: 1 });

  // 2. Revert rejects non-1 values and combined code (todo 269)
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  t.write(1, assembly({ "a.css": "p{}" }, "first"));
  await settled(on);
  t.write(1, edit(1, approve(1, 0)));
  await settled(on);
  for (const bad of [false, 0, 2, "1", null])
    expect(no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: bad } }))).toBe(
      'a revert is written as {"revert": 1}, with no code',
    );
  expect(
    no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1, code: { "b.css": "b{}" } } })),
  ).toBe('a revert is written as {"revert": 1}, with no code');

  // 3. Lost instructions notice (literal keys in doc_instructions's 4th column named; dynamic keys redacted even when
  // the same text appears in unrelated CSS/SQL comments) & scoped health (todos 268, 270; review 054 finding 4)
  on.run(`create table secret_key (k text primary key); insert into secret_key values ('top-secret-key');`);
  t.write(
    1,
    assembly({
      "style.css": `/* 'top-secret-key' */ body { color: inherit; }`,
      "instructions.sql": `create view doc_instructions (who, doc, kind, key, fields) as
        select distinct a.who, 'instructions', 'a-word', 'lists' as key, json_object('text', 'Lists') from asks a
        union all
        select a.who, 'instructions', 'a-word', 'tasks' key, json_object('text', 'Tasks') from asks a
        union all
        select a.who, 'instructions', 'a-word', 99, json_object('text', 'Numeric') from asks a
        union all
        select a.who, 'instructions', 'a-word', k.k, json_object('text', 'Dynamic') from asks a, secret_key k;`,
    }),
  );
  await settled(on);
  const inst = t.read(1, "assemblies").at(-1)!;
  expect(inst.fields!.tested).toContain("doc_instructions:");
  expect(inst.fields!.tested).not.toContain("doc_assemblies:");
  t.write(1, edit(inst.key as number, approve(1, 1)));
  await settled(on);
  // drop 'tasks', 99 (both literal), and the dynamic secret key (whose text also appears in style.css):
  // reports literal keys only and STILL redacts 'top-secret-key' as 1 other!
  t.write(
    1,
    assembly({
      "instructions.sql": `create view doc_instructions (who, doc, kind, key, fields) as
        select a.who, 'instructions', 'a-word', 'lists', json_object('text', 'Lists') from asks a;`,
    }),
  );
  await settled(on);
  const dropped = t.read(1, "assemblies").at(-1)!;
  expect(dropped.fields!.fails).toBe(0);
  expect(dropped.fields!.tested).toContain("instructions no longer says: 99, tasks, 1 other.");
  expect(dropped.fields!.tested).not.toContain("top-secret-key");
  // also run runTrialInMemory directly on a serialized copy (same engine as the trial worker) for direct unit verification
  const mark = "/*__M__*/";
  const curLive = liveSql(on);
  const joinedParts = r.parts(on).map((p) => p.replace(curLive, mark));
  const trialInProc = async (code: Record<string, string>, seal?: string) => {
    const tmp = Database.deserialize(on.serialize());
    tmp.run(`insert into catboat_assembly (says, by, against) values ('direct', 1, 2)`);
    const aid = tmp.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
    for (const [k, v] of Object.entries(code))
      tmp.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [aid, k, v]);
    const copyBytes = tmp.serialize();
    tmp.close();
    return await runTrialInMemory({ bytes: copyBytes, assembly: aid, parts: joinedParts, mark, seal });
  };
  // trial on a DB with no doc_instructions at all (covers the false branch of instructionKeys)
  const plainDb = new Database(":memory:");
  const pw = assemblies(plainDb, "");
  const pr = members(plainDb, pw.sql, { root: "foo" });
  plainDb.run(`insert into catboat_assembly (says, by, against) values ('plain', 1, 0)`);
  expect(await runTrialInMemory({ bytes: plainDb.serialize(), assembly: 1, parts: pr.parts(plainDb), mark })).toEqual({
    words: "It runs on a copy of the store, and a start after it. No row is lost.",
    fails: 0,
  });
  plainDb.close();
  expect(
    await trialInProc({
      "fresh.migration.sql": `create table fresh (id integer primary key, x); insert into fresh values (1, 'a'); delete from secret_key;`,
      "instructions.sql": `create view doc_instructions (who, doc, kind, key, fields) as
        select a.who, 'instructions', 'a-word', 'lists', json_object('text', 'Lists') from asks a;`,
      "fresh.sql": `create view doc_fresh (who, doc, kind, key, fields) as select 1, 'fresh', 'a-fresh', id, json_object('x', x) from fresh;`,
    }),
  ).toEqual({
    words: expect.stringContaining(
      "Rows are lost: secret_key 1 → 0. New tables: fresh. instructions no longer says: 99, tasks, 1 other.",
    ),
    fails: 0,
  });
  expect(
    await trialInProc({
      "grow.migration.sql": `insert into secret_key values ('second-key');`,
    }),
  ).toEqual({
    words: expect.stringContaining("No row is lost. Rows added: secret_key 1 → 2."),
    fails: 0,
  });
  expect(
    await trialInProc(
      {
        "dup.sql": `create view doc_dup (who, doc, kind, key, fields) as
          select 1, 'dup', 'a-box', 1, json_object('n', 1) union all select 1, 'dup', 'a-box', 1, json_object('n', 2);`,
      },
      "copy-secret",
    ),
  ).toEqual({
    words: "It fails on a copy of the store: a-box is said twice in a doc of doc_dup, differently",
    fails: 1,
  });
  expect(
    await trialInProc({
      "bad.sql": `create view doc_bad (who, doc, kind, key, fields) as select 1, 'bad', 'a-box', 1, json_extract('{}', 'badpath');`,
    }),
  ).toEqual({
    words: "It fails on a copy of the store: bad JSON path: 'badpath'",
    fails: 1,
  });
  expect(
    await trialInProc({
      "syntax.sql": `create view doc_syntax as select from;`,
    }),
  ).toEqual({
    words: expect.stringContaining("It fails on a copy of the store: its SQL:"),
    fails: 1,
  });
  // JS fault validation runs inside runTrialInMemory (isolated trial subprocess), exercising every check branch
  expect(
    await trialInProc({
      "ok.js": `import { define } from "catboat/thing"; import { x } from "./lib.js"; import { x as y } from "./lib.js"; export const z = [define, x, y];`,
      "lib.js": `export const x = 1;`,
    }),
  ).toMatchObject({ fails: 0 });
  expect(await trialInProc({ "bad.js": `const x = (` })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("doesn’t read as a script:"),
  });
  expect(await trialInProc({ "bad.js": `import x from "node:fs"; export { x };` })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("not node:fs"),
  });
  expect(await trialInProc({ "bad.js": `import { x } from "./missing.js"; export { x };` })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("there is no such web component"),
  });
  expect(
    await trialInProc({
      "a.js": `import { b } from "./b.js"; export const a = b;`,
      "b.js": `import { a } from "./a.js"; export const b = a;`,
    }),
  ).toMatchObject({
    fails: 1,
    words: expect.stringContaining("in a circle"),
  });
  expect(await trialInProc({ "bad.js": `import { nope } from "catboat/thing"; console.log(nope);` })).toMatchObject({
    fails: 1,
    words: expect.stringContaining("catboat/thing"),
  });
  expect(
    await trialInProc({ "bad.js": `import { exit } from "node:process" with { type: "macro" }; exit(7);` }),
  ).toMatchObject({
    fails: 1,
    words: expect.stringContaining("Macros are disabled"),
  });
  t.write(1, edit(dropped.key as number, null));
  await settled(on);
  // modifying a built-in doc view (doc_members) includes that view in health (todo 270)
  t.write(
    1,
    assembly({
      "members-extra.sql": `create view doc_members (who, doc, kind, key, fields) as
        select who, doc, kind, key, fields from members;`,
    }),
  );
  await settled(on);
  const mod = t.read(1, "assemblies").at(-1)!;
  expect(mod.fields!.tested).toContain("doc_members:");
  expect(mod.fields!.tested).not.toContain("doc_assemblies:");
  t.write(1, edit(mod.key as number, null));
  await settled(on);

  // 4. Per-file remade() refuses non-view/trigger SQL, temp schema qualifiers, and cross-file quote/trigger tricks in
  // both trial and approval (todo 265, review 053 finding 6, review 054 findings 6 & 8)
  for (const [code, fragment] of [
    [{ "bad.sql": "create index idx on secret_key (k);" }, "not `create index`"],
    [{ "bad.sql": "insert into secret_key values ('x');" }, "not `insert`"],
    [{ "bad.sql": "create temp view tv as select 1;" }, "not `create temp view`"],
    [{ "bad.sql": "create view temp.tv as select 1;" }, "not `create view temp.…`"],
    [{ "bad.sql": 'create view if not exists "temp".tv as select 1;' }, "not `create view temp.…`"],
    [
      {
        "a.sql": "create view a as select 'abc",
        "b.sql": "create view b as select ' as x",
      },
      "a quoted token `'` is never closed",
    ],
    [
      {
        "a.sql": "create trigger t_split after insert on secret_key begin select 1;",
        "b.sql": "end; insert into secret_key values ('y');",
      },
      "an assembly doesn't say `end`",
    ],
  ] as [Record<string, string>, string][]) {
    t.write(1, assembly(code));
    await settled(on);
    const bad = t.read(1, "assemblies").at(-1)!;
    expect(bad.fields!.fails).toBe(1);
    expect(bad.fields!.tested).toContain(fragment);
    on.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = ?`, [bad.key]);
    expect(no(() => t.write(1, edit(bad.key as number, approve(1, bad.fields!.version as number))))).toContain(
      fragment,
    );
    t.write(1, edit(bad.key as number, null));
    await settled(on);
  }
  on.close();
});

test("Review 060: JS macros never execute in trials or 0.3.16 upgrades, and harmless with { strings/comments still pass", async () => {
  const { upgradeRetained } = await import("../../src/assembly-sql.ts");

  // 1. End-to-end live trial rejects ALL Bun macro forms (with, assert, comments, escapes, CR/LS/PS, macro: paths,
  //    hex escapes, line continuations, regex/division tricks) without executing, while allowing harmless strings/comments
  const attacks = [
    `import { exit } from "node:process" with { type: "macro" }; exit(7);`,
    `import { exit } from "node:process" assert { type: "macro" }; exit(7);`,
    `import { exit } from "node:process" /* a */ with /* b */ { type: "mac\\u0072o" }; exit(7);`,
    `import { exit } from "node:process" w\\u0069th { type: "macro" }; exit(7);`,
    `import { exit } from "node:process" with { type: "ma\\cro" }; exit(7);`,
    `import { exit } from "macro:node:process"; exit(7);`,
    `import { exit } from "m\\x61cro:node:process"; exit(7);`,
    `import { exit } from "mac\\\nro:node:process"; exit(7);`,
    `// hi\r import { exit } from "node:process" with { type: "macro" }; exit(7);`,
    `o.in / 1; import { exit } from "node:process" with { type: "macro" }; exit(7);`,
    `if (0) /"/;\nimport { exit } from "node:process" with { type: "macro" }; exit(7);`,
  ];
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  for (const src of attacks) {
    t.write(1, assembly({ "evil.js": src }));
    await settled(on);
    const row = t.read(1, "assemblies").at(-1)!;
    expect([row.fields!.fails, row.fields!.tested]).toEqual([1, expect.stringContaining("doesn’t read as a script:")]);
    t.write(1, edit(row.key as number, null));
    await settled(on);
  }
  // Harmless strings and comments mentioning `with {` or `assert {` pass cleanly (no false positives, no ReDoS)
  t.write(
    1,
    assembly({
      "ok.js": `/** call it with {id} */ const s = "start with { braces } and assert { x }${" ".repeat(40)}"; export { s };`,
    }),
  );
  await settled(on);
  expect(t.read(1, "assemblies").at(-1)!.fields!.fails).toBe(0);
  on.close();

  // 2. 0.3.16 retained-code upgrade sets aside waiting drafts containing either `with { type: "macro" }` or `macro:`
  //    (fails = 1, reason in tested) WITHOUT executing them (reviews 060 & 063)
  for (const src of [
    `if (0) /"/;\nimport { exit } from "node:process" with { type: "macro" }; exit(7); catboat.define("x-y", class {});`,
    `import { exit } from "macro:node:process"; exit(7); catboat.define("x-y", class {});`,
  ]) {
    const old = new Database(":memory:");
    old.run(
      `create table catboat_assembly (id integer primary key autoincrement, says, by, via, at, version integer not null default 1, tried, approved, approver, turn, against, fails, places)`,
    );
    old.run(`create table catboat_assembly_code (assembly integer, name, code, since)`);
    old.run(`create table catboat_assembly_live (name primary key, assembly, since)`);
    old.run(`create table catboat_assembly_seen (assembly integer, member integer, version integer, turn integer)`);
    old.run(`create table catboat_forward (name text primary key, at text not null default current_timestamp)`);
    old.run(`insert into catboat_assembly (id, says, by, version) values (1, 'evil', 1, 1)`);
    old.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'evil.js', ?)`, [src]);
    upgradeRetained(old);
    const row = old
      .query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 1`)
      .get()!;
    expect(row.fails).toBe(1);
    expect(row.tested).toContain("Macros are disabled");
    old.close();
  }
});

test("expired preview pass closes its copy and replies expired: 1 (todo 301)", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  t.write(1, assembly({ "a.css": "body {}" }));
  await settled(on);
  const id = t.read(1, "assemblies")[0]!.key;
  const sent: Record<string, unknown>[] = [];
  const ws = {
    data: { who: 1, docs: [], link: "foo" },
    send: (msg: string) => void sent.push(JSON.parse(msg)),
    close: () => {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
  const openedMsg = sent.find((m) => m.trial)!;
  expect(typeof openedMsg.expiresAt).toBe("number");
  sent.length = 0;
  try {
    setSystemTime(Date.now() + 24 * 60 * 60_000 + 1);
    t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
    expect(sent[0]).toEqual({
      try: id,
      doc: "code",
      expired: 1,
      no: "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
    });
    // Second message after expiry must keep hitting the tombstone rather than opening a fresh copy (review 065 finding 2).
    sent.length = 0;
    const seenBefore = on.query<{ n: number }, []>(`select count(*) n from catboat_assembly_seen`).get()!.n;
    t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
    expect(sent[0]).toEqual({
      try: id,
      doc: "code",
      expired: 1,
      no: "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
    });
    expect(on.query<{ n: number }, []>(`select count(*) n from catboat_assembly_seen`).get()!.n).toBe(seenBefore);
    // `shut` clears the tombstone so a fresh Preview opens cleanly.
    t.websocket.message(ws, JSON.stringify({ try: id, shut: 1 }));
    sent.length = 0;
    t.websocket.message(ws, JSON.stringify({ try: id, open: "code" }));
    expect(sent.some((m) => m.trial)).toBe(true);
  } finally {
    setSystemTime();
    t.websocket.close(ws);
    on.close();
  }
});

test("revert guards historical un-carriable 0.3.x code and skips colliding .step.sql (todo 308)", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const w = assemblies(on, "");
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  // Seed two approved assemblies where assembly 1 holds un-carriable historical 0.3.x files and assembly 2 replaced them.
  on.run(`insert into catboat_assembly (id, says, by, version, approved, approver, against, tested, fails)
    values (1, 'old', 1, 1, '2026-01-01T00:00:00Z', 1, 0, 'ok', 0),
           (2, 'new', 1, 2, '2026-01-02T00:00:00Z', 1, 1, 'ok', 0)`);
  on.run(
    `insert into catboat_assembly_code (assembly, name, code, since) values
      (1, 'bad.sql', 'create table old_t (x); create view doc_x as select * from member_link;', 1),
      (1, 'unclosed.sql', '/* open', 1),
      (1, 'old.js', 'import { typed } from "catboat/thing"; export const x = 1;', 1),
      (1, 'bad.js', 'export const brand = "lightsail";', 1),
      (2, 'bad.sql', 'create view doc_ok (who, doc, kind, key, fields) as select 1, ''ok'', ''a-row'', 1, ''{}'';', 1),
      (2, 'unclosed.sql', '', 1),
      (2, 'old.js', 'export const x = 2;', 1),
      (2, 'bad.js', 'export const brand = "catboat";', 1),
      (2, 'dup.step.sql', 'create table should_never_run (x);', 2),
      (2, 'dup.migration.sql', 'create table real_mig (x);', 2)`,
  );
  on.run(`insert into catboat_assembly_live (name, assembly, since) values
    ('bad.sql', 2, 1), ('old.js', 2, 1), ('bad.js', 2, 1), ('dup.step.sql', 2, 2)`);
  // `liveSql()` ignores colliding `*.step.sql` rows.
  expect(w.sql(on)).not.toContain("should_never_run");
  // Reverting assembly 2 is refused before creating a revert draft, listing every historical issue.
  let err = "";
  try {
    t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
  } catch (e) {
    err = (e as Error).message;
  }
  expect(err).toContain("can't revert to historical 0.3.x code:");
  expect(err).toContain("assembly 1 bad.js: uses retired lightsail name");
  expect(err).toContain("assembly 1 old.js: uses retired typed() import");
  expect(err).toContain("assembly 1 bad.sql: references retired table(s): member_link");
  expect(err).toContain("assembly 1 bad.sql: contains `create table`");
  expect(err).toContain("assembly 1 unclosed.sql:");
  expect(on.query<{ n: number }, []>(`select count(*) n from catboat_assembly`).get()!.n).toBe(2);
  // Valid 0.4 code mentioning "catboat" in a string or using CSS `a-row[hidden]` (even when a view emits `hidden`)
  // must revert cleanly without false positives (review 065 finding 1).
  on.run(`delete from catboat_assembly_code; delete from catboat_assembly_live; delete from catboat_assembly;`);
  on.run(`insert into catboat_assembly (id, says, by, version, approved, approver, against, tested, fails)
    values (10, 'v1', 1, 1, '2026-01-01T00:00:00Z', 1, 0, 'ok', 0),
           (11, 'v2', 1, 2, '2026-01-02T00:00:00Z', 1, 1, 'ok', 0)`);
  on.run(
    `insert into catboat_assembly_code (assembly, name, code, since) values
      (10, 't.js', 'export const title = "Made with catboat";', 1),
      (10, 's.css', 'a-row[hidden] { display: none; }', 1),
      (10, 'v.sql', 'create view doc_h (who, doc, kind, key, fields) as select 1, ''h'', ''a-row'', 1, json_object(''hidden'', 0);', 1),
      (11, 't.js', 'export const title = "v2";', 1),
      (11, 's.css', 'a-row[hidden] { opacity: 0; }', 1),
      (11, 'v.sql', 'create view doc_h (who, doc, kind, key, fields) as select 1, ''h'', ''a-row'', 1, json_object(''hidden'', 1);', 1)`,
  );
  on.run(
    `insert into catboat_assembly_live (name, assembly, since) values ('t.js', 11, 1), ('s.css', 11, 1), ('v.sql', 11, 1)`,
  );
  t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
  expect(on.query<{ n: number }, []>(`select count(*) n from catboat_assembly`).get()!.n).toBe(3);
  on.run(`delete from catboat_assembly_code; delete from catboat_assembly_live; delete from catboat_assembly;`);
  on.run(`insert into catboat_assembly (id, says, by, version, approved, approver, against, tested, fails)
    values (2, 'only-mig', 1, 2, '2026-01-02T00:00:00Z', 1, 1, 'ok', 0)`);
  on.run(
    `insert into catboat_assembly_code (assembly, name, code, since) values
      (2, 'dup.step.sql', 'create table should_never_run (x);', 2),
      (2, 'dup.migration.sql', 'create table real_mig (x);', 2)`,
  );
  // Reverting when assembly 2 has only migrations + colliding `.step.sql` refuses cleanly without copying `.step.sql`.
  expect(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } })).toThrow(
    "the last assembly approved had only migrations, and what they made of the tables stays",
  );
  // Revert with no approved assemblies still hits the SQL trigger message.
  const empty = new Database(":memory:");
  empty.run(`pragma foreign_keys = on`);
  const we = assemblies(empty, "");
  const re = members(empty, we.sql, { root: "foo" });
  const te = catboat(empty);
  we.serve(te, re);
  expect(() => te.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } })).toThrow(
    "nothing has been approved to revert",
  );
  empty.close();
  on.close();
});
