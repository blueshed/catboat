// `catboat/undo` & `catboat/the-undo`: each member's steps, taken back and put again by patches that say what they expect.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { No, Unchanged } from "catboat";
import { app, snapshotApp } from "catboat/app";
import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";
import { ConflictError, type ObjectMeta, type ObjectStore } from "catboat/snapshot";
import { attachUndo, undo } from "catboat/undo";

import { write as writeLists } from "../../../../../examples/assemblies/lists.ts";
import { blank } from "../../../../../examples/blank/server.ts";
import { health } from "../../../../../src/store/sqlite/read/view-health.ts";
import { browser, drawn, enter, leave, part, sockets, until } from "../../../../dom.ts";

const UNDO = { doc: "undo", kind: "the-undo", fields: { step: "undo" } };
const REDO = { doc: "undo", kind: "the-undo", fields: { step: "redo" } };

const PRIORITY_TABLES = `
create table list (id integer primary key, name text not null);
create table share (list integer not null references list, member integer not null references member, primary key (list, member));
create table item (
  id integer primary key,
  list integer not null references list,
  text text not null constraint "an item needs words" check (trim(text) <> ''),
  done integer not null default 0 check (done in (0, 1)),
  priority text not null default 'Normal' constraint "priority is High, Normal or Low" check (priority in ('High', 'Normal', 'Low'))
);`;

const PRIORITY_SQL = `
create view sees (who, list) as
  select a.member, l.id from asks a join list l on l.id = 1
  union
  select member, list from share;

create view doc_list (who, doc, kind, key, fields, sort) as
  select a.who, 'list/' || i.list, 'an-item', i.id,
    json_object('text', i.text, 'done', i.done, 'priority', i.priority),
    case i.priority when 'High' then 1 when 'Normal' then 2 else 3 end * 100000 + i.id
  from asks a join sees s on s.who = a.member join item i on i.list = s.list;

create trigger add_item instead of insert on doc_list when new.kind = 'an-item' begin
  insert into item (list, text, done, priority)
  select cast(substr(new.doc, instr(new.doc, '/') + 1) as integer),
    trim(new.fields ->> 'text'),
    coalesce(new.fields ->> 'done', 0),
    coalesce(new.fields ->> 'priority', 'Normal')
  where exists (select 1 from sees where who = (select member from asks where who = new.who)
    and list = cast(substr(new.doc, instr(new.doc, '/') + 1) as integer));
end;

create trigger edit_item instead of update on doc_list when new.kind = 'an-item' begin
  update item set
    text = case when json_type(new.fields, '$.text') is null then text else trim(new.fields ->> 'text') end,
    done = case when json_type(new.fields, '$.done') is null then done else new.fields ->> 'done' end,
    priority = case when json_type(new.fields, '$.priority') is null then priority else new.fields ->> 'priority' end
  where id = old.key and (
    text is not case when json_type(new.fields, '$.text') is null then text else trim(new.fields ->> 'text') end
    or done is not case when json_type(new.fields, '$.done') is null then done else new.fields ->> 'done' end
    or priority is not case when json_type(new.fields, '$.priority') is null then priority else new.fields ->> 'priority' end
  );
end;

create trigger drop_item instead of delete on doc_list when old.kind = 'an-item' begin
  delete from item where id = old.key;
end;`;

type WsMsg = {
  doc?: string;
  kind?: string;
  key?: number | string;
  fields?: Record<string, unknown> | null;
  after?: unknown;
  rev?: string;
  things?: unknown[];
  done?: number;
  no?: string;
};

function memoryObjectStore(): ObjectStore {
  const data = new Map<string, { bytes: Uint8Array; generation: string; opId?: string }>();
  let gen = 0;
  return {
    head(key) {
      const cur = data.get(key);
      return Promise.resolve(cur ? { generation: cur.generation, opId: cur.opId } : null);
    },
    get(key) {
      const cur = data.get(key);
      return Promise.resolve(
        cur ? { generation: cur.generation, opId: cur.opId, bytes: new Uint8Array(cur.bytes) } : null,
      );
    },
    put(key, bytes, opts): Promise<ObjectMeta> {
      const cur = data.get(key);
      if (opts.ifGenerationMatch !== (cur?.generation ?? "0")) return Promise.reject(new ConflictError());
      const next = { bytes: new Uint8Array(bytes), generation: String(++gen), opId: opts.opId };
      data.set(key, next);
      return Promise.resolve({ generation: next.generation, opId: next.opId });
    },
    delete(key, ifGenerationMatch) {
      const cur = data.get(key);
      if (!cur) return Promise.resolve();
      if (cur.generation !== ifGenerationMatch) return Promise.reject(new ConflictError());
      data.delete(key);
      return Promise.resolve();
    },
  };
}

const openWs = (url: string, cookie: string) =>
  new Promise<{ ws: WebSocket; msgs: WsMsg[]; next: (count?: number) => Promise<WsMsg[]> }>((resolve, reject) => {
    const msgs: WsMsg[] = [];
    const waiters: (() => void)[] = [];
    // @ts-expect-error Bun's WebSocket takes headers
    const ws = new WebSocket(url, { headers: { cookie } });
    ws.onmessage = (e) => {
      msgs.push(JSON.parse(String(e.data)) as WsMsg);
      while (waiters.length) waiters.shift()!();
    };
    ws.onerror = () => reject(new Error("ws error"));
    ws.onopen = () =>
      resolve({
        ws,
        msgs,
        async next(count = 1) {
          const out: WsMsg[] = [];
          while (out.length < count) {
            while (!msgs.length) await new Promise<void>((r) => waiters.push(r));
            out.push(msgs.shift()!);
          }
          return out;
        },
      });
  });

const dirs: string[] = [];
const tempDir = (name: string) => {
  const d = mkdtempSync(`${tmpdir()}/${name}-`);
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test("CB-03 Acceptance Test 08: Ann undoes and redoes Tea while Bo raises Milk through MCP (targeted WS deltas)", async () => {
  const db = new Database(":memory:");
  db.run(PRIORITY_TABLES);
  const { s } = app(db, PRIORITY_SQL, { root: "ann-tok", undo: true, mcp: "Priority lists." });
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const at = `http://localhost:${server.port}`;
  const wsAt = `ws://localhost:${server.port}/live`;

  try {
    // Seed members (Ann = 1, Bo = 2) + Bo's agent link, and Shopping (Coffee, Milk, Bread, Tea) + Holiday (Tickets)
    s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bo" } });
    const bo = db.query<{ id: number }, []>(`select id from member where name = 'Bo'`).get()!.id;
    const boLink = db
      .query<{ token: string }, [number]>(`select token from catboat_link where member = ? and label is null`)
      .get(bo)!.token;
    s.write(bo, { doc: "members", kind: "a-link", fields: { name: "BoMCP" } });
    const boAgentPath = s.read(bo, "members").find((t) => t.kind === "a-link")!.fields!.path as string;

    db.run(`insert into list (id, name) values (1, 'Shopping'), (2, 'Holiday')`);
    db.run(`insert into share (list, member) values (1, 1), (1, ?), (2, 1)`, [bo]);
    db.run(
      `insert into item (id, list, text, done, priority) values
        (1, 1, 'Coffee', 0, 'Normal'),
        (2, 1, 'Milk', 0, 'Normal'),
        (3, 1, 'Bread', 0, 'Normal'),
        (4, 1, 'Tea', 0, 'Normal'),
        (5, 2, 'Tickets', 0, 'Normal')`,
    );

    // Ann and Bo open live Shopping pages and Ann opens her undo doc
    const ann = await openWs(wsAt, "link=ann-tok");
    const boWs = await openWs(wsAt, `link=${boLink}`);
    ann.ws.send(JSON.stringify({ open: "list/1" }));
    boWs.ws.send(JSON.stringify({ open: "list/1" }));
    await ann.next(1);
    await boWs.next(1);
    expect(s.list(1)).not.toContain("undo");

    // Ann raises Tea to High (key 4)
    ann.ws.send(JSON.stringify({ doc: "list/1", kind: "an-item", key: 4, fields: { priority: "High" }, mark: 1 }));
    const annAfterTea = await ann.next(2);
    expect(annAfterTea.some((m) => m.done === 1)).toBe(true);
    const annTeaDelta = annAfterTea.find((m) => m.doc === "list/1")!;
    expect(annTeaDelta).toMatchObject({
      doc: "list/1",
      kind: "an-item",
      key: 4,
      fields: { priority: "High" },
      some: 1,
      after: null,
    });
    await boWs.next(1);
    expect(s.list(1)).toContain("undo");
    expect(s.list(bo)).not.toContain("undo");

    // Bo raises Milk (key 2) to High through MCP
    const mcpRes = await fetch(`${at}${boAgentPath}`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "edit_thing",
          arguments: { doc: "list/1", kind: "an-item", key: 2, fields: { priority: "High" } },
        },
      }),
    });
    expect(((await mcpRes.json()) as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    const [annMilk] = await ann.next(1);
    const [boMilk] = await boWs.next(1);
    expect(annMilk).toMatchObject({
      doc: "list/1",
      kind: "an-item",
      key: 2,
      fields: { priority: "High" },
      some: 1,
      after: null,
    });
    expect(boMilk).toMatchObject({
      doc: "list/1",
      kind: "an-item",
      key: 2,
      fields: { priority: "High" },
      some: 1,
      after: null,
    });

    // Ann undoes her last edit (Tea High -> Normal): ONLY 1 targeted delta on list/1 for each page
    ann.ws.send(JSON.stringify({ doc: "undo", kind: "the-undo", fields: { step: "undo" }, mark: 2 }));
    const annUndoMsgs = await ann.next(2);
    const boUndoMsgs = await boWs.next(1);
    expect(annUndoMsgs.some((m) => m.done === 2)).toBe(true);
    const annTeaBack = annUndoMsgs.filter((m) => m.doc === "list/1");
    expect(annTeaBack).toHaveLength(1);
    expect(annTeaBack[0]).toMatchObject({
      kind: "an-item",
      key: 4,
      fields: { priority: "Normal" },
      some: 1,
      after: ["an-item", 3],
    });
    expect(boUndoMsgs[0]).toMatchObject({
      doc: "list/1",
      kind: "an-item",
      key: 4,
      fields: { priority: "Normal" },
      some: 1,
      after: ["an-item", 3],
    });
    expect(s.read(1, "list/1").map((t) => t.fields!.text)).toEqual(["Milk", "Coffee", "Bread", "Tea"]);

    // Ann redoes her edit (Tea Normal -> High, placed AFTER Milk because Milk's key is 2 < 4)
    ann.ws.send(JSON.stringify({ doc: "undo", kind: "the-undo", fields: { step: "redo" }, mark: 3 }));
    const annRedoMsgs = await ann.next(2);
    const boRedoMsgs = await boWs.next(1);
    expect(annRedoMsgs.some((m) => m.done === 3)).toBe(true);
    const annTeaAgain = annRedoMsgs.filter((m) => m.doc === "list/1");
    expect(annTeaAgain).toHaveLength(1);
    expect(annTeaAgain[0]).toMatchObject({
      kind: "an-item",
      key: 4,
      fields: { priority: "High" },
      some: 1,
      after: ["an-item", 2],
    });
    expect(boRedoMsgs[0]).toMatchObject({
      doc: "list/1",
      kind: "an-item",
      key: 4,
      fields: { priority: "High" },
      some: 1,
      after: ["an-item", 2],
    });
    expect(s.read(1, "list/1").map((t) => t.fields!.text)).toEqual(["Milk", "Tea", "Coffee", "Bread"]);
    expect(s.read(bo, "list/1").map((t) => t.fields!.text)).toEqual(["Milk", "Tea", "Coffee", "Bread"]);

    // Non-conflicting concurrent edit on SAME item: Bo ticks Tea done=1; Ann undoes priority High->Normal
    s.write(bo, { doc: "list/1", kind: "an-item", key: 4, fields: { done: 1 } });
    s.write(1, { doc: "undo", kind: "the-undo", key: 1, fields: { step: "undo" } });
    expect(s.read(1, "list/1").find((t) => t.key === 4)?.fields).toEqual({ text: "Tea", done: 1, priority: "Normal" });

    // Conflicting concurrent edit on SAME field: Bo sets Tea priority Low; Ann's redo refuses and is spent
    s.write(bo, { doc: "list/1", kind: "an-item", key: 4, fields: { priority: "Low" } });
    expect(() => s.write(1, { doc: "undo", kind: "the-undo", fields: { step: "redo" } })).toThrow(
      "that can't be redone any more",
    );
    expect(s.read(1, "list/1").find((t) => t.key === 4)?.fields?.priority).toBe("Low");
    expect(s.read(1, "undo")).toEqual([]);

    // doc_undo query plan seeks index catboat_undo_who without full table scan
    expect(health(db, new Set(["doc_undo"]))).toContain("doc_undo: one part, no sort.");
    // and each table is sought: what is asked of one member is no slower for how many there are
    const plan = db
      .query<{ detail: string }, []>(`explain query plan select * from doc_undo where who in (1, '1') and doc = 'undo'`)
      .all()
      .map((r) => r.detail);
    expect(plan.filter((d) => /^SCAN (?!a$|json_each |CONSTANT ROW)|AUTOMATIC|MATERIALIZE/.test(d))).toEqual([]);
    expect(plan.filter((d) => /^SEARCH catboat_undo /.test(d))[0]).toContain("catboat_undo_who (who=? AND undone=?)");

    ann.ws.close();
    boWs.ws.close();
  } finally {
    await server.stop(true);
    db.close();
  }
});

test("add -> edit -> remove -> undo x3 -> redo x3 with key reassignment, done restoration, and redo tail clearing", () => {
  const db = new Database(":memory:");
  db.run(PRIORITY_TABLES);
  db.run(`insert into list (id, name) values (1, 'Shop')`);
  const { s } = app(db, PRIORITY_SQL, { root: "foo", undo: { max: 3 } });

  // Add, edit (sets done=1), remove
  s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Eggs" } });
  const key1 = s.read(1, "list/1")[0]!.key as number;
  s.write(1, { doc: "list/1", kind: "an-item", key: key1, fields: { done: 1, priority: "High" } });
  s.write(1, { doc: "list/1", kind: "an-item", key: key1, fields: null });
  expect(s.read(1, "list/1")).toEqual([]);
  expect(s.read(1, "undo")[0]?.fields).toEqual({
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
  s.write(1, UNDO);
  const restored = s.read(1, "list/1")[0]!;
  expect(restored.fields).toEqual({ text: "Eggs", done: 1, priority: "High" });

  // Undo edit -> reverts to done=0, priority=Normal (tracks key even if reassigned)
  s.write(1, UNDO);
  expect(s.read(1, "list/1")[0]!.fields).toEqual({ text: "Eggs", done: 0, priority: "Normal" });

  // Undo add -> removes item
  s.write(1, UNDO);
  expect(s.read(1, "list/1")).toEqual([]);
  expect(s.read(1, "undo")[0]?.fields).toEqual({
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
  s.write(1, REDO);
  const eggs = s.read(1, "list/1").find((t) => t.fields!.text === "Eggs")!;
  expect(eggs.key).not.toBe(key1);
  s.write(1, REDO);
  expect(s.read(1, "list/1").find((t) => t.key === eggs.key)?.fields).toEqual({
    text: "Eggs",
    done: 1,
    priority: "High",
  });
  s.write(1, REDO);
  expect(s.read(1, "list/1").find((t) => t.fields!.text === "Eggs")).toBeUndefined();

  // Undo remove, then make a new write -> clears redo tail and caps stack at max=3
  s.write(1, UNDO);
  s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Jam" } });
  expect(s.read(1, "undo")[0]?.fields).toEqual({
    undo: 3,
    redo: 0,
    last: "list/1",
    next: null,
    lastBy: null,
    nextBy: null,
    lastId: expect.any(Number),
    nextId: null,
  });
  s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Butter" } });
  expect(s.read(1, "undo")[0]?.fields).toEqual({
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
  const butter = s.read(1, "list/1").find((t) => t.fields!.text === "Butter")!;
  s.write(1, { doc: "list/1", kind: "an-item", key: butter.key, fields: { done: 1 } });
  s.write(1, UNDO);
  db.run(`update item set done = 1 where id = ?`, [butter.key]);
  expect(() => s.write(1, UNDO)).toThrow("that can't be undone any more");

  // Delete entry before edit undo -> sweeps gone edit and undoes Jam beneath it
  s.write(1, { doc: "list/1", kind: "an-item", key: butter.key, fields: { text: "Salted Butter" } });
  db.run(`delete from item where id = ?`, [butter.key]);
  s.write(1, UNDO);
  expect(s.read(1, "list/1").some((t) => t.fields?.text === "Jam")).toBe(false);

  db.close();
});

test("an edit by patch is undone by the fields it names, a move's from among them, and one of the whole by all", () => {
  const db = new Database(":memory:");
  db.run(PRIORITY_TABLES);
  db.run(`insert into list (id, name) values (1, 'Shop')`);
  const { s } = app(db, PRIORITY_SQL, { root: "foo", undo: true });
  s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Eggs", priority: "High" } });
  const key = s.read(1, "list/1")[0]!.key as number;
  const fields = () => s.read(1, "list/1")[0]!.fields;
  const patch = (...ops: object[]) => s.write(1, { doc: "list/1", kind: "an-item", key, patch: ops as never });
  patch({ op: "move", from: "/priority", path: "/text" });
  expect(fields()).toEqual({ text: "High", done: 0, priority: "High" });
  patch({ op: "replace", path: "", value: { text: "Tea", done: 1, priority: "Low" } });
  expect(fields()).toEqual({ text: "Tea", done: 1, priority: "Low" });
  s.write(1, UNDO);
  expect(fields()).toEqual({ text: "High", done: 0, priority: "High" });
  s.write(1, UNDO);
  expect(fields()).toEqual({ text: "Eggs", done: 0, priority: "High" });
  s.write(1, REDO);
  s.write(1, REDO);
  expect(fields()).toEqual({ text: "Tea", done: 1, priority: "Low" });
  db.close();
});

test("validation, skipped docs, irreversible writes, savepoint fallback, and edge branches", async () => {
  expect(() => app(new Database(":memory:"), "", { undo: { max: 0 } })).toThrow(
    "undo max is a whole number above zero",
  );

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
  const { s } = app(db, u.sql, { root: "foo" });
  u.serve(s);

  expect(() => attachUndo(s, { max: -1 })).toThrow("undo max is a whole number above zero");

  // Wrong kind/patch/fields/key on doc_undo -> Unchanged
  expect(() => s.write(1, { doc: "undo", kind: "other", fields: { step: "undo" } })).toThrow(Unchanged);
  expect(() =>
    s.write(1, { doc: "undo", kind: "the-undo", key: 1, patch: [{ op: "replace", path: "/step", value: "undo" }] }),
  ).toThrow(Unchanged);
  expect(() => s.write(1, { doc: "undo", kind: "the-undo", fields: null })).toThrow(Unchanged);
  expect(() => s.write(1, { doc: "undo", kind: "the-undo", key: 999, fields: { step: "undo" } })).toThrow(Unchanged);
  expect(() => s.write(1, { doc: "undo", kind: "the-undo", fields: { step: "bogus" } })).toThrow(
    'write {"step": "undo"} or {"step": "redo"} to undo',
  );
  expect(() => s.write(1, UNDO)).toThrow("nothing to undo");
  expect(() => s.write(1, REDO)).toThrow("nothing to redo");

  // Skipped doc (members) records nothing
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  expect(s.read(1, "undo")).toEqual([]);

  // Multi-row add is skipped; edit of non-existent row skipped; soft-delete keeping row skipped; hiding edit skipped
  s.write(1, { doc: "notes", kind: "a-note", fields: { body: "pair", pair: 1 } });
  s.write(1, { doc: "notes", kind: "a-note", fields: { body: "keep" } });
  const keepId = db.query<{ id: number }, []>(`select max(id) id from note`).get()!.id;
  s.write(1, { doc: "notes", kind: "a-note", key: keepId, fields: null });
  expect(db.query<{ body: string }, [number]>(`select body from note where id = ?`).get(keepId)?.body).toBe("kept");

  // Action-style edit producing no field diff is skipped
  s.write(1, { doc: "notes", kind: "a-note", key: keepId, fields: { body: "noop" } });
  db.run(`delete from catboat_undo`);

  // Edit that hides row from view is skipped
  s.write(1, { doc: "notes", kind: "a-note", key: keepId, fields: { locked: 1 } });
  expect(s.read(1, "undo")).toEqual([]);

  // Write to missing row is ignored by recorded()
  expect(() => s.write(1, { doc: "notes", kind: "a-note", key: 9999, fields: { body: "ghost" } })).toThrow(Unchanged);

  // Remove -> undo savepoint fallback when post-insert restore patch fails
  db.run(`insert into note (id, body, extra, locked) values (50, 'reset-extra', 'locked-val', 0)`);
  s.write(1, { doc: "notes", kind: "a-note", key: 50, fields: null });
  s.write(1, UNDO);
  const afterFallback = s.read(1, "notes").find((t) => (t.fields as { body: string }).body === "reset-extra")!;
  expect(afterFallback.fields).toEqual({ body: "reset-extra", extra: "fresh" });

  // Irreversible entry: missing view, read-only view (cannot modify), missing row, and 0-change trigger
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values
    ('1', 'missing', 'a-x', 1, 'edit', '[]', '[]')`);
  expect(() => s.write(1, UNDO)).toThrow("that can't be undone any more");
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values
    ('1', 'ro', 'a-ro', 1, 'edit', '[{"op":"replace","path":"/label","value":"other"}]', '[{"op":"replace","path":"/label","value":"fixed"}]')`);
  expect(() => s.write(1, UNDO)).toThrow("that can't be undone any more");
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values
    ('1', 'ghost', 'a-ghost', 1, 'edit', '[]', '[]')`);
  expect(() => s.write(1, UNDO)).toThrow("that can't be undone any more");
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values
    ('1', 'notes', 'a-note', ${keepId}, 'edit', '[]', '[]')`);
  db.run(`update note set locked = 0 where id = ?`, [keepId]);
  expect(() => s.write(1, UNDO)).toThrow("that can't be undone any more");

  // Null-fields row covers `?? "{}"` fallback branches cleanly
  db.run(`delete from catboat_undo`);
  s.write(1, { doc: "notes", kind: "a-note", fields: { body: "null-row", locked: 2 } });
  const nullId = db.query<{ id: number }, []>(`select max(id) id from note`).get()!.id;
  s.write(1, { doc: "notes", kind: "a-note", key: nullId, fields: null });
  s.write(1, UNDO);
  // redo with 2 rows added simultaneously hits added.length !== 1 branch
  db.run(`delete from catboat_undo`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data, undone) values
    ('1', 'notes', 'a-note', 900, 'add', '{}', '{"body":"dup","pair":1}', 1)`);
  s.write(1, REDO);

  db.run(`delete from catboat_undo`);
  s.write(1, { doc: "notes", kind: "a-note", fields: { body: "async-ok" } });
  expect(s.read(1, "undo")[0]?.fields).toEqual({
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

test("snapshotApp({ undo: true, trail: true }) persists undo ledger and rolls back conflicts without upload", async () => {
  const objects = memoryObjectStore();
  const started = await snapshotApp(objects, PRIORITY_SQL, {
    root: "foo",
    undo: true,
    trail: true,
    signals: false,
    prepare: (db) => {
      db.run(PRIORITY_TABLES);
      db.run(`insert into list (id, name) values (1, 'Shop')`);
    },
  });
  try {
    await started.s.writeAsync(1, { doc: "list/1", kind: "an-item", fields: { text: "Tea" } });
    const id = started.s.read(1, "list/1")[0]!.key as number;
    await started.s.writeAsync(1, { doc: "list/1", kind: "an-item", key: id, fields: { priority: "High" } });
    expect(started.s.read(1, "undo")[0]?.fields).toEqual({
      undo: 2,
      redo: 0,
      last: "list/1",
      next: null,
      lastBy: null,
      nextBy: null,
      lastId: expect.any(Number),
      nextId: null,
    });
    await started.s.writeAsync(1, UNDO);
    expect(started.s.read(1, "list/1")[0]?.fields?.priority).toBe("Normal");
    await started.s.writeAsync(1, REDO);
    expect(started.s.read(1, "list/1")[0]?.fields?.priority).toBe("High");
    // Conflict rolls back the target, deletes the spent undo step, and skips writing a trail row
    const trailBefore = started.s.db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()!.n;
    started.s.db.run(`update item set priority = 'Low' where id = ?`, [id]);
    await expect(started.s.writeAsync(1, UNDO)).rejects.toThrow("that can't be undone any more");
    expect(started.s.db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()!.n).toBe(trailBefore);
    await until(() => started.s.read(1, "undo")[0]?.fields?.undo === 1, "the step is dropped");
    expect(started.s.read(1, "undo")[0]?.fields).toEqual({
      undo: 1,
      redo: 0,
      last: "list/1",
      next: null,
      lastBy: null,
      nextBy: null,
      lastId: expect.any(Number),
      nextId: null,
    });
  } finally {
    await started.stop();
  }

  // Reopen snapshot and verify spent step stayed deleted
  const reopened = await snapshotApp(objects, PRIORITY_SQL, { root: "foo", undo: true, trail: true, signals: false });
  try {
    expect(reopened.s.read(1, "undo")[0]?.fields).toEqual({
      undo: 1,
      redo: 0,
      last: "list/1",
      next: null,
      lastBy: null,
      nextBy: null,
      lastId: expect.any(Number),
      nextId: null,
    });
  } finally {
    await reopened.stop();
  }
});

test("Blank Preview clears live undo history and runs independent undo/redo inside the copy", async () => {
  const dir = tempDir("catboat-blank-undo");
  const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
  const door = `http://localhost:${server.port}${writer}`;
  enter(`http://localhost:${server.port}/`);
  try {
    const html = await Bun.file(new URL("../../../../../examples/blank/index.html", import.meta.url)).text();
    document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("<script"));
    browser.link = "foo";
    // the Undo and Redo this tests are the library's own, defined here first: the page's, loaded from the server,
    // find them so, as they find an app's
    await import("catboat/doc");
    await import("catboat/the-undo");
    await import("../../../../../examples/blank/page.ts");
    await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "socket open");

    await writeLists(door);
    await until(
      () => db.query<{ tested: string | null }, []>(`select tested from catboat_assembly where id = 1`).get()?.tested,
      "assembly tested",
    );
    const asmId = db.query<{ id: number }, []>(`select id from catboat_assembly where id = 1`).get()!.id;
    s.write(1, { doc: "assemblies", kind: "an-assembly", key: asmId, fields: { approve: { draft: 1, version: 0 } } });
    // Create a live list (un-reversible: a-list has no delete trigger) and item so live catboat_undo has 1 row
    s.write(1, { doc: "lists", kind: "a-list", fields: { name: "Live" } });
    s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Milk" } });
    const liveUndoCount = db.query<{ n: number }, []>(`select count(*) n from catboat_undo`).get()!.n;
    expect(liveUndoCount).toBe(1);
    const liveItems = () => s.read(1, "list/1").filter((t) => t.kind === "an-item");

    // Propose a second trivial assembly to preview
    s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      fields: { says: "Note", code: { "note.css": "body { --note: 1; }" } },
    });
    await until(
      () => db.query<{ tested: string | null }, []>(`select tested from catboat_assembly where id = 2`).get()?.tested,
      "assembly 2 tested",
    );
    const tried: Record<string, unknown>[] = [];
    const hear = (e: Event) => tried.push((e as CustomEvent<Record<string, unknown>>).detail);
    addEventListener("try", hear);
    const asmDoc = document.querySelector<CatboatDoc>("#assemblies")!;
    expect(await asmDoc.say({ try: 2, open: "undo" })).toBe(true);
    await until(() => tried.some((m) => m.doc === "undo" && m.opened === 1), "preview undo opened");
    expect(tried.filter((m) => m.doc === "undo" && m.kind === "the-undo")).toEqual([]);

    // Add, undo, and redo an item inside preview; live catboat_undo and live list/1 stay untouched
    await asmDoc.say({ try: 2, doc: "list/1", kind: "an-item", fields: { text: "Trial" }, mark: 11 });
    await until(() => tried.some((m) => m.done === 11), "trial item added");
    await asmDoc.say({ try: 2, doc: "undo", kind: "the-undo", fields: { step: "undo" }, mark: 12 });
    await until(() => tried.some((m) => m.done === 12), "trial undo done");
    await asmDoc.say({ try: 2, doc: "undo", kind: "the-undo", fields: { step: "redo" }, mark: 13 });
    await until(() => tried.some((m) => m.done === 13), "trial redo done");
    expect(db.query<{ n: number }, []>(`select count(*) n from catboat_undo`).get()!.n).toBe(liveUndoCount);
    expect(liveItems().map((t) => t.fields!.text)).toEqual(["Milk"]);
    removeEventListener("try", hear);

    // Exercise <the-undo> & <catboat-doc>.undo()/redo() in the live DOM
    const undoDoc = document.querySelector<CatboatDoc>("#undo")!;
    await until(() => undoDoc.querySelector("the-undo"), "the-undo rendered");
    const el = undoDoc.querySelector<HTMLElement>("the-undo")!;
    await drawn();
    const undoBtn = part<HTMLButtonElement>(el, "undo");
    const redoBtn = part<HTMLButtonElement>(el, "redo");
    expect([el.hidden, undoBtn.disabled, redoBtn.disabled]).toEqual([false, false, true]);

    // Editable target, altKey, defaultPrevented, Meta+Y, and disabled Redo are ignored
    const input = document.body.appendChild(document.createElement("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, composed: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, altKey: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", metaKey: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", ctrlKey: true })); // redo disabled
    const prevented = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true });
    prevented.preventDefault();
    window.dispatchEvent(prevented);
    await Bun.sleep(20);
    expect(liveItems().map((t) => t.fields!.text)).toEqual(["Milk"]);
    input.remove();

    // Ctrl+Z triggers undo
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true }));
    await until(() => liveItems().length === 0, "undone by Ctrl+Z");
    await until(() => !redoBtn.disabled, "redo enabled");

    // Ctrl+Shift+Z triggers redo
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true, cancelable: true }));
    await until(() => liveItems().length === 1, "redone by Ctrl+Shift+Z");
    await until(() => !undoBtn.disabled, "undo enabled");

    // Click undo & redo buttons and direct doc.undo() / doc.redo()
    undoBtn.click();
    await until(() => liveItems().length === 0, "undone by button");
    await until(() => !redoBtn.disabled, "redo enabled");
    redoBtn.click();
    await until(() => liveItems().length === 1, "redone by button");
    expect(await undoDoc.undo()).toBe("");
    expect(liveItems().length).toBe(0);
    await until(() => !redoBtn.disabled, "redo enabled for Ctrl+Y");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", ctrlKey: true, cancelable: true }));
    await until(() => liveItems().length === 1, "redone by Ctrl+Y");
    expect(await undoDoc.undo()).toBe("");
    expect(liveItems().length).toBe(0);
    expect(await undoDoc.redo()).toBe("");
    expect(liveItems().length).toBe(1);
    await until(() => !undoBtn.disabled, "undo enabled for checkbox");

    // Checkbox and <select> are non-text controls so Ctrl+Z still triggers undo; text <input> blocks it.
    const checkbox = document.body.appendChild(document.createElement("input"));
    checkbox.type = "checkbox";
    checkbox.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, composed: true, cancelable: true }),
    );
    await until(() => liveItems().length === 0, "undone from checkbox");
    checkbox.remove();
    await until(() => !redoBtn.disabled, "redo enabled");
    const select = document.body.appendChild(document.createElement("select"));
    select.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Z",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        composed: true,
        cancelable: true,
      }),
    );
    await until(() => liveItems().length === 1, "redone from select");
    select.remove();
    await until(() => !undoBtn.disabled, "undo enabled");

    // Shortcuts stay silent while doc is inert or a modal dialog is open (simulate :modal since happy-dom returns false).
    undoDoc.inert = true;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true }));
    undoDoc.inert = false;
    const dlg = document.body.appendChild(document.createElement("dialog"));
    dlg.showModal();
    dlg.matches = ((sel: string): boolean => sel === ":modal") as typeof dlg.matches;
    dlg.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, composed: true }));
    dlg.close();
    dlg.remove();
    await Bun.sleep(20);
    expect(liveItems().length).toBe(1);

    // Each button says whose change is next, where it is an agent's.
    const steps = { undo: 2, redo: 1, last: "list/1", next: "list/1" };
    undoDoc.hear({ doc: "undo", kind: "the-undo", key: "1", fields: { ...steps, lastBy: "Tide", nextBy: null } });
    await drawn();
    expect([undoBtn.textContent, undoBtn.title, redoBtn.textContent, redoBtn.title]).toEqual([
      "Undo Tide's",
      "Undo Tide's change",
      "Redo",
      "",
    ]);
    undoDoc.hear({ doc: "undo", kind: "the-undo", key: "1", fields: { ...steps, lastBy: null, nextBy: "Tide" } });
    await drawn();
    expect([undoBtn.textContent, redoBtn.textContent]).toEqual(["Undo", "Redo Tide's"]);

    // Clearing the row via doc_undo removal delta removes <the-undo>.
    undoDoc.hear({ doc: "undo", kind: "the-undo", key: "1", fields: null });
    expect(undoDoc.querySelector("the-undo")).toBeNull();
  } finally {
    await leave();
    await server.stop(true);
    db.close();
  }
});

test("review mends: absence precondition on add ops, bounded key reassignment, merged DEFAULT_SKIP, and savepoint rollback", () => {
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
  const { s } = app(db, sql, { root: "ann", undo: { max: 10, skip: ["scratch"] } });

  // DEFAULT_SKIP is merged with custom skip (members stays skipped).
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bo" } });
  expect(s.read(1, "undo")).toEqual([]);
  // a need set up is the cells it made, not a step of its own: one naming a field it keeps isn't recorded either
  db.run(`insert into item (text) values ('need')`);
  s.write(1, { doc: "needs", kind: "a-need", key: 1, fields: { use: "mine", met: true } });
  expect(s.read(1, "undo")).toEqual([]);
  db.run(`delete from item`);

  // Absence precondition prevents undo from overwriting a concurrently added field.
  s.write(1, { doc: "items", kind: "an-item", fields: { text: "Tea", note: "old" } });
  const id1 = s.read(1, "items")[0]!.key as number;
  s.write(1, { doc: "items", kind: "an-item", key: id1, fields: { note: null } });
  // Bo concurrently sets note to "NEW" (missing -> present).
  s.write(2, { doc: "items", kind: "an-item", key: id1, fields: { note: "NEW" } });
  expect(() => s.write(1, UNDO)).toThrow("that can't be undone any more");
  expect(s.read(1, "items").find((t) => t.key === id1)?.fields).toEqual({ text: "Tea", note: "NEW" });

  // Bounded key reassignment: SQLite reuses deleted PK 1 for Bo's item "B"; Ann's undo/redo keeps A and B distinct.
  db.run(`delete from catboat_undo; delete from item;`);
  s.write(1, { doc: "items", kind: "an-item", fields: { text: "A" } });
  const aId = s.read(1, "items")[0]!.key as number;
  s.write(1, { doc: "items", kind: "an-item", key: aId, fields: null });
  s.write(2, { doc: "items", kind: "an-item", fields: { text: "B" } });
  const bId = s.read(1, "items")[0]!.key as number;
  expect(bId).toBe(aId);
  s.write(1, { doc: "items", kind: "an-item", key: bId, fields: { note: "mark" } });
  s.write(1, UNDO); // reverts B's note
  s.write(1, UNDO); // restores A with reassigned key (aId + 1)
  const aRestored = s.read(1, "items").find((t) => t.fields!.text === "A")!;
  expect(aRestored.key).not.toBe(bId);
  s.write(1, REDO); // removes A
  s.write(1, REDO); // reapplies note="mark" to B (still bId, NOT aRestored.key!)
  expect(s.read(1, "items").find((t) => t.key === bId)?.fields).toEqual({ text: "B", note: "mark" });

  // Redo add with key reassignment only updates its own lifetime segment.
  s.write(1, UNDO);
  s.write(1, UNDO);
  s.write(1, UNDO);
  db.run(`insert into item (id, text) values (99, 'Spacer')`);
  s.write(1, REDO);
  expect(s.read(1, "items").some((t) => t.fields!.text === "A")).toBe(true);

  // remove-undo savepoint rolls back when restore patch hides the row from the view.
  db.run(`delete from catboat_undo`);
  db.run(`insert into item (id, text, note, hidden) values (200, 'hide-me', 'extra', 0)`);
  s.write(1, { doc: "items", kind: "an-item", key: 200, fields: null });
  // Make trigger insert only text ('hide-me') so restore patch sets note='extra' and hides row
  db.run(`drop trigger add_item;
    create trigger add_item instead of insert on doc_items when new.kind = 'an-item' begin
      insert into item (text) values (new.fields ->> 'text');
    end;`);
  s.write(1, UNDO);
  const stillVisible = s.read(1, "items").find((t) => t.fields!.text === "hide-me");
  expect(stillVisible).toBeDefined();
  expect(stillVisible!.fields).toEqual({ text: "hide-me" });

  // remove-undo savepoint rethrows non-app errors instead of swallowing them.
  db.run(`delete from catboat_undo`);
  db.run(`insert into item (id, text, note, hidden) values (201, 'err', 'extra', 0)`);
  s.write(1, { doc: "items", kind: "an-item", key: 201, fields: null });
  db.run(`drop trigger edit_item;
    create trigger edit_item instead of update on doc_items when new.kind = 'an-item' begin
      update item set text = null where id = old.key;
    end;`);
  expect(() => s.write(1, UNDO)).toThrow("that couldn't be written");
  db.close();
});

test("hooks & trail on replay, cross-member remove spending, member/agent cleanup, and canReverse", () => {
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
  const { s } = app(db, sql, { root: "ann", trail: true, undo: true });
  const aroundCalls: string[] = [];
  s.around((_me, w, run) => {
    aroundCalls.push(`${w.doc}:${w.kind}`);
    return run();
  });

  // canReverse skips add/edit/remove with no matching reverse trigger, while allowing `in (...)` and generic triggers.
  s.write(1, { doc: "items", kind: "an-only", fields: { name: "OneWay" } });
  expect(s.read(1, "undo")).toEqual([]);
  const onlyId = s.read(1, "items").find((t) => t.kind === "an-only")!.key as number;
  s.write(1, { doc: "items", kind: "an-only", key: onlyId, fields: { name: "OneWay2" } });
  expect(s.read(1, "undo")[0]?.fields).toMatchObject({ undo: 1 });
  s.write(1, UNDO);
  s.write(1, { doc: "gen", kind: "a-gen", fields: { val: "Generic" } });
  expect(s.read(1, "undo")[0]?.fields).toMatchObject({ undo: 1 });
  s.write(1, UNDO);
  expect(s.read(1, "gen")).toEqual([]);

  // Replay runs s.around hooks and records the real target in catboat_trail (never doc: "undo").
  db.run(`delete from catboat_trail; delete from catboat_undo;`);
  aroundCalls.length = 0;
  s.write(1, { doc: "items", kind: "an-item", fields: { text: "Bread" } });
  const id = s.read(1, "items").find((t) => t.kind === "an-item")!.key as number;
  s.write(1, { doc: "items", kind: "an-item", key: id, fields: { text: "Rye" } });
  aroundCalls.length = 0;
  s.write(1, UNDO);
  expect(aroundCalls).toEqual(["undo:the-undo", "items:an-item"]);
  const trailRows = db
    .query<{ doc: string; kind: string; key: number; op: string }, []>(
      `select doc, kind, key, op from catboat_trail order by id desc limit 1`,
    )
    .all();
  expect(trailRows).toEqual([{ doc: "items", kind: "an-item", key: id, op: "edit" }]);
  expect(db.query<{ n: number }, []>(`select count(*) n from catboat_trail where doc = 'undo'`).get()!.n).toBe(0);

  // Refused step is spent, leaving the earlier step undoable beneath it.
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bo" } });
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Cy" } });
  s.write(1, { doc: "items", kind: "an-item", fields: { text: "First" } });
  s.write(1, { doc: "items", kind: "an-item", key: id, fields: { text: "AnnEdit" } });
  s.write(2, { doc: "items", kind: "an-item", key: id, fields: { text: "BoEdit" } });
  expect(() => s.write(1, UNDO)).toThrow("that can't be undone any more");
  s.write(1, UNDO); // Earlier "First" add beneath the spent conflict is now undoable!
  expect(s.read(1, "items").some((t) => t.fields?.text === "First")).toBe(false);

  // Cross-member remove spends Ann's steps on that key so Ann can't overwrite Cy's reused PK.
  db.run(`delete from catboat_undo; delete from item;`);
  s.write(1, { doc: "items", kind: "an-item", fields: { text: "Keep" } });
  s.write(1, { doc: "items", kind: "an-item", fields: { text: "Bread" } });
  const sharedId = s.read(1, "items").find((t) => t.fields?.text === "Bread")!.key as number;
  s.write(1, { doc: "items", kind: "an-item", key: sharedId, fields: { text: "Rye" } });
  s.write(2, { doc: "items", kind: "an-item", key: sharedId, fields: null });
  s.write(3, { doc: "items", kind: "an-item", fields: { text: "Rye" } });
  expect(s.read(1, "undo")[0]?.fields).toMatchObject({ undo: 1 }); // Both of Ann's sharedId entries spent; "Keep" remains
  s.write(1, UNDO);
  expect(s.read(1, "items").map((t) => t.fields?.text)).toEqual(["Rye"]);

  // Removing a member clears their undo entries and their agent links' undo entries; deleting an agent link gives its steps to its member.
  s.write(2, { doc: "members", kind: "a-link", fields: { name: "BoBot" } });
  const linkId = s.read(2, "members").find((t) => t.kind === "a-link")!.key as number;
  s.write(`agent/${linkId}`, { doc: "items", kind: "an-item", fields: { text: "AgentNote" } });
  expect(
    db.query<{ n: number }, [string]>(`select count(*) n from catboat_undo where who = ?`).get(`agent/${linkId}`)!.n,
  ).toBe(1);
  s.write(2, { doc: "members", kind: "a-link", key: linkId, fields: null });
  expect(
    db.query<{ n: number }, [string]>(`select count(*) n from catboat_undo where who = ?`).get(`agent/${linkId}`)!.n,
  ).toBe(0);
  s.write(2, { doc: "members", kind: "a-link", fields: { name: "BoBot2" } });
  const linkId2 = s.read(2, "members").find((t) => t.kind === "a-link")!.key as number;
  s.write(`agent/${linkId2}`, { doc: "items", kind: "an-item", fields: { text: "AgentNote2" } });
  s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  expect(
    db.query<{ n: number }, []>(`select count(*) n from catboat_undo where who in ('2', 'agent/${linkId2}')`).get()!.n,
  ).toBe(0);
  db.close();
});

test("replayed remove spends others, wrong-kind insert refused, store error spent, cascade sweep, savepoint probe, transient refusal kept", () => {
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
  const { s } = app(db, sql, { root: "ann", undo: true });
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bo" } });
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Cy" } });

  // Replayed remove (Ann undoes her add) spends Bo's steps on that key so Bo can't touch Cy's reused PK.
  s.write(1, { doc: "items", kind: "an-item", fields: { text: "Bread" } });
  const breadId = s.read(1, "items").find((t) => t.kind === "an-item")!.key as number;
  s.write(2, { doc: "items", kind: "an-item", key: breadId, fields: { text: "Toast" } });
  s.write(2, { doc: "items", kind: "an-item", key: breadId, fields: { text: "Bread" } });
  s.write(1, UNDO);
  s.write(3, { doc: "items", kind: "an-item", fields: { text: "Bread" } });
  expect(s.read(2, "undo")).toEqual([]);

  // Undo of remove that creates no row of its kind is refused, rolled back, and spent.
  db.run(
    `delete from catboat_undo; delete from item; delete from tag; insert into tag (id, label) values (7, 'urgent');`,
  );
  s.write(1, { doc: "items", kind: "a-tag", key: 7, fields: null });
  db.run(`drop trigger add_tag;
    create trigger add_tag instead of insert on doc_items when new.kind = 'a-tag' begin
      insert into item (list, text) values (1, new.fields ->> 'label');
    end;`);
  expect(() => s.write(1, UNDO)).toThrow("that can't be undone any more");
  expect(s.read(1, "items").filter((t) => t.kind === "an-item")).toEqual([]);
  expect(s.read(1, "undo")).toEqual([]);

  // Savepoint probe handles `when not (new.kind = 'a-tag')` accurately (a-tag insert still probes via add_tag).
  db.run(`drop trigger add_tag;
    create trigger add_tag instead of insert on doc_items when new.kind = 'a-tag' begin
      insert into tag (label) values (new.fields ->> 'label');
    end;
    insert into tag (id, label) values (8, 'keep-tag');`);
  s.write(1, { doc: "items", kind: "a-tag", key: 8, fields: null });
  expect(s.read(1, "undo")[0]?.fields).toMatchObject({ undo: 1 });
  db.run(`delete from catboat_undo`);

  // UNIQUE store error during replay spends the step and logs/returns "that couldn't be written".
  s.write(1, { doc: "items", kind: "an-item", fields: { text: "Milk" } });
  const milkId = s.read(1, "items").find((t) => t.fields?.text === "Milk")!.key as number;
  s.write(1, { doc: "items", kind: "an-item", key: milkId, fields: null });
  s.write(2, { doc: "items", kind: "an-item", fields: { text: "Milk" } });
  expect(() => s.write(1, UNDO)).toThrow("that couldn't be written");
  expect(s.read(1, "undo")[0]?.fields).toMatchObject({ undo: 1 }); // remove spent; add stays beneath it

  // Deleting a list clears cascade-deleted item steps immediately; direct DB deletes sweep in one press.
  db.run(`delete from catboat_undo; delete from item;`);
  s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "A" } });
  s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "B" } });
  s.write(1, { doc: "items", kind: "the-list", key: 1, fields: null });
  expect(s.read(1, "undo")).toEqual([]);
  db.run(`insert into list (id, name) values (1, 'Shop')`);
  s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "Live" } });
  s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "Gone1" } });
  s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "Gone2" } });
  db.run(`delete from item where text in ('Gone1', 'Gone2')`);
  s.write(1, UNDO); // One press sweeps Gone2 and Gone1, then undoes Live!
  expect(s.read(1, "items").filter((t) => t.kind === "an-item")).toEqual([]);

  // Transient app refusal from s.around keeps the step and returns the app's own words.
  let locked = false;
  s.around((_me, w, run) => {
    if (locked && w.doc === "items") throw new No("locked for now");
    return run();
  });
  db.run(`delete from catboat_undo; delete from item;`);
  s.write(1, { doc: "items", kind: "an-item", fields: { list: 1, text: "Temp" } });
  locked = true;
  expect(() => s.write(1, UNDO)).toThrow("locked for now");
  expect(s.read(1, "undo")[0]?.fields).toMatchObject({ undo: 1 });
  locked = false;
  s.write(1, UNDO);
  expect(s.read(1, "items").filter((t) => t.kind === "an-item")).toEqual([]);
  db.close();
});

/** Blank with compute, two agents' links made by its owner, and what each says of a cell and of undo. */
function withAgents() {
  const { s, db, server } = blank(":memory:", { port: 0, root: "foo", compute: true });
  const link = (name: string) => {
    s.write(1, { doc: "members", kind: "a-link", fields: { name } });
    return s.read(1, "members").findLast((t) => t.kind === "a-link")!.key as number;
  };
  const [tide, wind] = [link("Tide"), link("Wind")];
  const put = (who: number | string, name: string, value: unknown) =>
    s.write(who, {
      doc: "cells",
      kind: "a-cell",
      ...(s.read(1, "cells").some((c) => c.key === name)
        ? { key: name, fields: { json: JSON.stringify(value) } }
        : { fields: { name, json: JSON.stringify(value), shared: [] } }),
    });
  const rm = (who: number | string, name: string) =>
    s.write(who, { doc: "cells", kind: "a-cell", key: name, fields: null });
  const step = (who: number | string, fields: object) => {
    try {
      s.write(who, { doc: "undo", kind: "the-undo", fields: { ...fields } });
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  return {
    s,
    db,
    server,
    link: { tide, wind },
    tide: `agent/${tide}`,
    wind: `agent/${wind}`,
    put,
    rm,
    // asked for as a page shows the step: by its id
    undo: (who: number | string, id?: number) => step(who, { step: "undo", id }),
    redo: (who: number | string, id?: number) => step(who, { step: "redo", id }),
    value: (name: string) => s.read(1, "cells").find((c) => c.key === name)?.fields?.json,
    history: (who: number | string) => s.read(who, "undo")[0]?.fields as Record<string, any> | undefined,
  };
}

test("a member takes back what their agents did, told whose it is; an agent steps through its own alone", async () => {
  const { server, tide, put, undo, redo, value, history } = withAgents();
  put(1, "guests", 4);
  put(tide, "guests", 12);
  put(1, "cost", 10);
  // the last is the member's own; the one before it Tide's, and said so
  expect(history(1)).toMatchObject({ undo: 3, lastBy: null });
  expect(history(tide)).toMatchObject({ undo: 1, lastBy: null });
  const mine = history(1)!.lastId;
  expect(undo(1, mine)).toBe("");
  expect(history(1)).toMatchObject({ undo: 2, redo: 1, last: "cells", lastBy: "Tide", nextBy: null, nextId: mine });
  // asked for as the step a page showed, one that has come first since isn't taken in its place
  expect(undo(1, mine)).toBe("a change of Tide's comes first now: press Undo again if you mean it");
  const tides = history(1)!.lastId;
  expect([value("guests"), undo(1, tides), value("guests")]).toEqual(["12", "", "4"]);
  expect(redo(1, mine)).toBe("a change of Tide's comes first now: press Redo again if you mean it");
  expect([redo(1, tides), value("guests"), undo(1, tides)]).toEqual(["", "12", ""]);
  // Tide sees that its change was taken back; and has nothing of the member's to undo
  expect(history(tide)).toMatchObject({ undo: 0, redo: 1 });
  expect(undo(tide)).toBe("nothing to undo");
  expect(undo(1, tides)).toBe("a change of your own comes first now: press Undo again if you mean it");
  // the member writes: what they could redo, Tide's too, is over
  put(1, "guests", 5);
  expect([history(1)?.redo, history(tide)]).toEqual([0, undefined]);
  // an agent writes: what its member could redo is kept
  expect(undo(1)).toBe("");
  put(tide, "crew", 3);
  expect(history(1)).toMatchObject({ redo: 1, lastBy: "Tide" });
  // one's own, written again in another tab, is no more the one this tab showed
  const shown = history(1)!.lastId;
  put(1, "crew", 4);
  expect(undo(1, shown)).toBe("a change of your own comes first now: press Undo again if you mean it");
  await server.stop(true);
});

test("a cell taken away by an agent, or changed by one and then taken away, comes back as it was, step by step", async () => {
  const { server, tide, wind, put, rm, undo, value, history } = withAgents();
  put(1, "guests", 4);
  put(1, "guests", 5);
  rm(tide, "guests");
  expect(value("guests")).toBeUndefined();
  expect([undo(1), value("guests"), undo(1), value("guests")]).toEqual(["", "5", "", "4"]);
  // Wind changes it and the member takes it away: only the member can step back past that, so Wind's step is theirs
  put(wind, "guests", 6);
  rm(1, "guests");
  expect([history(wind), history(1)?.undo, undo(wind)]).toEqual([undefined, 3, "nothing to undo"]);
  expect([undo(1), value("guests"), undo(1), value("guests")]).toEqual(["", "6", "", "4"]);
  expect([undo(1), value("guests")]).toEqual(["", undefined]);
  await server.stop(true);
});

test("what an agent did can be taken back once its link is gone, by its name", async () => {
  const { s, server, link, tide, put, undo, value, history } = withAgents();
  put(1, "guests", 4);
  put(tide, "guests", 12);
  s.write(1, { doc: "members", kind: "a-link", key: link.tide, fields: null });
  expect(history(1)).toMatchObject({ undo: 2, lastBy: "Tide" });
  expect([undo(1), value("guests")]).toEqual(["", "4"]);
  // a link that was never there takes nothing with it
  expect(() => s.write(1, { doc: "members", kind: "a-link", key: 99, fields: null })).toThrow();
  expect(history(1)).toMatchObject({ undo: 1, redo: 1 });
  await server.stop(true);
});

test("a link or a member taken away by SQL, not through members, gives or takes their steps as through it", async () => {
  const { db, server, link, tide, wind, put, history } = withAgents();
  put(tide, "guests", 12);
  put(wind, "crew", 3);
  db.run(`delete from catboat_link where id = ?`, [link.tide]);
  expect(history(1)).toMatchObject({ undo: 2, lastBy: "Wind" });
  db.run(`delete from catboat_link where id = ?`, [link.wind]);
  db.run(`insert into member (id, name, inviter) values (7, 'Cara', 1)`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op) values ('7', 'cells', 'a-cell', 'x', 'add')`);
  db.run(`delete from member where id = 7`);
  expect(db.query(`select who, by from catboat_undo order by id`).all()).toEqual([
    { who: "1", by: "Tide" },
    { who: "1", by: "Wind" },
  ]);
  await server.stop(true);
});

test("a cell added is undone though it was changed and changed back since; one changed by another isn't", async () => {
  const { s, db, server, put, undo, value } = withAgents();
  put(1, "guests", 4);
  await Bun.sleep(5);
  put(1, "guests", 12);
  await Bun.sleep(5);
  // the time it was set is another now, and is no reason to refuse
  expect([undo(1), value("guests"), undo(1), value("guests")]).toEqual(["", "4", "", undefined]);
  // a formula's answer changes with what it reads, and is no reason either
  put(1, "guests", 4);
  s.write(1, { doc: "cells", kind: "a-cell", fields: { name: "seats", formula: "{~/guests} * 2", shared: [] } });
  db.run(`update catboat_cell set value = '10' where path = 'seats'`);
  expect([value("seats"), undo(1), value("seats")]).toEqual(["10", "", undefined]);
  // a value set by something undo keeps no step of, as a source does, isn't taken away
  db.run(`update catboat_cell set value = '9' where path = 'guests'`);
  expect([undo(1), value("guests")]).toEqual(["that can't be undone any more", "9"]);
  await server.stop(true);
});

test("a store from before steps kept an agent's name is brought forward, its steps as they were", () => {
  const db = new Database(":memory:");
  const sql = `create view doc_n (who, doc, kind, key, fields) as select who, 'n', 'a-n', 1, '{}' from asks;`;
  db.run(`create table catboat_undo (id integer primary key autoincrement,
    at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), who text not null, doc text not null,
    kind text not null, key, op text not null, undo_data text, redo_data text, undone integer not null default 0)`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data) values ('1', 'n', 'a-n', 1, 'add', '{}')`);
  const { s } = app(db, sql, { root: "ann", undo: true });
  expect(s.read(1, "undo")[0]?.fields).toMatchObject({ undo: 1, last: "n", lastBy: null });
  db.close();
});
