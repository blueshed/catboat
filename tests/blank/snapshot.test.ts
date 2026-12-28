// End-to-end tests for Blank on fenced remote snapshots (`blankSnapshot`, `gcsFileStore`, revision handoff).
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { tmpdir } from "node:os";

import { blankSnapshot } from "catboat/blank";
import { folder } from "catboat/files";
import { ConflictError, gcsFileStore, type ObjectMeta, type ObjectStore } from "catboat/snapshot";

import { until } from "../until.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

function memoryObjects(): ObjectStore {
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

function fakeGcsFiles() {
  const blobs = new Map<string, Uint8Array>();
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    if (url.includes("uploadType=media")) {
      const name = new URL(url).searchParams.get("name")!;
      blobs.set(name, new Uint8Array(init?.body as Uint8Array));
      return Response.json({ name });
    }
    const name = decodeURIComponent(/\/o\/([^?]+)/.exec(url)![1]!);
    if (method === "DELETE") {
      return blobs.delete(name) ? new Response(null, { status: 204 }) : new Response(null, { status: 404 });
    }
    const found = blobs.get(name);
    if (!found) return new Response(null, { status: 404 });
    if (url.includes("alt=media")) return new Response(new Uint8Array(found));
    return Response.json({ name, generation: "1" });
  }) as typeof globalThis.fetch;
  return {
    blobs,
    store: gcsFileStore({
      bucket: "blank-test",
      prefix: "files/",
      endpoint: "https://storage.googleapis.com",
      getToken: async () => "test-token",
      fetch: fakeFetch,
    }),
  };
}

const mcpCall = async (url: string, name: string, args: Record<string, unknown> = {}) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  if (json.result.isError) throw new Error(json.result.content[0]!.text);
  return JSON.parse(json.result.content[0]!.text);
};

test("blankSnapshot persists assemblies, MCP trial preview, GCS file uploads, and hands off across Cloud Run revisions", async () => {
  const objects = memoryObjects();
  const files = fakeGcsFiles();
  const r1 = await blankSnapshot(objects, {
    port: 0,
    root: "root-secret",
    writer: "writer-secret",
    store: files.store,
    trail: true,
    signals: false,
    snapshot: { owner: "rev1", revision: "blank-00001-aaa", renewEveryMs: 25, leaseTtlMs: 10_000 },
  });
  stops.push(() => r1.stop());
  const base1 = String(r1.server.url).replace(/\/$/, "");
  expect(r1.writer).toBe("/mcp/writer-secret");
  expect((await fetch(`${base1}/_ready`)).status).toBe(200);
  expect((await fetch(`${base1}/Bad_Page`)).status).toBe(404);
  expect((await fetch(`${base1}/`, { headers: { cookie: "link=root-secret" } })).status).toBe(200);

  // Add an assembly with a table + doc holding a file via MCP door, wait for trial, preview & join over MCP, approve.
  const door = `${base1}${r1.writer}`;
  const added = (await mcpCall(door, "add_thing", {
    doc: "assemblies",
    kind: "an-assembly",
    fields: {
      says: "notes with file",
      code: {
        "notes.migration.sql": `create table if not exists note (id integer primary key, body text not null, pic references catboat_file (name));`,
        "notes.sql": `
          create view doc_notes (who, doc, kind, key, fields) as
          select a.who, 'notes', 'a-note', n.id, json_object('body', n.body, 'pic', n.pic)
          from asks a join note n;
          create trigger add_note instead of insert on doc_notes
          when new.doc = 'notes' and new.kind = 'a-note' and exists (select 1 from asks where who = new.who) begin
            insert into note (body, pic) values (new.fields ->> 'body', new.fields ->> 'pic');
          end;`,
        "a-note.js": `export default 1;`,
      },
    },
  })) as { key: number }[];
  const assemblyId = added[0]!.key;
  await until(() => {
    const row = r1.s.db
      .query<{ tested: string | null; fails: number | null }, [number]>(
        `select tested, fails from catboat_assembly where id = ?`,
      )
      .get(assemblyId);
    return row?.tested != null && row.fails === 0;
  });

  // Open Preview over WS so MCP `trial` lookup exercises blankSnapshot's `preview` delegate.
  // @ts-expect-error Bun WebSocket accepts headers
  const ws = new WebSocket(`ws://127.0.0.1:${r1.server.port}/live`, { headers: { cookie: "link=root-secret" } });
  const msgs: Record<string, unknown>[] = [];
  ws.onmessage = (e) => msgs.push(JSON.parse(String(e.data)) as Record<string, unknown>);
  await new Promise((resolve) => (ws.onopen = resolve));
  ws.send(JSON.stringify({ try: assemblyId, open: "notes" }));
  await until(() => msgs.some((m) => typeof m.trial === "string"));
  const trialId = msgs.find((m) => typeof m.trial === "string")!.trial as string;
  expect(await mcpCall(door, "read_doc", { doc: "notes", trial: trialId })).toEqual([]);
  ws.send(JSON.stringify({ try: assemblyId, draft: 1, version: 0, seen: 1 }));
  await until(() => !!r1.s.db.query(`select 1 from catboat_assembly_seen where assembly = ?`).get(assemblyId));

  // Approve assembly, upload an image to GCS file store, and reference it in a note.
  await r1.s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    key: assemblyId,
    fields: { approve: { draft: 1, version: 0 } },
  });
  const picBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const up = await fetch(`${base1}/file/shot.png`, {
    method: "PUT",
    headers: { cookie: "link=root-secret", origin: base1 },
    body: picBytes,
  });
  expect(up.status).toBe(201);
  const fileName = await up.text();
  expect(files.blobs.size).toBe(1);
  await mcpCall(door, "add_thing", { doc: "notes", kind: "a-note", fields: { body: "first", pic: fileName } });

  // Rolling deploy: revision 2 starts while revision 1 is still warm -> cooperative lease handoff!
  const r2 = await blankSnapshot(objects, {
    port: 0,
    root: "root-secret",
    writer: "writer-secret",
    store: files.store,
    signals: false,
    snapshot: {
      owner: "rev2",
      revision: "blank-00002-bbb",
      renewEveryMs: 60_000,
      handoffPollMs: 15,
      handoffTimeoutMs: 5_000,
    },
  });
  stops.push(() => r2.stop());
  const base2 = String(r2.server.url).replace(/\/$/, "");
  expect((await fetch(`${base1}/_ready`)).status).toBe(503);
  expect((await fetch(`${base2}/_ready`)).status).toBe(200);
  expect((await fetch(`${base2}/notes`, { headers: { cookie: "link=root-secret" } })).status).toBe(200);
  expect((await fetch(`${base2}/code/v/1/a-note.js`, { headers: { cookie: "link=root-secret" } })).status).toBe(200);
  const gotPic = await fetch(`${base2}/file/${fileName}?doc=notes`, { headers: { cookie: "link=root-secret" } });
  expect(gotPic.status).toBe(200);
  expect(new Uint8Array(await gotPic.arrayBuffer())).toEqual(picBytes);
  expect(await mcpCall(`${base2}${r2.writer}`, "read_doc", { doc: "notes" })).toEqual([
    { kind: "a-note", key: 1, fields: { body: "first", pic: fileName } },
  ]);
  ws.close();
});

test("blankSnapshot supports default options and auto-generated writer link across restarts", async () => {
  const objects = memoryObjects();
  const dir = `${tmpdir()}/catboat-blank-snap-${crypto.randomUUID()}`;
  const prevFiles = process.env.FILES;
  process.env.FILES = dir;
  try {
    const first = await blankSnapshot(objects, { port: 0, root: "r", signals: false });
    const firstWriter = first.writer;
    expect(firstWriter).toStartWith("/mcp/");
    await first.stop();
    const second = await blankSnapshot(objects, { port: 0, root: "r", signals: false });
    expect(second.writer).toBe(firstWriter);
    await second.stop();
  } finally {
    if (prevFiles === undefined) delete process.env.FILES;
    else process.env.FILES = prevFiles;
  }
});

test("a Blank from 0.3.16 kept in a bucket starts, with compute or without", async () => {
  const old = new Database(":memory:");
  old.run(await Bun.file(new URL("../before/store-0.3.16.sql", import.meta.url)).text());
  // its people come in by their links
  old.run(`delete from member_account`);
  for (const compute of [false, true]) {
    const objects = memoryObjects();
    await objects.put("store.sqlite", old.serialize(), { ifGenerationMatch: "0", opId: "before" });
    const store = folder(`${tmpdir()}/catboat-blank-old-${crypto.randomUUID()}`);
    const { s, stop } = await blankSnapshot(objects, { port: 0, root: "foo", store, compute, signals: false });
    expect([await s.whoHas("foo"), (await s.list(1)).includes("notes"), await s.hasView("cells")]).toEqual([
      1,
      true,
      compute,
    ]);
    await stop();
  }
  old.close();
});
