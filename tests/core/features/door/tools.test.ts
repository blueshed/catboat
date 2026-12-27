// The door's tools as MCP says them: what each answers and how that is described, and the images a doc holds.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { files, folder, paths, type Store } from "catboat/files";
import { mcp } from "catboat/mcp";

import { household } from "../people/household.ts";

test("Stage 9 MCP spec alignment: tool annotations, outputSchema/structuredContent, 404 on bad token, and bounded image blocks in read_doc", async () => {
  const dir = mkdtempSync(`${tmpdir()}/catboat-mcp-277-`);
  const on = new Database(":memory:");
  on.run(`create table pic (id integer primary key, file text, hidden integer default 0)`);
  const picSql = `
    create view doc_pics (who, doc, kind, key, fields) as
    select a.who, 'pics', 'a-pic', p.id, json_object('file', p.file) from asks a join pic p where p.hidden = 0;
    create trigger add_pic instead of insert on doc_pics when new.kind = 'a-pic' begin
      insert into pic (file) values (new.fields ->> 'file');
    end;
    create trigger edit_pic instead of update on doc_pics when new.kind = 'a-pic' begin
      update pic set file = coalesce(new.fields ->> 'file', file), hidden = coalesce(new.fields ->> 'hidden', hidden) where id = old.key;
    end;
    create trigger del_pic instead of delete on doc_pics when old.kind = 'a-pic' begin
      delete from pic where id = old.key;
    end;`;

  // Minimal strict JSON Schema validator matching our advertised outputSchema forms
  const matchesSchema = (val: unknown, schema: any): boolean => {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const kindOf =
      val === null
        ? "null"
        : Array.isArray(val)
          ? "array"
          : typeof val === "number" && Number.isInteger(val)
            ? "integer"
            : typeof val;
    if (!types.includes(kindOf)) return false;
    if (kindOf === "array" && schema.items) return (val as unknown[]).every((v) => matchesSchema(v, schema.items));
    if (kindOf === "object") {
      const obj = val as Record<string, unknown>;
      for (const req of schema.required ?? []) if (!(req in obj)) return false;
      for (const [k, sub] of Object.entries(schema.properties ?? {}))
        if (k in obj && !matchesSchema(obj[k], sub)) return false;
    }
    return true;
  };

  // Instrument Store to count bytes read, inject one failing stream, and simulate an oversized multi-chunk object
  const disk = folder(dir);
  const bytesRead = new Map<string, number>();
  let failingKey = "";
  let giantKey = "";
  const store: Store = {
    file(name) {
      if (name === failingKey) {
        return {
          exists: async () => true,
          write: async () => 0,
          delete: async () => {},
          stream: () =>
            new ReadableStream({
              start(ctrl) {
                ctrl.error(new Error("SECRET_BUCKET_INTERNAL_ERROR"));
              },
            }),
        };
      }
      if (name === giantKey) {
        return {
          exists: async () => true,
          write: async () => 0,
          delete: async () => {},
          stream: () => {
            let sent = 0;
            const chunk = new Uint8Array(64 * 1024);
            return new ReadableStream({
              pull(ctrl) {
                if (sent >= 10 * 1024 * 1024) return ctrl.close();
                sent += chunk.byteLength;
                bytesRead.set(name, (bytesRead.get(name) ?? 0) + chunk.byteLength);
                ctrl.enqueue(chunk);
              },
            });
          },
        };
      }
      const real = disk.file(name);
      return {
        exists: () => real.exists(),
        write: (d, o) => real.write(d, o),
        delete: () => real.delete(),
        stream: () => {
          const reader = (real.stream() as ReadableStream<Uint8Array>).getReader();
          return new ReadableStream({
            async pull(ctrl) {
              const { done, value } = await reader.read();
              if (done) return ctrl.close();
              bytesRead.set(name, (bytesRead.get(name) ?? 0) + value.byteLength);
              ctrl.enqueue(value);
            },
            async cancel() {
              await reader.cancel();
            },
          });
        },
      };
    },
  };

  const { s } = household(picSql, { db: on, root: "root-tok" });
  Object.assign(s.routes, files(s, store), { "/mcp/:token": mcp(s, "Pics app", paths(s), store) });
  on.run(`insert into catboat_link (token, member, label) values (encrypt('agent-tok'), 1, 'Agent')`);
  const srv = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const rpc = async (token: string, method: string, params?: object, headers?: Record<string, string>) => {
    const res = await fetch(`${srv.url}mcp/${token}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    // 1. Unknown token returns HTTP 404; unsupported version returns 400 (-32022); mismatched headers return 400 (-32020); cross-origin Origin returns 403
    expect((await rpc("nope", "ping")).status).toBe(404);
    const badHeaderProto = await rpc("agent-tok", "ping", undefined, { "mcp-protocol-version": "2099-01-01" });
    expect(badHeaderProto.status).toBe(400);
    expect(badHeaderProto.body).toEqual({
      jsonrpc: "2.0",
      id: 1,
      error: {
        code: -32022,
        message: "Unsupported protocol version",
        data: {
          supported: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"],
          requested: "2099-01-01",
        },
      },
    });
    const badMetaProto = await rpc("agent-tok", "server/discover", {
      _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" },
    });
    expect([badMetaProto.status, badMetaProto.body.error.code, badMetaProto.body.error.data.requested]).toEqual([
      400,
      -32022,
      "2099-01-01",
    ]);
    expect(
      (
        await rpc(
          "agent-tok",
          "server/discover",
          { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
          { "mcp-protocol-version": "2025-11-25" },
        )
      ).body.error.code,
    ).toBe(-32020);
    expect((await rpc("agent-tok", "server/discover", undefined, { "mcp-method": "tools/list" })).body.error.code).toBe(
      -32020,
    );
    expect(
      (await rpc("agent-tok", "tools/call", { name: "list_docs" }, { "mcp-name": "read_doc" })).body.error.code,
    ).toBe(-32020);
    expect((await rpc("agent-tok", "ping", undefined, { "mcp-protocol-version": "2025-06-18" })).status).toBe(200);
    expect((await rpc("agent-tok", "ping", undefined, { "mcp-protocol-version": "2025-11-25" })).status).toBe(200);
    expect((await rpc("agent-tok", "ping", undefined, { origin: "https://evil.example" })).status).toBe(403);
    expect((await rpc("agent-tok", "ping", undefined, { origin: srv.url.origin })).status).toBe(200);

    // 1b. MCP 2026-07-28 stateless discovery, required headers, cached private tools/list, complete tools/call, and retired initialize/ping
    const modernMeta = { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } };
    const modernHeaders = { "mcp-protocol-version": "2026-07-28" };
    // unsupported version on a notification still answers 400 (-32022, id: null)
    const badNotif = await fetch(`${srv.url}mcp/agent-tok`, {
      method: "POST",
      headers: { "mcp-protocol-version": "2099-01-01" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    expect([badNotif.status, (await badNotif.json()).error.code]).toEqual([400, -32022]);
    // missing required headers / _meta version on 2026-07-28 requests
    const noHeaderProto = await rpc("agent-tok", "server/discover", modernMeta);
    expect([noHeaderProto.status, noHeaderProto.body.error.code]).toEqual([400, -32020]);
    const noMetaProto = await rpc("agent-tok", "server/discover", undefined, {
      ...modernHeaders,
      "mcp-method": "server/discover",
    });
    expect([noMetaProto.status, noMetaProto.body.error.code]).toEqual([400, -32602]);
    const noMethod = await rpc("agent-tok", "server/discover", modernMeta, modernHeaders);
    expect([noMethod.status, noMethod.body.error.code]).toEqual([400, -32020]);
    const noName = await rpc(
      "agent-tok",
      "tools/call",
      { ...modernMeta, name: "list_docs" },
      {
        ...modernHeaders,
        "mcp-method": "tools/call",
      },
    );
    expect([noName.status, noName.body.error.code]).toEqual([400, -32020]);
    const disc = await rpc("agent-tok", "server/discover", modernMeta, {
      ...modernHeaders,
      "mcp-method": "server/discover",
    });
    expect(disc.status).toBe(200);
    expect(disc.body.result).toMatchObject({
      resultType: "complete",
      supportedVersions: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"],
      capabilities: { tools: {} },
      instructions: expect.stringContaining("Your who here is agent/"),
      _meta: { "io.modelcontextprotocol/serverInfo": { name: "catboat", version: expect.any(String) } },
      ttlMs: expect.any(Number),
      cacheScope: "private",
    });
    expect(disc.body.result.serverInfo).toBeUndefined();
    expect(disc.body.result.protocolVersion).toBeUndefined();
    const modernInit = await rpc("agent-tok", "initialize", modernMeta, {
      ...modernHeaders,
      "mcp-method": "initialize",
    });
    expect([modernInit.status, modernInit.body.error.code]).toEqual([404, -32601]);
    const modernPing = await rpc("agent-tok", "ping", modernMeta, { ...modernHeaders, "mcp-method": "ping" });
    expect([modernPing.status, modernPing.body.error.code]).toEqual([404, -32601]);
    const modernList = await rpc("agent-tok", "tools/list", modernMeta, {
      ...modernHeaders,
      "mcp-method": "tools/list",
    });
    expect(modernList.body.result).toMatchObject({
      resultType: "complete",
      ttlMs: expect.any(Number),
      cacheScope: "private",
    });
    const modernCall = await rpc(
      "agent-tok",
      "tools/call",
      { ...modernMeta, name: "list_docs", arguments: {} },
      { ...modernHeaders, "mcp-method": "tools/call", "mcp-name": "list_docs" },
    );
    expect(modernCall.body.result.resultType).toBe("complete");
    expect(modernCall.body.result.structuredContent).toEqual({ docs: ["members"] });
    const modernErr = await rpc(
      "agent-tok",
      "tools/call",
      { ...modernMeta, name: "no_such_tool", arguments: {} },
      { ...modernHeaders, "mcp-method": "tools/call", "mcp-name": "no_such_tool" },
    );
    expect([modernErr.body.result.resultType, modernErr.body.result.isError]).toEqual(["complete", true]);

    // 2. tools/list includes accurate annotations (no destructiveHint: false on unconstrained writes) and outputSchema on every tool
    const listed = (await rpc("agent-tok", "tools/list")).body.result.tools as any[];
    const byName = Object.fromEntries(listed.map((t) => [t.name, t]));
    expect(byName.read_instructions.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.list_docs.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.read_doc.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.file_path.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.add_thing.annotations).toEqual({ openWorldHint: false });
    expect(byName.edit_thing.annotations).toEqual({ openWorldHint: false });
    expect(byName.remove_thing.annotations).toEqual({ destructiveHint: true, openWorldHint: false });
    for (const t of listed) expect(t.outputSchema).toBeDefined();

    // 3. Validate EVERY tool's actual structuredContent against its advertised outputSchema (including removals & vanishing edits!)
    const callChecked = async (name: string, args: object = {}) => {
      const res = (await rpc("agent-tok", "tools/call", { name, arguments: args })).body.result;
      expect(res.isError).toBeUndefined();
      expect(matchesSchema(res.structuredContent, byName[name].outputSchema)).toBe(true);
      return res;
    };
    const instr = await callChecked("read_instructions");
    expect(instr.structuredContent).toEqual({ text: expect.stringContaining("Pics app") });
    const docs = await callChecked("list_docs");
    expect(docs.structuredContent).toEqual({ docs: ["members"] });
    const fp = await callChecked("file_path");
    const keepUrl = fp.structuredContent.keep as string;
    expect(keepUrl).toContain("/file/NAME?pass=");

    // 4. Test exact 1 MiB, 1 MiB + 1 byte, 10 MiB giant stream cancellation, staged .sweeping fallback, failing stream isolation, non-image ref, and duplicate dedup
    const putFile = async (filename: string, bytes: Uint8Array) =>
      await (await fetch(keepUrl.replace("NAME", filename), { method: "PUT", body: Buffer.from(bytes) })).text();
    const exact1MiB = new Uint8Array(1024 * 1024);
    exact1MiB.set([137, 80, 78, 71, 13, 10, 26, 10, 1]);
    const over1MiB = new Uint8Array(1024 * 1024 + 1);
    over1MiB.set([137, 80, 78, 71, 13, 10, 26, 10, 2]);
    const smallBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 3, 4, 5]);
    const stagedBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 6, 7, 8]);
    const exactName = await putFile("exact.png", exact1MiB);
    const overName = await putFile("over.png", over1MiB);
    const smallName = await putFile("small.png", smallBytes);
    const pdfName = await putFile("doc.pdf", new TextEncoder().encode("%PDF-1.4"));
    const stagedKey = `${"b".repeat(64)}.png`;
    writeFileSync(`${dir}/${stagedKey}.sweeping`, stagedBytes);
    const stagedName = `file:${stagedKey}`;
    failingKey = `${"c".repeat(64)}.png`;
    const failingName = `file:${failingKey}`;
    giantKey = `${"d".repeat(64)}.png`;
    const giantName = `file:${giantKey}`;
    const missingName = `file:${"a".repeat(64)}.png`;

    for (const file of [
      failingName,
      giantName,
      overName,
      pdfName,
      missingName,
      smallName,
      smallName,
      stagedName,
      exactName,
    ]) {
      await callChecked("add_thing", { doc: "pics", kind: "a-pic", fields: { file } });
    }
    const read = await callChecked("read_doc", { doc: "pics" });
    expect(read.structuredContent.things).toHaveLength(9);
    // Backend stream error never leaked; giant 10 MiB stream was cancelled right after crossing 1 MiB; small read once; staged .sweeping + exact 1 MiB attached
    expect(JSON.stringify(read)).not.toContain("SECRET_BUCKET_INTERNAL_ERROR");
    expect(bytesRead.get(giantKey)!).toBeLessThanOrEqual(1024 * 1024 + 64 * 1024);
    expect(bytesRead.get(smallName.slice(5))).toBe(smallBytes.byteLength);
    expect(read.content).toEqual([
      { type: "text", text: expect.any(String) },
      { type: "image", data: Buffer.from(smallBytes).toString("base64"), mimeType: "image/png" },
      { type: "image", data: Buffer.from(stagedBytes).toString("base64"), mimeType: "image/png" },
      { type: "image", data: Buffer.from(exact1MiB).toString("base64"), mimeType: "image/png" },
    ]);

    // 5. edit_thing making a row disappear from the view (fields: null) and remove_thing (fields: null) both conform to outputSchema!
    const vanishing = await callChecked("edit_thing", { doc: "pics", kind: "a-pic", key: 1, fields: { hidden: 1 } });
    expect(vanishing.structuredContent.things).toEqual([{ kind: "a-pic", key: 1, fields: null }]);
    const removed = await callChecked("remove_thing", { doc: "pics", kind: "a-pic", key: 2 });
    expect(removed.structuredContent.things).toEqual([{ kind: "a-pic", key: 2, fields: null }]);

    // 6. Many distinct images are capped by aggregate byte budget (2 MiB) and max attempt count (8)
    on.run(`delete from pic`);
    const medium = new Uint8Array(600 * 1024);
    for (let i = 0; i < 10; i++) {
      medium[0] = i;
      const n = await putFile(`m${i}.png`, medium);
      on.run(`insert into pic (file) values (?)`, [n]);
    }
    const gallery = await callChecked("read_doc", { doc: "pics" });
    // 3 × 600 KiB = 1.8 MiB fits under 2 MiB; the 4th (2.4 MiB) is cancelled/skipped; attempts stop at 8
    expect(gallery.content.filter((c: any) => c.type === "image")).toHaveLength(3);
  } finally {
    await srv.stop(true);
    on.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
