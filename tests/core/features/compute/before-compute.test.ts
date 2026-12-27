// A store from before compute, and an app that doesn't use it: nothing of compute's is in the store, so its docs are
// asked as they were, and the catboat it ran on opens it again. Compute turned on later finds what it needs.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { app, database } from "catboat/app";

import { cafe } from "../../../../examples/cafe/server.ts";
import { sound } from "../../building/forward-0.4-harness.ts";

const dir = mkdtempSync(`${tmpdir()}/catboat-before-compute-`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const DUMP = await Bun.file(new URL("../../before/cafe-0.4.5.sql", import.meta.url)).text();
/** The café's store as 0.4.5 left it, in a file of its own. */
function restored(name: string) {
  const file = `${dir}/${name}.sqlite`;
  const db = new Database(file);
  db.run(DUMP);
  db.close();
  return file;
}

/** What of catboat's own stays in a store between starts (views and triggers are made again at each): 0.4.5 refuses to
 * open one with a name here it doesn't know. */
const kept = (db: Database) =>
  db
    .query(
      `select type, name from sqlite_master where name glob 'catboat_*' and type in ('table', 'index') order by name`,
    )
    .all();
const rows = (db: Database) =>
  ["dish", "orders", "order_line", "member", "catboat_link"].map((t) => db.query(`select * from ${t}`).all());
const plan = (db: Database, sql: string) =>
  db
    .query<{ detail: string }, []>(`explain query plan ${sql}`)
    .all()
    .map(({ detail }) => detail);

test("a café as 0.4.5 left it starts with what it held, asked as it was, and nothing in it that 0.4.5 doesn't know", async () => {
  const file = restored("cafe");
  const old = new Database(file, { readonly: true });
  const was = { kept: kept(old), rows: rows(old) };
  old.close();
  // and again, as a restart does
  for (let n = 0; n < 2; n++) {
    const { db, server } = cafe(file, 0, "foo", "");
    try {
      sound(db);
      expect({ kept: kept(db), rows: rows(db) }).toEqual(was);
      expect(db.query(`select who, member, agent from asks`).values()).toEqual([
        [1, 1, 0],
        [2, 2, 0],
        ["agent/3", 1, 1],
      ]);
      // a doc is asked for one who by the member's id, not by reading every member
      for (const doc of ["menu", "orders", "kitchen", "members"])
        expect(plan(db, `select * from doc_${doc} where who = 1`)).not.toContain("SCAN member");
    } finally {
      await server.stop(true);
      db.close();
    }
  }
});

test("a number 0.4.5 gave a member who has gone is given to nobody after it, by an invitation or a migration", async () => {
  const file = restored("numbers");
  const old = new Database(file);
  old.run(`alter table member add column nick default 'integer primary key autoincrement';
    alter table member add column short as (substr(name, 1, 1)); create index member_nick on member (nick);
    delete from catboat_link where id > 1; delete from member where id = 2`);
  const links = old.query<{ seq: number }, []>(`select seq from sqlite_sequence where name = 'catboat_link'`).get()!
    .seq;
  old.close();
  const db = database(file);
  const cara = { cara: "insert into member (name, inviter, nick) values ('Cara', 1, 'C')" };
  const names = () => db.query(`select id, name, nick, short from member where id > 1 order by id`).values();
  // each member had a link, and a link's number is never given again: so theirs go on from those
  app(db, cara, { root: "foo" });
  expect(names()).toEqual([[links + 1, "Cara", "C", "C"]]);
  expect(db.query(`select 1 from sqlite_master where name = 'member_nick'`).all()).toHaveLength(1);
  db.run(`delete from catboat_link where member > 1; delete from member where id > 1`);
  const { s } = app(db, { ...cara, dan: "insert into member (name, inviter) values ('Dan', 1)" }, { root: "foo" });
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Eve" } });
  expect(names()).toEqual([
    [links + 2, "Dan", "integer primary key autoincrement", "D"],
    [links + 3, "Eve", "integer primary key autoincrement", "E"],
  ]);
  sound(db);
  db.close();

  // a store without `asks` whose `member` lacks `autoincrement` keeps its migrated view across the rebuild
  const kept = database(":memory:");
  kept.run(`create table member (id integer primary key, name text not null, inviter integer, said text not null default '{}', agent integer not null default 0);
    insert into member (id, name) values (1, 'Root');
    create view member_kept as select id, name from member`);
  app(kept, "", { root: "foo" });
  expect(kept.query(`select id, name from member_kept`).all()).toEqual([{ id: 1, name: "Root" }]);
  kept.close();
});

test("a café first made now holds of catboat's own what 0.4.5's does, so 0.4.5 opens it", async () => {
  const old = new Database(restored("names"), { readonly: true });
  const { db, server } = cafe(":memory:", 0, "foo", "");
  try {
    expect(kept(db)).toEqual(kept(old));
  } finally {
    await server.stop(true);
    db.close();
    old.close();
  }
});

test("compute turned on for a store that had none reads as each member's agent, found without reading every member", async () => {
  const db = database(":memory:");
  const compute = `select member, agent from asks where who = 'compute/1'`;
  app(db, "", { root: "foo" });
  expect(db.query(compute).all()).toEqual([]);
  const { s } = app(db, "", { root: "foo", compute: true });
  expect(db.query(compute).all()).toEqual([{ member: 1, agent: 1 }]);
  expect(plan(db, compute).filter((detail) => detail.startsWith("SCAN member"))).toEqual([]);
  await s.drain();
});
