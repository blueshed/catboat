import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";

import type { CatboatDoc } from "catboat/doc";

import { loop } from "../../../../../src/runtime/loop.ts";
import { sqliteDocStore } from "../../../../../src/store/sqlite/sqlite.ts";
import { Unchanged } from "../../../../../src/store/write.ts";
import { enter, leave } from "../../../../dom.ts";

beforeAll(async () => {
  enter("http://localhost/");
  await import("catboat/doc");
});
afterAll(leave);

test("opened and published places follow SQL order across text outside the basic multilingual plane", async () => {
  const db = new Database(":memory:");
  db.run(`
    create table item (id integer primary key, place text);
    create view doc_board (who, doc, kind, key, fields, sort) as
      select 1, 'board', 'an-item', id, json_object('place', place), place from item where id % 2 = 0
      union all
      select 1, 'board', 'an-item', id, json_object('place', place), place from item where id % 2 = 1;
    create trigger edit_item instead of update on doc_board begin
      update item set place = new.fields ->> 'place' where id = old.key;
    end;
  `);
  for (const [index, place] of ["\uE000", "\u{10000}", "😀", "é", "a"].entries())
    db.run("insert into item values (?, ?)", [index + 1, place]);
  const page = document.createElement("catboat-doc") as CatboatDoc;
  const service = loop(sqliteDocStore(db), { relay: (message) => page.hear(JSON.parse(JSON.stringify(message))) });
  const order = () => [...page.children].map((element) => Number(element.getAttribute("key")));
  const wanted = () =>
    db
      .query<{ id: number }, []>("select id from item order by place")
      .all()
      .map(({ id }) => id);
  try {
    page.hear({ things: await service.open(1, "board") } as never);
    expect(order()).toEqual(wanted());
    for (const place of ["\uFFFF", "\u{10001}", "", "z", "😀z"]) {
      await service.write(1, { doc: "board", kind: "an-item", key: 1, fields: { place } });
      expect(order()).toEqual(wanted());
    }
  } finally {
    await service.drain();
    db.close();
  }
});

type Row = { id: number; parent: number | null; text: string; note: string | null };
type Drawn = { attrs: Record<string, string>; children: Drawn[] };

const drawn = (parent: Element): Drawn[] =>
  [...parent.children].map((element) => ({
    attrs: Object.fromEntries([...element.attributes].map(({ name, value }) => [name, value])),
    children: drawn(element),
  }));

function expected(db: Database, who: number): Drawn[] {
  const rows = db
    .query<Row, [number]>("select id, parent, text, note from node where who is null or who = ? order by place, id")
    .all(who);
  const ids = new Set(rows.map((row) => row.id));
  const tree = (row: Row): Drawn => ({
    attrs: { key: String(row.id), "data-text": row.text, ...(row.note == null ? {} : { "data-note": row.note }) },
    children: rows.filter((child) => child.parent === row.id).map(tree),
  });
  return rows.filter((row) => row.parent == null || !ids.has(row.parent)).map(tree);
}

test.each([1, 7, 31])("published trees match an independent SQL model after every write (seed %i)", async (seed) => {
  const db = new Database(":memory:");
  db.run(`
    create table node (id integer primary key, parent integer, who integer, place integer, text text, note text);
    create view reader (who) as select 1 union all select 2;
    create view visible as select r.who as reader, n.* from reader r, node n where n.who is null or n.who = r.who;
    create view board_rows (who, doc, kind, key, fields, sort) as
      select n.reader, 'board', 'a-node', n.id,
        json_patch(json_object('text', n.text, 'children', json((
          select json_group_array(json_object('kind', 'a-node', 'key', c.id))
          from (select id from visible where reader = n.reader and parent = n.id order by place, id) c
        ))), json_object('note', n.note)), n.place * 100 + n.id from visible n;
    create view doc_board (who, doc, kind, key, fields, sort) as
      select * from board_rows where key % 2 = 0 union all select * from board_rows where key % 2 = 1;
    create view doc_edit (who, doc, kind, key, fields) as
      select 1, 'edit', 'a-node', id,
        json_object('parent', parent, 'who', who, 'place', place, 'text', text, 'note', note) from node;
    create trigger add_node instead of insert on doc_edit begin
      insert into node values (new.fields ->> 'id', new.fields ->> 'parent', new.fields ->> 'who',
        new.fields ->> 'place', new.fields ->> 'text', new.fields ->> 'note');
    end;
    create trigger edit_node instead of update on doc_edit begin
      update node set parent = new.fields ->> 'parent', who = new.fields ->> 'who', place = new.fields ->> 'place',
        text = new.fields ->> 'text', note = new.fields ->> 'note' where id = old.key;
    end;
    create trigger remove_node instead of delete on doc_edit begin delete from node where id = old.key; end;
  `);
  const pages = new Map([1, 2].map((who) => [who, document.createElement("catboat-doc") as CatboatDoc]));
  const service = loop(sqliteDocStore(db), {
    relay(message) {
      expect(message.doc).toBe("board");
      pages.get(Number(message.who))!.hear(JSON.parse(JSON.stringify(message)));
    },
  });
  let state = seed;
  const changes = new Set<string>();
  const random = (max: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * max);
  };
  try {
    for (const [who, page] of pages) page.hear({ things: await service.open(who, "board") } as never);
    for (let step = 0; step < 200; step++) {
      const id = 1 + random(12);
      const exists = db.query("select 1 from node where id = ?").get(id);
      const choice = random(7);
      const fields = !exists
        ? { id, parent: random(id) || null, who: random(3) || null, place: random(9), text: `node ${id}`, note: null }
        : choice === 0
          ? null
          : choice === 1
            ? { parent: random(id) || null }
            : choice === 2
              ? { who: random(3) || null }
              : choice === 3
                ? { place: random(9) }
                : choice === 4
                  ? { note: random(2) ? `note ${step}` : null }
                  : { text: `value ${step} <&"` };
      try {
        await service.write(1, { doc: "edit", kind: "a-node", ...(exists ? { key: id } : {}), fields });
        changes.add(!exists ? "add" : fields === null ? "remove" : Object.keys(fields)[0]!);
      } catch (error) {
        expect(error).toBeInstanceOf(Unchanged);
      }
      for (const [who, page] of pages)
        expect({ seed, step, who, tree: drawn(page) }).toEqual({ seed, step, who, tree: expected(db, who) });
    }
    expect([...changes].sort()).toEqual(["add", "note", "parent", "place", "remove", "text", "who"]);
  } finally {
    await service.drain();
    db.close();
  }
});
