// A page leaving can end another's link, where the app's `link` view says so by who is here; and a link replaced by its
// page's own write is told to it though another leaves meanwhile.
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";

import { catboat } from "catboat";
import { members } from "catboat/members";

import { pageOn } from "../core/alone.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

const edit = { doc: "note", kind: "a-note", key: 1, fields: { text: "new" } };
const shut = { closed: 4401 };

function start() {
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
  const s = catboat(db);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });
  const present = () => db.query("select who from catboat_present order by who").values().flat();
  return { s, db, present, page: (link: string) => pageOn(server, link) };
}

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
    expect(await s.whoHas(mine.fields.path.slice(4))).toBe(2);
    expect(await s.whoHas("sam")).toBeNull();
    // Fred's link, which every person is shown, went behind catboat's back: she hears that with her own, and then that he left
    expect(changes.find((m) => m.key === 3)!.fields.path).toBeNull();
    expect((await sam()).fields.present).toBeNull();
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
  await s.open(1, "note");
  const told = await s.write(1, edit);
  expect(told.map((t) => [t.who, t.fields])).toEqual([[1, edit.fields]]);
  for (const next of pages) expect(await next()).toEqual(shut);
  expect(present()).toEqual([]);
});
