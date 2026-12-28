// An app is its migrations: each run once, whatever else the start makes, and a start that fails leaving the store as it was.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { type Catboat, catboat } from "catboat";
import { app, database } from "catboat/app";
import { members } from "catboat/members";
import { migrations } from "catboat/migrations";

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
  await one.s.write(1, { doc: "notes", kind: "a-note", fields: { text: "milk" } });
  expect(made(one.db)).toContain("doc_undo");
  one.db.close();
  // started again without undo or the trail: theirs are gone, the app's are as its migration made them
  const two = start({ notes });
  expect(await two.s.read(1, "notes")).toEqual([{ kind: "a-note", key: 1, fields: { text: "milk" } }]);
  expect(made(two.db)).toEqual(expect.arrayContaining(["add_note", "doc_notes", "member_leaves"]));
  expect(made(two.db)).not.toContain("doc_undo");
  expect(made(two.db)).not.toContain("trail");
  two.db.close();
  // a change is another migration, and what was kept is there
  const three = start({ notes, "a note has a day": due });
  await three.s.write(1, { doc: "notes", kind: "a-note", fields: { text: "bread", due: "2026-12-24" } });
  expect((await three.s.read(1, "notes")).map((n) => n.fields)).toEqual([
    { text: "milk", due: null },
    { text: "bread", due: "2026-12-24" },
  ]);
  three.db.close();
  // one that fails changes nothing, and is tried again at the next start
  expect(() => start({ notes, "a note has a day": due, wrong: "create table extra (id); create nonsense" })).toThrow();
  const four = start({ notes, "a note has a day": due, wrong: "create table extra (id)" });
  expect(await four.s.read(1, "notes")).toHaveLength(2);
  four.db.close();
});

test("an app put back to the version before a migration, and forward again, finds what the migration made", async () => {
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
  const start = async (sql: string | Record<string, string>, look: (s: Catboat, db: Database) => unknown) => {
    const db = database(file);
    await look(app(db, sql, { root: "foo", secret: "" }).s, db);
    db.close();
  };
  const newest = (inks: string[]) => async (s: Catboat) => {
    expect((await s.read(1, "notes")).map((n) => n.fields)).toEqual([{ text: "milk", due: null }]);
    await s.write(1, { doc: "pens", kind: "a-pen", fields: { ink: "blue" } });
    expect((await s.read(1, "pens")).map((n) => (n.fields as { ink: string }).ink)).toEqual(inks);
    await expect(s.write(1, { doc: "members", kind: "a-member", fields: { name: "guest" } })).rejects.toThrow(
      "no guests",
    );
  };
  await start({ first }, (_s, db) => db.run(`insert into note (text) values ('milk')`));
  await start({ first, due }, newest(["blue"]));
  await start({ first }, async (s) => expect(await s.read(1, "notes")).toHaveLength(1));
  await start({ first, due }, newest(["blue", "blue"]));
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

test("what an app's migrations made is left at each start as the last step left it, whatever that step was", async () => {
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
  const start = async (look: (db: Database, s: Catboat) => unknown) => {
    const db = database(file);
    await look(db, app(db, once, { root: "foo", secret: "" }).s);
    db.close();
  };
  const looks = async (db: Database, s: Catboat) => {
    expect(["shouted", "recursive", "unnamed"].map((view) => db.query(`select * from ${view}`).values())).toEqual([
      [["MILK"]],
      [[42]],
      [[1]],
    ]);
    expect(db.query(`select 1 from sqlite_master where name = 'recursion'`).values()).toEqual([[1]]);
    expect((await s.read(1, "members"))[0]!.fields).toMatchObject({ of: "the app" });
  };
  await start(looks);
  // one run after `app()` changes what its views read, and SQLite those: they stay as they are now
  await start((db) => migrations(db)("a note is on paper", "alter table note rename to paper"));
  await start(looks);
  // and one it takes away is gone
  await start((db) => migrations(db)("no more shouting", "drop view shouted"));
  await start((db) => expect(db.query(`select 1 from sqlite_master where name = 'shouted'`).all()).toEqual([]));
  // and one it makes stays
  await start((db) => migrations(db)("whispering", "create view whispered as select lower(text) text from paper"));
  await start((db) => expect(db.query("select * from whispered").values()).toEqual([["milk"]]));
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
  await s.write(1, { doc: "notes", kind: "a-note", fields: { text: "milk" } });
  expect(await s.read(1, "notes")).toHaveLength(1);
  db.close();
});

test("a store whose app's SQL was run at every start takes it as a migration", async () => {
  const { app } = await import("catboat/app");
  const sql = `create table if not exists note (id integer primary key, text);
    create view doc_notes (who, doc, kind, key, fields) as
      select m.id, 'notes', 'a-note', n.id, json_object('text', n.text) from member m, note n;
    create trigger add_note instead of insert on doc_notes begin insert into note (text) values (new.fields ->> 'text'); end;`;
  const db = new Database(":memory:");
  await app(db, sql, { root: "foo", secret: "" }).s.write(1, {
    doc: "notes",
    kind: "a-note",
    fields: { text: "milk" },
  });
  const { s } = app(db, { notes: sql }, { root: "foo", secret: "" });
  expect(await s.read(1, "notes")).toHaveLength(1);
});

test("an app's SQL given by a function is asked for again at each remake, and one that fails leaves what was there", async () => {
  // callback returning valid SQL first, then replaced/removed across remakes, then disallowed on remake() & parts()
  const dbCb = new Database(":memory:");
  dbCb.run(`create table log (v)`);
  let currentSql = `
    create view doc_box (who, doc, kind, key, fields) as select 1, 'box', 'a-box', 1, json_object('v', 'v1');
    create trigger box_tr instead of insert on doc_box begin insert into log values ('v1'); end`;
  const remakeCb = members(dbCb, () => currentSql, { root: "foo" });
  expect(await catboat(dbCb).read(1, "box")).toEqual([{ kind: "a-box", key: 1, fields: { v: "v1" } }]);
  expect(remakeCb.parts(dbCb)).toHaveLength(3);
  // replace view + trigger on same connection
  currentSql = `
    create view doc_box (who, doc, kind, key, fields) as select 1, 'box', 'a-box', 1, json_object('v', 'v2');
    create trigger box_tr instead of insert on doc_box begin insert into log values ('v2'); end`;
  remakeCb(dbCb);
  expect(await catboat(dbCb).read(1, "box")).toEqual([{ kind: "a-box", key: 1, fields: { v: "v2" } }]);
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
