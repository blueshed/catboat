// A doc's query that fails after a write is kept (todo 244): the write is answered done, the failure is logged, the
// docs of other views are told, and the failing doc is left behind, asked again by the next write and not before. What
// a timer asks (the turns after a write, the tick) logs what fails, and the process goes on. What couldn't be told
// (the store's transaction not kept, a publish that throws) is put back behind and asked again at the next tick, and a
// page that can't be checked is closed to come back while the others are told (review 050).
import { Database } from "bun:sqlite";
import { afterEach, expect, jest, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { members } from "catboat/members";

// `shout` reads the note's words as JSON: words that aren't fail its query, and only its
const TABLES = `
  create table note (text);
  insert into note values ('{"x":1}');`;
const SQL = `
  create view doc_note (who, doc, kind, key, fields) as
    select id, 'note', 'a-note', 1, json_object('text', text) from member, note;
  create view doc_shout (who, doc, kind, key, fields) as
    select id, 'shout', 'a-shout', 1, json(text) from member, note;
  create trigger edit instead of update on doc_note begin
    update note set text = new.fields ->> 'text';
  end;`;
const say = (text: string) => ({ doc: "note", kind: "a-note", key: 1, fields: { text } });
const MALFORMED = expect.stringContaining("malformed JSON");
const TOLD = `what changed couldn't be told:`;

const stops: (() => unknown)[] = [];
afterEach(async () => {
  jest.useRealTimers();
  for (const stop of stops.splice(0)) await stop();
});

/** Until it is so, or a while has gone (`ms`). */
async function until(so: () => boolean, ms = 3000) {
  for (const end = Date.now() + ms; !so() && Date.now() < end;) await Bun.sleep(1);
  return so();
}

function start(file = ":memory:", people = 3) {
  const db = new Database(file);
  db.run(TABLES);
  members(db, SQL, { root: "first" });
  for (let id = 2; id <= people; id++) {
    db.run(`insert into member (id, name, inviter) values (?, ?, 1)`, [id, `p${id}`]);
    db.run(`insert into catboat_link (token, member) values (?, ?)`, [`p${id}`, id]);
  }
  const s = catboat(db);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const error = spyOn(console, "error").mockImplementation(() => {});
  stops.push(async () => {
    error.mockRestore();
    await server.stop(true);
    db.close();
  });
  /** A page by its link: the next thing it hears (a close, as `closed`), after sending `message` if one is said;
   * and all it has heard and not yet been given (`heard`). */
  async function page(link: string) {
    const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
      // @ts-expect-error Bun's WebSocket takes headers
      headers: { cookie: `link=${link}` },
    });
    const heard: Record<string, any>[] = [];
    let wake: () => void;
    ws.onmessage = (e) => (heard.push(JSON.parse(e.data)), wake?.());
    ws.onclose = (e) => (heard.push({ closed: e.code }), wake?.());
    await new Promise((resolve) => (ws.onopen = resolve));
    const next = async (message?: object) => {
      if (message) ws.send(JSON.stringify(message));
      if (!heard.length) await new Promise<void>((resolve) => (wake = resolve));
      return heard.shift()!;
    };
    return Object.assign(next, { heard });
  }
  const failed = (view: string) => error.mock.calls.filter((c) => c[0] === `${view} couldn't be asked:`).length;
  /** The rev each has heard of a doc, as catboat tracks it. */
  const revs = (doc: string) =>
    s
      .heard()
      .filter((h) => h.doc === doc)
      .sort((a, b) => Number(a.who) - Number(b.who))
      .map(({ who, rev }) => ({ who, rev }));
  return { db, s, server, page, error, failed, revs };
}

/** While it is on, `again`'s outer transaction throws at the end (after each view has run) so `deliver()` rolls back
 * the open doc snapshots and marks them owed for the next tick. */
function breaker(db: Database) {
  let on = false;
  const orig = db.transaction.bind(db);
  const spy = spyOn(db, "transaction").mockImplementation(((fn: (...args: unknown[]) => unknown) => {
    const wrapped = orig(fn as never);
    return (...args: unknown[]) => {
      const out = (wrapped as (...a: unknown[]) => unknown)(...args);
      if (on) throw new Error("FOREIGN KEY constraint failed");
      return out;
    };
  }) as typeof db.transaction);
  stops.push(() => spy.mockRestore());
  return (next: boolean) => {
    on = next;
  };
}

test("a write kept is answered done, and the page of another view is told, though one view fails", async () => {
  const { db, page, error, failed } = start();
  const writer = await page("first");
  const other = await page("p2");
  for (const open of ["note", "shout"]) {
    await writer({ open });
    await other({ open });
  }
  const heard = [await writer({ ...say("not json"), mark: 7 }), await writer()];
  expect(heard).toContainEqual({ doc: "note", done: 7 });
  expect(heard.find((m) => m.doc === "note" && m.fields)?.fields).toEqual({ text: "not json" });
  expect((await other()).fields).toEqual({ text: "not json" });
  expect(db.query(`select text from note`).get()).toEqual({ text: "not json" });
  expect(error).toHaveBeenCalledWith("doc_shout couldn't be asked:", MALFORMED);
  expect(failed("doc_shout")).toBe(2);
  // the next write asks it again, and it is told what it missed
  const told = [await writer(say('{"y":2}')), await writer()];
  expect(told.map((m) => [m.doc, m.fields])).toContainEqual(["shout", { y: 2 }]);
  expect(failed("doc_shout")).toBe(2);
});

test("a view that fails isn't stamped as asked: it stays behind until it reads again", () => {
  const { s, failed } = start(":memory:", 40);
  for (let who = 1; who <= 40; who++) for (const doc of ["note", "shout"]) s.open(who, doc);
  const told = s.write(1, say("not json"));
  expect(told.map((t) => [t.doc, t.fields])).toEqual([["note", { text: "not json" }]]);
  // the writer's own: told the note, not the shout; the 78 others wait for a turn
  expect([failed("doc_shout"), s.behind()]).toEqual([1, 79]);
});

test("a turn after a write tells the other views, and asks a view that failed at that write not again", async () => {
  const { s, failed } = start(":memory:", 40);
  for (let who = 1; who <= 40; who++) for (const doc of ["note", "shout"]) s.open(who, doc);
  s.write(1, say("not json"));
  expect(await until(() => s.behind() === 40)).toBe(true);
  await Bun.sleep(30);
  // the writer's shout failed, so the turns after it leave the others' shouts behind, unasked
  expect([failed("doc_shout"), s.behind()]).toEqual([1, 40]);
  s.write(1, say('{"z":3}'));
  expect(await until(() => !s.behind())).toBe(true);
  expect([failed("doc_shout"), s.read(40, "shout")[0]!.fields]).toEqual([1, { z: 3 }]);
});

test("a view mended by a write while a turn waits is asked by that turn: none is left behind (review 050)", async () => {
  const { s, page, failed } = start(":memory:", 40);
  const p2 = await page("p2");
  for (const open of ["shout", "note"]) await p2({ open });
  for (let who = 3; who <= 40; who++) for (const doc of ["shout", "note"]) s.open(who, doc);
  // each turn has time for one view
  let now = 0;
  const clock = spyOn(performance, "now").mockImplementation(() => (now += 100));
  try {
    // the writer has nothing open: the 78 are told in turns, the shouts first, which fail
    s.write(1, say("not json"));
    // the first turn's timer was set before this one, and the next turn's is set by it, after
    await new Promise((resolve) => setTimeout(resolve));
    expect([failed("doc_shout"), s.behind()]).toEqual([1, 78]);
    // mended before the next turn, which was waiting already: more than 32 are behind, so this write waits for it
    expect(s.write(1, say('{"z":3}'))).toEqual([]);
    expect(await until(() => !s.behind())).toBe(true);
  } finally {
    clock.mockRestore();
  }
  expect(failed("doc_shout")).toBe(1);
  const heard = [await p2(), await p2()];
  expect(heard.map((m) => [m.doc, m.fields])).toContainEqual(["shout", { z: 3 }]);
  expect(s.read(40, "shout")[0]!.fields).toEqual({ z: 3 });
});

test("what the store doesn't keep isn't told: the docs are put back, behind, and the next tick tells them", async () => {
  jest.useFakeTimers();
  const { db, s, page, error, revs } = start();
  const writer = await page("first");
  const other = await page("p2");
  for (const open of ["note", "shout"]) {
    await writer({ open });
    await other({ open });
  }
  const before = { note: revs("note"), shout: revs("shout") };
  const breaking = breaker(db);
  breaking(true);
  // the writer's note and shout are each asked and kept by their own views, and then not by the whole
  expect(await writer({ ...say('{"a":1}'), mark: 7 })).toEqual({ doc: "note", done: 7 });
  expect(error).toHaveBeenCalledWith(TOLD, "FOREIGN KEY constraint failed");
  expect(db.query(`select text from note`).get()).toEqual({ text: '{"a":1}' });
  expect({ note: revs("note"), shout: revs("shout") }).toEqual(before);
  expect(s.behind()).toBe(4);
  await new Promise<void>((r) => setImmediate(r));
  expect([writer.heard, other.heard]).toEqual([[], []]);
  // mended, the next tick tells them all, once
  breaking(false);
  jest.advanceTimersByTime(1000);
  const told = [await writer(), await writer(), await other(), await other()];
  expect(told.map((m) => [m.doc, m.fields]).sort()).toEqual([
    ["note", { text: '{"a":1}' }],
    ["note", { text: '{"a":1}' }],
    ["shout", { a: 1 }],
    ["shout", { a: 1 }],
  ]);
  expect(s.behind()).toBe(0);
  expect(revs("note")).toEqual(before.note.map((r) => ({ ...r, rev: told[0]!.rev })));
});

test("a publish that throws leaves its docs behind, and the next tick tells them, though the store kept them", async () => {
  jest.useFakeTimers();
  const { s, server, page, error, revs } = start();
  const writer = await page("first");
  const other = await page("p2");
  await writer({ open: "note" });
  await other({ open: "note" });
  const publish = spyOn(server, "publish").mockImplementationOnce(() => {
    throw new Error("the socket went");
  });
  try {
    expect(await writer({ ...say("two"), mark: 1 })).toEqual({ doc: "note", done: 1 });
    expect(error).toHaveBeenCalledWith(TOLD, "the socket went");
    // rolled back in memory, so both stay at their prior rev and behind until the next tick
    const kept = revs("note");
    expect(s.behind()).toBe(2);
    jest.advanceTimersByTime(1000);
    const told = [await writer(), await other()];
    expect(told.map((m) => m.fields)).toEqual([{ text: "two" }, { text: "two" }]);
    expect(told[0]!.rev).not.toBe(kept[0]!.rev);
    expect(revs("note").map((r) => r.rev)).toEqual(told.map((m) => m.rev));
    expect(s.behind()).toBe(0);
  } finally {
    publish.mockRestore();
  }
});

test("a page whose link can't be checked is closed to come back, and the pages that can are told", async () => {
  const { db, s, page, error } = start(":memory:", 40);
  const writer = await page("first");
  const p2 = await page("p2");
  const p3 = await page("p3");
  for (const next of [writer, p2, p3]) await next({ open: "note" });
  for (let who = 4; who <= 40; who++) s.open(who, "note");
  // the link view fails for p3's link alone
  db.run(`drop view link; create view link (token, who, agent) as
    select token, who, iif(token = 'p3', json(token || '{'), agent) from member_links`);
  s.write(1, say("one"));
  expect(await p3()).toEqual({ closed: 1011 });
  expect(error).toHaveBeenCalledWith("a page couldn't be checked:", MALFORMED);
  expect((await writer()).fields).toEqual({ text: "one" });
  expect(await until(() => !s.behind())).toBe(true);
  expect((await p2()).fields).toEqual({ text: "one" });
  expect(error.mock.calls.filter((c) => c[0] === TOLD)).toEqual([]);
});

test("the tick that asks after another's write logs what fails, and a later tick tells it", async () => {
  jest.useFakeTimers();
  const dir = mkdtempSync(`${tmpdir()}/catboat-failed-`);
  const { db, page, error } = start(`${dir}/store.sqlite`);
  stops.push(() => rmSync(dir, { recursive: true, force: true }));
  const writer = await page("first");
  await writer({ open: "note" });
  const breaking = breaker(db);
  breaking(true);
  const another = new Database(`${dir}/store.sqlite`);
  another.run(`update note set text = 'theirs'`);
  another.close();
  jest.advanceTimersByTime(1000);
  expect(error).toHaveBeenCalledWith(TOLD, "FOREIGN KEY constraint failed");
  expect(writer.heard).toEqual([]);
  breaking(false);
  jest.advanceTimersByTime(1000);
  expect((await writer()).fields).toEqual({ text: "theirs" });
});
