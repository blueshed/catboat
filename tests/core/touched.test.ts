// Which docs a write could have changed (`src/touched.ts`), on lists' store: only the docs whose view reads a table
// the write changed are asked again, and none is left behind. The oracle is asking every open doc again: after each
// of many writes, of every kind and by every hand, each doc someone has open reads as they were last told.
import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { members } from "catboat/members";

import sql from "../../examples/lists/lists.sql" with { type: "text" };
import { hash, name, rev } from "../../src/delta.ts";
import { health } from "../../src/touched.ts";

function start() {
  const db = new Database(":memory:");
  members(db, sql, { root: "foo" });
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1)`);
  db.run(`insert into list (id, name, maker) values (1, 'Food', 1), (2, 'Tools', 2)`);
  db.run(`insert into share (list, member) values (1, 2)`);
  db.run(`insert into item (list, text) values (1, 'milk'), (2, 'saw')`);
  const s = catboat(db);
  for (const [who, doc] of [
    [1, "lists"],
    [1, "list/1"],
    [1, "members"],
    [2, "lists"],
    [2, "list/1"],
    [2, "list/2"],
    [2, "nothing/1"],
  ] as const)
    s.open(who, doc);
  return { db, s };
}

/** What each doc someone has open reads now, beside what they were last told of it. */
function behind(db: Database) {
  const heard = db.query<{ who: number; doc: string; rev: string }, []>(`select who, doc, rev from heard`).all();
  return heard.filter(({ who, doc, rev: was }) => {
    const view = `doc_${doc.split("/")[0]}`;
    const there = db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view);
    const rows = there
      ? db
          .query<{ kind: string; key: number; fields: string }, [number, string]>(
            `select kind, key, json(fields) fields from ${view} where who = ? and doc = ?`,
          )
          .all(who, doc)
      : [];
    return rev(rows.reduce((sum, r) => sum + hash(name(r), r.fields), 0n)) !== was;
  });
}

/** The views asked again while `f` runs. */
function asked(db: Database, f: () => void) {
  const spy = spyOn(db, "query");
  try {
    f();
    return [...new Set(spy.mock.calls.flatMap(([q]) => /^\/\* (doc_\w+) \*\//.exec(q)?.[1] ?? []))].sort();
  } finally {
    spy.mockRestore();
  }
}

test("a write asks again only the docs whose view reads a table it changed", () => {
  const { db, s } = start();
  // an item is a list's: lists and members read no item
  expect(asked(db, () => s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "bread" } }))).toEqual([
    "doc_list",
  ]);
  // a list's name is in lists and in each list
  expect(asked(db, () => s.write(1, { doc: "list/1", kind: "the-list", key: 1, fields: { name: "Food!" } }))).toEqual([
    "doc_list",
    "doc_lists",
  ]);
  // a member's name is in every doc that says who
  db.run(`update member set name = 'Samuel' where id = 2`);
  expect(asked(db, () => s.changed())).toEqual(["doc_list", "doc_lists", "doc_members"]);
  // nothing written, nothing asked
  expect(asked(db, () => s.changed())).toEqual([]);
  expect(behind(db)).toEqual([]);
});

test("when the store's shape changes, every doc is asked again, as it may read otherwise", () => {
  const { db, s } = start();
  db.run(`create table aside (x)`);
  expect(asked(db, () => s.changed())).toEqual(["doc_list", "doc_lists", "doc_members"]);
  // and a table made since is noted as any other
  db.run(`insert into aside values (1)`);
  expect(asked(db, () => s.changed())).toEqual([]);
  // a view that reads a virtual table of the store's is read by that table's own code: asked after any write
  db.run(`create virtual table words using fts5 (text)`);
  db.run(
    `create view doc_words (who, doc, kind, key, fields) as select m.id, 'words', 'a-word', w.rowid, json_object('text', w.text) from member m, words w`,
  );
  s.open(1, "words");
  s.changed();
  db.run(`insert into item (list, text) values (2, 'nails')`);
  expect(asked(db, () => s.changed())).toEqual(["doc_list", "doc_words"]);
  db.run(`insert into words values ('hello')`);
  expect(asked(db, () => s.changed())).toContain("doc_words");
  expect(behind(db)).toEqual([]);
});

test("after many writes, of every kind and by every hand, no doc anyone has open is behind", () => {
  const { db, s } = start();
  // a random walk, the same each run
  let seed = 7;
  const random = (n: number) => ((seed = (seed * 48271) % 2147483647) % n) + 0;
  const writes = [
    () => s.write(1 + random(2), { doc: `list/${1 + random(2)}`, kind: "an-item", fields: { text: `x${random(9)}` } }),
    () => s.write(1 + random(2), { doc: "list/1", kind: "an-item", key: 1 + random(6), fields: { done: random(2) } }),
    () => s.write(1, { doc: "list/1", kind: "the-list", key: 1, fields: { name: `Food ${random(9)}` } }),
    () => s.write(2, { doc: "lists", kind: "a-list", fields: { name: `More ${random(9)}` } }),
    () => s.write(1 + random(2), { doc: `list/${1 + random(2)}`, kind: "an-item", key: 1 + random(9), fields: null }),
    () => (db.run(`update member set name = ? where id = 2`, [`Sam ${random(9)}`]), s.changed()),
    () => (db.run(`delete from share where list = 1`), s.changed()),
    () => (db.run(`insert or ignore into share (list, member) values (1, 2)`), s.changed()),
    () => (db.run(`insert into item (list, text) values (?, 'by hand')`, [1 + random(2)]), s.changed()),
  ];
  for (let n = 0; n < 300; n++) {
    try {
      writes[random(writes.length)]!();
    } catch {
      // refused, or nothing changed: as a page's write may be
    }
    expect(behind(db)).toEqual([]);
  }
});

test("a write by another connection to the store asks every open doc again, as no trigger here notes it", () => {
  const file = `${tmpdir()}/catboat-touched-${process.pid}.sqlite`;
  try {
    const db = new Database(file);
    db.run(`pragma journal_mode = wal`);
    members(db, sql, { root: "foo" });
    db.run(`insert into list (id, name, maker) values (1, 'Food', 1)`);
    const s = catboat(db);
    s.open(1, "lists");
    s.open(1, "members");
    // another hand on the same file: a script beside the server, or sqlite3 on the volume
    const other = new Database(file);
    other.run(`update list set name = 'Food by hand' where id = 1`);
    other.close();
    expect(asked(db, () => s.changed())).toEqual(["doc_lists", "doc_members"]);
    expect(behind(db)).toEqual([]);
    // and then only what this connection writes
    expect(asked(db, () => s.changed())).toEqual([]);
    // once a write is told, another hand's write is still seen, and a write here still taken (todo 155)
    s.write(1, { doc: "list/1", kind: "the-list", key: 1, fields: { name: "Food" } });
    const again = new Database(file);
    again.run(`update list set name = 'Food again' where id = 1`);
    again.close();
    expect(asked(db, () => s.changed())).toEqual(["doc_lists", "doc_members"]);
    expect(behind(db)).toEqual([]);
    expect(s.write(1, { doc: "list/1", kind: "the-list", key: 1, fields: { name: "Food" } }).length).toBe(1);
    expect(db.query(`select name from list where id = 1`).get()).toEqual({ name: "Food" });
    db.close();
  } finally {
    for (const end of ["", "-wal", "-shm"]) rmSync(`${file}${end}`, { force: true });
  }
});

test("a view made again while its doc is open: each thing is told by what it says now, one new where it stands", () => {
  const db = new Database(":memory:");
  const rule = `create trigger note_text instead of update on doc_notes begin
    update note set text = new.fields ->> 'text' where id = new.key; end`;
  members(
    db,
    `create table note (id integer primary key, text);
     create view doc_notes (who, doc, kind, key, fields) as
       select m.id, 'notes', 'a-note', n.id, json_object('text', n.text) from member m, note n; ${rule}`,
    { root: "foo" },
  );
  db.run(`insert into note (text) values ('one'), ('two')`);
  const s = catboat(db);
  s.open(1, "notes");
  // made again in two parts: a heading, then the notes
  db.run(`drop view doc_notes`);
  db.run(`create view doc_notes (who, doc, kind, key, fields) as
    select m.id, 'notes', 'a-heading', 0, json_object('text', 'Notes') from member m
    union all
    select m.id, 'notes', 'a-note', n.id, json_object('text', n.text) from member m, note n`);
  db.run(rule);
  const told = s.write(1, { doc: "notes", kind: "a-note", key: 1, fields: { text: "one!" } });
  expect(told.map(({ kind, key, fields, after }) => ({ kind, key, fields, after }))).toEqual([
    { kind: "a-heading", key: 0, fields: { text: "Notes" }, after: null },
    { kind: "a-note", key: 1, fields: { text: "one!" }, after: undefined },
  ]);
  expect(behind(db)).toEqual([]);
});

test("a write finds its thing by its key's index: the number its words say plainly, or the words (todo 159)", () => {
  const db = new Database(":memory:");
  const rule = `create trigger tag_text instead of update on doc_tags begin
    update tag set text = new.fields ->> 'text' where id = old.key; end`;
  members(
    db,
    `create table tag (id primary key, text);
     create view doc_tags (who, doc, kind, key, fields) as
       select m.id, 'tags', 'a-tag', t.id, json_object('text', t.text) from member m, tag t; ${rule}`,
    { root: "foo" },
  );
  db.run(`insert into tag values (7, 'seven'), ('007', 'agent'), (2.5, 'half')`);
  const s = catboat(db);
  const write = (key: string | number, text: string) =>
    s.write(1, { doc: "tags", kind: "a-tag", key, fields: { text } });
  write("7", "SEVEN");
  write("007", "AGENT");
  write(2.5, "HALF");
  expect(db.query(`select id, text from tag order by text`).all()).toEqual([
    { id: "007", text: "AGENT" },
    { id: 2.5, text: "HALF" },
    { id: 7, text: "SEVEN" },
  ]);
  // the plan searches the key, where words cast to text could only be looked through
  const plan = db
    .query<{ detail: string }, []>(`explain query plan select 1 from tag where id in (7, '7')`)
    .all()
    .map((p) => p.detail);
  expect(plan.join()).toMatch(/^SEARCH tag USING .*INDEX/);
});

test("the health of a store's doc views, as the trial says it: parts, places, the clock, scans, and what a write asks", () => {
  const db = new Database(":memory:");
  expect(health(db)).toBe("Its doc views, as asked for one doc: none.");
  db.run(`create table thing (id integer primary key, who, doc, at);
    create index thing_who on thing (who, doc);
    create table loose (who, doc);
    create virtual table words using fts5 (who, doc);
    create view doc_a (who, doc, kind, key, fields, sort) as
      select who, doc, 'a', id, '{}', id from thing union all select who, doc, 'b', 1, '{}', 1 from loose;
    create view doc_b (who, doc, kind, key, fields) as
      select who, doc, 'a', id, json_object('late', at < unixepoch()) from thing union select who, doc, 'b', 1, '{}' from loose;
    create view doc_c (who, doc, kind, key, fields) as with t as (select * from thing) select who, doc, 'a', id, '{}' from t;
    create view doc_d (who, doc, kind, key, fields) as
      select who, doc, 'a', id, '{}' from thing intersect select who, doc, 'a', 1, '{}' from loose;
    create view doc_e (who, doc, kind, key, fields) as
      select who, doc, 'a', id, '{}' from thing union all select who, doc, 'a', 1, '{}' from loose order by 4;
    create view doc_f (who, doc, kind, key, fields) as select who, doc, 'w', rowid, '{}' from words;
    create view doc_g (who, doc, kind, key, fields) as select who, doc, 'w', rowid, '{}' from words;
    create table keyed (k primary key, who, doc) without rowid;
    create view doc_h (who, doc, kind, key, fields) as select who, doc, 'k', k, '{}' from keyed;
    create table empty (who, doc);
    create view doc_i (who, doc, kind, key, fields) as select who, doc, 'e', rowid, '{}' from empty;
    create view doc_j (who, doc, kind, key, fields) as select who, doc, 'a', id, json_object('on', date(at)) from thing;
    create view doc_k (who, doc, kind, key, fields) as
      select who, doc, 'a', id, json_object('late', at < strftime('%s', 'now')) from thing;
    create table firm (who, doc);
    create trigger firm_kept before update on firm begin select raise(abort, 'kept as it is'); end;
    create view doc_l (who, doc, kind, key, fields) as select who, doc, 'f', rowid, '{}' from firm;
    insert into thing (who, doc, at) values (1, 'a', 0); insert into keyed values (1, 1, 'h');
    insert into firm values (1, 'l');
    analyze; insert into sqlite_stat1 values ('loose', null, '1')`);
  expect(health(db).split(/(?<=[.:]) (?=doc_|A write|2 parts read)/)).toEqual([
    "Its doc views, as asked for one doc:",
    "doc_a: 2 parts, part 2 scans loose.",
    "doc_b: one part (it says `union`, not `union all`), no sort, may read the clock, scans loose.",
    "doc_c: one part (it starts with a `with`), no sort.",
    "doc_d: one part (it says `intersect`), no sort, scans loose.",
    "doc_e: one part (its last part says `order`), no sort, scans loose.",
    "doc_f: one part, no sort.",
    "doc_g: one part, no sort.",
    "doc_h: one part, no sort, scans keyed.",
    "doc_i: one part, no sort, scans empty.",
    // a date of a column alone reads no clock; one asked of 'now' does (review 025)
    "doc_j: one part, no sort.",
    "doc_k: one part, no sort, may read the clock.",
    "doc_l: one part, no sort, scans firm.",
    // the cost of a write is timed: how long, as it runs here
    expect.stringMatching(
      new RegExp(
        "^A write to each table, on this copy: the write itself, and the parts it asks again, asked for one doc " +
          "each: empty holds no row, 1 part \\(no doc says them\\); firm can't be written so, 1 part \\d+\\.\\d\\d ms; keyed \\d+\\.\\d\\d ms, 1 part \\d+\\.\\d\\d ms; loose holds no row, 4 parts \\d+\\.\\d\\d ms; " +
          "thing \\d+\\.\\d\\d ms, 7 parts \\d+\\.\\d\\d ms\\.$",
      ),
    ),
    "2 parts read what no trigger notes, and are asked again at every write.",
  ]);
  db.run(`drop view doc_g`);
  expect(health(db)).toEndWith("A part reads what no trigger notes, and is asked again at every write.");
});

test("a who said as a number or as its words is one who: opened, read, listed and written alike (todo 165)", () => {
  const { db, s } = start();
  const id = (db.query(`select id from item where text = 'milk'`).get() as { id: number }).id;
  // Sam, 2 in the view, said as words: one doc open, told as Root's write is
  expect(s.open("2", "list/1")).toEqual(s.read(2, "list/1"));
  expect(db.query(`select n from heard where who = 2 and doc = 'list/1'`).get()).toEqual({ n: 2 });
  expect(s.list("2")).toEqual(s.list(2));
  expect(s.holds("2", "list/1", "milk")).toBe(true);
  expect(
    s.write("1", { doc: "list/1", kind: "an-item", key: String(id), fields: { text: "oat milk" } }),
  ).toContainEqual(
    expect.objectContaining({ who: 2, doc: "list/1", fields: expect.objectContaining({ text: "oat milk" }) }),
  );
  // closed as a number, it is closed once; as words, again, and no longer open
  s.close(2, ["list/1"]);
  s.close("2", ["list/1"]);
  expect(db.query(`select 1 from heard where who = 2 and doc = 'list/1'`).get()).toBeNull();
  // an agent's who is words, and stays so
  db.run(`insert into member_link (token, who, label) values (seal('a-token'), 1, 'claude')`);
  const agent = s.who("a-token", true)!;
  expect([typeof agent, s.read(agent, "list/1")]).toEqual(["string", s.read(1, "list/1")]);
});
