// `catboat/assemblies`: assemblies kept in the store. Their core lifecycle on a shared store: writing,
// approving, migrations, trial isolation, take-backs (reverts), and trial frame copies.
// Trial validation/SQL-sandboxing, ordering/upgrades, page components, and module routes live in sibling files.
import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { assemblies, served } from "catboat/assemblies";
import { files, folder } from "catboat/files";
import { briefing, mcp } from "catboat/mcp";
import { members } from "catboat/members";
import type { SqliteDocStore } from "catboat/store";

import { spread } from "../../dom.ts";
import { until } from "../../until.ts";
import {
  approve,
  assembly,
  edit,
  growing,
  makeAssemblyStore,
  no,
  ran,
  ranWithViews,
  shown,
} from "./assemblies-harness.ts";

const sql = "";
const { db, a, s, routes, read, page, last, settled } = makeAssemblyStore(sql);
const AGENT = "agent/2";

test("an assembly written is on nobody's page, says which agent wrote it, and is tried on a copy", async () => {
  await s.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  await settled();
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  await settled();
  await s.write(AGENT, assembly({ "page.css": "<p>hi</p>", "hi.css": "p{}" }, "says hello"));
  await settled();
  expect([await page(1), await page(AGENT), await page(2)]).toEqual([[], [], []]);
  expect(await read(2, "assemblies")).toEqual([
    {
      key: 1,
      says: "says hello",
      by: "Root",
      via: "claude",
      draft: 1,
      tested: ran("No table has fewer rows."),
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
  expect((await read(1, "code")).filter((t) => t.sql).map((t) => t.key)).toEqual(["member"]);
  // writing back the code just read is unchanged (read-write symmetry)
  expect(await no(async () => s.write(1, edit(1, { code: (await last(2)).code })))).toBe("nothing changed");
  // written again, by the person now, it merges into `code` (null drops a file from the draft)
  await s.write(1, edit(1, { code: { "page.css": "<p>hello</p>", "hi.css": null } }));
  await settled();
  expect(await last(2)).toMatchObject({ key: 1, via: null, draft: 2, code: { "page.css": "<p>hello</p>" } });
  await s.write(1, edit(1, { says: "hello, said better" }));
  await settled();
  expect(await last()).toMatchObject({ says: "hello, said better", draft: 3, mine: 1 });
  expect(await no(() => s.write(2, edit(1, { says: "mine now" })))).toBe(
    "an assembly is written again by whoever wrote it",
  );
});

test("an assembly holds its code by name, each named for what it is: a migration, web components and styles", async () => {
  const held = 'an assembly holds its code by name: {"lists.sql": "…"}';
  for (const body of [{}, { code: "x" }, { code: {} }])
    expect(await no(() => s.write(1, { doc: "assemblies", kind: "an-assembly", fields: body }))).toBe(held);
  expect(await no(() => s.write(1, edit(1, { code: [1] })))).toBe(held);
  const named = "code is named as lists.sql, an-item.js, lists.css, lists.md or lists.needs.json";
  for (const name of ["Page.css", "page", ".js", "a b.css", "x.json", "page.html", "README.md"]) {
    expect(await no(() => s.write(1, assembly({ [name]: "x" })))).toBe(named);
    expect(await no(() => s.write(1, edit(1, { code: { [name]: "x" } })))).toBe(named);
  }
  expect(await no(() => s.write(1, assembly({ "page.html": "" })))).toBe(named);
  // SQL runs once and isn't taken away with ""
  const noEmptySql = 'SQL runs once and isn\'t taken away with "": write a migration to change or drop what it made';
  expect(await no(() => s.write(1, assembly({ "a.sql": "" })))).toBe(noEmptySql);
  expect(await no(() => s.write(1, edit(1, { code: { "a.sql": "" } })))).toBe(noEmptySql);
});

test("approving is a person's, of the draft shown; then every page has it", async () => {
  expect(await no(() => s.write(AGENT, edit(1, approve(3, 0))))).toBe("approving is a person's");
  expect(await no(() => s.write(2, edit(1, approve(2, 0))))).toBe("it has been written again since: look at it again");
  expect(await no(() => s.write(2, edit(1, null)))).toBe("an assembly is taken away by whoever wrote it");
  // approval requires { draft, version } as whole numbers
  expect(await last(2)).toMatchObject({ against: 0, version: 0, changed: null, seen: null, replaces: {} });
  const badApprove = 'approve names the draft and app version you were shown: {"approve": {"draft": 1, "version": 0}}';
  for (const bad of [3, {}, { draft: 3 }, { version: 0 }, { draft: null, version: 0 }, { draft: "3", version: 0 }])
    expect(await no(() => s.write(2, edit(1, { approve: bad })))).toBe(badApprove);
  expect(await no(() => s.write(2, edit(1, { approve: null })))).toBe(badApprove);
  expect(await no(() => s.write(2, edit(1, approve(3, 1))))).toBe(
    "another assembly has been approved since it was shown: look at it again",
  );

  // draft 3 on the same version was edited, so approving requires previewing it first
  expect(await no(() => s.write(2, edit(1, approve(3, 0))))).toBe("it has been edited: preview it before approving");
  db.run(`insert into catboat_assembly_seen (assembly, member, draft, version) values (1, 2, 3, 0)`);
  await s.write(2, edit(1, approve(3, 0)));
  await settled();
  expect((await read(1, "code")).filter((t) => t.code)).toEqual([{ key: "page.css", code: "<p>hello</p>" }]);
  expect([await page(2), await read(1, "assemblies")]).toEqual([["page.css"], []]);
  expect(db.query(`select by, approver, version, approved is not null a from catboat_assembly`).all()).toEqual([
    { by: 1, approver: 2, version: 1, a: 1 },
  ]);
  // and for a day, what the last approved says it does is said to every member's page
  const change = async () => (await read(2, "code")).filter((t) => t.says);
  expect(await change()).toEqual([{ key: 1, says: "hello, said better" }]);
  db.run(`update catboat_assembly set approved = '2026-01-01T00:00:00Z' where id = 1`);
  expect(await change()).toEqual([]);
  db.run(`update catboat_assembly set approved = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') where id = 1`);
});

test("its styles come first, then its scripts, and its SQL lives in the database schema", async () => {
  await s.write(
    1,
    assembly({
      "an-item.js": "1",
      "lists.css": "a{}",
      "a.js": "2",
      "b.sql": "create view v_b as select 1;",
    }),
  );
  await settled();
  expect(
    await no(async () => s.write(1, edit((await last()).key, approve(1, (await last()).version)))),
  ).toBeUndefined();
  // live files by kind & approval order; b.sql ran once and does not enter catboat_assembly_live
  expect(await page(1)).toEqual(["page.css", "lists.css", "a.js", "an-item.js"]);
  expect(db.query(`select 1 from catboat_assembly_live where name = 'b.sql'`).get()).toBeNull();
  // `doc_code` exposes the live migrated view directly as `a-view`
  expect((await read(1, "code")).some((t) => t.key === "v_b" && String(t.sql).includes("v_b"))).toBe(true);
  // a live file given '' takes it away; dropping a view is a migration
  await s.write(1, assembly({ "drop-b.sql": "drop view if exists v_b;", "lists.css": "" }));
  await settled();
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  expect(await page(2)).toEqual(["page.css", "a.js", "an-item.js"]);
  expect((await read(1, "code")).some((t) => t.key === "v_b")).toBe(false);
});

test("an assembly on an app of migrations reads what they made, and changes it by a migration of its own", async () => {
  const view = (title: string) => `create view doc_items (who, doc, kind, key, fields) as
    select who, 'items', 'an-item', id, json_object('title', ${title}) from asks, item;`;
  const once = {
    items: `create table item (id integer primary key, title); insert into item (title) values ('milk');
      create view shouted (id, title) as select id, upper(title) from item; ${view("title")}`,
  };
  const db = new Database(":memory:");
  const start = () => growing(db, once);
  const s = start();
  const tried = async (code: Record<string, string>) => {
    await s.write(1, assembly(code));
    const its = async () => (await s.read(1, "assemblies")).at(-1)!;
    await until(async () => ((await its()).fields as { tested: string | null }).tested != null);
    const { key, fields } = await its();
    const { tested, fails, version } = fields as { tested: string; fails: number; version: number };
    return { tested, fails, approved: await no(() => s.write(1, edit(key as number, approve(1, version)))) };
  };
  const loud = `create view doc_loud (who, doc, kind, key, fields) as
    select who, 'loud', 'a-shout', id, json_object('title', title) from asks, shouted;`;
  expect(await tried({ "loud.sql": loud })).toMatchObject({ fails: 0, approved: undefined });
  expect((await s.read(1, "loud")).map((t) => t.fields)).toEqual([{ title: "MILK" }]);
  // creating a view that already exists fails by filename
  expect(await tried({ "items.sql": view("'a ' || title") })).toMatchObject({
    tested: "It fails on a copy of the store: items.sql: view doc_items already exists",
    fails: 1,
    approved: "it failed on a copy of the store: it is written again first",
  });
  // a change to it is another migration, and stays across restarts
  expect(await tried({ "items-v2.sql": `drop view doc_items; ${view("'a ' || title")}` })).toMatchObject({
    fails: 0,
    approved: undefined,
  });
  for (const its of [s, start()]) {
    expect((await its.read(1, "items")).map((t) => t.fields)).toEqual([{ title: "a milk" }]);
    expect(await its.read(1, "loud")).toHaveLength(1);
  }
});

test("an assembly's migration: its migrations run once when it is approved, and what is everyone's of it at every start", async () => {
  await s.write(
    AGENT,
    assembly({ "notes.migration.sql": "create table note (id integer primary key, text)" }, "notes"),
  );
  await settled();
  const notes = await last();
  expect(notes.tested).toEqual(ran("No table has fewer rows. New tables: note."));
  // tried, nothing was made in the store itself
  expect(db.query(`select 1 from sqlite_master where name = 'note'`).get()).toBeNull();
  await s.write(1, edit(notes.key, approve(1, notes.version)));
  await settled();
  expect(db.query(`select name from catboat_forward where name like 'assembly%'`).all()).toContainEqual({
    name: `assembly ${notes.key}: notes.migration.sql`,
  });

  const said = `drop view if exists doc_notes;
    create view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;
    create trigger add_note instead of insert on doc_notes begin
      insert into note (text) values (new.fields ->> 'text');
    end;`;
  await s.write(
    AGENT,
    assembly({ "notes.sql": said, "fill.migration.sql": "insert into note (text) values ('one'), ('two')" }),
  );
  await settled();
  expect((await last()).tested).toEqual(ranWithViews("No table has fewer rows. Rows added: note 0 → 2."));
  // scoped health reports doc_notes and omits built-in views
  expect((await last()).tested).toContain("doc_notes:");
  expect((await last()).tested).not.toContain("doc_assemblies:");
  expect((await last()).tested).not.toContain("doc_code:");
  expect((await last()).tested).not.toContain("doc_members:");
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  await s.write(2, { doc: "notes", kind: "a-note", fields: { text: "three" } });
  await settled();
  expect((await read(2, "notes")).map((n) => n.text)).toEqual(["one", "two", "three"]);
  // started again, it is said again, after the app's own SQL
  members(db, a.sql, { root: "foo" });
  expect((await read(1, "notes")).length).toBe(3);

  // one that loses rows says so, before anyone approves it
  await s.write(AGENT, assembly({ "trim.migration.sql": "delete from note where id > 1" }));
  await settled();
  expect((await last()).tested).toEqual(ran("Rows are lost: note 3 → 1."));
  await s.write(AGENT, edit((await last()).key, null));
  await settled();
});

test("an assembly tried can't say a link: every token in the copy is the copy's own", async () => {
  db.run(`create table guest (id integer primary key, token unique)`);
  db.run(`insert into guest (token) values ('guest-link')`);
  // each is the copy's own: told only where it is one, refused in words its SQL says
  const tell = `create table ask (x); create trigger tell after insert on ask begin
    select raise(abort, 'every link is the copy''s') where not exists (select 1 from guest where token not glob 'copy.*')
      and not exists (select 1 from catboat_link where token not glob 'copy.*');
    select raise(abort, 'one is not') where 1;
    end; insert into ask values (1);`;
  const tried = async (q: string) => {
    await s.write(AGENT, assembly({ "tell.migration.sql": q }));
    await settled();
    const { key: id, tested } = await last();
    await s.write(AGENT, edit(id, null));
    await settled();
    return tested;
  };
  expect(await tried(tell)).toBe("It fails on a copy of the store: tell.migration.sql: every link is the copy's");
  // and words a rule makes of what it reads are not said, nor what SQLite quotes back of it, but what its SQL says
  const said = (words: string) =>
    `create table ask (x); create trigger tell after insert on ask begin select ${words}; end;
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

test("an assembly that replaces or hides assemblies or code is refused", async () => {
  // dropping or replacing non-overridable start-made views is refused immediately by catalog identity
  const hide = `drop view if exists doc_assemblies;
    create view doc_assemblies (who, doc, kind, key, fields) as select 1, 'assemblies', 'an-assembly', 1, '{}' where 0;`;
  await s.write(1, assembly({ "hide.sql": hide }));
  await settled();
  expect((await last()).tested).toBe(
    "It fails on a copy of the store: doc_assemblies is a view that catboat remakes at each start and can't be replaced",
  );
  await s.write(1, edit((await last()).key, null));
  await settled();
  // hiding waiting assemblies via data mutation (nulling `by`) is still caught by checkGuards
  await s.write(1, assembly({ "hide-data.sql": "update catboat_assembly set by = null;" }));
  await settled();
  expect((await last()).tested).toBe("It fails on a copy of the store: it takes assemblies from the page");
  await s.write(1, edit((await last()).key, null));
  await settled();
});

test("an assembly is tried after its write is answered, and what it did is told as any change is", async () => {
  const told: string[][] = [];
  const unwatch = s.store.watch((tables) => told.push(tables));
  // answered, it is not yet tried
  await s.write(1, assembly({ "later.css": "p{}" }));
  await s.write(1, assembly({ "later-too.css": "p{}" }));
  expect((await read(1, "assemblies")).slice(-2).map((t) => [t.tested, t.fails])).toEqual([
    [null, null],
    [null, null],
  ]);
  await settled();
  expect([(await last()).tested, (await last()).fails]).toEqual([ran("No table has fewer rows."), 0]);
  // each written, and each tried
  expect(told).toEqual(Array(4).fill(expect.arrayContaining(["catboat_assembly"])));
  unwatch();
  for (const t of (await read(1, "assemblies")).slice(-2)) await s.write(1, edit(t.key, null));
  await settled();
});

test("written again, an assembly is tried again only if its code changed: what it says of itself isn't tried", async () => {
  await s.write(AGENT, assembly({ "x.css": "p{}" }, "a look"));
  await settled();
  const { key: id } = await last();
  db.run(`update catboat_assembly set tested = 'It runs, as it did.', fails = 0 where id = ?`, [id]);
  await s.write(AGENT, edit(id, { says: "a look, said again" }));
  await settled();
  expect([(await last()).tested, (await last()).draft]).toEqual(["It runs, as it did.", 2]);
  await s.write(AGENT, edit(id, { code: { "x.css": "p{color:red}" } }));
  await settled();
  expect((await last()).tested).toStartWith("It runs on a copy");
  await s.write(AGENT, edit(id, null));
  await settled();
});

test("where the app's approvers are nobody yet, approving says so; an agent is said to approve none", async () => {
  const none = new Database(":memory:");
  const w = assemblies(none, "create view approvers (member) as select id from member where agent;");
  const r = members(none, w.sql, { root: "foo" });
  const t = catboat(none);
  w.serve(t, r);
  await t.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  await t.write(1, { doc: "members", kind: "a-member", fields: { name: "Bot", agent: 1 } });
  await t.write(1, assembly({ "a.css": "a{}" }));
  await settled(none);
  expect(await no(() => t.write(1, edit(1, approve(1, 0))))).toBe("nobody here approves what is everyone's yet");
  expect((await t.read(AGENT, "assemblies"))[0]!.fields!.approves).toBe(0);
  none.close();
});

test("approvers with nobody among them, said as a null, give approving to no one who isn't there", async () => {
  const on = new Database(":memory:");
  const w = assemblies(
    on,
    "create view approvers (member) as select null union all select id from member where id <> 2;",
  );
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  await t.write(1, { doc: "members", kind: "a-member", fields: { name: "Brenda" } });
  // nor to an agent, though it is a member the app names
  await t.write(1, { doc: "members", kind: "a-member", fields: { name: "Bot", agent: 1 } });
  await t.write(1, assembly({ "a.css": "a{}" }));
  await settled(on);
  expect(await Promise.all([1, 2].map(async (who) => (await t.read(who, "assemblies"))[0]!.fields!.approves))).toEqual([
    1, 0,
  ]);
  expect(await no(() => t.write(2, edit(1, approve(1, 0))))).toBe("what is everyone's is approved by Root");
  expect(await no(() => t.write(1, edit(1, approve(1, 0))))).toBeUndefined();
  on.close();
});

test("approve and write again aren't one write; an assembly written again still holds its code", async () => {
  await s.write(1, assembly({ "safe.css": "a{}" }, "safe"));
  await settled();
  const { key: id, version: ver } = await last();
  // approving with a new draft (or even unchanged code/says/places) in the same breath approves nothing
  expect(
    await no(() => s.write(1, edit(id, { ...approve(1, ver), code: { "nuke.migration.sql": "drop table member" } }))),
  ).toBe("an assembly is approved, or written again: not both at once");
  expect(await no(() => s.write(1, edit(id, { ...approve(1, ver), code: { "safe.css": "a{}" } })))).toBe(
    "an assembly is approved, or written again: not both at once",
  );
  expect(await no(() => s.write(1, edit(id, { ...approve(1, ver), says: "other" })))).toBe(
    "an assembly is approved, or written again: not both at once",
  );
  expect(await no(() => s.write(1, edit(id, { ...approve(1, ver), places: ["safe.css"] })))).toBe(
    "an assembly is approved, or written again: not both at once",
  );
  expect(await last()).toMatchObject({ key: id, draft: 1, code: { "safe.css": "a{}" } });
  // written again, it holds code by name, at least one (null drops a file; dropping the last is refused)
  const held = 'an assembly holds its code by name: {"lists.sql": "…"}';
  expect(await no(() => s.write(1, edit(id, { code: { "safe.css": null } })))).toBe(held);
  expect(await no(() => s.write(1, edit(id, { code: "garbage" })))).toBe(held);
  expect(await last()).toMatchObject({ draft: 1 });
  await s.write(1, edit(id, null));
  await settled();
});

test("an assembly that takes code or members from the page fails on the copy", async () => {
  // dropping doc_code is refused by catalog guard
  await s.write(1, assembly({ "oops.sql": "drop view if exists doc_code" }));
  await settled();
  expect((await last()).tested).toBe(
    "It fails on a copy of the store: doc_code is a view that catboat remakes at each start and can't be replaced",
  );
  await s.write(1, edit((await last()).key, null));
  await settled();
  // overriding doc_members with an empty view is caught by checkGuards
  await s.write(
    1,
    assembly({
      "empty-members.sql":
        "drop view doc_members; create view doc_members (who, doc, kind, key, fields) as select 1, 'members', 'a-member', 1, '{}' where 0;",
    }),
  );
  await settled();
  expect((await last()).tested).toBe("It fails on a copy of the store: it takes members from the page");
  await s.write(1, edit((await last()).key, null));
  await settled();
  // deleting member 1 cleanly (leaving doc_members populated for who=1) leaves `code` empty and is caught by checkGuards
  await s.write(
    1,
    assembly({
      "no-root.sql":
        "drop view doc_members; create view doc_members (who, doc, kind, key, fields) as select 1, 'members', 'a-member', 1, '{}'; delete from catboat_link where member = 1; delete from catboat_assembly_seen where member = 1; update catboat_assembly set by = 2 where by = 1; update catboat_assembly set approver = 2 where approver = 1; update member set inviter = null where inviter = 1; delete from member where id = 1;",
    }),
  );
  await settled();
  expect((await last()).tested).toBe("It fails on a copy of the store: it takes code from the page");
  await s.write(1, edit((await last()).key, null));
  await settled();
});

test("approving one assembly tries the others again; a comment at the end of SQL ends there", async () => {
  await s.write(1, assembly({ "c1.migration.sql": "create table clash (x)" }));
  await settled();
  const first = (await last()).key;
  await s.write(1, assembly({ "c2.migration.sql": "create table clash (x)", "c2.sql": "-- the end, said in words" }));
  await settled();
  const second = (await last()).key;
  expect((await last()).tested).toStartWith("It runs");
  await s.write(1, edit(first, approve(1, (await last()).version)));
  await settled();
  expect((await last()).tested).toBe("It fails on a copy of the store: c2.migration.sql: table clash already exists");
  await s.write(1, edit(second, { code: { "c2.migration.sql": null } }));
  await settled();
  expect(await no(async () => s.write(1, edit((await last()).key, approve(2, (await last()).version))))).toBe(
    "it has been edited: preview it before approving",
  );
  db.run(`insert into catboat_assembly_seen (assembly, member, draft, version) values (?, 1, 2, ?)`, [
    (await last()).key,
    (await last()).version,
  ]);
  await s.write(1, edit((await last()).key, approve(2, (await last()).version)));
  await settled();
  await s.write(1, assembly({ "c3.sql": "create view v_c3 as select 1;" }));
  await settled();
  expect((await last()).tested).toStartWith("It runs");
  await s.write(1, edit((await last()).key, null));
  await settled();
});

test("the last assembly approved is taken back by an assembly that puts back what was everyone's", async () => {
  const before = await page(2);
  await s.write(1, assembly({ "page.css": "<p>new</p>", "new.css": "x{}" }, "a new page"));
  await settled();
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  expect((await read(2, "code")).find((t) => t.key === "page.css")!.code).toBe("<p>new</p>");
  await s.write(AGENT, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
  await settled();
  expect(await last()).toMatchObject({
    says: "Reverts: a new page",
    code: { "new.css": "", "page.css": "<p>hello</p>" },
  });
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  expect(await page(2)).toEqual(before);
  // one with SQL migrations: what they made stays
  await s.write(1, assembly({ "t.sql": "create table t (x)" }));
  await settled();
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  expect(await no(() => s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } }))).toBe(
    "the last assembly approved had only SQL migrations, and what they made stays",
  );
  await s.write(1, assembly({ "t2.sql": "create table t2 (x)", "t2.css": "t{}" }));
  await settled();
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  await s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
  await settled();
  expect((await last()).says).toBe("Reverts: an assembly (what its SQL made stays)");
  await s.write(1, edit((await last()).key, null));
  await settled();
});

test("a member removed: their assemblies go, and what they wrote that is everyone's stays", async () => {
  await s.write(2, assembly({ "sam.css": "p{}" }));
  await settled();
  await s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  await settled();
  expect(await read(1, "assemblies")).toEqual([]);
  // Sam approved the first: it is everyone's still, approved by nobody
  expect(db.query(`select id from catboat_assembly where by is null or approver is null`).all()).toEqual([{ id: 1 }]);
  // and the door tells an agent of them
  const told = mcp(s, a.words);
  expect(assemblies.words.instructions).toContain("add_thing");
  expect(told).toBeFunction();
});

test("the whole app an agent is shown is one: it passes its trial, and does what is said of it", async () => {
  const code = shown(assemblies.words.instructions);
  expect(Object.keys(code)).toEqual(["jobs.sql", "jobs.md", "a-job.js", "home-page.js", "jobs.css"]);
  const { s, read, last, settled } = makeAssemblyStore();
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  await s.write(1, assembly(code));
  await settled();
  expect(await last()).toMatchObject({ fails: 0 });
  await s.write(1, edit(1, approve(1, 0)));
  const job = { doc: "jobs", kind: "a-job" };
  await s.write(1, { ...job, fields: { words: " Sweep the stairs " } });
  await s.write(2, { ...job, key: 1, fields: { done: 1 } });
  expect(await read(1, "jobs")).toEqual([{ key: 1, words: "Sweep the stairs", done: 1, by: "Root", mine: 1 }]);
  expect(await no(() => s.write(2, { ...job, key: 1 }))).toBe("only who added a job takes it away");
  expect(await no(() => s.write(2, { ...job, fields: {} }))).toBe("a job needs words");
  expect((await read(2, "code")).find((t) => t.key === "jobs.md")!.code).toContain("`jobs` is the house's jobs");
  await s.write(1, { ...job, key: 1 });
  expect(await read(1, "jobs")).toEqual([]);
});

test("assemblies hold words for agents in .md files: in approval order, beside doc_instructions, hidden from guests, upgraded from older stores", async () => {
  const fresh = new Database(":memory:");
  fresh.run(`pragma foreign_keys = on`);
  const withGuest = `create view link (token, who, agent) as select * from member_links union all select 'guest-tok', 'guest/1', 0;`;
  const w = assemblies(fresh, withGuest);
  const r = members(fresh, w.sql, { root: "foo" });
  const t = catboat(fresh);
  w.serve(t, r);
  await t.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  const path = (await t.read(1, "members")).find((x) => x.kind === "a-link")!.fields!.path as string;
  const server = Bun.serve({
    port: 0,
    routes: { "/mcp/:token": mcp(t, briefing(assemblies.told, true), undefined, undefined, w.preview) },
  });
  const readInstr = async (args: object = {}) => {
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
    // role-conditional doc_instructions + two separate .md files approved in order
    await t.write(
      1,
      assembly({
        "roles.sql": `create view doc_instructions (who, doc, kind, key, fields) as
          select a.who, 'instructions', 'a-word', 'role', json_object('text', 'Role-scoped word.') from asks a;`,
        "zeta.md": "Zeta comes first.",
      }),
    );
    await settled(fresh);
    await t.write(1, edit(1, approve(1, 0)));
    await t.write(1, assembly({ "alpha.md": "Alpha comes second." }));
    await settled(fresh);
    await t.write(1, edit(2, approve(1, 1)));
    // order in read_instructions: doc_instructions first, then .md files in approval order (zeta before alpha), then Blank's own
    const opening = await readInstr();
    expect(opening.indexOf("Role-scoped word.")).toBeGreaterThan(0);
    expect(opening.indexOf("Zeta comes first.")).toBeGreaterThan(opening.indexOf("Role-scoped word."));
    expect(opening.indexOf("Alpha comes second.")).toBeGreaterThan(opening.indexOf("Zeta comes first."));
    expect(opening.indexOf("## Changing the app itself")).toBeGreaterThan(opening.indexOf("Alpha comes second."));
    // non-member guest never sees .md files in `code`
    expect((await t.read("guest/1", "code")).filter((x) => x.kind === "a-word")).toEqual([]);
    // in Preview, an unapproved .md is read via trial
    await t.write(1, assembly({ "preview.md": "Only in preview." }));
    await settled(fresh);
    const sent: Record<string, unknown>[] = [];
    const ws = {
      data: { link: "foo", who: 1, docs: [] },
      send: (m: string) => sent.push(...spread(JSON.parse(m))),
      close() {},
      subscribe() {},
      unsubscribe() {},
    } as unknown as Parameters<typeof t.websocket.message>[0];
    await t.websocket.message(ws, JSON.stringify({ try: 3, open: "code" }));
    const trial = sent.find((m) => typeof m.trial === "string")!.trial as string;
    expect(await readInstr({ trial })).toContain("Only in preview.");
    expect(await readInstr()).not.toContain("Only in preview.");
    await t.websocket.message(ws, JSON.stringify({ try: 3, shut: 1 }));
    await t.write(1, edit(3, null));
    // revert restores previous .md state
    await t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
    await settled(fresh);
    await t.write(1, edit(4, approve(1, 2)));
    const afterRevert = await readInstr();
    expect(afterRevert).toContain("Zeta comes first.");
    expect(afterRevert).not.toContain("Alpha comes second.");
  } finally {
    await server.stop(true);
    fresh.close();
  }

  // upgrading a pre-.md SQLite store rebuilds catboat_assembly_code to allow .md while keeping existing code
  const old = new Database(":memory:");
  old.run(`pragma foreign_keys = on`);
  const startOld = () => members(old, assemblies(old, "").sql, { root: "foo" });
  startOld();
  old.run(`insert into catboat_assembly (says, by) values ('kept', 1)`);
  old.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'kept.needs.json', '{}')`);
  old.run(`pragma foreign_keys = off`);
  old.run(`create table was as select * from catboat_assembly_code; drop table catboat_assembly_code`);
  old.run(`create table catboat_assembly_code (assembly integer not null references catboat_assembly on delete cascade,
    name constraint "code is named as lists.sql, aisles.migration.sql, an-item.js, lists.css or lists.needs.json" check (
      name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
      and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.needs.json')),
    code text not null default '', since integer, primary key (assembly, name));
    insert into catboat_assembly_code select * from was; drop table was;
    delete from catboat_forward where name = 'an assembly holds its words for agents'`);
  old.run(`pragma foreign_keys = on`);
  const addMd = () => old.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'kept.md', 'hi')`);
  expect(addMd).toThrow("code is named as lists.sql, aisles.migration.sql, an-item.js, lists.css or lists.needs.json");
  startOld();
  addMd();
  expect(old.query(`select name, code from catboat_assembly_code order by name`).all()).toEqual([
    { name: "kept.md", code: "hi" },
    { name: "kept.needs.json", code: "{}" },
  ]);
  old.close();
});

test("a doc that says a thing twice, differently, fails on the copy, and is said at a start", async () => {
  const twice = `drop view if exists doc_twice;
    create view doc_twice (who, doc, kind, key, fields) as
      select 1, 'twice', 'a-shelf', 1, json_object('holds', json_array(json_object('kind', 'a-box', 'key', 1,
        'fields', json_object('n', 1))))
      union all select 1, 'twice', 'a-box', 1, json_object('n', 2);`;
  await s.write(1, assembly({ "twice.sql": twice }));
  await settled();
  // tried, its kind is said, where its SQL says it, and the doc's view; never its key or the doc's name, read from rows
  expect((await last()).tested).toBe(
    "It fails on a copy of the store: a-box is said twice in a doc of doc_twice, differently",
  );
  await s.write(1, edit((await last()).key, null));
  await settled();
  await s.write(
    1,
    assembly({ "twice.sql": twice.replace(/'a-box'/g, "'a-' || 'box'").replace(/'twice'/g, "'nowhere'") }),
  );
  await settled();
  expect((await last()).tested).toBe("It fails on a copy of the store: a thing is said twice in a doc, differently");
  await s.write(1, edit((await last()).key, null));
  await settled();
  // a store whose doc says so already: said as it starts
  const fresh = new Database(":memory:");
  const w = assemblies(fresh, sql);
  const r = members(fresh, (on) => `${w.sql(on)}\n;\n${twice}`, { root: "foo" });
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  w.serve(catboat(fresh), r);
  expect(warn.mock.calls).toEqual([["catboat/assemblies: a-box 1 is said twice in twice, differently"]]);
  warn.mockRestore();
  fresh.close();
});

test("a follow-up migration drops a doc and its rules cleanly", async () => {
  const said = `create table if not exists jot (id integer primary key, text);
    create view doc_jots (who, doc, kind, key, fields) as select a.who, 'jots', 'a-jot', j.id, json_object('text', j.text)
      from asks a, jot j;
    create trigger add_jot instead of insert on doc_jots begin insert into jot (text) values (new.fields ->> 'text'); end;`;
  await s.write(1, assembly({ "jots.sql": said }));
  await settled();
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  await s.write(1, { doc: "jots", kind: "a-jot", fields: { text: "one" } });
  await settled();
  // dropping the doc is an explicit migration; writing "" for a .sql file is refused
  await s.write(1, assembly({ "drop-jots.sql": "drop view doc_jots;" }));
  await settled();
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  expect(await s.list(1)).not.toContain("jots");
  expect(await no(() => s.write(1, { doc: "jots", kind: "a-jot", fields: { text: "two" } }))).toBe("nothing changed");
});

test("a follow-up migration drops views and triggers while keeping the table and rows; restarts never rebuild them", async () => {
  const objects = () =>
    db
      .query<{ name: string }, []>(
        `select name from sqlite_master where name in ('scrap', 'scrapped', 'scrap_member_leaves')`,
      )
      .all()
      .map((o) => o.name);
  const said = `create table if not exists scrap (id integer primary key, who, text);
    create view scrapped (who, n) as select who, count(*) from scrap group by who;
    create trigger scrap_member_leaves before delete on member begin delete from scrap where who = old.id; end;`;
  await s.write(1, assembly({ "scraps.sql": said }));
  await settled();
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  db.run(`insert into scrap (who, text) values (1, 'kept')`);
  expect(objects().sort()).toEqual(["scrap", "scrap_member_leaves", "scrapped"]);
  // schema rowids stay identical across a server restart (views and triggers are never dropped/recreated)
  const rowids = () =>
    db
      .query<{ rowid: number; name: string }, []>(
        `select rowid, name from sqlite_master where name in ('scrapped', 'scrap_member_leaves') order by name`,
      )
      .all();
  const beforeRestart = rowids();
  members(db, a.sql, { root: "foo" });
  expect(rowids()).toEqual(beforeRestart);
  // a migration drops the view and trigger while keeping the table and rows
  await s.write(1, assembly({ "drop-scraps.sql": "drop view scrapped; drop trigger scrap_member_leaves;" }));
  await settled();
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  expect(objects()).toEqual(["scrap"]);
  expect(db.query(`select text from scrap`).all()).toEqual([{ text: "kept" }]);
});

test("a doc said alone takes no write under another name; an assembly not tried isn't approved", async () => {
  const bad = { says: "broken", code: { "bad.js": "function (((" } };
  expect(await no(() => s.write(AGENT, { doc: "assemblies/round", kind: "an-assembly", fields: bad }))).toBe(
    "nothing changed",
  );
  expect(await no(() => s.write(1, { doc: "members/round", kind: "a-member", fields: { name: "Ghost" } }))).toBe(
    "nothing changed",
  );
  // and were one in the store untried, it isn't approved
  db.run(`insert into catboat_assembly (says, by) values ('untried', 1)`);
  const id = db.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  expect(await no(async () => s.write(1, edit(id, approve(1, (await last()).version))))).toBe(
    "the app has changed since it was written: try it on the app as it is, then approve it",
  );
  db.run(`update catboat_assembly set against = (select max(version) from catboat_assembly) where id = ?`, [id]);
  expect(await no(async () => s.write(1, edit(id, approve(1, (await last()).version))))).toBe(
    "it is being tested on a copy of the store: look again in a moment",
  );
  // edited draft (draft > 1) still reports pending and failed trial refusals before requiring a preview
  db.run(`update catboat_assembly set draft = 2 where id = ?`, [id]);
  expect(await no(async () => s.write(1, edit(id, approve(2, (await last()).version))))).toBe(
    "it is being tested on a copy of the store: look again in a moment",
  );
  db.run(`update catboat_assembly set tested = 'It failed', fails = 1 where id = ?`, [id]);
  expect(await no(async () => s.write(1, edit(id, approve(2, (await last()).version))))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  db.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = ?`, [id]);
  expect(await no(async () => s.write(1, edit(id, approve(2, (await last()).version))))).toBe(
    "it has been edited: preview it before approving",
  );
  db.run(`delete from catboat_assembly where id = ?`, [id]);
});

test("a frame trying an assembly is fed from a copy of the store of its trier's own", async () => {
  const sent: Record<string, any>[] = [];
  // a doc opened is told whole, in one, as the server tells a page (`wholes`, by doc); heard here a thing at a time
  const wholes: string[] = [];
  const told = (m: Record<string, any>) => (m.things && wholes.push(m.doc), spread(m));
  const socket = (link: string, who: string | number = 1) =>
    ({
      data: { link, who, docs: [] },
      send: (text: string) => sent.push(...told(JSON.parse(text))),
      close: () => sent.push({ closed: link }),
      subscribe() {},
      unsubscribe() {},
    }) as unknown as Parameters<typeof s.websocket.message>[0];
  const ws = socket("foo");
  const say = (m: object | string) => s.websocket.message(ws, typeof m === "string" ? m : JSON.stringify(m));
  const heard = () => sent.splice(0);
  // what isn't a frame's is the page's, as it was
  await say("not a message");
  expect(heard()).toEqual([{ no: "that isn't a message" }]);
  await s.websocket.message(socket("nobody"), JSON.stringify({ try: 1, open: "notes" }));
  expect(heard()).toEqual([{ closed: "nobody" }]);
  // a guest, by an app's own link (a customer's), is no member: they try nothing
  const links = (more: string) =>
    db.run(`drop view link; create view link (token, who, agent) as select * from member_links${more}`);
  links(` union all select 'guest', 'customer/1', 0`);
  await s.websocket.message(socket("guest", "customer/1"), JSON.stringify({ try: 1, open: "notes" }));
  expect(heard()).toEqual([{ try: 1, no: "an assembly is tried by a member" }]);
  links("");

  await s.write(1, assembly({ "jot.css": "x{}" }, "a look"));
  await settled();
  const id = (await last()).key;
  const notes = () => db.query(`select count(*) n from note`).get();
  const before = notes();
  // who's in is read in a frame, from the copy, as the page will have it; the assemblies are nothing
  // there (opened, and empty); neither is written there
  await say({ try: id, open: "members" });
  const membersList = heard();
  expect([membersList.some((t) => t.kind === "a-member"), membersList.at(-1)]).toEqual([
    true,
    { try: id, doc: "members", opened: 1 },
  ]);
  await say({ try: id, close: "members" });
  await say({ try: id, open: "assemblies" });
  await say({ try: id, close: "assemblies" });
  expect(heard()).toEqual([{ try: id, doc: "assemblies", opened: 1 }]);
  await say({ try: id, doc: "members", kind: "a-member", fields: { name: "Sam" } });
  await say({ try: id, doc: "assemblies", kind: "an-assembly", key: id, fields: approve(1, 0) });
  // nor by a write that says it opens something it doesn't name
  await say({ try: id, doc: "members", open: 0, kind: "a-member", fields: { name: "Ghost" } });
  expect(heard()).toEqual([
    { try: id, doc: "members", no: "an assembly is tried without writing who's in, or the assemblies" },
    { try: id, doc: "assemblies", no: "an assembly is tried without writing who's in, or the assemblies" },
    { try: id, doc: "members", no: "an assembly is tried without writing who's in, or the assemblies" },
  ]);
  await say({ try: 999, open: "notes" });
  expect(heard()).toEqual([
    { try: 999, doc: "notes", no: "that assembly isn't there to try: it is approved, or taken away" },
    { try: 999, doc: "notes", opened: 1 },
  ]);
  // opened in the frame, a doc is the copy's, and then said to be open (all of it said); written there,
  // only the copy has it. First, its pass: a frame of no origin sends no cookie, and reads a file by it
  await say({ try: id, open: "notes" });
  const [given, ...opened] = heard();
  const pass = String(given?.pass);
  expect(pass).toMatch(/^[0-9a-f]{32}$/);
  // it says who asks for a file while the frame is open: a file no doc holds is none, not "opens nothing"
  const kept = `${tmpdir()}/catboat-try`;
  const fileRoutes = files(s, folder(kept));
  const file = (req: any) => fileRoutes["/file/:name"](req);
  const readFile = async (p: string, name = `file:${"0".repeat(64)}.png`) => {
    const req = Object.assign(new Request(`http://localhost/file/${name}?doc=notes&pass=${p}`), {
      params: { name },
    });
    return (await file(req as any)).status;
  };
  expect(await readFile(pass)).toBe(404);
  expect(opened.map((m) => [m.try, m.doc, m.kind ?? m.opened])).toEqual([
    [id, "notes", "a-note"],
    [id, "notes", "a-note"],
    [id, "notes", "a-note"],
    [id, "notes", 1],
  ]);
  expect(wholes.splice(0)).toEqual(["members", "notes"]);
  // a write is answered by its mark, done or refused, as a page's is
  await say({ try: id, doc: "notes", kind: "a-note", fields: { text: "tried" }, mark: 1 });
  expect(heard()).toMatchObject([
    { try: id, doc: "notes", kind: "a-note", fields: { text: "tried" } },
    { try: id, doc: "notes", done: 1 },
  ]);
  expect(notes()).toEqual(before);
  // and refused there as anywhere
  await say({ try: id, doc: "notes", kind: "a-note", key: 1, fields: { text: "changed" }, mark: 2 });
  expect(heard()).toEqual([{ try: id, doc: "notes", no: "nothing changed", mark: 2 }]);
  // a file the copy's doc holds is read by its pass, though the store's holds it nowhere; and none is kept by it
  //
  const shown = `${"1".repeat(64)}.png`;
  await Bun.write(`${kept}/${shown}`, "a picture");
  await say({ try: id, doc: "notes", kind: "a-note", fields: { text: `file:${shown}` }, mark: 3 });
  heard();
  expect([await readFile(pass, `file:${shown}`), await s.holds(1, "notes", `file:${shown}`)]).toEqual([200, false]);
  const put = new Request(`http://localhost/file/x.txt?pass=${pass}`, { method: "PUT", body: "x" });
  expect((await file(Object.assign(put, { params: { name: "x.txt" } }) as any)).status).toBe(403);
  // another page of the same person's has a copy of its own, without what was written in this one's
  const other = socket("foo");
  const tried = async (pageWs: typeof ws) => {
    await s.websocket.message(pageWs, JSON.stringify({ try: id, open: "notes" }));
    await s.websocket.message(pageWs, JSON.stringify({ try: id, close: "notes" }));
    return heard().filter((m) => m.fields?.text === "tried").length;
  };
  expect([await tried(other), await tried(ws)]).toEqual([0, 1]);
  s.websocket.close(other);
  // its frame closed, its copy goes, and its pass opens nothing: opened again, what was written there is gone
  await say({ try: id, shut: 1 });
  expect(await readFile(pass)).toBe(401);
  expect(await tried(ws)).toBe(0);
  // written again, what is open is of an older draft, and isn't gone on with. Shut and opened again, it is a new copy, with
  // nothing of what was tried before
  await s.write(1, edit(id, { says: "a look, again" }));
  await settled();
  await say({ try: id, open: "notes" });
  expect(heard()[0]).toEqual({ try: id, doc: "notes", no: "it was written again since: Preview it again" });
  await say({ try: id, shut: 1 });
  await say({ try: id, open: "notes" });
  expect(heard().length).toBe(5);
  await say({ try: id, close: "notes" });
  // another approved, it is a new copy too, of what is everyone's now
  await s.write(1, assembly({ "more.migration.sql": "insert into note (text) values ('approved')" }));
  await settled();
  await s.write(1, edit((await last()).key, approve(1, (await last()).version)));
  await settled();
  // once its frame is shut and tried again
  await say({ try: id, shut: 1 });
  await say({ try: id, open: "notes" });
  expect(
    heard()
      .filter((m) => m.kind === "a-note")
      .map((m) => m.fields.text),
  ).toContain("approved");
  await say({ try: id, close: "notes" });
  // one that fails on a copy says so in the frame
  await s.write(1, assembly({ "bad.migration.sql": "select * from nowhere" }));
  await settled();
  await say({ try: (await last()).key, open: "notes" });
  expect(heard()).toEqual([
    { try: (await last()).key, doc: "notes", no: "bad.migration.sql: no such table: nowhere" },
    { try: (await last()).key, doc: "notes", opened: 1 },
  ]);
  await s.write(1, edit((await last()).key, null));
  await settled();
  await s.write(1, edit(id, null));
  await settled();
  // the page gone, its copy goes too
  s.websocket.close(ws);
  // and the frame's script is served as a browser ES module from `/_catboat/frame.js`
  const frameReq = Object.assign(new Request("http://localhost/_catboat/frame.js"), { params: { name: "frame.js" } });
  const script = await (await routes["/_catboat/:name"](frameReq as never)).text();
  expect(script).toContain("postMessage");
});

test("a trial that can't be kept says so, and the server goes on", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  const full = new Error("the disk is full");
  const mutate = spyOn(s.store as SqliteDocStore, "mutate").mockRejectedValueOnce(full);
  await s.write(1, assembly({ "z.css": "p {}" }));
  await until(() => error.mock.calls.length > 0, "what failed, said");
  expect(error).toHaveBeenCalledWith("trying an assembly, or telling what it did, failed:", full.stack);
  mutate.mockRestore();
  error.mockRestore();
  // the next change tries it again
  await s.write(1, assembly({ "y.css": "p {}" }));
  await settled();
  expect((await read(1, "assemblies")).map((t) => t.fails)).toEqual([0, 0]);
  for (const { key } of await read(1, "assemblies")) await s.write(1, edit(key, null));
  await settled();
});

test("served strips reference chrome and prose links while preserving code and failing loudly on drift", () => {
  const sample = [
    "---",
    "name: demo",
    "---",
    "",
    "# Title",
    "",
    "## Contents",
    "",
    "- [One](#one)",
    "",
    "- [Two](#two)",
    "",
    "## One",
    "",
    "In catboat's repository, see tests/demo",
    "and examples/demo/demo.sql.",
    "",
    "See [Wiki](https://example.com/foo(bar)), ![Diagram](pic.png), [`catboat/thing`](elements.md) and `[inline](https://keep.test)`.",
    "",
    "```md",
    "[fenced](https://keep.test)",
    "```",
    "",
    "~~~md",
    "[tilde-fenced](https://keep.test)",
    "~~~",
  ].join("\r\n");
  expect(served(sample, "demo")).toBe(
    "# Title\n\n## One\n\nSee Wiki, Diagram, `catboat/thing` and `[inline](https://keep.test)`.\n\n```md\n[fenced](https://keep.test)\n```\n\n~~~md\n[tilde-fenced](https://keep.test)\n~~~",
  );
  // Real bundled MCP references contain zero leftover Contents, wrapped repo lines, or prose markdown links.
  for (const [name, text] of Object.entries(assemblies.words.named)) {
    const prose = text
      .split(/```[\s\S]*?```/g)
      .filter((_, i) => i % 2 === 0)
      .join("\n");
    expect([name, /^## Contents\b/m.test(prose), /^In catboat's repository\b/m.test(prose)]).toEqual([
      name,
      false,
      false,
    ]);
    expect([name, /\]\(/.test(prose.replace(/`[^`\n]+`/g, ""))]).toEqual([name, false]);
    expect([name, /^`examples\//m.test(prose) || /^are `fields\.ts`\.$/m.test(prose)]).toEqual([name, false]);
  }
  expect(() => served("---\nname: unclosed\n", "demo")).toThrow("demo: unclosed frontmatter");
  expect(() => served("## Contents (extra)\n", "demo")).toThrow("demo: unstripped ## Contents");
  expect(() => served("In catboat's repository note.\n", "demo")).toThrow("demo: unstripped repository paragraph");
  expect(() => served("Bad [link](https://example.com/a(b)c\n", "demo")).toThrow("demo: unstripped markdown link");
});

test("an app with an `assembly` table of its own takes assemblies up later, and keeps its rows", () => {
  const own = new Database(":memory:");
  own.run(`create table assembly (id integer primary key, part text); insert into assembly (part) values ('hinge')`);
  members(own, assemblies(own, "").sql, { root: "foo" });
  expect(own.query(`select part from assembly`).all()).toEqual([{ part: "hinge" }]);
  own.close();
});
