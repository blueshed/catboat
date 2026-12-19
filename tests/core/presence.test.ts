// A page closed while checking who may hear a change can itself change who's present (review 035, finding 4).
import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";

import { catboat, type Provider } from "catboat";
import { members } from "catboat/members";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

const edit = { doc: "note", kind: "a-note", key: 1, fields: { text: "new" } };
const shut = { closed: 4401 };

function start(who?: Provider["who"]) {
  const db = new Database(":memory:");
  db.run(`create table note (text); insert into note values ('old');`);
  members(
    db,
    `
    create view doc_note (who, doc, kind, key, fields) as
      select id, 'note', 'a-note', 1, json_object('text', text) from member, note;
    create trigger edit instead of update on doc_note begin
      update note set text = new.fields ->> 'text';
    end;`,
    { root: "first" },
  );
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1), (3, 'Fred', 1);
    insert into catboat_link (token, member) values ('sam', 2), ('fred', 3)`);
  const s = catboat(db, undefined, who && { cookie: "link", who });
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });
  const present = () => db.query("select who from catboat_present order by who").values().flat();
  // A close is read in order with the messages, so a change told first would be seen.
  async function page(link: string) {
    const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
      // @ts-expect-error Bun's WebSocket takes headers
      headers: { cookie: `link=${link}` },
    });
    const heard: Record<string, any>[] = [];
    let wake: () => void;
    function hear(m: Record<string, any>) {
      heard.push(m);
      wake?.();
    }
    ws.onmessage = (e) => hear(JSON.parse(e.data));
    ws.onclose = (e) => hear({ closed: e.code });
    await new Promise((resolve) => (ws.onopen = resolve));
    return async (message?: object) => {
      if (message) ws.send(JSON.stringify(message));
      if (!heard.length) await new Promise<void>((resolve) => (wake = resolve));
      return heard.shift()!;
    };
  }
  return { s, db, present, page };
}

test("when half of 256 pages leave together, each survivor is checked just once more", async () => {
  let checks = 0;
  let keep = 256;
  const { page, s, present } = start((link) => {
    checks++;
    return Number(link) <= keep ? Number(link) : null;
  });
  for (let i = 1; i <= 256; i++) await page(String(i));
  checks = 0;
  s.changed();
  expect(checks).toBe(256);
  keep = 128;
  checks = 0;
  s.changed();
  expect(present()).toEqual(Array.from({ length: 128 }, (_, i) => i + 1));
  expect(checks).toBe(256 + 128);
});

for (const first of ["fred", "sam"]) {
  test(`Sam hears her replacement link when Fred leaves, with ${first} first`, async () => {
    const { page, db, s, present } = start();
    const a = await page(first);
    const b = await page(first === "fred" ? "sam" : "fred");
    const [sam, fred] = first === "sam" ? [a, b] : [b, a];
    const other = await page("sam");
    await sam({ open: "members" });
    await other({ open: "members" });
    db.run("delete from catboat_link where member = 3");
    const replaced = await sam({ doc: "members", kind: "a-member", key: 2, fields: { replace: 1 }, mark: 7 });
    expect(replaced.closed).toBeUndefined();
    const changes = [replaced, await sam()];
    const mine = changes.find((m) => m.key === 2)!;
    expect(s.who(mine.fields.path.slice(4))).toBe(2);
    expect(s.who("sam")).toBeNull();
    expect(changes.find((m) => m.key === 3)!.fields.present).toBeNull();
    expect(await sam()).toEqual({ doc: "members", done: 7 });
    expect(await other()).toEqual(shut);
    expect(await fred()).toEqual(shut);
    expect(present()).toEqual([2]);
  });
}

test("each departure can end another link before the write is published", async () => {
  const { page, db, s, present } = start();
  const pages = [await page("first"), await page("sam"), await page("fred")];
  for (const next of pages) await next({ open: "note" });
  // The first may stay while Sam is here, Sam while Fred is here. Fred goes last in the first pass.
  db.run(`drop view link;
    create view link as select * from member_links l where exists
      (select 1 from catboat_present p where p.who = l.who + 1)`);
  s.open(1, "note");
  const told = s.write(1, edit);
  expect(told.map((t) => [t.who, t.fields])).toEqual([[1, edit.fields]]);
  for (const next of pages) expect(await next()).toEqual(shut);
  expect(present()).toEqual([]);
});

for (const join of [false, true]) {
  test(`a departure during ${join ? "a second open" : "a delayed publish"} reaches a separate members doc`, async () => {
    let here = true;
    const { page, s, db } = start((link) => (link === "sam" ? 2 : here ? 3 : null));
    const sam = await page("sam");
    const fred = await page("fred");
    await sam({ open: "members" });
    await sam({ open: "note" });
    await fred({ open: "note" });
    for (let who = 4; who <= 40; who++) s.open(who, "note");
    s.write(1, edit);
    expect(s.behind()).toBe(39);
    here = false;
    if (join) s.open(2, "note");
    expect(await fred()).toEqual(shut);
    while (s.behind()) await Bun.sleep(0);
    // the turn that tells the note checks the pages first: Fred's going may be told before it
    const heard = [await sam(), await sam()];
    const note = heard.find((m) => m.doc === "note")!;
    const left = heard.find((m) => m.doc === "members")!;
    expect(note.fields).toEqual(edit.fields);
    expect([left.key, left.fields.present]).toEqual([3, null]);
    expect((await sam({ open: "members" })).rev).toBe(left.rev);
    expect((await sam({ open: "note" })).rev).toBe(note.rev);
    expect(db.query("select 1 from catboat_heard where who = 3").get()).toBeNull();
  });
}

for (const stay of [true, false]) {
  test(`a page joining a doc behind ${stay ? "gets its current top once" : "can itself be closed"}`, async () => {
    let here = true;
    const { page, s, db } = start((link) => {
      if (link === "fred") return here ? 3 : null;
      return here || stay ? 2 : null;
    });
    const desk = await page("desk");
    const phone = await page("phone");
    const fred = await page("fred");
    await desk({ open: "note" });
    for (let who = 4; who <= 40; who++) s.open(who, "note");
    // Put the first page behind in the same turn, just before the second joins it.
    s.hear({
      message(ws, m) {
        if (ws.data.link === "phone" && m.open === "note") {
          s.write(1, edit);
          here = false;
        }
        return false;
      },
      close() {},
    });
    const joined = await phone({ open: "note" });
    expect(await fred()).toEqual(shut);
    if (stay) {
      expect(joined.things).toEqual(s.read(2, "note"));
      expect((await desk()).rev).toBe(joined.rev);
    } else {
      expect(joined).toEqual(shut);
      expect(await desk()).toEqual(shut);
      expect(db.query("select 1 from catboat_heard where who = 2").get()).toBeNull();
    }
  });
}

test("a delayed turn checks each page once, however many views it tells (todo 206)", async () => {
  let checks = 0;
  const { page, s, db } = start((link) => (checks++, Number(link)));
  for (let id = 4; id <= 20; id++) db.run(`insert into member (id, name, inviter) values (?, ?, 1)`, [id, `p${id}`]);
  for (const n of [2, 3])
    db.run(`create view doc_note${n} (who, doc, kind, key, fields) as
      select id, 'note${n}', 'a-note', 1, json_object('text', text) from member, note`);
  const docs = ["note", "note2", "note3"];
  const pages = [];
  for (let i = 1; i <= 20; i++) {
    const next = await page(String(i));
    for (const open of docs) await next({ open });
    pages.push(next);
  }
  // a turn gives way after a few ms: the clock here says how many turns there are, each counting its checks
  let now = 0;
  let step = 0;
  const clock = spyOn(performance, "now").mockImplementation(() => (now += step));
  try {
    for (const [text, ms, turns] of [
      ["new", 0, 1],
      ["newer", 100, 3],
    ] as const) {
      step = ms;
      checks = 0;
      // the writer's three docs are told at once; the 57 others, three views of them, in turns after: one, with
      // time for all three views; three, with time for one view each. The pages are checked once a turn
      s.write(1, { ...edit, fields: { text } });
      expect([checks, s.behind()]).toEqual([20, 57]);
      while (s.behind()) await Bun.sleep(0);
      expect(checks).toBe(20 + 20 * turns);
      for (const next of pages) {
        const heard = [await next(), await next(), await next()];
        expect(heard.map((m) => [m.doc, m.fields]).sort()).toEqual(docs.map((doc) => [doc, { text }]));
      }
    }
  } finally {
    clock.mockRestore();
  }
});
