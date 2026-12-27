// Undo in a whole app: heard on every page and at the door, kept in a snapshot, and apart in a Preview.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { app, snapshotApp } from "catboat/app";
import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";

import { write as writeLists } from "../../../examples/assemblies/lists.ts";
import { blank } from "../../../examples/blank/server.ts";
import { health } from "../../../src/store/sqlite/read/view-health.ts";
import { browser, drawn, enter, leave, part, sockets, until } from "../../dom.ts";
import { PRIORITY_SQL, PRIORITY_TABLES, REDO, UNDO } from "../features/history/undo/priorities.ts";
import { memoryObjects } from "../store/snapshot/memory-objects.ts";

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
    await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bo" } });
    const bo = db.query<{ id: number }, []>(`select id from member where name = 'Bo'`).get()!.id;
    const boLink = db
      .query<{ token: string }, [number]>(`select token from catboat_link where member = ? and label is null`)
      .get(bo)!.token;
    await s.write(bo, { doc: "members", kind: "a-link", fields: { name: "BoMCP" } });
    const boAgentPath = (await s.read(bo, "members")).find((t) => t.kind === "a-link")!.fields!.path as string;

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
    expect(await s.list(1)).not.toContain("undo");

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
    expect(await s.list(1)).toContain("undo");
    expect(await s.list(bo)).not.toContain("undo");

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
    expect((await s.read(1, "list/1")).map((t) => t.fields!.text)).toEqual(["Milk", "Coffee", "Bread", "Tea"]);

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
    expect((await s.read(1, "list/1")).map((t) => t.fields!.text)).toEqual(["Milk", "Tea", "Coffee", "Bread"]);
    expect((await s.read(bo, "list/1")).map((t) => t.fields!.text)).toEqual(["Milk", "Tea", "Coffee", "Bread"]);

    // Non-conflicting concurrent edit on SAME item: Bo ticks Tea done=1; Ann undoes priority High->Normal
    await s.write(bo, { doc: "list/1", kind: "an-item", key: 4, fields: { done: 1 } });
    await s.write(1, { doc: "undo", kind: "the-undo", key: 1, fields: { step: "undo" } });
    expect((await s.read(1, "list/1")).find((t) => t.key === 4)?.fields).toEqual({
      text: "Tea",
      done: 1,
      priority: "Normal",
    });

    // Conflicting concurrent edit on SAME field: Bo sets Tea priority Low; Ann's redo refuses and is spent
    await s.write(bo, { doc: "list/1", kind: "an-item", key: 4, fields: { priority: "Low" } });
    await expect(s.write(1, { doc: "undo", kind: "the-undo", fields: { step: "redo" } })).rejects.toThrow(
      "that can't be redone any more",
    );
    expect((await s.read(1, "list/1")).find((t) => t.key === 4)?.fields?.priority).toBe("Low");
    expect(await s.read(1, "undo")).toEqual([]);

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

test("snapshotApp({ undo: true, trail: true }) persists undo ledger and rolls back conflicts without upload", async () => {
  const objects = memoryObjects().store;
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
    await started.s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Tea" } });
    const id = (await started.s.read(1, "list/1"))[0]!.key as number;
    await started.s.write(1, { doc: "list/1", kind: "an-item", key: id, fields: { priority: "High" } });
    expect((await started.s.read(1, "undo"))[0]?.fields).toEqual({
      undo: 2,
      redo: 0,
      last: "list/1",
      next: null,
      lastBy: null,
      nextBy: null,
      lastId: expect.any(Number),
      nextId: null,
    });
    await started.s.write(1, UNDO);
    expect((await started.s.read(1, "list/1"))[0]?.fields?.priority).toBe("Normal");
    await started.s.write(1, REDO);
    expect((await started.s.read(1, "list/1"))[0]?.fields?.priority).toBe("High");
    // Conflict rolls back the target, deletes the spent undo step, and skips writing a trail row
    const trailBefore = started.s.db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()!.n;
    started.s.db.run(`update item set priority = 'Low' where id = ?`, [id]);
    await expect(started.s.write(1, UNDO)).rejects.toThrow("that can't be undone any more");
    expect(started.s.db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()!.n).toBe(trailBefore);
    await until(async () => (await started.s.read(1, "undo"))[0]?.fields?.undo === 1, "the step is dropped");
    expect((await started.s.read(1, "undo"))[0]?.fields).toEqual({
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
    expect((await reopened.s.read(1, "undo"))[0]?.fields).toEqual({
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
    const html = await Bun.file(new URL("../../../examples/blank/index.html", import.meta.url)).text();
    document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("<script"));
    browser.link = "foo";
    // the Undo and Redo this tests are the library's own, defined here first: the page's, loaded from the server,
    // find them so, as they find an app's
    await import("catboat/doc");
    await import("catboat/the-undo");
    await import("../../../examples/blank/page.ts");
    await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "socket open");

    await writeLists(door);
    await until(
      () => db.query<{ tested: string | null }, []>(`select tested from catboat_assembly where id = 1`).get()?.tested,
      "assembly tested",
    );
    const asmId = db.query<{ id: number }, []>(`select id from catboat_assembly where id = 1`).get()!.id;
    await s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: asmId,
      fields: { approve: { draft: 1, version: 0 } },
    });
    // Create a live list (un-reversible: a-list has no delete trigger) and item so live catboat_undo has 1 row
    await s.write(1, { doc: "lists", kind: "a-list", fields: { name: "Live" } });
    await s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "Milk" } });
    const liveUndoCount = db.query<{ n: number }, []>(`select count(*) n from catboat_undo`).get()!.n;
    expect(liveUndoCount).toBe(1);
    const liveItems = async () => (await s.read(1, "list/1")).filter((t) => t.kind === "an-item");

    // Propose a second trivial assembly to preview
    await s.write(1, {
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
    expect((await liveItems()).map((t) => t.fields!.text)).toEqual(["Milk"]);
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
    expect((await liveItems()).map((t) => t.fields!.text)).toEqual(["Milk"]);
    input.remove();

    // Ctrl+Z triggers undo
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true }));
    await until(async () => (await liveItems()).length === 0, "undone by Ctrl+Z");
    await until(() => !redoBtn.disabled, "redo enabled");

    // Ctrl+Shift+Z triggers redo
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true, cancelable: true }));
    await until(async () => (await liveItems()).length === 1, "redone by Ctrl+Shift+Z");
    await until(() => !undoBtn.disabled, "undo enabled");

    // Click undo & redo buttons and direct doc.undo() / doc.redo()
    undoBtn.click();
    await until(async () => (await liveItems()).length === 0, "undone by button");
    await until(() => !redoBtn.disabled, "redo enabled");
    redoBtn.click();
    await until(async () => (await liveItems()).length === 1, "redone by button");
    expect(await undoDoc.undo()).toBe("");
    expect((await liveItems()).length).toBe(0);
    await until(() => !redoBtn.disabled, "redo enabled for Ctrl+Y");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", ctrlKey: true, cancelable: true }));
    await until(async () => (await liveItems()).length === 1, "redone by Ctrl+Y");
    expect(await undoDoc.undo()).toBe("");
    expect((await liveItems()).length).toBe(0);
    expect(await undoDoc.redo()).toBe("");
    expect((await liveItems()).length).toBe(1);
    await until(() => !undoBtn.disabled, "undo enabled for checkbox");

    // Checkbox and <select> are non-text controls so Ctrl+Z still triggers undo; text <input> blocks it.
    const checkbox = document.body.appendChild(document.createElement("input"));
    checkbox.type = "checkbox";
    checkbox.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, composed: true, cancelable: true }),
    );
    await until(async () => (await liveItems()).length === 0, "undone from checkbox");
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
    await until(async () => (await liveItems()).length === 1, "redone from select");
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
    expect((await liveItems()).length).toBe(1);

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
