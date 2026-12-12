// Todo 91: lightsail's words are the spec's, a thing's `key` and `fields` and the view of every doc `docs`. An app's
// SQL from before says `id`, `body` and `document`: `renamed` says it anew where the words are lightsail's, and
// leaves what is the app's own. A store's assemblies are brought forward so by a step, once: the code from before
// runs, and every doc says what it did.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { lightsail } from "lightsail";
import { assemblies } from "lightsail/assemblies";
import { members } from "lightsail/members";

import { renamed, renamedWords } from "../../src/renamed.ts";
import old from "./before/lists.sql" with { type: "text" };

test("a doc's view: its columns, and its triggers' new and old row", () => {
  expect(renamed(`create view doc_list (who, doc, kind, id, body) as select 1`)).toBe(
    `create view doc_list (who, doc, kind, key, fields) as select 1`,
  );
  expect(renamed(`create view if not exists doc_members (who, doc, kind, id, body) as select * from members`)).toBe(
    `create view if not exists doc_members (who, doc, kind, key, fields) as select * from members`,
  );
  // a view of the app's own keeps its names, and so does what reads it
  expect(renamed(`create view a_list (who, id, body) as select who, id, body from list`)).toBe(
    `create view a_list (who, id, body) as select who, id, body from list`,
  );
  const trigger = `create trigger name_item instead of update on doc_list when new.kind = 'an-item' begin
  update item set text = new.body ->> 'text', done = case when new.body ->> 'done' then 1 else 0 end where id = old.id;
  delete from share where member = old.id;
end;`;
  expect(renamed(trigger)).toBe(`create trigger name_item instead of update on doc_list when new.kind = 'an-item' begin
  update item set text = new.fields ->> 'text', done = case when new.fields ->> 'done' then 1 else 0 end where id = old.key;
  delete from share where member = old.key;
end;`);
  // a trigger on a table of the app's: its old row is its own
  const own = `create temp trigger leaves before delete on member begin delete from share where member = old.id; end;`;
  expect(renamed(own)).toBe(own);
});

test("a thing held: the keys of a json_object that says kind, and no other", () => {
  expect(
    renamed(`select json_object('kind', 'an-item', 'id', i.id, 'body', json_object('id', i.id, 'text', 'body'))`),
  ).toBe(`select json_object('kind', 'an-item', 'key', i.id, 'fields', json_object('id', i.id, 'text', 'body'))`);
  const plain = `select json_object('id', o.id, 'name', o.name) from other o`;
  expect(renamed(plain)).toBe(plain);
});

test("a doc's view read: by its alias anywhere within its select, bare where it is all the select reads", () => {
  expect(renamed(`select id, body ->> 'mine' from doc_list where id = 1 order by id`)).toBe(
    `select key, fields ->> 'mine' from doc_list where key = 1 order by key`,
  );
  expect(renamed(`insert into doc_list (who, doc, kind, body) values (1, 'list/1', 'an-item', '{}')`)).toBe(
    `insert into doc_list (who, doc, kind, fields) values (1, 'list/1', 'an-item', '{}')`,
  );
  expect(renamed(`update doc_list set body = json_patch(body, ?) where cast(id as text) = ?`)).toBe(
    `update doc_list set fields = json_patch(fields, ?) where cast(key as text) = ?`,
  );
  // joined, a bare name could be either's: only the doc's alias says it is the doc's, within as without
  expect(
    renamed(`select d.id, b.id, id from brick b join doc_task d on d.id = b.task
      where exists (select 1 from waits w where w.brick = d.id and w.id = 1)`),
  ).toBe(`select d.key, b.id, id from brick b join doc_task d on d.key = b.task
      where exists (select 1 from waits w where w.brick = d.key and w.id = 1)`);
  expect(renamed(`select m.id, json(m.body) from members as m, json_tree(m.body) f`)).toBe(
    `select m.key, json(m.fields) from members as m, json_tree(m.fields) f`,
  );
  // a union's other branch, and a select within, read their own
  expect(renamed(`select id from doc_a union all select id from b where id in (select id from c)`)).toBe(
    `select key from doc_a union all select id from b where id in (select id from c)`,
  );
  expect(renamed(`select d.id from doc_a d union all select d.id from item d`)).toBe(
    `select d.key from doc_a d union all select d.id from item d`,
  );
  // what reads every doc's is `docs` now, and so is it read
  expect(renamed(`select distinct doc from document where id = 1; drop view if exists document`)).toBe(
    `select distinct doc from docs where key = 1; drop view if exists docs`,
  );
});

test("words are kept as they are, but an op an agent is shown; and it is said once", () => {
  const sql = `-- each id and body of a doc
select 'the id and the body', "id" from doc_skill;
select a.who, 'skill', 'a-word', 'lists', json_object('text', '- Add one: \`add_thing {"doc": "list/1", "kind": "an-item", "body": {"text": "x"}}\`.
- Tick it: \`edit_thing {"doc": "list/1", "kind": "an-item", "id": 2, "body": {"done": 1}}\`.
- A field called "id": in a bag, as {"id": 3}, is the app''s.') from asks a`;
  const now = renamed(sql);
  expect(now).toBe(
    sql
      .replace(`"kind": "an-item", "body": {"text"`, `"kind": "an-item", "fields": {"text"`)
      .replace(`"id": 2, "body": {"done"`, `"key": 2, "fields": {"done"`),
  );
  expect(renamed(now)).toBe(now);
  expect(renamedWords(`- \`add_thing {"kind": "a-task", "body": {}}\`\n- {"id": 1, "body": 2}`)).toBe(
    `- \`add_thing {"kind": "a-task", "fields": {}}\`\n- {"id": 1, "body": 2}`,
  );
});

test("a store whose assemblies say id and body is brought forward once: each doc says what it did", () => {
  const db = new Database(":memory:");
  db.run(`pragma foreign_keys = on`);
  const first = assemblies(db, "");
  members(db, first.sql, { root: "foo" });
  // lists, as an assembly kept it before todo 91, approved; an agent's words; and one waiting
  db.run(`insert into assembly (says, by, approved, approver, turn) values ('lists', 1, '2026-12-01T00:00:00Z', 1, 1)`);
  db.run(`insert into assembly_code values (1, 'lists.sql', ?), (1, 'lists.md', ?), (1, 'an-item.js', ?)`, [
    old,
    `Add one: \`add_thing {"doc": "lists", "kind": "a-list", "body": {"name": "x"}}\``,
    `const body = document.body;`,
  ]);
  db.run(`insert into assembly_live (name, assembly) values ('lists.sql', 1), ('lists.md', 1), ('an-item.js', 1)`);
  db.run(`insert into assembly (says, by, tried) values ('waiting', 1, 'tried before')`);
  db.run(`insert into assembly_code values (2, 'x.sql', 'select id, body from doc_lists')`);
  db.run(`delete from brought_forward where step = 'things say key and fields'`);

  // started again: brought forward, and every doc read as it was
  const again = assemblies(db, "");
  members(db, again.sql, { root: "foo" });
  const s = lightsail(db);
  db.run(`insert into list (name, maker) values ('Shopping', 1); insert into item (list, text) values (1, 'milk')`);
  expect(s.open(1, "lists")).toEqual([
    { kind: "a-list", key: 1, fields: { name: "Shopping", by: "Root", mine: 1, colour: 1 } },
  ]);
  expect(s.open(1, "list/1").map(({ kind, key }) => [kind, key])).toEqual([
    ["the-list", 1],
    ["an-item", 1],
  ]);
  s.write(1, { doc: "list/1", kind: "an-item", key: 1, fields: { text: "oat milk" } });
  expect(db.query(`select text from item`).get()).toEqual({ text: "oat milk" });
  const code = (name: string) =>
    db.query<{ code: string }, [string]>(`select code from assembly_code where name = ?`).get(name)!.code;
  expect(code("lists.md")).toContain(`"fields": {"name": "x"}`);
  // a web component is the app's: its words are its own
  expect(code("an-item.js")).toBe(`const body = document.body;`);
  expect(code("x.sql")).toBe(`select key, fields from doc_lists`);
  // what waits was tried before: it is tried again
  expect(db.query(`select tried from assembly where id = 2`).get()).toEqual({ tried: null });
  // and once: started again, nothing is said anew
  db.run(`update assembly_code set code = 'select 1' where name = 'x.sql'`);
  assemblies(db, "");
  expect(code("x.sql")).toBe(`select 1`);
});
