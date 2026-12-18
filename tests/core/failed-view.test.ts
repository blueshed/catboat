// A doc's query that fails after a write is kept (todo 244): the write is answered done, the failure is logged, the
// docs of other views are told, and the failing doc is left behind, asked again by the next write and not before. What
// a timer asks (the turns after a write, the tick) logs what fails, and the process goes on.
import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { members } from "catboat/members";

// `shout` reads the note's words as JSON: words that aren't fail its query, and only its
const SQL = `
  create table note (text);
  insert into note values ('{"x":1}');
  create view doc_note (who, doc, kind, key, fields) as
    select id, 'note', 'a-note', 1, json_object('text', text) from member, note;
  create view doc_shout (who, doc, kind, key, fields) as
    select id, 'shout', 'a-shout', 1, json(text) from member, note;
  create trigger edit instead of update on doc_note begin
    update note set text = new.fields ->> 'text';
  end;`;
const say = (text: string) => ({ doc: "note", kind: "a-note", key: 1, fields: { text } });
const MALFORMED = expect.stringContaining("malformed JSON");

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function start(file = ":memory:", people = 3) {
  const db = new Database(file);
  members(db, SQL, { root: "first" });
  for (let id = 2; id <= people; id++) {
    db.run(`insert into member (id, name, inviter) values (?, ?, 1)`, [id, `p${id}`]);
    db.run(`insert into member_link (token, who) values (?, ?)`, [`p${id}`, id]);
  }
  const s = catboat(db);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const error = spyOn(console, "error").mockImplementation(() => {});
  stops.push(() => {
    error.mockRestore();
    server.stop(true);
    db.close();
  });
  async function page(link: string) {
    const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
      // @ts-expect-error Bun's WebSocket takes headers
      headers: { cookie: `link=${link}` },
    });
    const heard: Record<string, any>[] = [];
    let wake: () => void;
    ws.onmessage = (e) => (heard.push(JSON.parse(e.data)), wake?.());
    await new Promise((resolve) => (ws.onopen = resolve));
    return async (message?: object) => {
      if (message) ws.send(JSON.stringify(message));
      if (!heard.length) await new Promise<void>((resolve) => (wake = resolve));
      return heard.shift()!;
    };
  }
  const failed = (view: string) => error.mock.calls.filter((c) => c[0] === `${view} couldn't be asked:`).length;
  return { db, s, page, error, failed };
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

test("a turn after a write tells the other views, and asks a failing one once, not at every turn", async () => {
  const { s, failed } = start(":memory:", 40);
  for (let who = 1; who <= 40; who++) for (const doc of ["note", "shout"]) s.open(who, doc);
  s.write(1, say("not json"));
  for (let i = 0; i < 200 && s.behind() > 40; i++) await Bun.sleep(1);
  await Bun.sleep(30);
  expect([failed("doc_shout"), s.behind()]).toEqual([2, 40]);
  s.write(1, say('{"z":3}'));
  for (let i = 0; i < 200 && s.behind(); i++) await Bun.sleep(1);
  expect([failed("doc_shout"), s.behind(), s.read(40, "shout")[0]!.fields]).toEqual([2, 0, { z: 3 }]);
});

test("what fails after a write is logged: the write is kept, and a timer's turn goes on", async () => {
  const { db, s, page, error } = start(":memory:", 40);
  const writer = await page("first");
  await writer({ open: "note" });
  for (let who = 2; who <= 40; who++) s.open(who, "note");
  const broken = `drop view link; create view link (token, who, label) as select token, who, json(token || '{') from member_links`;
  const told = `what changed couldn't be told:`;
  // the turn after the write meets a link that can't be read: logged, and the docs stay behind
  s.write(1, say("one"));
  db.run(broken);
  for (let i = 0; i < 200 && !error.mock.calls.some((c) => c[0] === told); i++) await Bun.sleep(1);
  expect(error).toHaveBeenCalledWith(told, MALFORMED);
  expect(s.behind()).toBe(39);
  // and a write that meets it is kept, and answered
  error.mockClear();
  expect(s.write(1, say("two"))).toEqual([]);
  expect(db.query(`select text from note`).get()).toEqual({ text: "two" });
  expect(error).toHaveBeenCalledWith(told, MALFORMED);
});

test("the tick that asks after another's write logs what fails, and goes on ticking", async () => {
  const dir = mkdtempSync(`${tmpdir()}/catboat-failed-`);
  const { db, page, error } = start(`${dir}/store.sqlite`);
  stops.push(() => rmSync(dir, { recursive: true, force: true }));
  const writer = await page("first");
  await writer({ open: "note" });
  db.run(
    `drop view link; create view link (token, who, label) as select token, who, json(token || '{') from member_links`,
  );
  const another = new Database(`${dir}/store.sqlite`);
  another.run(`update note set text = 'theirs'`);
  another.close();
  const told = `what changed couldn't be told:`;
  for (let i = 0; i < 300 && !error.mock.calls.some((c) => c[0] === told); i++) await Bun.sleep(10);
  expect(error).toHaveBeenCalledWith(told, MALFORMED);
});
