// `catboat/undo` & `catboat/the-undo`: each member's steps, taken back and put again by patches that say what they expect.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { No, Unchanged } from "catboat";
import { attachUndo, undo, undoOptionsOf } from "catboat/undo";

import { joinCopy } from "../../../src/runtime/feature.ts";
import type { Catboat } from "../../../src/runtime/loop.ts";
import { keeping } from "../features/history/keeping.ts";
import { household } from "../features/people/household.ts";
import { PRIORITY_SQL, PRIORITY_TABLES, REDO, UNDO } from "./priorities.ts";

test("add -> edit -> remove -> undo x3 -> redo x3 with key reassignment, done restoration, and redo tail clearing", async () => {
  const db = new Database(":memory:");
  db.run(PRIORITY_TABLES);
  db.run(`insert into list (id, name) values (1, 'Shop')`);
  const { s } = keeping(PRIORITY_SQL, { db, root: "foo", undo: { max: 3 } });

  // Add, edit (sets done=1), remove
  await s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Eggs" } });
  const key1 = (await s.read(1, "list/1"))[0]!.key as number;
  await s.write(1, { doc: "list/1", kind: "an-item", key: key1, fields: { done: 1, priority: "High" } });
  await s.write(1, { doc: "list/1", kind: "an-item", key: key1, fields: null });
  expect(await s.read(1, "list/1")).toEqual([]);
  expect((await s.read(1, "undo"))[0]?.fields).toEqual({
    undo: 3,
    redo: 0,
    last: "list/1",
    next: null,
    lastBy: null,
    nextBy: null,
    lastId: expect.any(Number),
    nextId: null,
  });

  // Undo remove -> restores text, done=1, priority=High
  await s.write(1, UNDO);
  const restored = (await s.read(1, "list/1"))[0]!;
  expect(restored.fields).toEqual({ text: "Eggs", done: 1, priority: "High" });

  // Undo edit -> reverts to done=0, priority=Normal (tracks key even if reassigned)
  await s.write(1, UNDO);
  expect((await s.read(1, "list/1"))[0]!.fields).toEqual({ text: "Eggs", done: 0, priority: "Normal" });

  // Undo add -> removes item
  await s.write(1, UNDO);
  expect(await s.read(1, "list/1")).toEqual([]);
  expect((await s.read(1, "undo"))[0]?.fields).toEqual({
    undo: 0,
    redo: 3,
    last: null,
    next: "list/1",
    lastBy: null,
    nextBy: null,
    lastId: null,
    nextId: expect.any(Number),
  });

  // Redo add -> item gets a new key when sqlite sequence moves; redo edit & remove follow the reassigned key
  db.run(`insert into item (id, list, text) values (?, 1, 'Spacer')`, [key1 + 10]);
  await s.write(1, REDO);
  const eggs = (await s.read(1, "list/1")).find((t) => t.fields!.text === "Eggs")!;
  expect(eggs.key).not.toBe(key1);
  await s.write(1, REDO);
  expect((await s.read(1, "list/1")).find((t) => t.key === eggs.key)?.fields).toEqual({
    text: "Eggs",
    done: 1,
    priority: "High",
  });
  await s.write(1, REDO);
  expect((await s.read(1, "list/1")).find((t) => t.fields!.text === "Eggs")).toBeUndefined();

  // Undo remove, then make a new write -> clears redo tail and caps stack at max=3
  await s.write(1, UNDO);
  await s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Jam" } });
  expect((await s.read(1, "undo"))[0]?.fields).toEqual({
    undo: 3,
    redo: 0,
    last: "list/1",
    next: null,
    lastBy: null,
    nextBy: null,
    lastId: expect.any(Number),
    nextId: null,
  });
  await s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Butter" } });
  expect((await s.read(1, "undo"))[0]?.fields).toEqual({
    undo: 3,
    redo: 0,
    last: "list/1",
    next: null,
    lastBy: null,
    nextBy: null,
    lastId: expect.any(Number),
    nextId: null,
  });

  // Undo/redo conflicts on add/remove entries spend the refused entry so the step beneath it can still be undone
  const butter = (await s.read(1, "list/1")).find((t) => t.fields!.text === "Butter")!;
  await s.write(1, { doc: "list/1", kind: "an-item", key: butter.key, fields: { done: 1 } });
  await s.write(1, UNDO);
  db.run(`update item set done = 1 where id = ?`, [butter.key]);
  await expect(s.write(1, UNDO)).rejects.toThrow("that can't be undone any more");

  // Delete entry before edit undo -> sweeps gone edit and undoes Jam beneath it
  await s.write(1, { doc: "list/1", kind: "an-item", key: butter.key, fields: { text: "Salted Butter" } });
  db.run(`delete from item where id = ?`, [butter.key]);
  await s.write(1, UNDO);
  expect((await s.read(1, "list/1")).some((t) => t.fields?.text === "Jam")).toBe(false);

  db.close();
});

test("an edit by patch is undone by the fields it names, a move's from among them, and one of the whole by all", async () => {
  const db = new Database(":memory:");
  db.run(PRIORITY_TABLES);
  db.run(`insert into list (id, name) values (1, 'Shop')`);
  const { s } = keeping(PRIORITY_SQL, { db, root: "foo", undo: true });
  await s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Eggs", priority: "High" } });
  const key = (await s.read(1, "list/1"))[0]!.key as number;
  const fields = async () => (await s.read(1, "list/1"))[0]!.fields;
  const patch = (...ops: object[]) => s.write(1, { doc: "list/1", kind: "an-item", key, patch: ops as never });
  await patch({ op: "move", from: "/priority", path: "/text" });
  expect(await fields()).toEqual({ text: "High", done: 0, priority: "High" });
  await patch({ op: "replace", path: "", value: { text: "Tea", done: 1, priority: "Low" } });
  expect(await fields()).toEqual({ text: "Tea", done: 1, priority: "Low" });
  await s.write(1, UNDO);
  expect(await fields()).toEqual({ text: "High", done: 0, priority: "High" });
  await s.write(1, UNDO);
  expect(await fields()).toEqual({ text: "Eggs", done: 0, priority: "High" });
  await s.write(1, REDO);
  await s.write(1, REDO);
  expect(await fields()).toEqual({ text: "Tea", done: 1, priority: "Low" });
  db.close();
});

test("validation, skipped docs, irreversible writes, savepoint fallback, and edge branches", async () => {
  expect(() => keeping("", { undo: { max: 0 } })).toThrow("undo max is a whole number above zero");

  const db = new Database(":memory:");
  db.run(`
    create table note (id integer primary key, body text, extra text default '', locked integer default 0);
    create table ro (id integer primary key, label text);
    insert into ro (id, label) values (1, 'fixed');
  `);
  const sqlFn = () => `
    create view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id,
        case when n.locked = 2 then null else json_object('body', n.body, 'extra', n.extra) end
      from asks a join note n on n.locked <> 1;
    create view doc_ro (who, doc, kind, key, fields) as
      select a.who, 'ro', 'a-ro', r.id, json_object('label', r.label) from asks a join ro r;
    create view doc_ghost (who, doc, kind, key, fields) as
      select a.who, 'ghost', 'a-ghost', 1, json_object('x', 1) from asks a where 0;
    create trigger add_note instead of insert on doc_notes when new.kind = 'a-note' begin
      insert into note (body, extra, locked) values (
        new.fields ->> 'body',
        case when new.fields ->> 'body' = 'reset-extra' then 'fresh' else coalesce(new.fields ->> 'extra', '') end,
        coalesce(new.fields ->> 'locked', 0)
      );
      insert into note (body) select (new.fields ->> 'body') || '2' where new.fields ->> 'pair' = 1;
    end;
    create trigger edit_note instead of update on doc_notes when new.kind = 'a-note' begin
      select raise(abort, 'extra locked') where new.fields ->> 'extra' = 'locked-val';
      update note set
        body = new.fields ->> 'body',
        extra = case when new.fields ->> 'body' = 'noop' then extra else coalesce(new.fields ->> 'extra', extra) end,
        locked = coalesce(new.fields ->> 'locked', locked)
      where id = old.key and (
        body is not new.fields ->> 'body'
        or extra is not new.fields ->> 'extra'
        or locked is not coalesce(new.fields ->> 'locked', locked)
      );
    end;
    create trigger drop_note instead of delete on doc_notes when old.kind = 'a-note' begin
      delete from note where id = old.key and coalesce(old.fields ->> 'body', '') <> 'keep';
      update note set body = 'kept' where id = old.key and old.fields ->> 'body' = 'keep';
    end;
    create trigger edit_ghost instead of update on doc_ghost begin
      select 1;
    end;
  `;
  const u = undo(db, sqlFn);
  const { s } = household(u.sql, { db });
  u.serve(s);
  expect(undoOptionsOf(s)?.max).toBe(50);

  expect(() => attachUndo(s, { max: -1 })).toThrow("undo max is a whole number above zero");

  // Wrong kind/patch/fields/key on doc_undo -> Unchanged
  await expect(s.write(1, { doc: "undo", kind: "other", fields: { step: "undo" } })).rejects.toThrow(Unchanged);
  await expect(
    s.write(1, { doc: "undo", kind: "the-undo", key: 1, patch: [{ op: "replace", path: "/step", value: "undo" }] }),
  ).rejects.toThrow(Unchanged);
  await expect(s.write(1, { doc: "undo", kind: "the-undo", fields: null })).rejects.toThrow(Unchanged);
  await expect(s.write(1, { doc: "undo", kind: "the-undo", key: 999, fields: { step: "undo" } })).rejects.toThrow(
    Unchanged,
  );
  await expect(s.write(1, { doc: "undo", kind: "the-undo", fields: { step: "bogus" } })).rejects.toThrow(
    'write {"step": "undo"} or {"step": "redo"} to undo',
  );
  await expect(s.write(1, UNDO)).rejects.toThrow("nothing to undo");
  await expect(s.write(1, REDO)).rejects.toThrow("nothing to redo");

  // Skipped doc (members) records nothing
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  expect(await s.read(1, "undo")).toEqual([]);

  // Multi-row add is skipped; edit of non-existent row skipped; soft-delete keeping row skipped; hiding edit skipped
  await s.write(1, { doc: "notes", kind: "a-note", fields: { body: "pair", pair: 1 } });
  await s.write(1, { doc: "notes", kind: "a-note", fields: { body: "keep" } });
  const keepId = db.query<{ id: number }, []>(`select max(id) id from note`).get()!.id;
  await s.write(1, { doc: "notes", kind: "a-note", key: keepId, fields: null });
  expect(db.query<{ body: string }, [number]>(`select body from note where id = ?`).get(keepId)?.body).toBe("kept");

  // Action-style edit producing no field diff is skipped
  await s.write(1, { doc: "notes", kind: "a-note", key: keepId, fields: { body: "noop" } });
  db.run(`delete from catboat_undo`);

  // Edit that hides row from view is skipped
  await s.write(1, { doc: "notes", kind: "a-note", key: keepId, fields: { locked: 1 } });
  expect(await s.read(1, "undo")).toEqual([]);

  // Write to missing row is ignored by recorded()
  await expect(s.write(1, { doc: "notes", kind: "a-note", key: 9999, fields: { body: "ghost" } })).rejects.toThrow(
    Unchanged,
  );

  // Remove -> undo savepoint fallback when post-insert restore patch fails
  db.run(`insert into note (id, body, extra, locked) values (50, 'reset-extra', 'locked-val', 0)`);
  await s.write(1, { doc: "notes", kind: "a-note", key: 50, fields: null });
  await s.write(1, UNDO);
  const afterFallback = (await s.read(1, "notes")).find((t) => (t.fields as { body: string }).body === "reset-extra")!;
  expect(afterFallback.fields).toEqual({ body: "reset-extra", extra: "fresh" });

  // Irreversible entry: missing view, read-only view (cannot modify), missing row, and 0-change trigger
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values
    ('1', 'missing', 'a-x', 1, 'edit', '[]', '[]')`);
  await expect(s.write(1, UNDO)).rejects.toThrow("that can't be undone any more");
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values
    ('1', 'ro', 'a-ro', 1, 'edit', '[{"op":"replace","path":"/label","value":"other"}]', '[{"op":"replace","path":"/label","value":"fixed"}]')`);
  await expect(s.write(1, UNDO)).rejects.toThrow("that can't be undone any more");
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values
    ('1', 'ghost', 'a-ghost', 1, 'edit', '[]', '[]')`);
  await expect(s.write(1, UNDO)).rejects.toThrow("that can't be undone any more");
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values
    ('1', 'notes', 'a-note', ${keepId}, 'edit', '[]', '[]')`);
  db.run(`update note set locked = 0 where id = ?`, [keepId]);
  await expect(s.write(1, UNDO)).rejects.toThrow("that can't be undone any more");

  // Null-fields row covers `?? "{}"` fallback branches cleanly
  db.run(`delete from catboat_undo`);
  await s.write(1, { doc: "notes", kind: "a-note", fields: { body: "null-row", locked: 2 } });
  const nullId = db.query<{ id: number }, []>(`select max(id) id from note`).get()!.id;
  await s.write(1, { doc: "notes", kind: "a-note", key: nullId, fields: null });
  await s.write(1, UNDO);
  // redo with 2 rows added simultaneously hits added.length !== 1 branch
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data, undone) values
    ('1', 'notes', 'a-note', 900, 'add', '{}', '{"body":"dup","pair":1}', 1)`);
  await s.write(1, REDO);

  db.run(`delete from catboat_undo`);
  await s.write(1, { doc: "notes", kind: "a-note", fields: { body: "async-ok" } });
  expect((await s.read(1, "undo"))[0]?.fields).toEqual({
    undo: 1,
    redo: 0,
    last: "notes",
    next: null,
    lastBy: null,
    nextBy: null,
    lastId: expect.any(Number),
    nextId: null,
  });
  db.close();
});

test("review mends: absence precondition on add ops, bounded key reassignment, merged DEFAULT_SKIP, and savepoint rollback", async () => {
  const db = new Database(":memory:");
  db.run(`
    create table item (id integer primary key, text text not null, note text, hidden integer not null default 0);
  `);
  const sql = `
    create view doc_items (who, doc, kind, key, fields) as
      select a.who, 'items', 'an-item', i.id,
        case when i.note is null then json_object('text', i.text) else json_object('text', i.text, 'note', i.note) end
      from asks a join item i on i.hidden = 0;
    create view doc_needs (who, doc, kind, key, fields) as
      select a.who, 'needs', 'a-need', i.id, json_object('met', i.note is not null) from asks a join item i;
    create trigger use_need instead of update on doc_needs begin
      update item set note = 'met' where id = old.key;
    end;
    create trigger add_item instead of insert on doc_items when new.kind = 'an-item' begin
      insert into item (text, note) values (new.fields ->> 'text', new.fields ->> 'note');
    end;
    create trigger edit_item instead of update on doc_items when new.kind = 'an-item' begin
      select raise(abort, 'boom-sql') where new.fields ->> 'text' = 'boom';
      update item set
        text = case when new.fields ->> 'text' = 'hide-me' then text else new.fields ->> 'text' end,
        note = new.fields ->> 'note',
        hidden = case when new.fields ->> 'text' = 'hide-me' then 1 else hidden end
      where id = old.key;
    end;
    create trigger drop_item instead of delete on doc_items when old.kind = 'an-item' begin
      delete from item where id = old.key;
    end;
  `;
  const { s } = keeping(sql, { db, root: "ann", undo: { max: 10, skip: ["scratch"] } });

  // DEFAULT_SKIP is merged with custom skip (members stays skipped).
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bo" } });
  expect(await s.read(1, "undo")).toEqual([]);
  // a need set up is the cells it made, not a step of its own: one naming a field it keeps isn't recorded either
  db.run(`insert into item (text) values ('need')`);
  await s.write(1, { doc: "needs", kind: "a-need", key: 1, fields: { use: "mine", met: true } });
  expect(await s.read(1, "undo")).toEqual([]);
  db.run(`delete from item`);

  // Absence precondition prevents undo from overwriting a concurrently added field.
  await s.write(1, { doc: "items", kind: "an-item", fields: { text: "Tea", note: "old" } });
  const id1 = (await s.read(1, "items"))[0]!.key as number;
  await s.write(1, { doc: "items", kind: "an-item", key: id1, fields: { note: null } });
  // Bo concurrently sets note to "NEW" (missing -> present).
  await s.write(2, { doc: "items", kind: "an-item", key: id1, fields: { note: "NEW" } });
  await expect(s.write(1, UNDO)).rejects.toThrow("that can't be undone any more");
  expect((await s.read(1, "items")).find((t) => t.key === id1)?.fields).toEqual({ text: "Tea", note: "NEW" });

  // Bounded key reassignment: SQLite reuses deleted PK 1 for Bo's item "B"; Ann's undo/redo keeps A and B distinct.
  db.run(`delete from catboat_undo; delete from item;`);
  await s.write(1, { doc: "items", kind: "an-item", fields: { text: "A" } });
  const aId = (await s.read(1, "items"))[0]!.key as number;
  await s.write(1, { doc: "items", kind: "an-item", key: aId, fields: null });
  await s.write(2, { doc: "items", kind: "an-item", fields: { text: "B" } });
  const bId = (await s.read(1, "items"))[0]!.key as number;
  expect(bId).toBe(aId);
  await s.write(1, { doc: "items", kind: "an-item", key: bId, fields: { note: "mark" } });
  await s.write(1, UNDO); // reverts B's note
  await s.write(1, UNDO); // restores A with reassigned key (aId + 1)
  const aRestored = (await s.read(1, "items")).find((t) => t.fields!.text === "A")!;
  expect(aRestored.key).not.toBe(bId);
  await s.write(1, REDO); // removes A
  await s.write(1, REDO); // reapplies note="mark" to B (still bId, NOT aRestored.key!)
  expect((await s.read(1, "items")).find((t) => t.key === bId)?.fields).toEqual({ text: "B", note: "mark" });

  // Redo add with key reassignment only updates its own lifetime segment.
  await s.write(1, UNDO);
  await s.write(1, UNDO);
  await s.write(1, UNDO);
  db.run(`insert into item (id, text) values (99, 'Spacer')`);
  await s.write(1, REDO);
  expect((await s.read(1, "items")).some((t) => t.fields!.text === "A")).toBe(true);

  // remove-undo savepoint rolls back when restore patch hides the row from the view.
  db.run(`delete from catboat_undo`);
  db.run(`insert into item (id, text, note, hidden) values (200, 'hide-me', 'extra', 0)`);
  await s.write(1, { doc: "items", kind: "an-item", key: 200, fields: null });
  // Make trigger insert only text ('hide-me') so restore patch sets note='extra' and hides row
  db.run(`drop trigger add_item;
    create trigger add_item instead of insert on doc_items when new.kind = 'an-item' begin
      insert into item (text) values (new.fields ->> 'text');
    end;`);
  await s.write(1, UNDO);
  const stillVisible = (await s.read(1, "items")).find((t) => t.fields!.text === "hide-me");
  expect(stillVisible).toBeDefined();
  expect(stillVisible!.fields).toEqual({ text: "hide-me" });

  // remove-undo savepoint rethrows non-app errors instead of swallowing them.
  db.run(`delete from catboat_undo`);
  db.run(`insert into item (id, text, note, hidden) values (201, 'err', 'extra', 0)`);
  await s.write(1, { doc: "items", kind: "an-item", key: 201, fields: null });
  db.run(`drop trigger edit_item;
    create trigger edit_item instead of update on doc_items when new.kind = 'an-item' begin
      update item set text = null where id = old.key;
    end;`);
  await expect(s.write(1, UNDO)).rejects.toThrow("that couldn't be written");
  db.close();
});

test("hooks & trail on replay, cross-member remove spending, member/agent cleanup, and canReverse", async () => {
  const db = new Database(":memory:");
  db.run(`
    create table item (id integer primary key, text text not null);
    create table only_add (id integer primary key, name text not null);
    create table generic (id integer primary key, val text not null);
  `);
  const sql = `
    create view doc_items (who, doc, kind, key, fields) as
      select a.who, 'items', 'an-item', i.id, json_object('text', i.text) from asks a join item i
      union all
      select a.who, 'items', 'an-only', o.id, json_object('name', o.name) from asks a join only_add o;
    create view doc_gen (who, doc, kind, key, fields) as
      select a.who, 'gen', 'a-gen', g.id, json_object('val', g.val) from asks a join generic g;
    create trigger add_item instead of insert on doc_items when new.kind = 'an-item' begin
      insert into item (text) values (new.fields ->> 'text');
    end;
    create trigger edit_item instead of update on doc_items when new.kind = 'an-item' begin
      update item set text = new.fields ->> 'text' where id = old.key;
    end;
    create trigger drop_item instead of delete on doc_items when old.kind = 'an-item' begin
      delete from item where id = old.key;
    end;
    create trigger add_only instead of insert on doc_items when new.kind in ('an-only') begin
      insert into only_add (name) values (new.fields ->> 'name');
    end;
    create trigger edit_only instead of update on doc_items when new.kind in ('an-only', 'other') begin
      update only_add set name = new.fields ->> 'name' where id = old.key;
    end;
    create trigger gen_in instead of insert on doc_gen begin
      insert into generic (val) select new.fields ->> 'val' where new.kind = 'a-gen';
    end;
    create trigger gen_del instead of delete on doc_gen begin
      delete from generic where id = old.key and old.kind = 'a-gen';
    end;
  `;
  const { s } = keeping(sql, { db, root: "ann", trail: true, undo: true });
  const aroundCalls: string[] = [];
  s.around((_me, w, run) => {
    aroundCalls.push(`${w.doc}:${w.kind}`);
    return run();
  });

  // canReverse skips add/edit/remove with no matching reverse trigger, while allowing `in (...)` and generic triggers.
  await s.write(1, { doc: "items", kind: "an-only", fields: { name: "OneWay" } });
  expect(await s.read(1, "undo")).toEqual([]);
  const onlyId = (await s.read(1, "items")).find((t) => t.kind === "an-only")!.key as number;
  await s.write(1, { doc: "items", kind: "an-only", key: onlyId, fields: { name: "OneWay2" } });
  expect((await s.read(1, "undo"))[0]?.fields).toMatchObject({ undo: 1 });
  await s.write(1, UNDO);
  await s.write(1, { doc: "gen", kind: "a-gen", fields: { val: "Generic" } });
  expect((await s.read(1, "undo"))[0]?.fields).toMatchObject({ undo: 1 });
  await s.write(1, UNDO);
  expect(await s.read(1, "gen")).toEqual([]);

  // Replay runs s.around hooks and records the real target in catboat_trail (never doc: "undo").
  db.run(`delete from catboat_trail; delete from catboat_undo;`);
  aroundCalls.length = 0;
  await s.write(1, { doc: "items", kind: "an-item", fields: { text: "Bread" } });
  const id = (await s.read(1, "items")).find((t) => t.kind === "an-item")!.key as number;
  await s.write(1, { doc: "items", kind: "an-item", key: id, fields: { text: "Rye" } });
  aroundCalls.length = 0;
  await s.write(1, UNDO);
  expect(aroundCalls).toEqual(["undo:the-undo", "items:an-item"]);
  const trailRows = db
    .query<{ doc: string; kind: string; key: number; op: string }, []>(
      `select doc, kind, key, op from catboat_trail order by id desc limit 1`,
    )
    .all();
  expect(trailRows).toEqual([{ doc: "items", kind: "an-item", key: id, op: "edit" }]);
  expect(db.query<{ n: number }, []>(`select count(*) n from catboat_trail where doc = 'undo'`).get()!.n).toBe(0);

  // Refused step is spent, leaving the earlier step undoable beneath it.
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bo" } });
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Cy" } });
  await s.write(1, { doc: "items", kind: "an-item", fields: { text: "First" } });
  await s.write(1, { doc: "items", kind: "an-item", key: id, fields: { text: "AnnEdit" } });
  await s.write(2, { doc: "items", kind: "an-item", key: id, fields: { text: "BoEdit" } });
  await expect(s.write(1, UNDO)).rejects.toThrow("that can't be undone any more");
  await s.write(1, UNDO); // Earlier "First" add beneath the spent conflict is now undoable!
  expect((await s.read(1, "items")).some((t) => t.fields?.text === "First")).toBe(false);

  // Cross-member remove spends Ann's steps on that key so Ann can't overwrite Cy's reused PK.
  db.run(`delete from catboat_undo; delete from item;`);
  await s.write(1, { doc: "items", kind: "an-item", fields: { text: "Keep" } });
  await s.write(1, { doc: "items", kind: "an-item", fields: { text: "Bread" } });
  const sharedId = (await s.read(1, "items")).find((t) => t.fields?.text === "Bread")!.key as number;
  await s.write(1, { doc: "items", kind: "an-item", key: sharedId, fields: { text: "Rye" } });
  await s.write(2, { doc: "items", kind: "an-item", key: sharedId, fields: null });
  await s.write(3, { doc: "items", kind: "an-item", fields: { text: "Rye" } });
  expect((await s.read(1, "undo"))[0]?.fields).toMatchObject({ undo: 1 }); // Both of Ann's sharedId entries spent; "Keep" remains
  await s.write(1, UNDO);
  expect((await s.read(1, "items")).map((t) => t.fields?.text)).toEqual(["Rye"]);

  // Removing a member clears their undo entries and their agent links' undo entries; deleting an agent link gives its steps to its member.
  await s.write(2, { doc: "members", kind: "a-link", fields: { name: "BoBot" } });
  const linkId = (await s.read(2, "members")).find((t) => t.kind === "a-link")!.key as number;
  await s.write(`agent/${linkId}`, { doc: "items", kind: "an-item", fields: { text: "AgentNote" } });
  expect(
    db.query<{ n: number }, [string]>(`select count(*) n from catboat_undo where who = ?`).get(`agent/${linkId}`)!.n,
  ).toBe(1);
  await s.write(2, { doc: "members", kind: "a-link", key: linkId, fields: null });
  expect(
    db.query<{ n: number }, [string]>(`select count(*) n from catboat_undo where who = ?`).get(`agent/${linkId}`)!.n,
  ).toBe(0);
  await s.write(2, { doc: "members", kind: "a-link", fields: { name: "BoBot2" } });
  const linkId2 = (await s.read(2, "members")).find((t) => t.kind === "a-link")!.key as number;
  await s.write(`agent/${linkId2}`, { doc: "items", kind: "an-item", fields: { text: "AgentNote2" } });
  await s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  expect(
    db.query<{ n: number }, []>(`select count(*) n from catboat_undo where who in ('2', 'agent/${linkId2}')`).get()!.n,
  ).toBe(0);
  db.close();
});

test("replayed remove spends others, wrong-kind insert refused, store error spent, cascade sweep, savepoint probe, transient refusal kept", async () => {
  const db = new Database(":memory:");
  db.run(`
    pragma foreign_keys = on;
    create table list (id integer primary key, name text not null);
    create table item (id integer primary key, list integer not null references list on delete cascade, text text not null unique);
    create table tag (id integer primary key, label text not null);
    insert into list (id, name) values (1, 'Shop');
  `);
  const sql = `
    create view doc_items (who, doc, kind, key, fields) as
      select a.who, 'items', 'the-list', l.id, json_object('name', l.name) from asks a join list l
      union all
      select a.who, 'items', 'an-item', i.id, json_object('list', i.list, 'text', i.text) from asks a join item i
      union all
      select a.who, 'items', 'a-tag', t.id, json_object('label', t.label) from asks a join tag t;
    create trigger add_item instead of insert on doc_items when new.kind = 'an-item' begin
      insert into item (list, text) values (coalesce(new.fields ->> 'list', 1), new.fields ->> 'text');
    end;
    create trigger add_not_tag instead of insert on doc_items when not (new.kind = 'a-tag') begin
      select 1;
    end;
    create trigger add_tag instead of insert on doc_items when new.kind = 'a-tag' begin
      insert into tag (label) values (new.fields ->> 'label');
    end;
    create trigger drop_tag instead of delete on doc_items when old.kind = 'a-tag' begin
      delete from tag where id = old.key;
    end;
    create trigger edit_item instead of update on doc_items when new.kind = 'an-item' begin
      update item set text = new.fields ->> 'text' where id = old.key;
    end;
    create trigger drop_item instead of delete on doc_items when old.kind = 'an-item' begin
      delete from item where id = old.key;
    end;
    create trigger drop_list instead of delete on doc_items when old.kind = 'the-list' begin
      delete from list where id = old.key;
    end;
  `;
  const { s } = keeping(sql, { db, root: "ann", undo: true });
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bo" } });
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Cy" } });

  // Replayed remove (Ann undoes her add) spends Bo's steps on that key so Bo can't touch Cy's reused PK.
  await s.write(1, { doc: "items", kind: "an-item", fields: { text: "Bread" } });
  const breadId = (await s.read(1, "items")).find((t) => t.kind === "an-item")!.key as number;
  await s.write(2, { doc: "items", kind: "an-item", key: breadId, fields: { text: "Toast" } });
  await s.write(2, { doc: "items", kind: "an-item", key: breadId, fields: { text: "Bread" } });
  await s.write(1, UNDO);
  await s.write(3, { doc: "items", kind: "an-item", fields: { text: "Bread" } });
  expect(await s.read(2, "undo")).toEqual([]);

  // Undo of remove that creates no row of its kind is refused, rolled back, and spent.
  db.run(
    `delete from catboat_undo; delete from item; delete from tag; insert into tag (id, label) values (7, 'urgent');`,
  );
  await s.write(1, { doc: "items", kind: "a-tag", key: 7, fields: null });
  db.run(`drop trigger add_tag;
    create trigger add_tag instead of insert on doc_items when new.kind = 'a-tag' begin
      insert into item (list, text) values (1, new.fields ->> 'label');
    end;`);
  await expect(s.write(1, UNDO)).rejects.toThrow("that can't be undone any more");
  expect((await s.read(1, "items")).filter((t) => t.kind === "an-item")).toEqual([]);
  expect(await s.read(1, "undo")).toEqual([]);

  // Savepoint probe handles `when not (new.kind = 'a-tag')` accurately (a-tag insert still probes via add_tag).
  db.run(`drop trigger add_tag;
    create trigger add_tag instead of insert on doc_items when new.kind = 'a-tag' begin
      insert into tag (label) values (new.fields ->> 'label');
    end;
    insert into tag (id, label) values (8, 'keep-tag');`);
  await s.write(1, { doc: "items", kind: "a-tag", key: 8, fields: null });
  expect((await s.read(1, "undo"))[0]?.fields).toMatchObject({ undo: 1 });
  db.run(`delete from catboat_undo`);

  // UNIQUE store error during replay spends the step and logs/returns "that couldn't be written".
  await s.write(1, { doc: "items", kind: "an-item", fields: { text: "Milk" } });
  const milkId = (await s.read(1, "items")).find((t) => t.fields?.text === "Milk")!.key as number;
  await s.write(1, { doc: "items", kind: "an-item", key: milkId, fields: null });
  await s.write(2, { doc: "items", kind: "an-item", fields: { text: "Milk" } });
  await expect(s.write(1, UNDO)).rejects.toThrow("that couldn't be written");
  expect((await s.read(1, "undo"))[0]?.fields).toMatchObject({ undo: 1 }); // remove spent; add stays beneath it

  // Deleting a list clears cascade-deleted item steps immediately; direct DB deletes sweep in one press.
  db.run(`delete from catboat_undo; delete from item;`);
  await s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "A" } });
  await s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "B" } });
  await s.write(1, { doc: "items", kind: "the-list", key: 1, fields: null });
  expect(await s.read(1, "undo")).toEqual([]);
  db.run(`insert into list (id, name) values (1, 'Shop')`);
  await s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "Live" } });
  await s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "Gone1" } });
  await s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "Gone2" } });
  db.run(`delete from item where text in ('Gone1', 'Gone2')`);
  await s.write(1, UNDO); // One press sweeps Gone2 and Gone1, then undoes Live!
  expect((await s.read(1, "items")).filter((t) => t.kind === "an-item")).toEqual([]);

  // Transient app refusal from s.around keeps the step and returns the app's own words.
  let locked = false;
  s.around((_me, w, run) => {
    if (locked && w.doc === "items") throw new No("locked for now");
    return run();
  });
  db.run(`delete from catboat_undo; delete from item;`);
  await s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "Temp" } });
  locked = true;
  await expect(s.write(1, UNDO)).rejects.toThrow("locked for now");
  expect((await s.read(1, "undo"))[0]?.fields).toMatchObject({ undo: 1 });
  locked = false;
  await s.write(1, UNDO);
  expect((await s.read(1, "items")).filter((t) => t.kind === "an-item")).toEqual([]);
  db.close();
});

test("a store from before steps kept an agent's name is brought forward, its steps as they were", async () => {
  const db = new Database(":memory:");
  const sql = `create view doc_n (who, doc, kind, key, fields) as select who, 'n', 'a-n', 1, '{}' from asks;`;
  db.run(`create table catboat_undo (id integer primary key autoincrement,
    at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), who text not null, doc text not null,
    kind text not null, key, op text not null, undo_data text, redo_data text, undone integer not null default 0)`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data) values ('1', 'n', 'a-n', 1, 'add', '{}')`);
  const { s } = keeping(sql, { db, root: "ann", undo: true });
  expect((await s.read(1, "undo"))[0]?.fields).toMatchObject({ undo: 1, last: "n", lastBy: null });
  db.close();
});

test("undo on each copy of an app skips what it skips in the app, however that was given", async () => {
  const [s, one, another] = [1, 2, 3].map(() => household("", { db: new Database(":memory:") }).s) as [
    Catboat,
    Catboat,
    Catboat,
  ];
  // an iterator, which can be read once
  attachUndo(s, { max: 7, skip: ["draft"].values() });
  await joinCopy(s, one);
  await joinCopy(s, another);
  for (const copy of [one, another]) expect(undoOptionsOf(copy)).toEqual(undoOptionsOf(s));
  expect(undoOptionsOf(another)!.skip).toContain("draft");
});
