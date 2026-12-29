// Which docs a write could have changed (`src/store/sqlite/write/touched.ts`), on a store of lists: only the docs whose view reads a table
// the write changed are asked again, and none is left behind. The oracle is asking every open doc again: after each
// of many writes, of every kind and by every hand, each doc someone has open reads as they were last told.
import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Catboat } from "../../../../src/runtime/loop.ts";
import { name } from "../../../../src/runtime/read/json.ts";
import { hashThing, revOf } from "../../../../src/runtime/read/parts.ts";
import type { Told } from "../../../../src/runtime/tell/compare.ts";
import { health } from "../../../../src/store/sqlite/read/view-health.ts";
import { trackChanges } from "../../../../src/store/sqlite/write/touched.ts";
import { type LocalDocStore, viewOf } from "../../../../src/store/store.ts";
import { Unchanged } from "../../../../src/store/write.ts";
import { alone } from "../../runtime/alone.ts";
import { LISTS } from "../lists.ts";

async function start() {
  const db = new Database(":memory:");
  const s = alone(db, LISTS, { people: 2 });
  db.run(`insert into list (id, name, maker) values (1, 'Food', 1), (2, 'Tools', 2)`);
  db.run(`insert into share (list, member) values (1, 2)`);
  db.run(`insert into item (list, text) values (1, 'milk'), (2, 'saw')`);
  for (const [who, doc] of [
    [1, "lists"],
    [1, "list/1"],
    [1, "members"],
    [2, "lists"],
    [2, "list/1"],
    [2, "list/2"],
    [2, "nothing/1"],
  ] as const)
    await s.open(who, doc);
  return { db, s };
}

/** What each doc someone has open reads now, beside what they were last told of it. */
function behind(db: Database, s: Catboat) {
  const { parts } = trackChanges(db, false);
  return s.heard().filter(({ who, doc, rev: was }) => {
    const sums = parts(viewOf(doc)).map(({ sql }) =>
      db
        .query<{ kind: string; key: number; fields: string }, [number, string]>(
          `select kind, key, json(fields) fields from (${sql}) where who = ? and doc = ?`,
        )
        .all(who as number, doc)
        .reduce((sum, r) => sum + hashThing(name(r), r.fields), 0n),
    );
    return revOf(sums) !== was;
  });
}

/** The views asked again while `f` runs. */
async function asked(db: Database, f: () => unknown) {
  const spy = spyOn(db, "query");
  try {
    await f();
    return [...new Set(spy.mock.calls.flatMap(([q]) => /^\/\* (doc_\w+) \*\//.exec(q)?.[1] ?? []))].sort();
  } finally {
    spy.mockRestore();
  }
}

test("a write asks again only the docs whose view reads a table it changed", async () => {
  const { db, s } = await start();
  // an item is a list's: lists and members read no item
  expect(await asked(db, () => s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "bread" } }))).toEqual([
    "doc_list",
  ]);
  // a list's name is in lists and in each list
  expect(
    await asked(db, () => s.write(1, { doc: "list/1", kind: "the-list", key: 1, fields: { name: "Food!" } })),
  ).toEqual(["doc_list", "doc_lists"]);
  // a member's name is in every doc that says who
  db.run(`update member set name = 'Samuel' where id = 2`);
  expect(await asked(db, () => s.changed())).toEqual(["doc_list", "doc_lists", "doc_members"]);
  // nothing written, nothing asked
  expect(await asked(db, () => s.changed())).toEqual([]);
  expect(behind(db, s)).toEqual([]);
});

test("a part reads each table its SQL names, however it is named and through each view, and says if it reads the clock", () => {
  const db = new Database(":memory:");
  db.run(`create table item (id integer primary key, text, at);
    create table "a list" (id);
    create table other (item);
    create virtual table words using fts5 (text);
    create view inner_ as select id from ITEM;
    create view outer_ as select i.id from inner_ i, "a list"`);
  const read = (select: string) => {
    db.run(`drop view if exists doc_x`);
    db.run(`create view doc_x (who, doc, kind, key, fields) as select 1, 'x', 'a-thing', 1, '{}' ${select}`);
    return trackChanges(db, false)
      .parts("doc_x")
      .flatMap(({ reads, clock }) => [reads && [...reads].sort(), clock]);
  };
  expect(read(`from item`)).toEqual([["item"], false]);
  expect(read(`from Main."ITEM"`)).toEqual([["item"], false]);
  expect(read(`from 'item'`)).toEqual([["item"], false]);
  expect(read(`from [a list], \`other\``)).toEqual([["a list", "other"], false]);
  // through a view of a view; a comment names nothing
  expect(read(`from outer_ -- other`)).toEqual([["a list", "item"], false]);
  // where a table may stand, and nowhere else: a column or a string of a table's name is no table
  expect(read(`from other o join (item) i on o.item = i.id, "a list"`)).toEqual([["a list", "item", "other"], false]);
  expect(read(`from item where 1 in main.other`)).toEqual([["item", "other"], false]);
  expect(read(`where 1 in (select item from other where item = 'a list')`)).toEqual([["other"], false]);
  db.run(`create table "in" (id)`);
  expect(read(`from item where 1 in other`)).toEqual([["item", "other"], false]);
  expect(read(`from "in"`)).toEqual([["in"], false]);
  // a virtual table of the store's is noted by no trigger; one that SQLite makes of what it is given is no table
  expect(read(`from words`)).toEqual([null, false]);
  expect(read(`from json_each('[1]')`)).toEqual([[], false]);
  // the store's list of what it holds: a change to it is a change of its shape, which asks every part
  expect(read(`from sqlite_master`)).toEqual([[], false]);
  expect(read(`where current_date > 0`)).toEqual([[], true]);
  expect(read(`from item where 'current_date' > "current_date"`)).toEqual([["item"], false]);
});

test("a part is said to read the clock where SQLite says it does", () => {
  const db = new Database(":memory:");
  db.run(`create table item (at, fmt); insert into item values ('2020-01-01', '%Y')`);
  // SQLite refuses an index of what reads the clock
  const reads = (time: string) => {
    try {
      db.run(`create index by_time on item (${time}); drop index by_time`);
      return false;
    } catch (e) {
      expect((e as Error).message).toContain("non-deterministic");
      return true;
    }
  };
  const said = (time: string) => {
    db.run(`drop view if exists doc_x; create view doc_x (who, doc, kind, key, fields) as
      select 1, 'x', 'a-thing', 1, json_object('time', ${time}) from item`);
    return trackChanges(db, false).parts("doc_x")[0]!.clock;
  };
  const times = {
    at: false,
    "'2020-01-01'": false,
    "'NOW'": true,
    "'subsec'": true,
    "('subsecond')": true,
    "coalesce(null, 'now')": true,
    "max(at, '2020')": false,
  };
  for (const date of ["date", "TIME", `"datetime"`, "[julianday]", "`Unixepoch`"]) {
    expect([reads(`${date}()`), said(`${date}() > 0`)]).toEqual([true, true]);
    for (const [time, clock] of Object.entries(times))
      for (const one of [`${date}(${time})`, `${date}(${time}, '+1 day', 'subsec')`, `timediff(at, ${time})`])
        expect([one, reads(one), said(`${one} || at`)]).toEqual([one, clock, clock]);
  }
  for (const format of ["'%Y'", "'(,' || fmt", "coalesce(null, fmt)"]) {
    expect([reads(`"strftime"(${format})`), said(`"strftime"(${format}) > date(at)`)]).toEqual([true, true]);
    for (const [time, clock] of Object.entries(times)) {
      const one = `strftime(${format}, ${time})`;
      expect([one, reads(one), said(`${one} || at`)]).toEqual([one, clock, clock]);
    }
  }
  for (const called of [`"current_timestamp"()`, "[current_date]()", "`current_time`()"])
    expect([reads(called), said(called)]).toEqual([true, true]);
});

test("two tables whose names SQLite tells apart are told apart: by case, but from A to Z, and by any space but its own", () => {
  const db = new Database(":memory:");
  const reads = (named: string) => {
    db.run(`drop view if exists doc_x;
      create view doc_x (who, doc, kind, key, fields) as select 1, 'x', 'an-elk', id, '{}' from ${named}`);
    return [...trackChanges(db, false).parts("doc_x")[0]!.reads!];
  };
  db.run(`create table "Älg" (id); create table "älg" (id)`);
  expect([reads(`"ÄLG"`), reads("älG")]).toEqual([["Älg"], ["älg"]]);
  // each space there is: SQLite's own part one word from another, and any other is a letter
  const spaces = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter((c) => /\s/.test(c));
  for (const space of spaces) {
    const own = !/[ \t\n\v\f\r\ufeff]/.test(space);
    if (own) db.run(`create table "${space}älg" (id)`);
    expect(reads(`${space}älg`)).toEqual([own ? `${space}älg` : "älg"]);
  }
  expect(spaces.length).toBe(25);
});

test("when the store's shape changes, every doc is asked again, as it may read otherwise", async () => {
  const { db, s } = await start();
  db.run(`create table aside (x)`);
  expect(await asked(db, () => s.changed())).toEqual(["doc_list", "doc_lists", "doc_members"]);
  // and a table made since is noted as any other
  db.run(`insert into aside values (1)`);
  expect(await asked(db, () => s.changed())).toEqual([]);
  // a view that reads a virtual table of the store's is read by that table's own code: asked after any write
  db.run(`create virtual table words using fts5 (text)`);
  db.run(
    `create view doc_words (who, doc, kind, key, fields) as select m.id, 'words', 'a-word', w.rowid, json_object('text', w.text) from member m, words w`,
  );
  await s.open(1, "words");
  await s.changed();
  db.run(`insert into item (list, text) values (2, 'nails')`);
  expect(await asked(db, () => s.changed())).toEqual(["doc_list", "doc_words"]);
  db.run(`insert into words values ('hello')`);
  expect(await asked(db, () => s.changed())).toContain("doc_words");
  expect(behind(db, s)).toEqual([]);
});

test("after many writes, of every kind and by every hand, no doc anyone has open is behind", async () => {
  const { db, s } = await start();
  // a random walk, the same each run
  let seed = 7;
  const random = (n: number) => ((seed = (seed * 48271) % 2147483647) % n) + 0;
  const writes = [
    () => s.write(1 + random(2), { doc: `list/${1 + random(2)}`, kind: "an-item", fields: { text: `x${random(9)}` } }),
    () => s.write(1 + random(2), { doc: "list/1", kind: "an-item", key: 1 + random(6), fields: { done: random(2) } }),
    () => s.write(1, { doc: "list/1", kind: "the-list", key: 1, fields: { name: `Food ${random(9)}` } }),
    () => s.write(2, { doc: "lists", kind: "a-list", fields: { name: `More ${random(9)}` } }),
    () => s.write(1 + random(2), { doc: `list/${1 + random(2)}`, kind: "an-item", key: 1 + random(9), fields: null }),
    async () => (db.run(`update member set name = ? where id = 2`, [`Sam ${random(9)}`]), await s.changed()),
    async () => (db.run(`delete from share where list = 1`), await s.changed()),
    async () => (db.run(`insert or ignore into share (list, member) values (1, 2)`), await s.changed()),
    async () => (db.run(`insert into item (list, text) values (?, 'by hand')`, [1 + random(2)]), await s.changed()),
  ];
  for (let n = 0; n < 300; n++) {
    try {
      await writes[random(writes.length)]!();
    } catch (error) {
      expect(error instanceof Unchanged).toBe(true);
    }
    expect(behind(db, s)).toEqual([]);
  }
});

test("a write by another connection to the store asks every open doc again, as no trigger here notes it", async () => {
  const file = `${tmpdir()}/catboat-touched-${process.pid}.sqlite`;
  try {
    const db = new Database(file);
    db.run(`pragma journal_mode = wal`);
    const s = alone(db, LISTS);
    db.run(`insert into list (id, name, maker) values (1, 'Food', 1)`);
    await s.open(1, "lists");
    await s.open(1, "members");
    // another hand on the same file: a script beside the server, or sqlite3 on the volume
    const other = new Database(file);
    other.run(`update list set name = 'Food by hand' where id = 1`);
    other.close();
    expect(await asked(db, () => s.changed())).toEqual(["doc_lists", "doc_members"]);
    expect(behind(db, s)).toEqual([]);
    // and then only what this connection writes
    expect(await asked(db, () => s.changed())).toEqual([]);
    // once a write is told, another hand's write is still seen, and a write here still taken
    await s.write(1, { doc: "list/1", kind: "the-list", key: 1, fields: { name: "Food" } });
    const again = new Database(file);
    again.run(`update list set name = 'Food again' where id = 1`);
    again.close();
    expect(await asked(db, () => s.changed())).toEqual(["doc_lists", "doc_members"]);
    expect(behind(db, s)).toEqual([]);
    expect((await s.write(1, { doc: "list/1", kind: "the-list", key: 1, fields: { name: "Food" } })).length).toBe(1);
    expect(db.query(`select name from list where id = 1`).get()).toEqual({ name: "Food" });
    db.close();
  } finally {
    for (const end of ["", "-wal", "-shm"]) rmSync(`${file}${end}`, { force: true });
  }
});

test("a view made again while its doc is open: each thing is told by what it says now, one new where it stands", async () => {
  const db = new Database(":memory:");
  const told: Told[] = [];
  db.run(`create table note (id integer primary key, text)`);
  const rule = `create trigger note_text instead of update on doc_notes begin
    update note set text = new.fields ->> 'text' where id = new.key; end`;
  const s = alone(
    db,
    `create view doc_notes (who, doc, kind, key, fields) as
       select m.id, 'notes', 'a-note', n.id, json_object('text', n.text) from member m, note n; ${rule}`,
    { relay: (change) => void told.push(change) },
  );
  db.run(`insert into note (text) values ('one'), ('two')`);
  await s.open(1, "notes");
  // made again in two parts: a heading, then the notes
  db.run(`drop view doc_notes`);
  db.run(`create view doc_notes (who, doc, kind, key, fields) as
    select m.id, 'notes', 'a-heading', 0, json_object('text', 'Notes') from member m
    union all
    select m.id, 'notes', 'a-note', n.id, json_object('text', n.text) from member m, note n`);
  db.run(rule);
  const answer = await s.write(1, { doc: "notes", kind: "a-note", key: 1, fields: { text: "one!" } });
  expect(answer.map(({ kind, key }) => [kind, key])).toEqual([["a-note", 1]]); // what the write itself changed
  expect(told.map(({ kind, key, fields, after }) => ({ kind, key, fields, after }))).toEqual([
    { kind: "a-heading", key: 0, fields: { text: "Notes" }, after: null },
    { kind: "a-note", key: 1, fields: { text: "one!" }, after: undefined },
  ]);
  expect(behind(db, s)).toEqual([]);
});

test("a write finds its thing by its key's index: the number its words say plainly, or the words", async () => {
  const db = new Database(":memory:");
  db.run(`create table tag (id primary key, text)`);
  const rule = `create trigger tag_text instead of update on doc_tags begin
    update tag set text = new.fields ->> 'text' where id = old.key; end`;
  const s = alone(
    db,
    `create view doc_tags (who, doc, kind, key, fields) as
       select m.id, 'tags', 'a-tag', t.id, json_object('text', t.text) from member m, tag t; ${rule}`,
  );
  db.run(`insert into tag values (7, 'seven'), ('007', 'agent'), (2.5, 'half')`);
  const write = (key: string | number, text: string) =>
    s.write(1, { doc: "tags", kind: "a-tag", key, fields: { text } });
  await write("7", "SEVEN");
  await write("007", "AGENT");
  await write(2.5, "HALF");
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
    "doc_a: 2 parts, part 2 reads every row of loose.",
    "doc_b: one part (it says `union`, not `union all`), no sort, may read the clock, reads every row of loose.",
    "doc_c: one part (it starts with a `with`), no sort.",
    "doc_d: one part (it says `intersect`), no sort, reads every row of loose.",
    "doc_e: one part (its last part says `order`), no sort, reads every row of loose.",
    "doc_f: one part, no sort.",
    "doc_g: one part, no sort.",
    "doc_h: one part, no sort, reads every row of keyed.",
    "doc_i: one part, no sort, reads every row of empty.",
    // a date of a column alone reads no clock; one asked of 'now' does
    "doc_j: one part, no sort.",
    "doc_k: one part, no sort, may read the clock.",
    "doc_l: one part, no sort, reads every row of firm.",
    // the cost of a write is timed: how long, as it runs here
    expect.stringMatching(
      new RegExp(
        "^A write to each table, on this copy: the write itself, and the parts it asks again, asked for one doc " +
          "each: empty holds no row, 1 part \\(nothing in them yet\\); firm can't be written so, 1 part \\d+\\.\\d\\d ms; keyed \\d+\\.\\d\\d ms, 1 part \\d+\\.\\d\\d ms; loose holds no row, 4 parts \\d+\\.\\d\\d ms; " +
          "thing \\d+\\.\\d\\d ms, 7 parts \\d+\\.\\d\\d ms\\.$",
      ),
    ),
    "2 parts read what no trigger notes, and are asked again at every write.",
  ]);
  db.run(`drop view doc_g`);
  expect(health(db)).toEndWith("A part reads what no trigger notes, and is asked again at every write.");
});

test("a who said as a number or as its words is one who: opened, read, listed and written alike", async () => {
  const { db, s } = await start();
  const id = (db.query(`select id from item where text = 'milk'`).get() as { id: number }).id;
  // Sam, 2 in the view, said as words: one doc open, told as Root's write is
  expect(await s.open("2", "list/1")).toEqual(await s.read(2, "list/1"));
  expect(s.heard().find((h) => h.who === 2 && h.doc === "list/1")?.n).toBe(2);
  expect(await s.list("2")).toEqual(await s.list(2));
  expect(await s.holds("2", "list/1", "milk")).toBe(true);
  expect(
    await s.write("1", { doc: "list/1", kind: "an-item", key: String(id), fields: { text: "oat milk" } }),
  ).toContainEqual(
    expect.objectContaining({ who: 2, doc: "list/1", fields: expect.objectContaining({ text: "oat milk" }) }),
  );
  // closed as a number, it is closed once; as words, again, and no longer open
  s.close(2, ["list/1"]);
  s.close("2", ["list/1"]);
  expect(s.heard().find((h) => h.who === 2 && h.doc === "list/1")).toBeUndefined();
  // an agent's who is words, and stays so
  expect(await s.read("agent/1", "list/1")).toEqual(await s.read(1, "list/1"));
});

test("staged no-op writes throw Unchanged without firing recorders; staged real writes and deleting the last row succeed", async () => {
  const db = new Database(":memory:");
  db.run(`create table piece (id integer primary key, x integer not null);
    create table stride (piece integer not null, x integer);`);
  const s = alone(
    db,
    `create view doc_board (who, doc, kind, key, fields) as
       select 1, 'board', 'a-piece', p.id, json_object('x', p.x) from piece p;
     create view doc_members (who, doc, kind, key, fields) as
       select 1, 'members', 'a-member', m.id, json_object('name', m.name) from member m;
     create trigger ask_move instead of update on doc_board
     when old.kind = 'a-piece' begin
       insert into stride (piece, x) values (old.key, new.fields ->> 'x');
     end;
     create trigger do_move after insert on stride begin
       select raise(abort, 'off the board') where new.x < 0;
       update piece set x = new.x where id = new.piece and x is not new.x;
       delete from stride;
     end;
     create trigger drop_piece instead of delete on doc_board
     when old.kind = 'a-piece' begin
       delete from piece where id = old.key;
     end;`,
  );
  db.run(`insert into piece (id, x) values (1, 0)`);
  await s.open(1, "board");
  await s.open(1, "members");

  // staged no-op without recorders: throws Unchanged
  await expect(s.write(1, { doc: "board", kind: "a-piece", key: 1, fields: { x: 0 } })).rejects.toThrow(Unchanged);

  const recorded: unknown[] = [];
  s.recorded((_me, w) => () => recorded.push(w));

  // staged no-op with recorder: throws Unchanged and does not fire recorder
  await expect(s.write(1, { doc: "board", kind: "a-piece", key: 1, fields: { x: 0 } })).rejects.toThrow(Unchanged);
  expect(recorded).toEqual([]);
  expect(db.query(`select 1 from stride`).get()).toBeNull();

  // staged real write (x 0 -> 3): succeeds, tells open doc, and fires recorder
  const moved = await s.write(1, { doc: "board", kind: "a-piece", key: 1, fields: { x: 3 } });
  expect(moved).toContainEqual(expect.objectContaining({ doc: "board", kind: "a-piece", key: 1, fields: { x: 3 } }));
  expect(recorded).toHaveLength(1);

  // staged no-op again (x already 3): throws Unchanged and recorder stays at 1
  await expect(s.write(1, { doc: "board", kind: "a-piece", key: 1, fields: { x: 3 } })).rejects.toThrow(Unchanged);
  expect(recorded).toHaveLength(1);

  // direct db.run touch before a staged no-op and before a rollback is not lost, and doesn't mask Unchanged
  db.run(`update member set name = 'Rooted' where id = 1`);
  await expect(s.write(1, { doc: "board", kind: "a-piece", key: 1, fields: { x: 3 } })).rejects.toThrow(Unchanged);
  await expect(s.write(1, { doc: "board", kind: "a-piece", key: 1, fields: { x: -1 } })).rejects.toThrow(
    "off the board",
  );
  expect(await asked(db, () => s.changed())).toEqual(["doc_members"]);
  expect(behind(db, s)).toEqual([]);

  // deleting the last row of a real table leaves it empty, yet is a real change and fires recorder
  const gone = await s.write(1, { doc: "board", kind: "a-piece", key: 1, fields: null });
  expect(gone).toContainEqual(expect.objectContaining({ doc: "board", kind: "a-piece", key: 1, fields: null }));
  expect(db.query(`select 1 from piece`).get()).toBeNull();
  expect(recorded).toHaveLength(2);
  expect(behind(db, s)).toEqual([]);

  // schema change before a write: drain refreshes triggers for a newly created staging table and marks reshaped
  db.run(`create table scratch (v);
    create table item2 (id integer primary key, v);
    create view doc_scratch (who, doc, kind, key, fields) as
      select m.id, 'scratch', 'an-item', i.id, json_object('v', i.v) from member m, item2 i;
    create trigger ask_s instead of update on doc_scratch begin
      insert into scratch (v) values (new.fields ->> 'v');
    end;
    create trigger do_s after insert on scratch begin
      update item2 set v = new.v where id = 1 and v is not new.v;
      delete from scratch;
    end;
    insert into item2 (id, v) values (1, 'a')`);
  await expect(s.write(1, { doc: "scratch", kind: "an-item", key: 1, fields: { v: "a" } })).rejects.toThrow(Unchanged);
  expect(await asked(db, () => s.changed())).toEqual(["doc_board", "doc_members"]);

  // writing to an FTS5 virtual table (no temp trigger fires, changes() > 0) counts as real, both directly and staged
  db.run(`create virtual table fts using fts5 (text);
    create table ask_fts (text);
    create view doc_fts (who, doc, kind, key, fields) as
      select m.id, 'fts', 'a-word', f.rowid, json_object('text', f.text) from member m, fts f;
    create trigger add_fts instead of insert on doc_fts
    when new.fields ->> 'staged' is null begin
      insert into fts (text) values (new.fields ->> 'text');
    end;
    create trigger add_fts_staged instead of insert on doc_fts
    when new.fields ->> 'staged' is not null begin
      insert into ask_fts (text) values (new.fields ->> 'text');
    end;
    create trigger do_fts_staged after insert on ask_fts begin
      insert into fts (text) values (new.text);
      delete from ask_fts;
    end`);
  await s.open(1, "fts");
  await s.open(1, "scratch");
  await s.open(1, "members");
  // writing to FTS5 re-asks only blind parts (`reads == null`), not unrelated `doc_scratch` or `doc_members`
  const askedFts = await asked(db, async () => {
    const added = await s.write(1, { doc: "fts", kind: "a-word", fields: { text: "hello" } });
    expect(added).toContainEqual(expect.objectContaining({ doc: "fts", kind: "a-word", fields: { text: "hello" } }));
  });
  expect(askedFts).toEqual(["doc_fts"]);
  const askedStaged = await asked(db, async () => {
    const staged = await s.write(1, { doc: "fts", kind: "a-word", fields: { text: "world", staged: 1 } });
    expect(staged).toContainEqual(expect.objectContaining({ doc: "fts", kind: "a-word", fields: { text: "world" } }));
  });
  expect(askedStaged).toEqual(["doc_fts"]);
  // a mixed write to both a regular table (`item2`) and FTS5 re-asks `doc_fts` and `doc_scratch`, not `doc_members`
  db.run(`create trigger add_fts_mixed instead of insert on doc_fts
    when new.fields ->> 'mixed' is not null begin
      update item2 set v = new.fields ->> 'text' where id = 1;
      insert into fts (text) values (new.fields ->> 'text');
    end`);
  await s.changed();
  const askedMixed = await asked(db, async () => {
    await s.write(1, { doc: "fts", kind: "a-word", fields: { text: "both", mixed: 1 } });
  });
  expect(askedMixed).toEqual(["doc_fts", "doc_scratch"]);
  db.run(`update item2 set v = 'a' where id = 1`);
  await s.changed();
  expect(db.query(`select 1 from ask_fts`).get()).toBeNull();
  // a staged no-op on a regular table still throws Unchanged even when the store has an FTS5 virtual table
  await expect(s.write(1, { doc: "scratch", kind: "an-item", key: 1, fields: { v: "a" } })).rejects.toThrow(Unchanged);
  expect(behind(db, s)).toEqual([]);
});

test("a staging table of several rows, in a store with an FTS5 table: a no-op is unchanged, a move and a note are told", async () => {
  const db = new Database(":memory:");
  db.run(`create virtual table if not exists note using fts5 (text);
    create table if not exists ask (text);
    create table if not exists piece (id integer primary key, x integer not null);
    create table if not exists stride (piece integer not null, x integer);`);
  const s = alone(
    db,
    `create view doc_board (who, doc, kind, key, fields) as
       select m.id, 'board', 'a-note', n.rowid, json_object('text', n.text) from member m, note n
       union all
       select m.id, 'board', 'a-piece', p.id, json_object('x', p.x) from member m, piece p;
     create trigger add_note instead of insert on doc_board when new.kind = 'a-note' begin
       insert into ask (text) values (new.fields ->> 'text');
     end;
     create trigger do_ask after insert on ask begin
       insert into note (text) values (new.text);
       delete from ask;
     end;
     -- a move is asked in two rows (a step and its echo), each done and taken away
     create trigger move instead of update on doc_board when new.kind = 'a-piece' begin
       insert into stride (piece, x) values (old.key, new.fields ->> 'x'), (old.key, new.fields ->> 'x');
     end;
     create trigger do_stride after insert on stride begin
       update piece set x = new.x where id = new.piece and x is not new.x;
       delete from stride where rowid = new.rowid;
     end;`,
  );
  db.run(`insert into piece (id, x) values (1, 0)`);
  await s.open(1, "board");
  const recorded: unknown[] = [];
  s.recorded((_me, w) => () => recorded.push(w));

  // two rows staged and taken away, nothing else changed: nothing changed, and nothing recorded
  await expect(s.write(1, { doc: "board", kind: "a-piece", key: 1, fields: { x: 0 } })).rejects.toThrow(Unchanged);
  expect(recorded).toEqual([]);
  expect(db.query(`select 1 from stride`).get()).toBeNull();

  // the same, moving the piece: told, and recorded
  const moved = await s.write(1, { doc: "board", kind: "a-piece", key: 1, fields: { x: 3 } });
  expect(moved).toContainEqual(expect.objectContaining({ kind: "a-piece", key: 1, fields: { x: 3 } }));
  expect(recorded).toHaveLength(1);

  // a note staged into the FTS5 table: told, and recorded
  const noted = await s.write(1, { doc: "board", kind: "a-note", fields: { text: "hello" } });
  expect(noted).toContainEqual(expect.objectContaining({ kind: "a-note", fields: { text: "hello" } }));
  expect(recorded).toHaveLength(2);
  expect(behind(db, s)).toEqual([]);
});

test("a first write by code that isn't kept leaves the pages hearing of those after it", async () => {
  const db = new Database(":memory:");
  const s = alone(db, "", { people: 1 });
  // the app's own come after the store is there
  db.run(`create table word (id integer primary key, text text);
    create view doc_words (who, doc, kind, key, fields) as
      select m.id, 'words', 'a-word', w.id, json_object('text', w.text) from member m, word w;
    create trigger add_word instead of insert on doc_words begin
      insert into word (text) values (new.fields ->> 'text');
    end;`);
  const failing = (s.store as LocalDocStore).mutate(() => {
    throw new Error("not this one");
  });
  expect(await failing.catch((e: Error) => e.message)).toBe("not this one");
  await s.open(1, "words");
  await s.write(1, { doc: "words", kind: "a-word", fields: { text: "by a page" } });
  expect(behind(db, s)).toEqual([]);
  db.run("insert into word (text) values ('by code')");
  await s.changed();
  expect(behind(db, s)).toEqual([]);
});

test("nor does one in a transaction of the app's own that it takes back", async () => {
  const db = new Database(":memory:");
  const s = alone(db, "", { people: 1 });
  db.run(`create table word (id integer primary key, text text);
    create view doc_words (who, doc, kind, key, fields) as
      select m.id, 'words', 'a-word', w.id, json_object('text', w.text) from member m, word w`);
  db.run("begin");
  await (s.store as LocalDocStore).mutate((db) => void db.run("insert into word (text) values ('taken back')"));
  db.run("rollback");
  await s.open(1, "words");
  for (const text of ["one", "two"]) {
    db.run("insert into word (text) values (?)", [text]);
    await s.changed();
    expect(behind(db, s)).toEqual([]);
  }
  expect((await s.read(1, "words")).map(({ fields }) => fields!.text)).toEqual(["one", "two"]);
  // a table of the app's own that isn't kept is no reason to ask every doc again
  db.run("create temp table mine (n)");
  expect((s.store as LocalDocStore).touched.isUnchanged()).toBe(true);
});

test("what code writes after it has read isn't refused because another connection writes: that one waits", async () => {
  const path = join(tmpdir(), `catboat-two-${process.pid}.sqlite`);
  const db = new Database(path);
  db.run("pragma journal_mode = wal");
  const other = new Database(path);
  try {
    const s = alone(db, "create table word (text text)", { people: 1 });
    let refused = "";
    await (s.store as LocalDocStore).mutate((db) => {
      db.query("select count(*) from word").get();
      try {
        other.run("insert into word values ('theirs')");
      } catch (e) {
        refused = (e as { code: string }).code;
      }
      db.run("insert into word values ('ours')");
    });
    expect(refused).toBe("SQLITE_BUSY");
    other.run("insert into word values ('theirs, after')");
    expect(db.query("select text from word").values().flat()).toEqual(["ours", "theirs, after"]);
  } finally {
    other.close();
    db.close();
    for (const end of ["", "-wal", "-shm"]) rmSync(path + end, { force: true });
  }
});
