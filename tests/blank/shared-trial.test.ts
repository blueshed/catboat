import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { app, database } from "catboat/app";
import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";
import { mcp } from "catboat/mcp";

import { write } from "../../examples/assemblies/lists.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, part, sockets, spread, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-shared-trial-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const door = `http://localhost:${server.port}${writer}`;
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;

async function rpc(endpoint: string, method: string, params: object = {}) {
  const res = await fetch(endpoint, {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return (await res.json()) as { result?: any; error?: { code: number; message: string } };
}

async function call(endpoint: string, name: string, args: object = {}) {
  const { result, error } = await rpc(endpoint, "tools/call", { name, arguments: args });
  if (error) return { text: error.message, content: [] as { type: string; text?: string }[], isError: true };
  return {
    text: result.content[0]!.text as string,
    content: result.content as { type: string; text?: string }[],
    isError: !!result.isError,
  };
}

async function tried(told: string) {
  type Said = { key: number; fields: { tested: string | null } };
  const [written] = JSON.parse(told) as [Said];
  for (let i = 0; i < 200; i++) {
    const got = (JSON.parse((await call(door, "read_doc", { doc: "assemblies" })).text) as Said[]).find(
      (a) => a.key === written.key,
    )?.fields.tested;
    if (got != null) return got;
    await Bun.sleep(5);
  }
  throw new Error("timed out waiting for assembly trial");
}

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("<script"));
  browser.link = "foo";
  await import("../../examples/blank/page.ts");
});

afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm", ".pid"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("CB-02: preview frame and agent share one private trial copy with consistent rules and lifecycle", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "socket");
  const proposal = await write(door);
  expect(await tried(proposal)).toStartWith("It runs");
  const [{ key }] = JSON.parse(proposal);

  // Add Sam and look up Sam's key and agent link by name (never assume numeric keys).
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const samId = s.read(1, "members").find((t) => t.kind === "a-member" && t.fields?.name === "Sam")!.key;
  s.write(samId, { doc: "members", kind: "a-link", fields: { name: "Sam agent" } });
  const samLink = s.read(samId, "members").find((t) => t.kind === "a-link" && t.fields?.name === "Sam agent")!.fields!
    .path as string;
  const samDoor = `http://localhost:${server.port}${samLink}`;

  // tools/list advertises trial when preview is enabled, and unknown tool names still report accurately.
  const listed = (await rpc(door, "tools/list")).result.tools as {
    name: string;
    inputSchema: { properties: object };
  }[];
  expect(listed.find((t) => t.name === "read_doc")!.inputSchema.properties).toHaveProperty("trial");
  expect((await call(door, "no_such_tool", { trial: "missing" })).text).toBe("no tool called no_such_tool");

  // An app without preview omits trial and reports that clearly when passed.
  const plainDb = database(":memory:");
  try {
    const plain = app(plainDb, "create view approvers (member) as select 1;", { root: "root" }).s;
    plain.write(1, { doc: "members", kind: "a-link", fields: { name: "Agent" } });
    const plainToken = (
      plain.read(1, "members").find((t) => t.kind === "a-link" && t.fields?.name === "Agent")!.fields!.path as string
    ).slice("/mcp/".length);
    const handle = mcp(plain);
    const plainReq = (method: string, params: object = {}) =>
      handle(
        Object.assign(
          new Request(`http://localhost/mcp/${plainToken}`, {
            method: "POST",
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          }),
          { params: { token: plainToken } },
        ) as any,
      ).then((r) => r.json() as Promise<{ result: any }>);
    const plainTools = (await plainReq("tools/list")).result.tools as { inputSchema: { properties: object } }[];
    expect(plainTools[0]!.inputSchema.properties).not.toHaveProperty("trial");
    const noPreview = (await plainReq("tools/call", { name: "list_docs", arguments: { trial: "x" } })).result;
    expect(noPreview.isError).toBe(true);
    expect(noPreview.content[0].text).toContain("doesn't expose preview trials");
  } finally {
    plainDb.close();
  }

  // Upload a real file so we can verify trial read_doc never reads live image bytes from store.
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const putRes = await fetch(`http://localhost:${server.port}/file/dot.png`, {
    method: "PUT",
    headers: { cookie: "link=foo" },
    body: png,
  });
  const fileName = (await putRes.text()).trim();
  expect(putRes.status).toBe(201);

  const seen: Record<string, unknown>[] = [];
  const hear = (e: Event) => seen.push(...spread((e as CustomEvent).detail));
  addEventListener("try", hear);
  const say = (m: object) => $<CatboatDoc>("#assemblies").say({ try: key, ...m });
  try {
    await say({ open: "lists" });
    await until(() => seen.some((m) => m.trial), "trial id");
    const trial = seen.find((m) => m.trial)!.trial as string;

    // Preview bar displays the trial ID on open and clears it on close.
    const row = $<any>(`#assemblies > an-assembly[key="${key}"]`);
    row.show();
    dispatchEvent(new CustomEvent("try", { detail: { try: key, trial } }));
    expect(part(row, "trial").textContent).toBe(trial);
    part(row, "close").click();
    expect(part(row, "trial").textContent).toBe("");

    // Reopen fresh for the live two-way checks.
    seen.length = 0;
    await say({ open: "lists" });
    await until(() => seen.some((m) => m.trial), "fresh trial id");
    const active = seen.find((m) => m.trial)!.trial as string;

    // Discovery, member read-only access, refusal rules (including slash variants), and cross-member isolation.
    expect((await call(door, "read_instructions", { trial: active })).isError).toBe(false);
    expect(JSON.parse((await call(door, "list_docs", { trial: active })).text)).not.toContain("assemblies");
    expect((await call(door, "read_doc", { doc: "members", trial: active })).isError).toBe(false);
    for (const req of [
      ["read_doc", { doc: "assemblies", trial: active }],
      ["read_doc", { doc: "assemblies/1", trial: active }],
      ["add_thing", { doc: "members", kind: "a-member", fields: { name: "X" }, trial: active }],
      ["edit_thing", { doc: "members", kind: "a-member", key: 1, fields: { name: "Nope" }, trial: active }],
      ["remove_thing", { doc: "members", kind: "a-member", key: 1, trial: active }],
      ["edit_thing", { doc: "members/1", kind: "a-member", key: 1, fields: { name: "Nope" }, trial: active }],
      ["file_path", { trial: active }],
      ["list_docs", { trial: "missing" }],
    ] as const) {
      expect((await call(door, req[0], req[1])).isError).toBe(true);
    }
    expect((await call(samDoor, "list_docs", { trial: active })).isError).toBe(true);

    // Frame itself is also refused members/x writes under the shared rule.
    seen.length = 0;
    await say({ doc: "members/1", kind: "a-member", key: 1, fields: { name: "Nope" }, mark: 41 });
    await until(() => seen.some((m) => m.mark === 41 && m.no), "members/1 refused on frame");

    // Frame adds a list carrying the live file name; relay arrives once and BEFORE done: mark.
    seen.length = 0;
    await say({ doc: "lists", kind: "a-list", fields: { name: fileName }, mark: 7 });
    await until(() => seen.some((m) => m.done === 7), "frame add done");
    const listEvents = seen.filter((m) => m.kind === "a-list" && m.fields);
    expect(listEvents).toHaveLength(1);
    const relayIdx = seen.indexOf(listEvents[0]!);
    const doneIdx = seen.findIndex((m) => m.done === 7);
    expect(relayIdx).toBeLessThan(doneIdx);

    // Agent sees the frame's row and receives no live image block for its file: field.
    const readLists = await call(door, "read_doc", { doc: "lists", trial: active });
    expect(readLists.isError).toBe(false);
    expect(readLists.text).toContain(fileName);
    expect(readLists.content.some((c) => c.type === "image")).toBe(false);

    // Agent edits the row the frame added (via list/<id>); frame receives exactly one relayed update.
    seen.length = 0;
    const listKey = (JSON.parse(readLists.text) as { key: number }[])[0]!.key;
    const edited = await call(door, "edit_thing", {
      doc: `list/${listKey}`,
      kind: "the-list",
      key: listKey,
      fields: { name: "Shopping" },
      trial: active,
    });
    expect(edited.isError).toBe(false);
    await until(() => seen.some((m) => m.kind === "a-list" && (m.fields as any)?.name === "Shopping"), "agent relay");
    expect(seen.filter((m) => m.kind === "a-list")).toHaveLength(1);
    expect(db.query("select 1 from sqlite_master where type = 'table' and name = 'list'").get()).toBeNull();

    // Closing the preview ends agent access (poll across WS -> HTTP boundary).
    await say({ shut: 1 });
    await until(async () => (await call(door, "list_docs", { trial: active })).isError, "trial closed");

    // Reopen, edit draft -> old trial ID is refused, and a frame write emits the new trial ID.
    seen.length = 0;
    await say({ open: "lists" });
    await until(() => seen.some((m) => m.trial), "second trial id");
    const beforeEdit = seen.find((m) => m.trial)!.trial as string;
    const revised = await call(door, "edit_thing", {
      doc: "assemblies",
      kind: "an-assembly",
      key,
      fields: { says: "Lists revised" },
    });
    expect(revised.isError).toBe(false);
    expect((await call(door, "list_docs", { trial: beforeEdit })).isError).toBe(true);
    seen.length = 0;
    await say({ doc: "lists", kind: "a-list", fields: { name: "After edit" }, mark: 8 });
    await until(() => seen.some((m) => m.done === 8), "write on rebuilt copy");
    const afterEdit = seen.find((m) => m.trial)?.trial as string;
    expect(afterEdit).toBeTruthy();
    expect(afterEdit).not.toBe(beforeEdit);
    expect((await call(door, "list_docs", { trial: afterEdit })).isError).toBe(false);

    // Revoking/replacing the agent link immediately stops access to the trial.
    const writerRow = s.read(1, "members").find((t) => t.kind === "a-link" && t.fields?.name === "Writer")!;
    s.write(1, { doc: "members", kind: "a-link", key: writerRow.key, fields: { replace: 1 } });
    const newPath = s.read(1, "members").find((t) => t.kind === "a-link" && t.key === writerRow.key)!.fields!
      .path as string;
    const newDoor = `http://localhost:${server.port}${newPath}`;
    expect((await call(door, "list_docs", { trial: afterEdit })).isError).toBe(true);
    expect((await call(newDoor, "list_docs", { trial: afterEdit })).isError).toBe(false);

    // Closing the WebSocket itself also ends the agent's access.
    sockets.at(-1)!.close();
    await until(async () => (await call(newDoor, "list_docs", { trial: afterEdit })).isError, "socket closed");
  } finally {
    removeEventListener("try", hear);
  }
});
