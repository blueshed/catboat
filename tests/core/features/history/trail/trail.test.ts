// `catboat/trail`: who changed what, and by which hand, kept in the same transaction as each write.
import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat, Unchanged } from "catboat";
import { app, database } from "catboat/app";
import { assemblies } from "catboat/assemblies";
import { trail } from "catboat/trail";

import { health } from "../../../../../src/store/sqlite/read/view-health.ts";
import { until } from "../../../../until.ts";

const APP_TABLES = `
create table if not exists note (
  id integer primary key,
  owner integer references member,
  text text not null constraint "a note needs text" check (trim(text) <> '')
);`;
const APP_SQL = `
create view doc_notes (who, doc, kind, key, fields) as
  select a.who, 'notes', 'a-note', n.id, json_object('text', n.text)
    from asks a join note n on n.owner = a.member
  union all
  select 'guest/1', 'notes', 'a-note', n.id, json_object('text', n.text)
    from note n;
create view link (token, who, agent) as
  select token, who, agent from member_links
  union all
  select 'guest-tok', 'guest/1', 0;
create trigger add_note instead of insert on doc_notes
when new.doc = 'notes' and new.kind = 'a-note' begin
  insert into note (owner, text)
    values (coalesce((select member from asks where who = new.who), 1), new.fields ->> 'text');
end;
create trigger edit_note instead of update on doc_notes
when old.kind = 'a-note' and new.fields ->> 'text' is not old.fields ->> 'text' begin
  select raise(abort, 'no shouting') where new.fields ->> 'text' = 'SHOUT';
  update note set text = new.fields ->> 'text' where id = old.key;
end;
create trigger drop_note instead of delete on doc_notes
when old.kind = 'a-note' begin
  delete from note where id = old.key;
end;
`;

type Entry = {
  id: number;
  at: string;
  who: string;
  by: number | null;
  by_name: string | null;
  via: string | null;
  op: string;
  doc: string;
  kind: string;
  key: string | number | null;
  fields: string | null;
};

const entries = (db: Database) => db.query<Entry, []>(`select * from catboat_trail order by id`).all();

test("records add, edit, remove across human, agent link, agent member and guest; snapshots survive removal", () => {
  const db = new Database(":memory:");
  db.run(APP_TABLES);
  const t = trail(db, APP_SQL);
  const { s } = app(db, t.sql, { root: "foo" });
  t.serve(s);

  // invite Alice (human), Bot (agent member), and make an agent link for Root
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Alice" } });
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bot", agent: 1 } });
  s.write(1, { doc: "members", kind: "a-link", fields: { name: "Writer" } });
  const linkId = db.query<{ id: number }, []>(`select id from catboat_link where label = 'Writer'`).get()!.id;
  const alice = db.query<{ id: number }, []>(`select id from member where name = 'Alice'`).get()!.id;
  const bot = db.query<{ id: number }, []>(`select id from member where name = 'Bot'`).get()!.id;
  const agentWho = `agent/${linkId}`;

  // writes by human, agent link, agent member, and guest
  s.write(alice, { doc: "notes", kind: "a-note", fields: { text: "milk" } });
  const noteId = db.query<{ id: number }, []>(`select max(id) id from note`).get()!.id;
  s.write(agentWho, { doc: "notes", kind: "a-note", fields: { text: "bread" } });
  const breadId = db.query<{ id: number }, []>(`select max(id) id from note`).get()!.id;
  s.write(agentWho, { doc: "notes", kind: "a-note", key: breadId, fields: { text: "sourdough" } });
  s.write(bot, { doc: "notes", kind: "a-note", fields: { text: "auto" } });
  const autoId = db.query<{ id: number }, []>(`select max(id) id from note`).get()!.id;
  s.write("guest/1", { doc: "notes", kind: "a-note", key: noteId, fields: { text: "oat milk" } });
  s.write(alice, { doc: "notes", kind: "a-note", key: noteId, fields: null });

  // refused add, refused edit, and no-op write record nothing
  const before = entries(db).length;
  expect(() => s.write(alice, { doc: "notes", kind: "a-note", fields: { text: "   " } })).toThrow("a note needs text");
  expect(() => s.write(agentWho, { doc: "notes", kind: "a-note", key: breadId, fields: { text: "SHOUT" } })).toThrow(
    "no shouting",
  );
  expect(() =>
    s.write(agentWho, { doc: "notes", kind: "a-note", key: breadId, fields: { text: "sourdough" } }),
  ).toThrow(Unchanged);
  expect(() => s.write(1, { doc: "trail", kind: "a-write", fields: { op: "add" } })).toThrow(Unchanged);
  expect(entries(db).length).toBe(before);

  // rotate the agent link and remove Alice: snapshots stay intact
  s.write(1, { doc: "members", kind: "a-link", key: linkId, fields: { replace: 1 } });
  s.write(1, { doc: "members", kind: "a-member", key: alice, fields: null });

  const all = entries(db).slice(3, 9);
  expect(all.map((e) => [e.who, e.by, e.by_name, e.via, e.op, e.doc, e.kind, e.key, e.fields])).toEqual([
    [String(alice), alice, "Alice", null, "add", "notes", "a-note", noteId, '{"text":"milk"}'],
    [agentWho, 1, "Root", "Writer", "add", "notes", "a-note", breadId, '{"text":"bread"}'],
    [agentWho, 1, "Root", "Writer", "edit", "notes", "a-note", breadId, '{"text":"sourdough"}'],
    [String(bot), bot, "Bot", "Bot", "add", "notes", "a-note", autoId, '{"text":"auto"}'],
    ["guest/1", null, null, null, "edit", "notes", "a-note", noteId, '{"text":"oat milk"}'],
    [String(alice), alice, "Alice", null, "remove", "notes", "a-note", noteId, null],
  ]);

  // default doc_trail: visible to Root (newest first), hidden from agents and non-auditors
  const rootTrail = s.read(1, "trail");
  expect(rootTrail.length).toBe(entries(db).length);
  expect(Number(rootTrail[0]!.key)).toBeGreaterThan(Number(rootTrail.at(-1)!.key));
  expect(s.read(bot, "trail")).toEqual([]);
  expect(s.read(agentWho, "trail")).toEqual([]);
  expect(s.read("guest/1", "trail")).toEqual([]);

  // query plan health is clean
  expect(health(db)).toContain("doc_trail: one part.");
  db.close();
});

test("an add whose thing is hidden from the writer, or makes two things of that kind, keeps key: null", () => {
  const db = new Database(":memory:");
  db.run(`create table dropbox (id integer primary key, text text not null, hidden integer default 0)`);
  const sql = `
    create view doc_box (who, doc, kind, key, fields) as
      select a.who, 'box', 'a-drop', d.id, json_object('text', d.text)
        from asks a join dropbox d on not d.hidden;
    create trigger add_drop instead of insert on doc_box
    when new.doc = 'box' and new.kind = 'a-drop' begin
      insert into dropbox (text, hidden) values (new.fields ->> 'text', coalesce(new.fields ->> 'hidden', 0));
      insert into dropbox (text, hidden)
        select (new.fields ->> 'text') || ' (2)', 0 where coalesce(new.fields ->> 'pair', 0) = 1;
    end;
  `;
  const t = trail(db, sql);
  const { s } = app(db, t.sql, { root: "foo" });
  t.serve(s);

  // visible single add -> keeps its key
  s.write(1, { doc: "box", kind: "a-drop", fields: { text: "one" } });
  // hidden from the writer's own view -> key: null
  s.write(1, { doc: "box", kind: "a-drop", fields: { text: "blind", hidden: 1 } });
  // trigger adds two visible things of the same kind -> key: null
  s.write(1, { doc: "box", kind: "a-drop", fields: { text: "twin", pair: 1 } });

  expect(entries(db).map((e) => [e.op, e.key, e.fields])).toEqual([
    ["add", 1, '{"text":"one"}'],
    ["add", null, '{"text":"blind","hidden":1}'],
    ["add", null, '{"text":"twin","pair":1}'],
  ]);
  db.close();
});

test("works without members (bare catboat with its own link view)", () => {
  const db = new Database(":memory:");
  db.run(`
    create table item (id integer primary key, name);
    create view link (token, who, agent) as select 't', 'a1', 1;
    create view doc_items (who, doc, kind, key, fields) as
      select 'a1', 'items', 'an-item', id, json_object('name', name) from item;
    create trigger add_item instead of insert on doc_items begin
      insert into item (name) values (new.fields ->> 'name');
    end;
  `);
  const t = trail(db);
  const s = catboat(db);
  t.serve(s);
  s.write("a1", { doc: "items", kind: "an-item", fields: { name: "tea" } });
  expect(entries(db).map((e) => [e.who, e.by, e.by_name, e.via, e.op, e.fields])).toEqual([
    ["a1", null, null, null, "add", '{"name":"tea"}'],
  ]);
  db.close();
});

test("atomic with assemblies approval and rollback; summarizes assembly code blobs", async () => {
  const db = new Database(":memory:");
  const a = assemblies(db, `create view approvers (member) as select 1;`);
  const t = trail(db, a.sql);
  const { s, remake } = app(db, t.sql, { root: "foo" });
  a.serve(s, remake);
  t.serve(s);

  // write an assembly with a large code object
  s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: {
      says: "Add jots",
      code: {
        "jots.migration.sql": `create table if not exists jot (id integer primary key, body);`,
        "a-jot.js": `export const x = 1;`,
      },
    },
  });
  const written = entries(db).at(-1)!;
  expect(JSON.parse(written.fields!)).toEqual({ says: "Add jots", code: ["jots.migration.sql", "a-jot.js"] });

  // mark it tested and approve it: approval is logged inside made()'s transaction
  const id = db.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  db.run(`update catboat_assembly set tested = 'It runs.', fails = 0 where id = ?`, [id]);
  s.write(1, { doc: "assemblies", kind: "an-assembly", key: id, fields: { approve: { draft: 1, version: 0 } } });
  expect(entries(db).at(-1)!.fields).toBe('{"approve":{"draft":1,"version":0}}');

  // an approval whose migration fails rolls back both the approval and the trail entry
  s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: {
      says: "Bad migration",
      code: { "bad.migration.sql": `insert into nonexistent_table values (1);` },
    },
  });
  const badId = db.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  db.run(`update catboat_assembly set tested = 'It runs.', fails = 0 where id = ?`, [badId]);
  const countBefore = entries(db).length;
  expect(() =>
    s.write(1, { doc: "assemblies", kind: "an-assembly", key: badId, fields: { approve: { draft: 1, version: 1 } } }),
  ).toThrow("bad.migration.sql: no such table: nonexistent_table");
  expect(entries(db).length).toBe(countBefore);
  await Bun.sleep(5);
  db.close();
});

test("maxFields truncation, custom redact, limit, custom auditors, and retention sweep", () => {
  expect(() => trail(new Database(":memory:"), "", { limit: 0 })).toThrow("trail limit is a whole number above zero");

  const db = new Database(":memory:");
  db.run(APP_TABLES);
  const t = trail(
    db,
    `${APP_SQL}
     create view auditors (member) as select id from member where not agent;`,
    {
      maxFields: 30,
      limit: 2,
      keep: { rows: 3, days: 30 },
      redact: (w) => {
        const f = w.fields as { text?: string } | undefined;
        if (f?.text === "secret") return { text: "[redacted]" };
        if (f?.text === "drop-fields") return null;
        return undefined;
      },
    },
  );
  const { s } = app(db, t.sql, { root: "foo" });
  t.serve(s);

  // second human member is now an auditor too
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bob" } });
  const bob = db.query<{ id: number }, []>(`select id from member where name = 'Bob'`).get()!.id;
  s.open(bob, "trail");

  s.write(1, { doc: "notes", kind: "a-note", fields: { text: "secret" } });
  s.write(1, { doc: "notes", kind: "a-note", fields: { text: "drop-fields" } });
  s.write(1, {
    doc: "notes",
    kind: "a-note",
    fields: { text: "a very long string that definitely exceeds thirty bytes" },
  });

  const all = entries(db);
  expect(all[1]!.fields).toBe('{"text":"[redacted]"}');
  expect(all[2]!.fields).toBeNull();
  expect(JSON.parse(all[3]!.fields!)).toEqual({
    _truncated: true,
    bytes: expect.any(Number),
    keys: ["text"],
  });

  // limit: 2 bounds doc_trail to the 2 newest rows
  expect(s.read(bob, "trail").length).toBe(2);

  // one is past 30 days: the next start takes it, and of the rest keeps the last 3
  db.run(`update catboat_trail set at = '2020-01-01T00:00:00Z' where id = ?`, [all[3]!.id]);
  s.write(1, { doc: "notes", kind: "a-note", fields: { text: "fresh" } });
  t.serve(app(db, t.sql, { root: "foo" }).s);
  expect(entries(db).map((e) => e.fields)).toEqual([all[1]!.fields, null, '{"text":"fresh"}']);
  db.close();
});

test("a cell written by a patch, as undo writes one, is kept by how many changes it was, never what it holds", async () => {
  const db = database(":memory:");
  const { s } = app(db, "", { root: "foo", compute: true, trail: true, undo: true });
  s.write(1, { doc: "cells", kind: "a-cell", fields: { name: "pin", json: "4321", shared: [] } });
  s.write(1, { doc: "cells", kind: "a-cell", key: "pin", fields: { json: "8765" } });
  s.write(1, { doc: "undo", kind: "the-undo", fields: { step: "undo" } });
  expect(s.read(1, "cells").find((t) => t.key === "pin")!.fields!.json).toBe("4321");
  expect(entries(db).map((e) => [e.op, JSON.parse(e.fields!)])).toEqual([
    ["add", { name: "pin", shared: [] }],
    ["edit", {}],
    ["edit", { ops: expect.any(Number) }],
  ]);
  await s.drain();
  db.close();
});

test("a sweep that finds the store locked says so, and is tried again in an hour: the server goes on", async () => {
  const dir = mkdtempSync(`${tmpdir()}/catboat-trail-`);
  const hourly: (() => void)[] = [];
  const timed = spyOn(globalThis, "setInterval").mockImplementation(((f: () => void) => {
    hourly.push(f);
    return { unref: () => {} };
  }) as never);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  const db = database(`${dir}/trail.sqlite`);
  db.run("pragma busy_timeout = 0");
  try {
    const { s } = app(db, "", { root: "foo", trail: { keep: { rows: 1 } } });
    for (const name of ["Sam", "Ann"]) s.write(1, { doc: "members", kind: "a-member", fields: { name } });
    const rows = () => db.query<{ n: number }, []>("select count(*) n from catboat_trail").get()!.n;
    const other = new Database(`${dir}/trail.sqlite`);
    other.run("begin immediate");
    for (const f of hourly) f();
    await until(() => logged.mock.calls.length, "it is said");
    expect(logged.mock.calls[0]).toEqual([
      "sweeping the trail failed, to be tried again:",
      expect.stringContaining("database is locked"),
    ]);
    expect(rows()).toBe(2);
    other.run("rollback");
    other.close();
    for (const f of hourly) f();
    await until(() => rows() === 1, "it is swept");
  } finally {
    timed.mockRestore();
    logged.mockRestore();
    db.close();
    rmSync(dir, { recursive: true });
  }
});
