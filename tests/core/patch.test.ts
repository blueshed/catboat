// RFC 6902 JSON Patch (todo 294): unit tests for `catboat/patch` and end-to-end tests across `catboat`,
// `DocStore`, snapshot store, WebSocket `/live`, `<catboat-doc>.patch()`, `Thing.patch()`, MCP `edit_thing`,
// `trail`, and `assemblies`.
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";

import { catboat, type PatchOp } from "catboat";
import { assemblies } from "catboat/assemblies";
import type { CatboatDoc } from "catboat/doc";
import { mcp } from "catboat/mcp";
import { members } from "catboat/members";
import {
  applyPatch,
  deepEqual,
  diffPatch,
  escapePointer,
  guardedPatch,
  parsePointer,
  PatchError,
  validatePatch,
} from "catboat/patch";
import { ConflictError, type ObjectMeta, type ObjectStore, openSnapshotStore } from "catboat/snapshot";
import { snapshotDocStore } from "catboat/store";
import { trail } from "catboat/trail";

import { browser, enter, leave, until } from "../dom.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

function memoryObjects() {
  const data = new Map<string, { bytes: Uint8Array; generation: string; opId?: string }>();
  let gen = 0;
  const objects: ObjectStore = {
    async head(key) {
      const cur = data.get(key);
      return cur ? { generation: cur.generation, opId: cur.opId } : null;
    },
    async get(key) {
      const cur = data.get(key);
      return cur ? { generation: cur.generation, opId: cur.opId, bytes: new Uint8Array(cur.bytes) } : null;
    },
    async put(key, bytes, opts): Promise<ObjectMeta> {
      const cur = data.get(key);
      if (opts.ifGenerationMatch !== (cur?.generation ?? "0")) throw new ConflictError();
      const next = { bytes: new Uint8Array(bytes), generation: String(++gen), opId: opts.opId };
      data.set(key, next);
      return { generation: next.generation, opId: next.opId };
    },
    async delete(key, ifGenerationMatch) {
      const cur = data.get(key);
      if (!cur) return;
      if (cur.generation !== ifGenerationMatch) throw new ConflictError();
      data.delete(key);
    },
  };
  return objects;
}

const SCHEMA = `
  create table if not exists note (
    id integer primary key,
    title text not null,
    status text not null default 'open',
    meta text default null,
    tags text not null default '[]',
    removed_flag integer not null default 0
  );
`;

const SQL = `
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes', 'a-note', n.id,
      json_object(
        'title', n.title,
        'status', n.status,
        'meta', iif(n.removed_flag = 1, json('null'), json(coalesce(n.meta, 'null'))),
        'tags', json(n.tags)
      )
    from asks a join note n;
  create trigger edit_note instead of update on doc_notes
  when old.kind = 'a-note' begin
    update note set
      title = coalesce(new.fields ->> 'title', title),
      status = coalesce(new.fields ->> 'status', status),
      meta = iif(json_type(new.fields, '$.meta') is null, null, json(new.fields -> 'meta')),
      removed_flag = iif(json_type(new.fields, '$.meta') is null, 0, 1),
      tags = coalesce(json(new.fields -> 'tags'), '[]')
    where id = old.key;
  end;
  create trigger add_note instead of insert on doc_notes
  when new.kind = 'a-note' begin
    insert into note (title, status) values (coalesce(new.fields ->> 'title', ''), coalesce(new.fields ->> 'status', 'open'));
  end;
`;

test("catboat/patch unit: pointers, deepEqual, validatePatch, applyPatch, diffPatch, and guardedPatch (todo 294)", () => {
  expect(escapePointer("a/b~c")).toBe("a~1b~0c");
  expect(parsePointer("")).toEqual([]);
  expect(parsePointer("/a~1b/c~0d/0")).toEqual(["a/b", "c~d", "0"]);
  expect(() => parsePointer(123 as unknown as string)).toThrow("a patch path is a string");
  expect(() => parsePointer("no-slash")).toThrow("a patch path starts with /");
  expect(() => parsePointer("/bad~2escape")).toThrow("bad escape in patch path");
  for (const key of ["__proto__", "constructor", "prototype"])
    expect(() => parsePointer(`/${key}`)).toThrow("forbidden key");

  expect(deepEqual({ a: 1, b: [2, 3] }, { b: [2, 3], a: 1 })).toBe(true);
  expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false);
  expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  expect(deepEqual([1, 2], [1, 3])).toBe(false);
  expect(deepEqual([1, 2], { 0: 1, 1: 2 })).toBe(false);
  expect(deepEqual(null, {})).toBe(false);

  expect(() => validatePatch("nope")).toThrow("an array of operations");
  expect(() => validatePatch([{ op: "bad", path: "/a" }])).toThrow("add, remove, replace, move, copy, or test");
  expect(() => validatePatch([{ op: "add", path: "/a" }])).toThrow("patch add needs a value");
  expect(() => validatePatch([{ op: "replace", path: "/a", value: undefined }])).toThrow("patch replace needs a value");
  expect(() => validatePatch([{ op: "test", path: "/a" }])).toThrow("patch test needs a value");
  expect(() => validatePatch([{ op: "move", from: "/a", path: "/a/child" }])).toThrow("inside its own path");
  expect(() => validatePatch([{ op: "copy", from: "bad", path: "/b" }])).toThrow("starts with /");
  expect(validatePatch([{ op: "remove", path: "/a" }])).toEqual([{ op: "remove", path: "/a" }]);

  // All 6 RFC 6902 operations on nested objects and arrays (leaving original untouched).
  const base = { a: 1, obj: { keep: true, drop: 2 }, arr: ["x", "y"] };
  const patched = applyPatch(base, [
    { op: "test", path: "/a", value: 1 },
    { op: "test", path: "", value: base },
    { op: "replace", path: "/a", value: null },
    { op: "remove", path: "/obj/drop" },
    { op: "add", path: "/obj/added", value: { ok: 1 } },
    { op: "add", path: "/arr/-", value: "z" },
    { op: "replace", path: "/arr/1", value: "Y" },
    { op: "copy", from: "/arr/0", path: "/arr/0" },
    { op: "move", from: "/arr/0", path: "/moved" },
    { op: "move", from: "/moved", path: "/moved" },
    { op: "remove", path: "/arr/2" },
    { op: "replace", path: "/arr", value: ["only"] },
  ]);
  expect(base).toEqual({ a: 1, obj: { keep: true, drop: 2 }, arr: ["x", "y"] });
  expect(patched).toEqual({ a: null, obj: { keep: true, added: { ok: 1 } }, arr: ["only"], moved: "x" });
  expect(applyPatch({ old: 1 }, [{ op: "add", path: "", value: { root: 2 } }])).toEqual({ root: 2 });
  expect(applyPatch({ old: 1 }, [{ op: "replace", path: "", value: { root: 3 } }])).toEqual({ root: 3 });

  // Error/refusal paths throw `PatchError`.
  expect(() => applyPatch({ a: 1 }, [{ op: "test", path: "/a", value: 2 }])).toThrow(PatchError);
  expect(() => applyPatch({ a: 1 }, [{ op: "test", path: "/missing", value: 1 }])).toThrow(
    "it changed since you read it",
  );
  expect(() => applyPatch({ arr: ["x"] }, [{ op: "test", path: "/arr/bad", value: "x" }])).toThrow(PatchError);
  expect(() => applyPatch({ arr: ["x"] }, [{ op: "test", path: "/arr/5", value: "x" }])).toThrow(PatchError);
  expect(() => applyPatch({ a: 1 }, [{ op: "add", path: "", value: [1, 2] }])).toThrow("patch root must be an object");
  expect(() => applyPatch({ a: 1 }, [{ op: "replace", path: "", value: "bad" }])).toThrow(
    "patch root must be an object",
  );
  expect(() => applyPatch({ a: 1 }, [{ op: "remove", path: "" }])).toThrow("cannot remove the root fields");
  expect(() => applyPatch({ a: 1 }, [{ op: "remove", path: "/nope" }])).toThrow("patch path does not exist");
  expect(() => applyPatch({ a: 1 }, [{ op: "replace", path: "/nope", value: 1 }])).toThrow("patch path does not exist");
  expect(() => applyPatch({ a: 1 }, [{ op: "add", path: "/nope/x", value: 1 }])).toThrow("parent does not exist");
  expect(() => applyPatch({ a: 1 }, [{ op: "add", path: "/a/x", value: 1 }])).toThrow("parent does not exist");
  expect(() => applyPatch({ arr: [1] }, [{ op: "replace", path: "/arr/bad", value: 2 }])).toThrow("bad array index");
  expect(() => applyPatch({ arr: [1] }, [{ op: "replace", path: "/arr/2", value: 2 }])).toThrow("out of bounds");
  expect(() => applyPatch({ arr: [{ x: 1 }] }, [{ op: "replace", path: "/arr/0/x", value: 2 }])).not.toThrow();
  expect(() => applyPatch({ a: 1 }, [{ op: "copy", from: "/missing", path: "/b" }])).toThrow(
    "source path does not exist",
  );
  expect(() => applyPatch({ a: 1 }, [{ op: "move", from: "/missing", path: "/b" }])).toThrow(
    "source path does not exist",
  );

  // diffPatch & guardedPatch compute minimal top-level diffs and precondition guards.
  expect(diffPatch({ a: 1, b: 2, c: 3 }, { a: 1, b: 20, d: 4 })).toEqual([
    { op: "remove", path: "/c" },
    { op: "replace", path: "/b", value: 20 },
    { op: "add", path: "/d", value: 4 },
  ]);
  expect(guardedPatch({ a: 1, b: 2, c: 3 }, { a: 1, b: 20, d: 4 })).toEqual([
    { op: "test", path: "/b", value: 2 },
    { op: "test", path: "/c", value: 3 },
    { op: "remove", path: "/c" },
    { op: "replace", path: "/b", value: 20 },
    { op: "add", path: "/d", value: 4 },
  ]);
});

test("end-to-end patch writes across catboat, WS, snapshot, MCP, trail, assemblies, <catboat-doc>, and Thing (todo 294)", async () => {
  const db = new Database(":memory:");
  db.run(SCHEMA);
  const a = assemblies(db, SQL);
  const t = trail(db, a.sql, { maxFields: 200 });
  const remake = members(db, t.sql, { root: "root-tok" });
  db.run(`insert into catboat_link (token, member, label) values ('agent-tok', 1, 'Bot')`);
  db.run(`insert into note (id, title, status, meta, tags) values (1, 'Milk', 'open', NULL, '["shop"]')`);
  const s = catboat(db);
  t.serve(s);
  a.serve(s, remake);
  const server = Bun.serve({
    port: 0,
    routes: {
      ...s.page("/", () => new Response('<catboat-doc doc="notes"></catboat-doc>')),
      ...s.routes,
      "/mcp/:token": mcp(s, "Notes"),
    },
    websocket: s.websocket,
  });
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });

  // validateWrite rejects mixed fields/patch and keyless patch.
  expect(() => s.write(1, { doc: "notes", kind: "a-note", key: 1, fields: { title: "X" }, patch: [] })).toThrow(
    "fields or patch, not both",
  );
  expect(() => s.write(1, { doc: "notes", kind: "a-note", patch: [] })).toThrow("names the thing's key");

  // Patch precondition passes, replaces nested array, and distinguishes null from remove.
  s.open(1, "notes");
  s.write(1, {
    doc: "notes",
    kind: "a-note",
    key: 1,
    patch: [
      { op: "test", path: "/status", value: "open" },
      { op: "replace", path: "/status", value: "done" },
      { op: "add", path: "/tags/-", value: "urgent" },
    ],
  });
  expect(s.read(1, "notes")[0]!.fields).toMatchObject({ status: "done", tags: ["shop", "urgent"] });
  expect(
    db.query<{ op: string; fields: string }, []>(`select op, fields from catboat_trail order by id desc limit 1`).get(),
  ).toEqual({
    op: "edit",
    fields: JSON.stringify([
      { op: "test", path: "/status", value: "open" },
      { op: "replace", path: "/status", value: "done" },
      { op: "add", path: "/tags/-", value: "urgent" },
    ]),
  });

  // Oversized patch truncates cleanly in trail with `ops` count.
  const many: PatchOp[] = Array.from({ length: 8 }, (_, i) => ({
    op: "replace",
    path: "/title",
    value: `T${i}-padding-bytes`,
  }));
  s.write(1, { doc: "notes", kind: "a-note", key: 1, patch: many });
  expect(
    JSON.parse(
      db.query<{ fields: string }, []>(`select fields from catboat_trail order by id desc limit 1`).get()!.fields,
    ),
  ).toMatchObject({ _truncated: true, ops: 8 });

  // Stale `test` precondition refuses cleanly without modifying the row.
  expect(() =>
    s.write(1, {
      doc: "notes",
      kind: "a-note",
      key: 1,
      patch: [
        { op: "test", path: "/status", value: "open" },
        { op: "replace", path: "/title", value: "Clobbered" },
      ],
    }),
  ).toThrow("it changed since you read it");
  // Missing row returns Unchanged.
  expect(() => s.write(1, { doc: "notes", kind: "a-note", key: 999, patch: [] })).toThrow("nothing changed");
  // Patching a null-fields row is handled safely, and assemblies refuse `/approve` via patch.
  db.run(`insert into catboat_assembly (id, says, by, draft, tested, fails) values (1, 'x', 1, 1, 'ok', 0)`);
  expect(() =>
    s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: 1,
      patch: [{ op: "add", path: "/approve", value: { draft: 1, version: 0 } }],
    }),
  ).toThrow("approve an assembly with fields");
  // Assembly `/code` patch redacts code values in trail.
  s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    key: 1,
    patch: [{ op: "add", path: "/code/a.js", value: "export const secret = 1;" }],
  });
  expect(
    JSON.parse(
      db.query<{ fields: string }, []>(`select fields from catboat_trail order by id desc limit 1`).get()!.fields,
    ),
  ).toEqual([{ op: "add", path: "/code/a.js", value: "[code]" }]);
  await until(
    () =>
      Boolean(
        db.query<{ tested: string | null }, []>(`select tested from catboat_assembly where id = 1`).get()?.tested,
      ),
    "assembly 1 settled",
  );

  // MCP edit_thing accepts `patch` and rejects both or neither.
  const call = async (args: object) => {
    const res = await fetch(`http://localhost:${server.port}/mcp/agent-tok`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "edit_thing", arguments: args },
      }),
    });
    const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    return result.isError ? { no: result.content[0]!.text } : JSON.parse(result.content[0]!.text);
  };
  expect(await call({ doc: "notes", kind: "a-note", key: 1 })).toEqual({ no: "edit_thing needs fields or patch" });
  expect(await call({ doc: "notes", kind: "a-note", key: 1, fields: {}, patch: [] })).toEqual({
    no: "edit_thing needs fields or patch",
  });
  expect(
    await call({
      doc: "notes",
      kind: "a-note",
      key: 1,
      patch: [
        { op: "test", path: "/status", value: "done" },
        { op: "replace", path: "/title", value: "AgentPatched" },
      ],
    }),
  ).toEqual([
    expect.objectContaining({ kind: "a-note", key: 1, fields: expect.objectContaining({ title: "AgentPatched" }) }),
  ]);
  expect(
    await call({
      doc: "notes",
      kind: "a-note",
      key: 1,
      patch: [{ op: "test", path: "/status", value: "open" }],
    }),
  ).toEqual({ no: "it changed since you read it" });

  // WebSocket /live patch write + <catboat-doc>.patch() + Thing.patch() in happy-dom.
  enter(`http://localhost:${server.port}/`);
  browser.link = "root-tok";
  try {
    document.body.innerHTML = `<catboat-doc id="notes" doc="notes"></catboat-doc>`;
    await import("catboat/doc");
    const { define, template, Thing } = await import("catboat/thing");
    const display = template("<span></span>");
    class ANote extends Thing {
      constructor() {
        super(display);
      }
      render() {}
      patchSelf(ops: PatchOp[]) {
        return this.patch(ops);
      }
    }
    define("a-note", ANote);
    const doc = document.querySelector<CatboatDoc>("#notes")!;
    await until(() => !!doc.querySelector('a-note[key="1"]'), "note loaded");
    expect(
      await doc.patch("a-note", 1, [
        { op: "test", path: "/status", value: "done" },
        { op: "replace", path: "/title", value: "DocPatched" },
      ]),
    ).toBe("");
    await until(
      () => doc.querySelector('a-note[key="1"]')?.getAttribute("data-title") === "DocPatched",
      "title patched",
    );
    const el = doc.querySelector<ANote>('a-note[key="1"]')!;
    expect(
      await el.patchSelf([
        { op: "test", path: "/title", value: "DocPatched" },
        { op: "replace", path: "/status", value: "open" },
      ]),
    ).toBe("");
    await until(() => el.getAttribute("data-status") === "open", "status patched");
    expect(await el.patchSelf([{ op: "test", path: "/status", value: "done" }])).toBe("it changed since you read it");
    // Finding 12: Thing.patch(null) dispatches dedicated "patch" event and never deletes via "write".
    expect(await el.patchSelf(null as unknown as PatchOp[])).toBe("a patch is an array of operations");
    expect(s.read(1, "notes").some((x) => x.key === 1)).toBe(true);
  } finally {
    await leave();
  }

  // Snapshot store supports patch writes and preconditions identically.
  const objects = memoryObjects();
  const snap = await openSnapshotStore(objects, { owner: "p" });
  const store = snapshotDocStore(snap);
  try {
    await store.mutate((on) => {
      on.run(SCHEMA);
      members(on, SQL, { root: "root-tok" });
      on.run(`insert into note (id, title, status) values (1, 'Snap', 'open')`);
    });
    expect(
      await store.write(1, {
        doc: "notes",
        kind: "a-note",
        key: 1,
        patch: [
          { op: "test", path: "/status", value: "open" },
          { op: "replace", path: "/title", value: "Snap2" },
        ],
      }),
    ).toEqual({ changed: true, touched: ["note"] });
    expect(
      await store.write(1, {
        doc: "notes",
        kind: "a-note",
        key: 1,
        patch: [{ op: "test", path: "/title", value: "Snap" }],
      }),
    ).toEqual({ no: "it changed since you read it" });
  } finally {
    await snap.release();
  }
});

test("review mends: copy bomb guard, direct move guard, null MCP exclusivity, test-only no-op, and trail redaction", async () => {
  // Exponential copy bomb refused with PatchError before allocating past 1 MiB.
  const bomb: PatchOp[] = Array.from({ length: 20 }, (_, i) => ({ op: "copy", from: "", path: `/c${i}` }));
  expect(() => applyPatch({ x: "a".repeat(128), n: 1, b: true, u: null }, bomb)).toThrow(PatchError);
  expect(() => applyPatch({ x: "a".repeat(600_000) }, [{ op: "copy", from: "/x", path: "/y" }])).toThrow(
    "patch result is too large (max 1 MiB)",
  );
  // Direct applyPatch rejects descendant move even without validatePatch.
  expect(() => applyPatch({ arr: [{ x: 1 }, { x: 2 }] }, [{ op: "move", from: "/arr/0", path: "/arr/0/x" }])).toThrow(
    "a move cannot target inside its own path",
  );

  const db = new Database(":memory:");
  db.run(SCHEMA);
  db.run(`create table nullish (id integer primary key)`);
  const a = assemblies(
    db,
    `${SQL}
    create view doc_nullish (who, doc, kind, key, fields) as select 1, 'nullish', 'a-null', id, 'null' from nullish;
    create trigger edit_nullish instead of update on doc_nullish begin select 1; end;`,
  );
  const t = trail(db, a.sql, { maxFields: 1000 });
  const remake = members(db, t.sql, { root: "root-tok" });
  db.run(`insert into catboat_link (token, member, label) values ('agent-tok', 1, 'Bot')`);
  db.run(`insert into note (id, title, status) values (1, 'Milk', 'open')`);
  db.run(`insert into nullish (id) values (1)`);
  const s = catboat(db);
  t.serve(s);
  a.serve(s, remake);
  const server = Bun.serve({
    port: 0,
    routes: { ...s.routes, "/mcp/:token": mcp(s, "Notes") },
    websocket: s.websocket,
  });
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });

  // MCP edit_thing rejects mixed fields + patch even when one is null.
  const callMcp = async (args: object) => {
    const res = await fetch(`http://localhost:${server.port}/mcp/agent-tok`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "edit_thing", arguments: args },
      }),
    });
    return ((await res.json()) as { result: { isError?: boolean; content: [{ text: string }] } }).result;
  };
  expect(await callMcp({ doc: "notes", kind: "a-note", key: 1, fields: { title: "X" }, patch: null })).toMatchObject({
    isError: true,
    content: [{ text: "edit_thing needs fields or patch" }],
  });
  expect(
    await callMcp({
      doc: "notes",
      kind: "a-note",
      key: 1,
      fields: null,
      patch: [{ op: "test", path: "/status", value: "open" }],
    }),
  ).toMatchObject({ isError: true, content: [{ text: "edit_thing needs fields or patch" }] });
  // Finding 1: fields: null, fields: [], and patch: null must be rejected and never delete the row.
  expect(await callMcp({ doc: "notes", kind: "a-note", key: 1, fields: null })).toMatchObject({
    isError: true,
    content: [{ text: "edit_thing fields must be an object" }],
  });
  expect(await callMcp({ doc: "notes", kind: "a-note", key: 1, fields: [] })).toMatchObject({
    isError: true,
    content: [{ text: "edit_thing fields must be an object" }],
  });
  expect(await callMcp({ doc: "notes", kind: "a-note", key: 1, patch: null })).toMatchObject({
    isError: true,
    content: [{ text: "edit_thing patch must be an array" }],
  });
  expect(s.read(1, "notes").some((x) => x.key === 1)).toBe(true);

  // Finding 12: tools/list exposes patch.items schema.
  const listRes = await fetch(`http://localhost:${server.port}/mcp/agent-tok`, {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
  });
  const editTool = (
    (await listRes.json()) as {
      result: { tools: { name: string; inputSchema: { properties: { patch?: { items?: object } } } }[] };
    }
  ).result.tools.find((t) => t.name === "edit_thing")!;
  expect(editTool.inputSchema.properties.patch?.items).toMatchObject({
    type: "object",
    required: ["op", "path"],
    properties: { op: { enum: ["add", "remove", "replace", "move", "copy", "test"] } },
  });

  // Findings 3, 4, 13 & 14: op count, unified depth (not test), deepening move/copy, missing from, zero-clone move,
  // and no leaked open doc on bad edit_thing shape (Finding 5).
  expect(() =>
    validatePatch(Array.from({ length: 257 }, () => ({ op: "test", path: "/status", value: "open" }))),
  ).toThrow("a patch has at most 256 operations");
  expect(() => validatePatch([{ op: "move", path: "/a" }])).toThrow("patch move needs a from path");
  expect(() => validatePatch([{ op: "copy", path: "/a" }])).toThrow("patch copy needs a from path");
  let deep: unknown = 1;
  for (let i = 0; i < 34; i++) deep = { next: deep };
  expect(() => validatePatch([{ op: "add", path: "/deep", value: deep }])).toThrow(
    "value is nested too deeply (max depth 32)",
  );
  // test op is uncapped; fields writes enforce the same depth cap (Finding 13).
  expect(() => validatePatch([{ op: "test", path: "/deep", value: deep }])).not.toThrow();
  expect(() => s.write(1, { doc: "notes", kind: "a-note", key: 1, fields: { deep } })).toThrow(
    "value is nested too deeply (max depth 32)",
  );
  // Deepening move/copy cannot exceed depth 32 (Finding 13).
  let depth20: unknown = 1;
  for (let i = 0; i < 20; i++) depth20 = { n: depth20 };
  const holder: Record<string, unknown> = { x: 1 };
  const deepTarget = Array.from({ length: 15 }, () => "d").join("/");
  let cur = holder;
  for (let i = 0; i < 15; i++) {
    const next: Record<string, unknown> = {};
    cur.d = next;
    cur = next;
  }
  holder.src = depth20;
  expect(() => applyPatch(holder, [{ op: "move", from: "/src", path: `/${deepTarget}/end` }])).toThrow(
    "value is nested too deeply (max depth 32)",
  );
  expect(() => applyPatch(holder, [{ op: "copy", from: "/src", path: `/${deepTarget}/end` }])).toThrow(
    "value is nested too deeply (max depth 32)",
  );
  // Missing parent names stored-row / reference semantics (Finding 14).
  expect(() =>
    applyPatch({ items: [{ kind: "an-item", key: 1 }] }, [{ op: "replace", path: "/items/0/fields/text", value: "x" }]),
  ).toThrow("held children as { kind, key } references");
  // Repeated copy/remove stays bounded by cumulative 1 MiB budget (Finding 3).
  expect(() =>
    applyPatch({ big: "x".repeat(350_000) }, [
      { op: "copy", from: "/big", path: "/c1" },
      { op: "remove", path: "/c1" },
      { op: "copy", from: "/big", path: "/c2" },
      { op: "remove", path: "/c2" },
      { op: "copy", from: "/big", path: "/c3" },
    ]),
  ).toThrow("patch result is too large (max 1 MiB)");
  // 15 self-copies + 240 moves run fast without cloning on move (Finding 4).
  const moveOps: PatchOp[] = [
    { op: "add", path: "/a", value: [{}, {}, {}, {}, {}, {}, {}, {}] },
    ...Array.from({ length: 15 }, () => ({ op: "copy" as const, from: "/a", path: "/a/-" })),
    ...Array.from({ length: 240 }, (_, i) => ({
      op: "move" as const,
      from: i % 2 === 0 ? "/a" : "/b",
      path: i % 2 === 0 ? "/b" : "/a",
    })),
  ];
  expect(validatePatch(moveOps)).toHaveLength(256);
  expect(applyPatch({}, moveOps)).toBeDefined();
  // Bad edit_thing shape never leaks an open doc refcount (Finding 5).
  expect(s.heard()).toEqual([]);

  // Pure test-only patch skips UPDATE -> Unchanged and no spurious trail row.
  const trailBefore = db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()!.n;
  expect(() =>
    s.write(1, { doc: "notes", kind: "a-note", key: 1, patch: [{ op: "test", path: "/status", value: "open" }] }),
  ).toThrow("nothing changed");
  expect(db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()!.n).toBe(trailBefore);

  // JSON 'null' row fields normalize to {} (not throwing parent error).
  expect(() =>
    s.write(1, { doc: "nullish", kind: "a-null", key: 1, patch: [{ op: "add", path: "/a", value: 1 }] }),
  ).not.toThrow("parent does not exist");

  // Assemblies allow test op on path "" and trail redacts without inventing value on remove/move.
  s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: { says: "Redacted", code: { "a.js": "export const x = 1;" } },
  });
  const asmId = db.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  await until(
    () =>
      Boolean(
        db.query<{ tested: string | null }, [number]>(`select tested from catboat_assembly where id = ?`).get(asmId)
          ?.tested,
      ),
    "assembly settled",
  );
  const asmFields = s.read(1, "assemblies").find((x) => x.key === asmId)!.fields!;
  s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    key: asmId,
    patch: [
      { op: "test", path: "", value: asmFields },
      { op: "replace", path: "/code", value: { "a.js": "export const x = 1;", "b.js": "export const y = 2;" } },
      { op: "remove", path: "/code/b.js" },
      { op: "replace", path: "/says", value: "Redacted2" },
    ],
  });
  const logged = JSON.parse(
    db.query<{ fields: string }, []>(`select fields from catboat_trail order by id desc limit 1`).get()!.fields,
  ) as Record<string, unknown>[];
  expect(logged[0]).toMatchObject({ op: "test", path: "", value: { says: "Redacted", code: ["a.js"] } });
  expect(logged[1]).toEqual({ op: "replace", path: "/code", value: ["a.js", "b.js"] });
  expect(logged[2]).toEqual({ op: "remove", path: "/code/b.js" });
  expect("value" in logged[2]!).toBe(false);
  await until(
    () =>
      Boolean(
        db.query<{ tested: string | null }, [number]>(`select tested from catboat_assembly where id = ?`).get(asmId)
          ?.tested,
      ),
    "revised assembly settled",
  );
});
