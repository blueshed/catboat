// What is told of a thing that changed is the fields that changed (`docs/spec.md`, runtime 9 to 11): what didn't is
// neither sent nor drawn again. On the server, what is told; and in happy-dom, a page told so, after each of many
// writes made at random, beside one that opens the doc then. With a store of its own.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import type { CatboatDoc } from "catboat/doc";

import { hashFields } from "../../../../../src/runtime/read/parts.ts";
import { changedFields, type Told } from "../../../../../src/runtime/tell/compare.ts";
import { enter, leave } from "../../../../dom.ts";
import { until } from "../../../../until.ts";
import { alone } from "../../alone.ts";

const ABOUT = "Newbury is a racecourse in Berkshire. ".repeat(100);
// a racecourse: its own words; two lists of runners it holds; and its lead, which is a runner (in neither list), a word, or nothing.
// `Note` and `note` are one attribute, as the mapping has it (the last that says something is it); turned, it says its fields in
// another order
const refs = (list: string) => `json((select json_group_array(json_object('kind', 'a-runner', 'key', r.id))
  from (select id from runner where course = c.id and list = '${list}' and id is not c.lead order by place, id) r))`;
const sql = `
  drop view if exists doc_day;
  create view doc_day (who, doc, kind, key, fields, sort) as
    select m.id, 'day', 'a-course', c.id, json_patch('{}', json_object('name', c.name, 'about', c.about, 'going', c.going,
      'Note', c.upper, 'note', c.lower)) || '', c.place * 10 + c.id
    from member m, course c where c.plain
    union all
    select m.id, 'day', 'a-course', c.id, json_object('name', c.name, 'about', c.about, 'going', c.going,
      iif(c.turned, 'note', 'Note'), iif(c.turned, c.lower, c.upper), iif(c.turned, 'Note', 'note'), iif(c.turned, c.upper, c.lower),
      iif(c.turned, 'jumps', 'flat'), json(iif(c.turned, ${refs("jumps")}, ${refs("flat")})),
      iif(c.turned, 'flat', 'jumps'), json(iif(c.turned, ${refs("flat")}, ${refs("jumps")})),
      'lead', case when c.lead is null then c.word else json((select json_object('kind', 'a-runner', 'key', id) from runner where id = c.lead)) end),
      c.place * 10 + c.id
    from member m, course c where not c.plain
    union all
    select m.id, 'day', 'a-runner', r.id, json_object('name', r.name, 'odds', r.odds), 1000 + r.id from member m, runner r
    union all
    select m.id, 'day', 'a-tick', t.id, json_object('n', t.n), -1 from member m, tick t;
  create trigger if not exists day_tick instead of update on doc_day when new.kind = 'a-tick'
  begin
    update tick set n = n + 1;
  end;
  create trigger if not exists day_course instead of update on doc_day when new.kind = 'a-course'
  begin
    update course set going = new.fields ->> 'going', about = new.fields ->> 'about' where id = new.key;
  end;`;

function start({ hasPages = false } = {}) {
  const db = new Database(":memory:");
  db.run(`create table course (id integer primary key, name, about, going, upper, lower, lead integer, word, place integer default 1,
      plain integer default 0, turned integer default 0);
    create table runner (id integer primary key, name, odds, course integer, list, place integer default 1);
    create table tick (id integer primary key, n integer);
    insert into tick values (1, 0)`);
  const heard: Told[] = [];
  const s = alone(db, sql, hasPages ? {} : { relay: (told) => void heard.push(told) });
  db.run(`insert into course (id, name, about, going) values (1, 'Newbury', ?, 'Good')`, [ABOUT]);
  db.run(`insert into runner (id, name, odds, course, list) values (1, 'Denman', '4/1', 1, 'jumps')`);
  /** Do this straight to the database, and a write, and answer all that is told of the day. */
  const toldAfter = async (...did: string[]) => {
    for (const sql of did) db.run(sql);
    heard.length = 0;
    await s.write(1, { doc: "day", kind: "a-tick", key: 1, fields: {} });
    return [...heard];
  };
  /** The same, but for the tick. */
  const told = async (sql: string) =>
    (await toldAfter(sql)).filter((t) => t.kind !== "a-tick").map(({ who: _, doc: __, rev: ___, ...t }) => t);
  return { db, s, told, toldAfter };
}

test("a thing that changed is told by the fields that changed, and no other", async () => {
  const { s, told } = start();
  await s.open(1, "day");
  const course = { kind: "a-course", key: 1, some: 1 as const };
  const denman = { kind: "a-runner", key: 1, fields: { name: "Denman", odds: "4/1" } };
  expect(await told(`update course set going = 'Soft'`)).toEqual([{ ...course, fields: { going: "Soft" } }]);
  // one inside it is told by itself, and what holds it isn't
  expect(await told(`update runner set odds = '3/1'`)).toEqual([
    { kind: "a-runner", key: 1, some: 1, held: 1, fields: { odds: "3/1" } },
  ]);
  expect(await told(`update runner set odds = '4/1'`)).toHaveLength(1);
  // where what it holds changes, every field that holds any, each thing in it whole
  expect(await told(`insert into runner (id, name, course, list) values (2, 'Kauto', 1, 'flat')`)).toEqual([
    {
      ...course,
      holds: 1,
      fields: { flat: [{ kind: "a-runner", key: 2, fields: { name: "Kauto", odds: null } }], jumps: [denman] },
    },
  ]);
  // a field that held a thing and holds words now, and then says nothing
  expect((await told(`update course set lead = 1`))[0]!.fields).toMatchObject({ lead: denman });
  expect((await told(`update course set lead = null, word = 'none'`))[0]).toMatchObject({
    holds: 1,
    fields: { lead: "none" },
  });
  expect(await told(`update course set word = null`)).toEqual([{ ...course, fields: { lead: null } }]);
  // two fields that are one attribute are told together: which is it depends on both
  expect((await told(`update course set upper = 'A', lower = 'b'`))[0]!.fields).toEqual({ Note: "A", note: "b" });
  expect((await told(`update course set upper = 'C'`))[0]!.fields).toEqual({ Note: "C", note: "b" });
  // a thing whose place alone changed says none of its fields
  await told(`insert into course (id, name, plain, place) values (2, 'Ascot', 1, 2)`);
  expect(await told(`update course set place = 3 where id = 1`)).toEqual([
    { ...course, fields: {}, after: ["a-course", 2] },
  ]);
});

test("a thing whose fields are in another order is told whole, as its element's children and attributes are by that order", async () => {
  const { s, told } = start();
  await told(`insert into runner (id, name, course, list) values (2, 'Kauto', 1, 'flat')`);
  await told(`update course set upper = 'A', lower = 'b'`);
  await s.open(1, "day");
  const [turned] = await told(`update course set turned = 1`);
  expect(turned).not.toHaveProperty("some");
  expect(Object.keys(turned!.fields!)).toEqual(["name", "about", "going", "note", "Note", "jumps", "flat", "lead"]);
});

test("a field of any name is told as gone, `__proto__` too", () => {
  const says = (fields: string) => {
    const t = { kind: "an-item", key: 1, fields: JSON.parse(fields) as Record<string, unknown> };
    return [t, hashFields(t.fields)] as const;
  };
  const [, was] = says(`{"name":"a","__proto__":"b"}`);
  const [t, is] = says(`{"name":"a"}`);
  expect(JSON.stringify(changedFields(t, was, is))).toBe(
    `{"kind":"an-item","key":1,"fields":{"__proto__":null},"some":1}`,
  );
});

test("one new to the doc is told whole; a field it no longer has is told as null", async () => {
  const { s, told } = start();
  await s.open(1, "day");
  const [ascot] = await told(`insert into course (id, name, about, plain, place) values (2, 'Ascot', 'Royal', 1, 2)`);
  expect(ascot).toMatchObject({ key: 2, fields: { name: "Ascot", about: "Royal" } });
  expect(ascot).not.toHaveProperty("some");
  expect((await told(`update course set about = null where id = 2`))[0]).toEqual({
    kind: "a-course",
    key: 2,
    some: 1,
    fields: { about: null },
  });
  expect(await told(`delete from course where id = 2`)).toEqual([{ kind: "a-course", key: 2, fields: null }]);
});

/** Something done to the day, at random. */
function some(r: (n: number) => number) {
  const word = () => ["null", "''", "'Soft'", "'Good'", "'a \"b\" <i>'", "7", "0"][r(7)];
  const id = () => 1 + r(4);
  const list = () => ["'flat'", "'jumps'", "null"][r(3)];
  return [
    () => `update course set going = ${word()} where id = ${id()}`,
    () => `update course set about = ${word()}, name = ${word()} where id = ${id()}`,
    () => `update course set upper = ${word()} where id = ${id()}`,
    () => `update course set lower = ${word()} where id = ${id()}`,
    () => `update course set lead = null, word = ${word()} where id = ${id()}`,
    () => `update course set lead = (select id from runner where id = ${id()}) where id = ${id()}`,
    () => `update course set plain = not plain where id = ${id()}`,
    () => `update course set turned = not turned where id = ${id()}`,
    () => `update course set place = ${r(4)} where id = ${id()}`,
    () => `delete from course where id = ${id()}`,
    () => `insert or ignore into course (id, name, plain, place) values (${id()}, ${word()}, ${r(2)}, ${r(4)})`,
    () => `insert or ignore into runner (id, name, course, list) values (${id()}, ${word()}, ${id()}, ${list()})`,
    () => `update runner set odds = ${word()} where id = ${id()}`,
    () => `update runner set course = ${id()}, list = ${list()} where id = ${id()}`,
    () => `update runner set place = ${r(4)} where id = ${id()}`,
    () => `delete from runner where id = ${id()}`,
  ][r(16)]!();
}

/** An element's words, its attributes in one order. */
const seen = (el: Element): string =>
  `<${el.localName}${[...el.attributes]
    .filter((a) => a.name !== "rev")
    .map((a) => ` ${a.name}=${JSON.stringify(a.value)}`)
    .sort()
    .join("")}>${[...el.children].map(seen).join("")}`;

// the page is this server's: a day of its own, heard over a socket
const live = start({ hasPages: true });
const server = Bun.serve({ port: 0, routes: live.s.routes, websocket: live.s.websocket });
beforeAll(async () => {
  enter(server.url.href);
  await import("catboat/doc");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

const seeds = Number(process.env.SEEDS ?? 3);
test.each(Array.from({ length: seeds }, (_, n) => n + 1))(
  "a page told only what changed is what a page opened then is (seed %i)",
  async (seed) => {
    let x = seed;
    const r = (n: number) => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0), Math.floor((x / 2 ** 32) * n));
    const { s, toldAfter } = start();
    const page = async () => {
      const doc = document.createElement("catboat-doc") as CatboatDoc;
      doc.hear({ things: await s.read(1, "day") } as never);
      return doc;
    };
    const doc = await page();
    await s.open(1, "day");
    const did: string[] = [];
    for (let n = 0; n < 150; n++) {
      did.length = 0;
      for (let k = 0; k <= r(3); k++) did.push(some(r));
      const told = await toldAfter(...did);
      for (const t of told) doc.hear(JSON.parse(JSON.stringify(t)));
      if (seen(doc) !== seen(await page()))
        expect({ n, did, told, doc: seen(doc) }).toEqual({ n, did, told, doc: seen(await page()) });
      expect(doc.getAttribute("rev")).toBe(s.heard().find((h) => h.doc === "day")!.rev);
    }
  },
);

test("a page told of a change to a thing it hasn't asks for the doc again, whole; one from before is told to load", async () => {
  const { db, s } = live;
  try {
    document.body.innerHTML = `<catboat-doc doc="day"></catboat-doc>`;
    const doc = document.querySelector("catboat-doc") as CatboatDoc;
    await until(() => doc.querySelector("a-course"));
    const going = async (going: string) => {
      db.run(`update course set going = ?`, [going]);
      await s.write(1, { doc: "day", kind: "a-tick", key: 1, fields: {} });
    };
    // taken away by another hand, then changed: it is there again, all of it, and hears what comes after
    doc.querySelector("a-course")!.remove();
    await going("Soft");
    await until(() => doc.querySelector("a-course")?.getAttribute("data-going") === "Soft");
    expect(doc.querySelector("a-course")!.getAttribute("data-about")).toBe(ABOUT);
    await going("Heavy");
    await until(() => doc.querySelector("a-course")!.getAttribute("data-going") === "Heavy");
    // one held inside another too, and what is said meanwhile isn't taken for the whole
    const odds = async (odds: string) => {
      db.run(`update runner set odds = ?`, [odds]);
      await s.write(1, { doc: "day", kind: "a-tick", key: 1, fields: {} });
    };
    doc.querySelector("a-runner")!.remove();
    const heard = spyOn(doc, "hear");
    await odds("5/1");
    await odds("6/1");
    await until(() => heard.mock.calls.some(([said]) => said.things));
    const [first, second, whole] = heard.mock.calls
      .map(([said]) => said)
      .filter((m) => m.kind === "a-runner" || m.things);
    expect([first!.fields, second!.fields, whole!.rev]).toEqual([
      { odds: "5/1" },
      { odds: "6/1" },
      doc.getAttribute("rev")!,
    ]);
    expect(doc.querySelector("a-course > a-runner")!.getAttribute("data-odds")).toBe("6/1");
    await odds("7/1");
    await until(() => doc.querySelector("a-runner")!.getAttribute("data-odds") === "7/1");
    // a page left open since before: its rev is as revs were
    const old = new WebSocket(new URL("/live", server.url));
    const shut = new Promise<CloseEvent>((r) => (old.onclose = r));
    old.onopen = () => old.send(JSON.stringify({ open: "day", rev: "3kf9x2" }));
    expect(await shut).toMatchObject({ code: 4401, reason: "This page is from before an update: load it again." });
  } finally {
    document.body.replaceChildren();
  }
});
