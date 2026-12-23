// One counter, the writer first, and the timers (`docs/12/design.md`, its fourth step): a write is answered once the
// writer's own open docs are told, and the others, when many are behind, follow a view at a time; while a doc is
// open, a part that reads the clock is asked again each minute, and a write by another connection is seen within a
// second. Each with a store of its own.
import { Database } from "bun:sqlite";
import { afterEach, expect, jest, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { members } from "catboat/members";

const sql = `
  drop view if exists doc_list;
  create view doc_list (who, doc, kind, key, fields) as
    select m.id, 'list', 'an-item', i.id, json_object('text', i.text) from member m, item i;
  drop view if exists doc_due;
  create view doc_due (who, doc, kind, key, fields) as
    select m.id, 'due', 'an-item', i.id, json_object('due', i.due <= unixepoch()) from member m, item i;
  create trigger if not exists list_item instead of update on doc_list
  begin
    update item set text = new.fields ->> 'text' where id = new.key;
  end;`;
function start(file = ":memory:", people = 1, relay?: (change: { who: string | number; doc: string }) => void) {
  const db = new Database(file);
  db.run(`create table if not exists item (id integer primary key, text, due)`);
  members(db, sql, { root: "foo" });
  for (let n = 2; n <= people; n++) db.run(`insert into member (id, name, inviter) values (?, ?, 1)`, [n, `${n}`]);
  db.run(`insert or ignore into item (id, text, due) values (1, 'milk', 0)`);
  return { db, s: catboat(db, undefined, undefined, relay) };
}
/** How many open docs are told what they read now: the rev each was last told, beside the writer's. */
const caught = (s: ReturnType<typeof catboat>) => {
  const revs = s
    .heard()
    .filter((h) => h.doc === "list")
    .map((h) => h.rev);
  return revs.filter((r) => r === revs[0]).length;
};
afterEach(() => void jest.useRealTimers());

test("the writer is told first; with many others behind, they follow, a view at a time", async () => {
  const { s } = start(":memory:", 80);
  for (let who = 1; who <= 80; who++) s.open(who, "list");
  // the writer's own doc alone is told before the write is answered: 79 others are behind
  const told = s.write(1, { doc: "list", kind: "an-item", key: 1, fields: { text: "oat milk" } });
  expect(told.map((t) => t.who)).toEqual([1]);
  expect(caught(s)).toBe(1);
  // another write meanwhile: its writer's doc first again, and the others told what both did
  expect(s.write(2, { doc: "list", kind: "an-item", key: 1, fields: { text: "rice milk" } }).map((t) => t.who)).toEqual(
    [2],
  );
  expect(s.behind()).toBe(79);
  while (s.behind()) await Bun.sleep(0);
  expect(caught(s)).toBe(80);
  expect(s.read(80, "list")[0]!.fields).toEqual({ text: "rice milk" });
});

test("a part that reads the clock is asked again each minute while its doc is open, and not when none is", () => {
  jest.useFakeTimers();
  const { db, s } = start();
  s.open(1, "due");
  const asks = spyOn(db, "query");
  const due = () => asks.mock.calls.filter(([q]) => q.startsWith("/* doc_due */")).length;
  jest.advanceTimersByTime(59_000);
  expect(due()).toBe(0);
  jest.advanceTimersByTime(1_000);
  expect(due()).toBe(1);
  // a view that reads no clock isn't asked so (opened, it is asked once)
  s.open(1, "list");
  jest.advanceTimersByTime(60_000);
  expect(asks.mock.calls.filter(([q]) => q.startsWith("/* doc_list */")).length).toBe(1);
  expect(due()).toBe(2);
  // none open: the timer stops, and a doc opened again (asked so once) starts it again
  s.close(1, ["due", "list"]);
  jest.advanceTimersByTime(120_000);
  expect(due()).toBe(2);
  s.open(1, "due");
  jest.advanceTimersByTime(60_000);
  expect(due()).toBe(4);
});

test("a write by another connection is seen within a second, while a doc is open", () => {
  jest.useFakeTimers();
  const file = `${tmpdir()}/catboat-gen-${process.pid}.sqlite`;
  try {
    const { db, s } = start(file);
    db.run(`pragma journal_mode = wal`);
    const was = s.open(1, "list");
    expect(was[0]!.fields).toEqual({ text: "milk" });
    const other = new Database(file);
    other.run(`update item set text = 'bread' where id = 1`);
    other.close();
    const asks = spyOn(db, "query");
    jest.advanceTimersByTime(1_000);
    expect(asks.mock.calls.filter(([q]) => q.startsWith("/* doc_list */")).length).toBe(1);
    // and nothing again, where nothing was written since
    jest.advanceTimersByTime(1_000);
    expect(asks.mock.calls.filter(([q]) => q.startsWith("/* doc_list */")).length).toBe(1);
    db.close();
  } finally {
    for (const end of ["", "-wal", "-shm"]) rmSync(`${file}${end}`, { force: true });
  }
});

test("the store closed with a doc still open, the timers stop", () => {
  jest.useFakeTimers();
  const { db, s } = start();
  s.open(1, "list");
  db.close();
  jest.advanceTimersByTime(2_000);
  expect(jest.getTimerCount()).toBe(0);
});

test("the store closed with many docs still behind, what was to tell them later is let be", () => {
  jest.useFakeTimers();
  const { db, s } = start(":memory:", 40);
  for (let who = 1; who <= 40; who++) s.open(who, "list");
  s.write(1, { doc: "list", kind: "an-item", key: 1, fields: { text: "oat milk" } });
  db.close();
  expect(() => jest.advanceTimersByTime(2_000)).not.toThrow();
  expect(jest.getTimerCount()).toBe(0);
});

// review 025: a view remade with fewer parts, or taken away, while docs of it are behind
test("a view remade smaller, or taken away, while many docs of it are behind: each is told what it reads now", async () => {
  const { db, s } = start(":memory:", 40);
  db.run(`create view doc_two (who, doc, kind, key, fields) as
    select m.id, 'two', 'the-name', 0, json_object('name', m.name) from member m
    union all
    select m.id, 'two', 'an-item', i.id, json_object('text', i.text) from member m, item i`);
  for (let who = 1; who <= 40; who++) s.open(who, "two");
  s.write(1, { doc: "list", kind: "an-item", key: 1, fields: { text: "oat milk" } });
  expect(s.behind()).toBe(39);
  db.run(`drop view doc_two`);
  db.run(`create view doc_two (who, doc, kind, key, fields) as
    select m.id, 'two', 'an-item', i.id, json_object('text', i.text) from member m, item i`);
  while (s.behind()) await Bun.sleep(0);
  expect(s.read(40, "two")).toEqual([{ kind: "an-item", key: 1, fields: { text: "oat milk" } }]);
  // taken away: each open doc of it is behind, and told it holds nothing
  db.run(`drop view doc_two`);
  s.write(1, { doc: "list", kind: "an-item", key: 1, fields: { text: "rice milk" } });
  while (s.behind()) await Bun.sleep(0);
  expect(s.heard().filter((h) => h.doc === "two" && h.rev === "~0").length).toBe(40);
});

test("a doc opened again on another page, while its first page is behind: the first is told first", () => {
  const told: { who: string | number; doc: string }[] = [];
  const { s } = start(":memory:", 40, (change) => void told.push(change));
  for (let who = 1; who <= 40; who++) s.open(who, "list");
  s.write(1, { doc: "list", kind: "an-item", key: 1, fields: { text: "oat milk" } });
  expect(s.behind()).toBe(39);
  told.length = 0;
  s.open(2, "list");
  // what the first page is kept as is told it, before the second's is made anew
  expect(told.some((t) => t.who === 2 && t.doc === "list")).toBe(true);
  expect(s.behind()).toBe(38);
});

test("many docs asked together of a view whose who is a number: each row is found once, and only what moved told", () => {
  const { db, s } = start(":memory:", 6);
  db.run(`create view doc_box (who, doc, kind, key, fields) as
    select m.id, 'box', 'a-box', m.id, json_object('name', m.name, 'items', json((select json_group_array(
      json_object('kind', 'an-item', 'key', i.id, 'fields', json_object('text', i.text))) from item i)))
    from member m`);
  for (let who = 1; who <= 6; who++) s.open(who, "box");
  const told = s.write(1, { doc: "list", kind: "an-item", key: 1, fields: { text: "oat milk" } });
  // found twice, as it was, the box read otherwise than it did, and was told whole
  expect(told.filter((t) => t.who === 2).map((t) => `${t.kind} ${t.key}`)).toEqual(["an-item 1"]);
});
