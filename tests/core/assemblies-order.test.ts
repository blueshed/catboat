// `catboat/assemblies`: approval ordering, an older store's order, guest isolation,
// and timeout-killed trial workers.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { catboat, type Who } from "catboat";
import { app, database } from "catboat/app";
import { assemblies } from "catboat/assemblies";
import { members } from "catboat/members";

import { spread } from "../dom.ts";
import { approve, assembly, edit, no, RUNS, settled, version } from "./assemblies-harness.ts";

const sql = "";

test("an approval is of what was shown, on the app as it was shown; a number is never given again", async () => {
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
  // A is open in a frame, its copy made on version 0; seen is recorded only once the frame settles with ran: []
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

test("styles and scripts stand in the order their names came in: in Try, to a guest, and in a store from before", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const app = `create view link (token, who, agent) as select * from member_links union all select 'a guest', 'guest/1', 0
      union all select 'guest 2', 'guest/2', 0 union all select 'guest 3', 'guest/3', 0;`;
  const w = assemblies(on, app);
  const made = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, made);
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
  // a store from before 0.3.16 keeps each name everyone's at 0: by name, as a fresh page drew them, until the next approval
  on.run(`update catboat_assembly_live set since = 0`);
  expect(order(t.read(1, "code"))).toEqual(["a.css", "z.css", "a.js", "z.js"]);
  // four pages open are asked together, and each is told the new style after the styles, and the new script after
  // the scripts (a guest's last of all), as a fresh page has them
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

test("taken back, each name stands where it stood, in Try as once approved; a name new still comes in last", async () => {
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

test("an assembly changes a migration's doc by a migration of its own, and not by SQL run at every start", async () => {
  const db = database(":memory:");
  const view = (text: string) => `create view doc_items (who, doc, kind, key, fields) as
    select a.who, 'items', 'an-item', i.id, json_object('text', ${text}) from asks a, item i;`;
  const items = `create table item (id integer primary key, text); insert into item (text) values ('milk'); ${view("i.text")}`;
  const start = () => app(db, { items }, { root: "foo", secret: "", assemblies: true }).s;
  let s = start();
  const tried = async (code: Record<string, string>) => {
    s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code } });
    await settled(db);
    const { key, fields } = s.read(1, "assemblies").at(-1)!;
    return { key: key as number, ...(fields as { draft: number; version: number; tested: string }) };
  };
  const approved = async (code: Record<string, string>) => {
    const { key, draft, version } = await tried(code);
    s.write(1, edit(key, approve(draft, version)));
    const now = s.read(1, "items").map((t) => (t.fields as { text: string }).text);
    s = start();
    return [now, s.read(1, "items").map((t) => (t.fields as { text: string }).text)];
  };
  // the trial says what to do instead
  expect((await tried({ "a.sql": `drop view doc_items; ${view("upper(i.text)")}` })).tested).toBe(
    "It fails on a copy of the store: its SQL: doc_items was made by a migration, so it is changed by another (*.migration.sql)",
  );
  // nor does a migration make what is made at every start, or a rule on it: a start drops those
  const loud = "create view loud as select upper(text) text from item;";
  await approved({ "loud.sql": loud });
  const own =
    "loud is a view that is made at every start, so it goes in a file that is run then (*.sql), not in a migration";
  const rule = "create trigger hush instead of insert on loud begin select 1; end;";
  expect((await tried({ "loud.sql": "", "a.migration.sql": `drop view loud; ${loud}` })).tested).toEndWith(own);
  expect((await tried({ "a.migration.sql": rule })).tested).toEndWith(
    "hush is on loud, which is made at every start, so it goes in a file that is run then (*.sql), not in a migration",
  );
  // replacing `doc_members` (whose rowid would otherwise be reused) or a start-made trigger is refused too
  const replaceMembers = `drop view doc_members;
    create view doc_members (who, doc, kind, key, fields) as select who, doc, kind, key, json_set(fields, '$.hi', 1) from members;`;
  const replaceTrigger = `drop trigger catboat_invite;
    create trigger catboat_invite instead of insert on doc_members begin select raise(abort, 'shut'); end;`;
  expect((await tried({ "m.migration.sql": replaceMembers })).tested).toEndWith(
    "doc_members is a view that is made at every start, so it goes in a file that is run then (*.sql), not in a migration",
  );
  expect((await tried({ "t.migration.sql": replaceTrigger })).tested).toEndWith(
    "catboat_invite is a trigger that is made at every start, so it goes in a file that is run then (*.sql), not in a migration",
  );
  // approval runs the same migration guard in-process too (defense-in-depth if an assembly were pre-stamped)
  for (const [key, expected] of [
    [(await tried({ "loud.sql": "", "a.migration.sql": `drop view loud; ${loud}` })).key, own],
    [
      (await tried({ "a.migration.sql": rule })).key,
      "hush is on loud, which is made at every start, so it goes in a file that is run then (*.sql), not in a migration",
    ],
    [
      (await tried({ "t.migration.sql": replaceTrigger })).key,
      "catboat_invite is a trigger that is made at every start, so it goes in a file that is run then (*.sql), not in a migration",
    ],
  ] as const) {
    db.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = ?`, [key]);
    const row = s.read(1, "assemblies").find((a) => a.key === key)!.fields as { draft: number; version: number };
    expect(no(() => s.write(1, edit(key, approve(row.draft, row.version))))).toBe(expected);
  }
  // a table renamed is renamed in the migration's doc, whatever the assemblies' SQL says beside it
  expect(await approved({ "loud.sql": "", "a.migration.sql": "alter table item rename to thing" })).toEqual([
    ["milk"],
    ["milk"],
  ]);
  const migration = `drop view doc_items; ${view("i.text || '!'").replace("item i", "thing i")}`;
  expect(await approved({ "b.migration.sql": migration })).toEqual([["milk!"], ["milk!"]]);
});

test("an assembly may give its names' order, as a folder carried does; else they come in by name", async () => {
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

test("a store 0.3.15 made is refused, and left as it was: 0.3.16 brings it forward first", async () => {
  const on = new Database(":memory:");
  on.run(await Bun.file(new URL("before/assemblies-0.3.15.sql", import.meta.url)).text());
  const shape = () => on.query(`select type, name, sql from sqlite_master order by type, name`).all();
  const was = shape();
  expect(() => assemblies(on, "")).toThrow("This store is from before 0.3.16: start it on 0.3.16 first");
  expect(shape()).toEqual(was);
  on.close();
});

test("one that failed is known by what it is, not its words", async () => {
  const on = new Database(":memory:");
  const w = assemblies(on, "");
  const made = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, made);
  t.write(1, assembly({ "x.js": "let (" }));
  t.write(1, assembly({ "y.css": "p {}" }));
  await settled(on);
  const fails = () => on.query(`select id, fails from catboat_assembly order by id`).all();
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
  // the plan of its scripts is theirs too: each in its place, with the assembly its code is from, and the app's version;
  // and each script says that assembly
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

test("a guest link can't add code to, revert, or run the migrations of a waiting assembly", async () => {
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
  // a non-member's add or revert changes nothing and injects nothing into assembly 2
  expect(no(() => t.write("customer/1", assembly({ "evil.js": "alert(1)" })))).toBe("nothing changed");
  expect(no(() => t.write("customer/1", { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } }))).toBe(
    "nothing changed",
  );
  expect(waitingCode()).toEqual(before);
  // a non-member's approval runs no migration, records no migration, and leaves rows intact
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

test("a trial that never ends is killed in its child process, Try refuses it, and private errors stay redacted", async () => {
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
