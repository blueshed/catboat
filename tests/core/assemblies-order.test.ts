// `catboat/assemblies`: approval ordering (review 040, todos 222/225), pre-assembly upgrades, guest isolation,
// and timeout-killed trial workers.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { catboat, type Who } from "catboat";
import { assemblies } from "catboat/assemblies";
import { members } from "catboat/members";

import { spread } from "../dom.ts";
import { approve, assembly, edit, no, ran, RUNS, settled, version } from "./assemblies-harness.ts";

const sql = "";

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
    send: (text: string) => sent.push(...(spread(JSON.parse(text)) as any[])),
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
  // A is open in a frame, its copy made on version 0; seen is recorded only once the frame settles with ran: [] (todo 319)
  say({ try: 1, open: "code" });
  expect(row(1)).toMatchObject({ against: 0, version: 0, seen: null, changed: null, replaces: {} });
  say({ try: 1, seen: 1 });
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
  // a stray seen while shut does not mark the new version seen
  say({ try: 1, seen: 1 });
  expect(row(1).seen).toBe(0);
  say({ try: 1, open: "code" });
  expect(sent.at(-1)).toEqual({ try: 1, doc: "code", opened: 1 });
  expect(row(1).seen).toBe(0);
  say({ try: 1, seen: 1 });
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
  on.close();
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
    send: (text: string) => sent.push(...(spread(JSON.parse(text)) as any[])),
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
  await settled(on);
  on.close();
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
    send: (text: string) => sent.push(...(spread(JSON.parse(text)) as any[])),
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
      t.websocket.message(ws, JSON.stringify({ try: key, seen: 1 }));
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
  old.close();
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
    "code is named as lists.sql, aisles.migration.sql, an-item.js, lists.css or lists.needs.json",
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
  old.close();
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
  // edited to draft 2 on version 1: requires preview before approving (todo 299)
  expect(no(() => t.write(1, edit(2, approve(2, 1))))).toBe("it has been edited: preview it before approving");
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send() {},
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  t.websocket.message(ws, JSON.stringify({ try: 2, open: "code" }));
  t.websocket.message(ws, JSON.stringify({ try: 2, seen: 1 }));
  t.websocket.message(ws, JSON.stringify({ try: 2, shut: 1 }));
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
    "code is named as lists.sql, aisles.migration.sql, an-item.js, lists.css or lists.needs.json",
  );
  old.close();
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
  on.close();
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
    approved: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/) as string,
  });
  expect(guest.find((v) => v.key === "a.js")!.fields).toEqual({ code: "1", assembly: d!.key });
  // and nothing of the tables, nor the assemblies
  expect([guest.length, t.open("guest/1", "assemblies").length]).toEqual([4, 0]);
  on.close();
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
    timeout: 600,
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
  const w2 = assemblies(other, "", { timeout: 600 });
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
    tested: "It fails on a copy of the store: it didn't end in 0.6 seconds",
    fails: 1,
  });
  expect(rows[1]!.fails).toBe(0);
  expect(rows[1]!.tested).toStartWith(RUNS);
  // Try refuses a timed-out assembly without running its SQL on the server thread
  t.websocket.message(ws, JSON.stringify({ try: 1, open: "loop" }));
  expect(out.splice(0)).toEqual([
    { try: 1, doc: "loop", no: "it didn't end in 0.6 seconds" },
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
  const w3 = assemblies(on, "", { timeout: 600 });
  const made3 = members(on, w3.sql, { root: "foo" });
  const t3 = catboat(on);
  w3.serve(t3, made3);
  expect(on.query(`select tested from catboat_assembly where id = 1`).get()).toEqual({ tested: null });
  await settled(on);
  expect(
    on.query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 1`).get(),
  ).toEqual({
    tested: "It fails on a copy of the store: it didn't end in 0.6 seconds",
    fails: 1,
  });
  other.close();
  on.close();
});
