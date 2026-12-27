// A page closed while checking who may hear a change can itself change who's present.
import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";

import type { Who } from "../../../../src/store/store.ts";
import { alone, linked, pageOn } from "../alone.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

const edit = { doc: "note", kind: "a-note", key: 1, fields: { text: "new" } };
const shut = { closed: 4401 };

const SQL = `
  create table note (text);
  insert into note values ('old');
  create table catboat_present (who not null primary key) without rowid;
  create view doc_note (who, doc, kind, key, fields) as
    select id, 'note', 'a-note', 1, json_object('text', text) from member, note;
  create view doc_people (who, doc, kind, key, fields) as
    select m.id, 'people', 'a-person', p.id, json_object('name', p.name, 'present', here.who is not null or null)
    from member m, member p left join catboat_present here on here.who = p.id;
  create trigger edit instead of update on doc_note begin
    update note set text = new.fields ->> 'text';
  end;`;

/** Three people, whose links are what `who` says of each. */
function start(who: (link: string) => Who | null, people = 3) {
  const db = new Database(":memory:");
  const s = alone(db, SQL, { people, auth: linked(who) });
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });
  const present = () => db.query("select who from catboat_present order by who").values().flat();
  return { s, db, present, page: (link: string) => pageOn(server, link) };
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
  await s.changed();
  expect(checks).toBe(256);
  keep = 128;
  checks = 0;
  await s.changed();
  expect(present()).toEqual(Array.from({ length: 128 }, (_, i) => i + 1));
  expect(checks).toBe(256 + 128);
});

for (const join of [false, true]) {
  test(`a departure during ${join ? "a second open" : "a delayed publish"} reaches a separate doc of who is here`, async () => {
    let here = true;
    const { page, s } = start((link) => (link === "sam" ? 2 : here ? 3 : null));
    const sam = await page("sam");
    const fred = await page("fred");
    await sam({ open: "people" });
    await sam({ open: "note" });
    await fred({ open: "note" });
    for (let who = 4; who <= 40; who++) await s.open(who, "note");
    await s.write(1, edit);
    expect(s.behind()).toBe(39);
    here = false;
    if (join) await s.open(2, "note");
    expect(await fred()).toEqual(shut);
    while (s.behind()) await Bun.sleep(0);
    // the turn that tells the note checks the pages first: Fred's going may be told before it
    const heard = [await sam(), await sam()];
    const note = heard.find((m) => m.doc === "note")!;
    const left = heard.find((m) => m.doc === "people")!;
    expect(note.fields).toEqual(edit.fields);
    expect([left.key, left.fields.present]).toEqual([3, null]);
    expect((await sam({ open: "people" })).rev).toBe(left.rev);
    expect((await sam({ open: "note" })).rev).toBe(note.rev);
    expect(s.heard().find((h) => h.who === 3)).toBeUndefined();
  });
}

for (const stay of [true, false]) {
  test(`a page joining a doc behind ${stay ? "gets its current top once" : "can itself be closed"}`, async () => {
    let here = true;
    const { page, s } = start((link) => {
      if (link === "fred") return here ? 3 : null;
      return here || stay ? 2 : null;
    });
    const desk = await page("desk");
    const phone = await page("phone");
    const fred = await page("fred");
    await desk({ open: "note" });
    for (let who = 4; who <= 40; who++) await s.open(who, "note");
    // Put the first page behind in the same turn, just before the second joins it.
    s.hear({
      async message(ws, m) {
        if (ws.data.link === "phone" && m.open === "note") {
          await s.write(1, edit);
          here = false;
        }
        return false;
      },
      close() {},
    });
    const joined = await phone({ open: "note" });
    expect(await fred()).toEqual(shut);
    if (stay) {
      expect(joined.things).toEqual(await s.read(2, "note"));
      expect((await desk()).rev).toBe(joined.rev);
    } else {
      expect(joined).toEqual(shut);
      expect(await desk()).toEqual(shut);
      expect(s.heard().find((h) => h.who === 2)).toBeUndefined();
    }
  });
}

test("a delayed turn checks each page once, however many views it tells", async () => {
  let checks = 0;
  const { page, s, db } = start((link) => (checks++, Number(link)), 20);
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
      await s.write(1, { ...edit, fields: { text } });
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
