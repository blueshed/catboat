// An app on a store kept as a snapshot (`snapshotApp`), end to end:
// startup commit before readiness, async WS commit-before-publish, MCP/files/trail/sign-in/assemblies durability
// across reopen, Cloud Run 503 readiness gating, WS 1001 close on `onFence`, and graceful `stop()`/`SIGTERM`.
import type { Database } from "bun:sqlite";
import { afterEach, expect, jest, setSystemTime, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { snapshotApp } from "catboat/app";
import { assemblies } from "catboat/assemblies";
import { fileTables, folder } from "catboat/files";
import { members } from "catboat/members";
import { sessions, type SignIn } from "catboat/sign-in";
import { ConflictError, FencedError, type ObjectMeta, type ObjectStore, openSnapshotStore } from "catboat/snapshot";
import { snapshotDocStore } from "catboat/store";
import { trail } from "catboat/trail";

import sql from "../../../../examples/lists/lists.migration.sql" with { type: "text" };
import { until } from "../../../until.ts";
import { write } from "../../../write.ts";

/** Lists' SQL for `assemblies`, which runs what it is given at every start. */
const everyStart = sql.replace(/^create (table|index) /gm, "create $1 if not exists ");

const stops: (() => unknown)[] = [];
afterEach(async () => {
  jest.useRealTimers();
  setSystemTime();
  for (const stop of stops.splice(0)) await stop();
});

function memoryObjects() {
  const data = new Map<string, { bytes: Uint8Array; generation: string; opId?: string }>();
  let gen = 0;
  let failPut: (() => Error | null) | undefined;
  const events: string[] = [];
  const objects: ObjectStore = {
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
      const err = failPut?.();
      if (err) return Promise.reject(err);
      const cur = data.get(key);
      const curGen = cur?.generation ?? "0";
      if (opts.ifGenerationMatch !== curGen) return Promise.reject(new ConflictError());
      const next = { bytes: new Uint8Array(bytes), generation: String(++gen), opId: opts.opId };
      data.set(key, next);
      events.push(`put:${key}`);
      return Promise.resolve({ generation: next.generation, opId: next.opId });
    },
    delete(key, ifGenerationMatch) {
      const cur = data.get(key);
      if (!cur) return Promise.resolve();
      if (cur.generation !== ifGenerationMatch) return Promise.reject(new ConflictError());
      data.delete(key);
      events.push(`delete:${key}`);
      return Promise.resolve();
    },
  };
  return {
    objects,
    data,
    events,
    setFailPut: (fn?: () => Error | null) => (failPut = fn),
  };
}

const standIn: SignIn = {
  routes: (signedIn) => ({
    "/sign-in": (req) => signedIn(req, { issuer: "stand-in", subject: new URL(req.url).searchParams.get("as") ?? "" }),
  }),
};

const openWs = async (port: number, cookie: string, path = "/live") => {
  // @ts-expect-error Bun's WebSocket takes headers
  const ws = new WebSocket(`ws://localhost:${port}${path}`, { headers: { cookie } });
  const heard: Record<string, unknown>[] = [];
  let wake: (() => void) | undefined;
  const push = (m: Record<string, unknown>) => {
    heard.push(m);
    wake?.();
  };
  ws.onmessage = (e) => push(JSON.parse(String(e.data)) as Record<string, unknown>);
  ws.onclose = (e) => push({ closed: e.code, reason: e.reason });
  await new Promise((resolve) => (ws.onopen = resolve));
  return {
    ws,
    heard,
    next: async (msg?: object) => {
      if (msg) ws.send(JSON.stringify(msg));
      if (!heard.length) await new Promise<void>((resolve) => (wake = resolve));
      return heard.shift()!;
    },
  };
};

test("snapshotApp runs startup prepare, live WS/MCP/files/trail durability across reopen, 503 gate, and 1001 onFence", async () => {
  const mem = memoryObjects();
  const dir = `${tmpdir()}/catboat-snap-${crypto.randomUUID()}`;
  let prepared = false;
  let fencedReason: Error | undefined;
  const started = await snapshotApp(
    mem.objects,
    { lists: sql },
    {
      root: "root-tok",
      secret: "snap-secret",
      trail: { keep: { rows: 1 } },
      files: folder(dir),
      mcp: true,
      signals: false,
      prepare: () => {
        prepared = true;
      },
      snapshot: {
        owner: "inst-1",
        leaseTtlMs: 300_000,
        onFence: (err) => (fencedReason = err),
      },
    },
  );
  expect(prepared).toBe(true);
  await started.store.mutate((db) => {
    db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1);
      insert into catboat_link (token, member, label) values (encrypt('sam-tok'), 2, null), (encrypt('bot-tok'), 1, 'Bot');
      insert into list (id, name, maker) values (1, 'Shared', 1), (2, 'Two', 1), (3, 'Three', 1);
      insert into share (list, member) values (1, 2)`);
  });

  const srv = Bun.serve({
    port: 0,
    routes: {
      ...started.s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')),
      ...started.s.routes,
    },
    websocket: started.s.websocket,
  });
  stops.push(async () => {
    await srv.stop(true);
    await started.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  expect((await fetch(new URL("/_ready", srv.url))).status).toBe(200);
  // Two sockets opening the same doc maintain in-memory refcount (`Open.n`), presence persists, and >=3 docs batch via catboat_asking.
  const a = await openWs(srv.port!, "link=root-tok");
  const b = await openWs(srv.port!, "link=root-tok");
  await until(() => !!started.s.db.query(`select 1 from catboat_present where who = 1`).get());
  expect((await a.next({ open: "list/1" })).doc).toBe("list/1");
  expect((await b.next({ open: "list/1" })).doc).toBe("list/1");
  await a.next({ open: "list/2" });
  await a.next({ open: "list/3" });
  await a.next({ open: "list/4" });
  // Closing one socket keeps list/1 open for the other.
  a.ws.send(JSON.stringify({ close: "list/1" }));
  const added = await a.next({ doc: "list/1", kind: "an-item", fields: { text: "milk" }, mark: 1 });
  expect(added.doc).toBe("list/1");
  // Wait for mark response on `a` and live delta on `b`.
  const doneMsg = added.done === 1 ? added : await a.next();
  expect(doneMsg).toEqual({ doc: "list/1", done: 1 });
  expect((await b.next()).fields).toMatchObject({ text: "milk" });

  // Invalid write syntax and app refusals over async WS return `{ no, mark }`.
  expect((await a.next({ doc: "list/1", kind: "an-item", mark: 2 })).no).toContain("fields");
  expect((await a.next({ doc: "list/1", kind: "an-item", key: 999, fields: { text: "x" }, mark: 3 })).no).toBe(
    "nothing changed",
  );

  // Clock tick refreshes on snapshot without crashing.
  const now = Date.now();
  setSystemTime(new Date(now + 61_000));
  await Bun.sleep(10);

  // MCP write commits durably (plus trail entry).
  const mcpRes = await fetch(new URL("/mcp/bot-tok", srv.url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "add_thing", arguments: { doc: "list/2", kind: "an-item", fields: { text: "eggs" } } },
    }),
  });
  expect(mcpRes.status).toBe(200);

  // Files PUT/GET/sweep persist `catboat_file` on snapshot.
  const putFile = await fetch(new URL("/file/note.txt", srv.url), {
    method: "PUT",
    headers: { cookie: "link=root-tok" },
    body: "hello-snap",
  });
  expect(putFile.status).toBe(201);
  const fileName = await putFile.text();
  expect(started.s.db.query(`select name from catboat_file where name = ?`).get(fileName)).toEqual({ name: fileName });

  // Closing the last socket removes presence from the snapshot.
  b.ws.close();
  a.ws.close();
  await until(() => !started.s.db.query(`select 1 from catboat_present where who = 1`).get());

  // Reopen a fresh SnapshotStore against the same ObjectStore to confirm durable persistence of everything.
  await started.stop();
  // Drain/close happens BEFORE lease deletion.
  expect(mem.events.at(-1)).toBe("delete:store.lease");
  const reopened = await snapshotApp(
    mem.objects,
    { lists: sql },
    {
      root: "root-tok",
      secret: "snap-secret",
      trail: { keep: { rows: 1 } },
      files: folder(dir),
      mcp: true,
      signals: false,
      prepare: (db) => {
        fileTables(db);
      },
      snapshot: { owner: "inst-2", onFence: (err) => (fencedReason = err) },
    },
  );
  const srv2 = Bun.serve({
    port: 0,
    routes: {
      ...reopened.s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')),
      ...reopened.s.routes,
    },
    websocket: reopened.s.websocket,
  });
  stops.push(async () => {
    await srv2.stop(true);
    await reopened.stop();
  });
  expect(
    (await reopened.s.read(1, "list/1"))
      .filter((t) => t.kind === "an-item")
      .map((t) => (t.fields as { text: string }).text),
  ).toEqual(["milk"]);
  expect(
    (await reopened.s.read(1, "list/2"))
      .filter((t) => t.kind === "an-item")
      .map((t) => (t.fields as { text: string }).text),
  ).toEqual(["eggs"]);
  // the last entry alone is kept, as a start sees to
  await until(() => reopened.s.db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()!.n === 1);
  expect(reopened.s.db.query(`select name from catboat_file where name = ?`).get(fileName)).toEqual({ name: fileName });

  // Fence mid-flight: PUT returns 503 and open WS closes with 1001 (never 4401).
  const live = await openWs(srv2.port!, "link=root-tok");
  mem.setFailPut(() => new ConflictError("stolen"));
  const fencedPut = await fetch(new URL("/file/fenced.txt", srv2.url), {
    method: "PUT",
    headers: { cookie: "link=root-tok" },
    body: "nope",
  });
  expect([fencedPut.status, fencedPut.headers.get("retry-after")]).toEqual([503, "1"]);
  expect(await live.next()).toEqual({ closed: 1001, reason: "Store lease lost: reconnect." });
  expect(fencedReason).toBeInstanceOf(FencedError);

  // Every route answers 503 while fenced (never 401/500).
  for (const [path, init] of [
    ["/_ready", {}],
    ["/", { headers: { cookie: "link=root-tok" } }],
    ["/in/root-tok", {}],
    ["/out", { method: "POST" }],
    ["/file/x.txt?doc=list/1", {}],
    ["/mcp/bot-tok", { method: "POST", body: "{}" }],
  ] as const) {
    const res = await fetch(new URL(path, srv2.url), init);
    expect([path, res.status]).toEqual([path, 503]);
  }
});

test("snapshotApp persists sign-in sessions, handles assemblies + /code/* 503, and drains on SIGTERM", async () => {
  const mem2 = memoryObjects();
  let a: ReturnType<typeof assemblies> | undefined;
  const composedSql = (db: Database) => (a ??= assemblies(db, everyStart)).sql(db);
  const app2 = await snapshotApp(mem2.objects, composedSql, {
    root: "root-tok",
    secret: "snap-secret",
    signIn: standIn,
    signals: true,
    prepare: (db) => {
      fileTables(db);
    },
    snapshot: { owner: "inst-b" },
  });
  const codeRoutes = a!.serve(app2.s, app2.remake);
  const srv = Bun.serve({
    port: 0,
    routes: {
      ...app2.s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')),
      ...codeRoutes,
      ...app2.s.routes,
    },
    websocket: app2.s.websocket,
  });

  // Sign-in binds invite, creates session durably, touches on page load and WS write, and signs out.
  const jar = new Map<string, string>();
  const go = async (path: string, init: RequestInit = {}) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const r = await fetch(new URL(path, srv.url), { redirect: "manual", ...init, headers: { cookie } });
    for (const set of r.headers.getSetCookie()) {
      const [name = "", value = ""] = set.split(";")[0]!.split("=");
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return r;
  };
  expect((await go("/in/root-tok")).status).toBe(302);
  expect((await go("/sign-in?as=owner")).status).toBe(302);
  expect((await go("/")).status).toBe(200);
  const cookie = `session=${jar.get("session")!}`;
  const ws = await openWs(srv.port!, cookie);
  await ws.next({ open: "assemblies" });
  const added = await ws.next({
    doc: "assemblies",
    kind: "an-assembly",
    fields: { says: "add badge", code: { "a-badge.js": "export default 1;" } },
    mark: 10,
  });
  const id = (added.key ?? (await ws.next()).key) as number;
  await until(() => {
    const row = app2.s.db
      .query<{ tested: string | null }, [number]>(`select tested from catboat_assembly where id = ?`)
      .get(id);
    return row?.tested != null;
  });

  // Preview copy + seen: 1 persists catboat_assembly_seen on snapshot, then approve updates version and clears trying.
  let tried = await ws.next({ try: id, open: "lists" });
  while (tried.try !== id) tried = await ws.next();
  expect(tried).toMatchObject({ try: id, pass: expect.any(String) });
  ws.ws.send(JSON.stringify({ try: id, draft: 1, version: 0, seen: 1 }));
  await until(() => !!app2.s.db.query(`select 1 from catboat_assembly_seen where assembly = ?`).get(id));
  await ws.next({
    doc: "assemblies",
    kind: "an-assembly",
    key: id,
    fields: { approve: { draft: 1, version: 0 } },
    mark: 11,
  });
  await until(
    () =>
      !!app2.s.db
        .query<{ approved: string | null }, [number]>(`select approved from catboat_assembly where id = ?`)
        .get(id)?.approved,
  );
  expect((await go("/code/v/1/a-badge.js")).status).toBe(200);

  // Trigger SIGTERM handler cleanly without killing the test runner.
  const killSpy = spyOn(process, "kill").mockImplementation(() => true);
  try {
    process.emit("SIGTERM", "SIGTERM");
    await until(() => !mem2.data.has("store.lease"));
  } finally {
    killSpy.mockRestore();
  }
  expect((await go("/_ready")).status).toBe(503);
  expect((await go("/sign-in?as=owner")).status).toBe(503);
  expect((await go("/code/v/1/a-badge.js")).status).toBe(503);
  expect((await go("/code/p/abc/v/1/a-badge.js")).status).toBe(503);
  expect((await go("/code/try/abc/a-badge.js")).status).toBe(503);
  await srv.stop(true);
  await app2.stop();

  // Startup failure in prepare() releases the lease cleanly.
  const mem3 = memoryObjects();
  await expect(
    snapshotApp(
      mem3.objects,
      { lists: sql },
      {
        root: "root-tok",
        signals: false,
        prepare: () => {
          throw new Error("boom");
        },
      },
    ),
  ).rejects.toThrow("boom");
  expect(mem3.data.has("store.lease")).toBe(false);

  // Rejected async markAccounts() in sessions() logs cleanly instead of throwing unhandled rejection.
  const errSpy = spyOn(console, "error").mockImplementation(() => {});
  try {
    const fakeStore = {
      auth: {
        markAccounts: () => Promise.reject(new Error("mark failed")),
        findSession: () => null,
        touchSession: () => Promise.resolve(),
        createSession: () => Promise.resolve(),
        deleteSession: () => Promise.resolve(),
        findAccount: () => null,
        checkInvite: () => false,
        bindInvite: () => Promise.resolve(null),
      },
    };
    sessions(fakeStore as never, standIn);
    await Bun.sleep(5);
    expect(errSpy).toHaveBeenCalled();
  } finally {
    errSpy.mockRestore();
  }
});

test("snapshot covers default options, clock ticks, changed(), and mid-flight FencedError/non-app errors", async () => {
  // 2-argument snapshotApp() uses default options (requires ROOT_TOKEN or dev default).
  const memDefault = memoryObjects();
  const def = await snapshotApp(memDefault.objects, { lists: sql });
  await def.stop();

  // Clock tick (1s interval -> 60s clock) and s.changed() on a snapshot store with an open doc.
  const mem = memoryObjects();
  const app1 = await snapshotApp(
    mem.objects,
    { lists: sql },
    {
      root: "root-tok",
      secret: "snap-secret",
      mcp: true,
      signals: false,
      prepare: (db) => {
        fileTables(db);
      },
      snapshot: { owner: "c1", leaseTtlMs: 300_000 },
    },
  );
  await app1.store.mutate((db) =>
    db.run(`insert into catboat_link (token, member, label) values (encrypt('bot-tok'), 1, 'Bot');
      insert into list (id, name, maker) values (1, 'Shared', 1)`),
  );
  jest.useFakeTimers();
  await app1.s.open(1, "list/1");
  await app1.s.changed();
  jest.advanceTimersByTime(60_000);
  app1.s.close(1, ["list/1"]);
  jest.useRealTimers();

  // Non-app error in write wraps via refusal(); FencedError propagates unchanged.
  let throwDbErr = true;
  app1.s.recorded(() => {
    if (throwDbErr) throw new Error("boom-db");
  });
  const errSpy0 = spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(app1.s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "x" } })).rejects.toThrow(
      "that couldn't be written",
    );
  } finally {
    throwDbErr = false;
    errSpy0.mockRestore();
  }

  // FencedError during write via MCP tools/call answers 503.
  const srv = Bun.serve({
    port: 0,
    routes: {
      ...app1.s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')),
      ...app1.s.routes,
    },
    websocket: app1.s.websocket,
  });
  stops.push(async () => {
    await srv.stop(true);
    await app1.stop();
  });

  mem.setFailPut(() => new ConflictError("stolen-on-mcp"));
  const mcpFenced = await fetch(new URL("/mcp/bot-tok", srv.url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "add_thing", arguments: { doc: "list/1", kind: "an-item", fields: { text: "x" } } },
    }),
  });
  expect(mcpFenced.status).toBe(503);

  // WS open, page() touch errors, trail runSweep error, and assemblies recordSeen error on snapshot.
  const mem2 = memoryObjects();
  const snap2 = await openSnapshotStore(mem2.objects, { owner: "c2" });
  const store2 = snapshotDocStore(snap2);
  let t2: ReturnType<typeof trail> | undefined;
  let a2: ReturnType<typeof assemblies> | undefined;
  let remake2!: ReturnType<typeof members>;
  await store2.mutate((db) => {
    fileTables(db);
    a2 = assemblies(db, everyStart);
    t2 = trail(db, a2.sql, { keep: { rows: 1 } });
    remake2 = members(db, t2.sql, { root: "root-tok" });
    return undefined as never;
  });
  let touchErr: Error | undefined;
  const s2 = catboat(store2, undefined, {
    cookie: "session",
    who: () => 1,
    touch: () => (touchErr ? Promise.reject(touchErr) : undefined),
    routes: { "/sign-in": () => new Response("login") },
  });
  t2!.serve(s2);
  const origMutate = store2.mutate.bind(store2);
  store2.mutate = () => Promise.reject(new FencedError("fenced-mutate"));
  a2!.serve(s2, remake2);
  const pageRoutes = s2.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>'));
  const srv2 = Bun.serve({
    port: 0,
    routes: {
      ...pageRoutes,
      ...s2.routes,
    },
    websocket: s2.websocket,
  });
  stops.push(async () => {
    await srv2.stop(true);
    await snap2.release();
  });

  // page() catches FencedError from provider.touch() -> 503, and rethrows non-FencedError.
  touchErr = new FencedError("touch-fenced");
  expect((await fetch(srv2.url, { headers: { cookie: "session=ok" } })).status).toBe(503);
  touchErr = new Error("touch-boom");
  const req = new Request(srv2.url);
  Object.assign(req, { cookies: { get: (name: string) => (name === "session" ? "ok" : undefined) } });
  const handler = pageRoutes["/"] as (r: Request, s: typeof srv2) => Promise<Response>;
  await expect(handler(req, srv2)).rejects.toThrow("touch-boom");
  touchErr = undefined;

  // WS open catches FencedError from presence mutate and closes 1001.
  const ws = await openWs(srv2.port!, "session=ok");
  expect(await ws.next()).toEqual({ closed: 1001, reason: "Store lease lost: reconnect." });

  // Restore mutate to test recordSeen and presence non-FencedError logging cleanly.
  const errSpy = spyOn(console, "error").mockImplementation(() => {});
  try {
    store2.mutate = origMutate;
    await store2.mutate((db) =>
      db.run(`insert into catboat_assembly (id, says, by, draft, tested, fails) values (1, 'x', 1, 1, 'ok', 0)`),
    );
    const ws2 = await openWs(srv2.port!, "session=ok");
    await until(() => !!s2.db.query(`select 1 from catboat_present where who = 1`).get());
    let tried = await ws2.next({ try: 1, open: "lists" });
    while (tried.try !== 1) tried = await ws2.next();
    store2.mutate = () => Promise.reject(new Error("seen-fail"));
    ws2.ws.send(JSON.stringify({ try: 1, draft: 1, version: 0, seen: 1 }));
    await until(() => errSpy.mock.calls.some((c) => String(c[0]).includes("recording preview seen failed:")));
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes("recording preview seen failed:"))).toBe(true);
    ws2.ws.close();
    await until(() => errSpy.mock.calls.length >= 2);
    expect(errSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    // Presence open non-FencedError logs cleanly too.
    const ws3 = await openWs(srv2.port!, "session=ok");
    await until(() => errSpy.mock.calls.length >= 3);
    expect(errSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
    let closeCalls = 0;
    store2.mutate = () => {
      closeCalls++;
      return Promise.reject(new FencedError("close-fence"));
    };
    ws3.ws.close();
    await until(() => closeCalls >= 1);
    // A trail sweep that fails is said.
    store2.mutate = () => Promise.reject(new Error("trail-fail"));
    t2!.serve(s2);
    await until(() =>
      errSpy.mock.calls.some((c) => String(c[0]).includes("sweeping the trail failed, to be tried again:")),
    );
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes("sweeping the trail failed, to be tried again:"))).toBe(
      true,
    );
    store2.mutate = origMutate;
    await s2.drain();
  } finally {
    errSpy.mockRestore();
  }
});

test("FK table-rebuild migration, RevokedError on queued WS/MCP writes, mid-flight FencedError 503/1001, touch errors, and lease release on catboat() throw", async () => {
  // 1. Table-rebuild assembly migration with FK succeeds on snapshotApp (PRAGMA foreign_keys = OFF works outside tx).
  const mem = memoryObjects();
  let a: ReturnType<typeof assemblies> | undefined;
  const composed = (db: Database) => (a ??= assemblies(db, everyStart)).sql(db);
  const started = await snapshotApp(mem.objects, composed, {
    root: "root-tok",
    secret: "snap-secret",
    trail: { keep: { rows: 1 } },
    mcp: true,
    signals: false,
    prepare: (db) => {
      fileTables(db);
      db.run(`create table parent_r (id integer primary key, v text);
        create table child_r (id integer primary key, pid integer references parent_r(id));
        insert into parent_r values (1, 'a');
        insert into child_r values (1, 1);`);
    },
    snapshot: { owner: "r75" },
  });
  stops.push(() => started.stop());
  a!.serve(started.s, started.remake);
  await started.store.mutate((db) =>
    db.run(`insert into catboat_link (token, member, label) values (encrypt('bot-tok'), 1, 'Bot');
      insert into list (id, name, maker) values (1, 'One', 1)`),
  );
  const draft = await started.s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: {
      says: "rebuild parent_r",
      code: {
        "rebuild.migration.sql":
          "create table parent_new (id integer primary key, v text, w text); insert into parent_new select id, v, 'ok' from parent_r; drop table parent_r; alter table parent_new rename to parent_r;",
      },
    },
  });
  const id = (draft.find((t) => t.kind === "an-assembly")?.key ?? 1) as number;
  await until(
    () =>
      started.s.db
        .query<{ tested: string | null }, [number]>(`select tested from catboat_assembly where id = ?`)
        .get(id)?.tested != null,
  );
  await started.s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    key: id,
    fields: { approve: { draft: 1, version: 0 } },
  });
  expect(started.s.db.query(`select w from parent_r where id = 1`).get()).toEqual({ w: "ok" });

  // 2. snapshotApp releases lease cleanly if catboat() throws (invalid cookie name on signIn).
  const memFail = memoryObjects();
  await expect(
    snapshotApp(
      memFail.objects,
      { lists: sql },
      {
        root: "root-tok",
        signals: false,
        signIn: { routes: () => ({}) },
        prepare: (db) => {
          fileTables(db);
        },
      },
    ),
  ).rejects.toThrow("begins at /sign-in");
  expect(memFail.data.has("store.lease")).toBe(false);

  // 3. Queued WS & MCP writes hit RevokedError after revocation before executing on staging.
  const srv = Bun.serve({ port: 0, routes: started.s.routes, websocket: started.s.websocket });
  stops.push(() => srv.stop(true));
  await started.store.mutate((db) =>
    db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1);
      insert into catboat_link (token, member, label) values (encrypt('sam-tok'), 2, null);
      insert into share (list, member) values (1, 2)`),
  );
  const ws = await openWs(srv.port!, "link=sam-tok");
  const blocked = started.store.mutate((db) => {
    db.run(`delete from catboat_link where token = encrypt('bot-tok')`);
    db.run(`delete from catboat_link where token = encrypt('sam-tok')`);
    return undefined as never;
  });
  ws.ws.send(JSON.stringify({ doc: "list/1", kind: "an-item", fields: { text: "queued-revoked" }, mark: 9 }));
  const mcpRevoked = fetch(new URL("/mcp/bot-tok", srv.url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "add_thing", arguments: { doc: "list/1", kind: "an-item", fields: { text: "late" } } },
    }),
  });
  await blocked;
  expect((await mcpRevoked).status).toBe(404);
  expect((await ws.next()).closed).toBe(4401);
  expect(started.s.db.query(`select 1 from item where text in ('queued-revoked', 'late')`).all()).toEqual([]);
  // an agent whose link was revoked before its write came to be kept
  await expect(
    started.s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "revoked" } }, undefined, "bot-tok"),
  ).rejects.toThrow("revoked");
  ws.ws.close();

  // 4. Mid-flight FencedError in provider.who / provider.out / providerRoutes / write touch.
  const memP = memoryObjects();
  const snapP = await openSnapshotStore(memP.objects, { owner: "p75" });
  const storeP = snapshotDocStore(snapP);
  await storeP.mutate((db) => {
    fileTables(db);
    members(db, "", { migrations: { lists: sql }, root: "root-tok" });
    db.run(`insert into list (id, name, maker) values (1, 'One', 1)`);
  });
  let whoErr: Error | undefined;
  let outErr: Error | undefined;
  let touchErr: Error | undefined;
  const sp = catboat(storeP, undefined, {
    cookie: "session",
    who: () => {
      if (whoErr) throw whoErr;
      return 1;
    },
    out: () => (outErr ? Promise.reject(outErr) : undefined),
    touch: () => (touchErr ? Promise.reject(touchErr) : undefined),
    routes: {
      "/sign-in": () => Promise.reject(new FencedError("fenced-route")),
    },
  });
  const srvP = Bun.serve({
    port: 0,
    routes: { ...sp.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')), ...sp.routes },
    websocket: sp.websocket,
  });
  stops.push(async () => {
    await srvP.stop(true);
    await snapP.release();
  });
  expect((await fetch(new URL("/sign-in", srvP.url))).status).toBe(503);
  whoErr = new FencedError("fenced-who");
  expect((await fetch(new URL("/", srvP.url), { headers: { cookie: "session=s" } })).status).toBe(503);
  expect((await fetch(new URL("/live", srvP.url), { headers: { cookie: "session=s" } })).status).toBe(503);
  const outWhoFenced = await fetch(new URL("/out", srvP.url), {
    method: "POST",
    headers: { cookie: "session=s" },
  });
  expect([outWhoFenced.status, outWhoFenced.headers.getSetCookie().length]).toEqual([503, 0]);
  whoErr = undefined;
  outErr = new FencedError("fenced-out");
  const outFenced = await fetch(new URL("/out", srvP.url), {
    method: "POST",
    headers: { cookie: "session=s" },
  });
  expect([outFenced.status, outFenced.headers.getSetCookie().length]).toEqual([503, 0]);
  outErr = undefined;
  // Open WS, check lapsed() closes 1001 on FencedError (never 1011), and touch errors after committed write.
  const wsp = await openWs(srvP.port!, "session=s");
  await wsp.next({ open: "list/1" });
  const errSpy = spyOn(console, "error").mockImplementation(() => {});
  try {
    touchErr = new Error("touch-non-fence");
    expect((await wsp.next({ doc: "list/1", kind: "an-item", fields: { text: "ok" }, mark: 1 })).doc).toBe("list/1");
    touchErr = new FencedError("touch-fence");
    wsp.ws.send(JSON.stringify({ doc: "list/1", kind: "an-item", fields: { text: "ok2" }, mark: 2 }));
    let closedMsg = await wsp.next();
    while (!("closed" in closedMsg)) closedMsg = await wsp.next();
    expect(closedMsg).toEqual({ closed: 1001, reason: "Store lease lost: reconnect." });
    touchErr = undefined;
    const wsp2 = await openWs(srvP.port!, "session=s");
    whoErr = new FencedError("lapsed-fence");
    await sp.changed();
    expect(await wsp2.next()).toEqual({ closed: 1001, reason: "Store lease lost: reconnect." });
    whoErr = undefined;
  } finally {
    errSpy.mockRestore();
  }
});

test("a write from code is answered once the bucket has it, and not before", async () => {
  const mem = memoryObjects();
  const put = mem.objects.put.bind(mem.objects);
  let held = Promise.resolve();
  let asked = false;
  mem.objects.put = async (key, bytes, opts) => {
    if (key === "store.sqlite") {
      asked = true;
      await held;
    }
    return put(key, bytes, opts);
  };
  const { s, store, stop } = await snapshotApp(
    mem.objects,
    { lists: sql },
    { root: "root-tok", secret: "snap-secret", signals: false, prepare: fileTables },
  );
  stops.push(stop);
  await store.mutate((db) => db.run(`insert into list (id, name, maker) values (1, 'One', 1)`));
  const items = async () => (await s.read(1, "list/1")).filter((t) => t.kind === "an-item").length;

  let letGo!: () => void;
  held = new Promise((r) => (letGo = r));
  asked = false;
  let answered = false;
  const write = s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "milk" } }).then(() => (answered = true));
  await until(() => asked);
  await Bun.sleep(20);
  expect([answered, await items()]).toEqual([false, 0]);
  letGo();
  await write;
  expect(await items()).toBe(1);
});

test("an app told to stop makes every write already asked for, and has each in the bucket", async () => {
  const mem = memoryObjects();
  const options = { root: "root-tok", secret: "snap-secret", signals: false, prepare: fileTables };
  const { s, stop } = await snapshotApp(mem.objects, { lists: sql }, options);
  const names = ["one", "two", "three", "four", "five", "six"];
  const made = Promise.allSettled(names.map((name) => s.write(1, { doc: "lists", kind: "a-list", fields: { name } })));
  await stop();
  expect((await made).map((m) => m.status)).toEqual(names.map(() => "fulfilled"));

  const again = await snapshotApp(mem.objects, { lists: sql }, options);
  stops.push(again.stop);
  const lists = (await again.s.read(1, "lists")).filter((t) => t.kind === "a-list");
  expect(lists.map((t) => t.fields!.name).sort()).toEqual([...names].sort());
});

test("a write that waits for another isn't made where its link was replaced by it: a page's, or an agent's", async () => {
  const mem = memoryObjects();
  const put = mem.objects.put.bind(mem.objects);
  let held = Promise.resolve();
  mem.objects.put = async (key, bytes, opts) => {
    if (key === "store.sqlite") await held;
    return put(key, bytes, opts);
  };
  const { s, store, stop } = await snapshotApp(
    mem.objects,
    { lists: sql },
    {
      root: "root-tok",
      secret: "snap-secret",
      mcp: true,
      signals: false,
      prepare: fileTables,
    },
  );
  await store.mutate((db) =>
    db.run(`insert into catboat_link (token, member, label) values (encrypt('bot-tok'), 1, 'Bot');
      insert into list (id, name, maker) values (1, 'One', 1)`),
  );
  const srv = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(async () => {
    await srv.stop(true);
    await stop();
  });
  const page = await openWs(srv.port!, "link=root-tok");
  await until(() => !!s.db.query(`select 1 from catboat_present where who = 1`).get());

  let letGo!: () => void;
  held = new Promise((r) => (letGo = r));
  const replaced = store.mutate((db) => db.run(`update catboat_link set token = encrypt(decrypt(token) || '-new')`));
  const write = { doc: "list/1", kind: "an-item", fields: { text: "late" } };
  page.ws.send(JSON.stringify(write));
  // the agent's is let in by its link as it still is, and waits
  const asked = spyOn(s, "open");
  const agent = fetch(new URL("/mcp/bot-tok", srv.url), {
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "add_thing", arguments: write },
    }),
  });
  await until(() => asked.mock.calls.length > 0);
  letGo();
  await replaced;
  expect((await agent).status).toBe(404);
  expect((await page.next()).closed).toBe(4401);
  expect(s.db.query(`select text from item`).all()).toEqual([]);
});

test("queued WS writes survive close and stop(), touch grain avoids double uploads, and file sweep stays safe on TOCTOU/shutdown", async () => {
  // 1. Hold one put open, queue a WS write, close the socket -> write still commits.
  const mem = memoryObjects();
  let hold: Promise<void> | undefined;
  let releaseHold: (() => void) | undefined;
  const origPut = mem.objects.put.bind(mem.objects);
  mem.objects.put = async (key, bytes, opts) => {
    if (key === "store.sqlite" && hold) await hold;
    return origPut(key, bytes, opts);
  };
  const started = await snapshotApp(
    mem.objects,
    { lists: sql },
    {
      root: "root-tok",
      secret: "snap-secret",
      prepare: (db) => {
        fileTables(db);
      },
      signals: false,
    },
  );
  let wsQueued = 0;
  const origMessage = started.s.websocket.message.bind(started.s.websocket);
  const srv = Bun.serve({
    port: 0,
    routes: {
      ...started.s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')),
      ...started.s.routes,
    },
    websocket: {
      ...started.s.websocket,
      message(ws, msg) {
        const out = origMessage(ws, msg);
        wsQueued++;
        return out;
      },
    },
  });
  stops.push(async () => {
    releaseHold?.();
    await srv.stop(true);
    await started.stop();
  });
  const ws = await openWs(srv.port!, "link=root-tok");
  hold = new Promise<void>((r) => (releaseHold = r));
  const blocker = started.store.mutate((db) => db.run(`insert into list (name, maker) values ('First', 1)`));
  ws.ws.send(JSON.stringify({ doc: "lists", kind: "a-list", fields: { name: "AfterClose" }, mark: 1 }));
  await until(() => wsQueued >= 1);
  ws.ws.close();
  await ws.next();
  hold = undefined;
  releaseHold!();
  await blocker;
  await until(() => !!started.s.db.query(`select 1 from list where name = 'AfterClose'`).get());

  // 2. stop() drains queued WS writes before releasing the lease.
  const ws2 = await openWs(srv.port!, "link=root-tok");
  hold = new Promise<void>((r) => (releaseHold = r));
  const blocker2 = started.store.mutate((db) => db.run(`insert into list (name, maker) values ('Second', 1)`));
  ws2.ws.send(JSON.stringify({ doc: "lists", kind: "a-list", fields: { name: "DuringStop" }, mark: 2 }));
  await until(() => wsQueued >= 2);
  const stopping = started.stop();
  await until(async () => (await fetch(new URL("/_ready", srv.url))).status === 503);
  hold = undefined;
  releaseHold!();
  await blocker2;
  await stopping;
  const reopened = await openSnapshotStore(mem.objects, { owner: "verifier" });
  try {
    expect(reopened.db.query(`select name from list where name = 'DuringStop'`).get()).toEqual({ name: "DuringStop" });
  } finally {
    await reopened.release();
  }

  // 3. Touch grain avoids uploading on every page load or doubling every WS write until >60s idle.
  const mem2 = memoryObjects();
  const base = Date.now();
  setSystemTime(new Date(base));
  const authStarted = await snapshotApp(
    mem2.objects,
    { lists: sql },
    {
      root: "root-tok",
      secret: "snap-secret",
      signIn: standIn,
      snapshot: { leaseTtlMs: 300_000 },
      prepare: (db) => {
        fileTables(db);
      },
      signals: false,
    },
  );
  const srv2 = Bun.serve({
    port: 0,
    routes: {
      ...authStarted.s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')),
      ...authStarted.s.routes,
    },
    websocket: authStarted.s.websocket,
  });
  stops.push(async () => {
    await srv2.stop(true);
    await authStarted.stop();
  });
  const jar = new Map<string, string>();
  const go = async (path: string) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const r = await fetch(new URL(path, srv2.url), { redirect: "manual", headers: { cookie } });
    for (const set of r.headers.getSetCookie()) {
      const [k = "", v = ""] = set.split(";")[0]!.split("=");
      if (v) jar.set(k, v);
      else jar.delete(k);
    }
    return r;
  };
  await go("/in/root-tok");
  await go("/sign-in?as=owner");
  const countPuts = () => mem2.events.filter((e) => e === "put:store.sqlite").length;
  const afterSignIn = countPuts();
  expect((await go("/")).status).toBe(200);
  expect(countPuts()).toBe(afterSignIn);
  const authWs = await openWs(srv2.port!, `session=${jar.get("session")!}`);
  await until(() => !!authStarted.s.db.query(`select 1 from catboat_present where who = 1`).get());
  const beforeWrite = countPuts();
  expect((await authWs.next({ doc: "lists", kind: "a-list", fields: { name: "OnePut" }, mark: 1 })).done).toBe(1);
  expect(countPuts()).toBe(beforeWrite + 1);
  setSystemTime(new Date(base + 61_000));
  expect((await go("/")).status).toBe(200);
  expect(countPuts()).toBe(beforeWrite + 2);
  setSystemTime();
  authWs.ws.close();

  // 4. Snapshot file sweep re-checks `neededIn` inside the delete commit and restores the blob if newly held.
  const dir = `${tmpdir()}/catboat-snap-sweep-${process.pid}`;
  const mem3 = memoryObjects();
  let holdSweep: Promise<void> | undefined;
  let releaseSweep: (() => void) | undefined;
  const origSweepPut = mem3.objects.put.bind(mem3.objects);
  mem3.objects.put = async (key, bytes, opts) => {
    if (key === "store.sqlite" && holdSweep) await holdSweep;
    return origSweepPut(key, bytes, opts);
  };
  const payload = new Uint8Array([1, 2, 3, 4]);
  const hash = new Bun.CryptoHasher("sha256").update(payload).digest("hex");
  const fileName = `file:${hash}.bin`;
  const rawKey = `${hash}.bin`;
  const fileStore = folder(dir);
  await fileStore.file(rawKey).write(payload);
  let deleteCalled!: () => void;
  let resumeDelete!: () => void;
  const onDelete = new Promise<void>((r) => (deleteCalled = r));
  const holdDelete = new Promise<void>((r) => (resumeDelete = r));
  const wrappedStore = {
    file(key: string) {
      const f = fileStore.file(key);
      if (key !== rawKey) return f;
      return {
        exists: () => f.exists(),
        stream: () => f.stream(),
        write: (b: Parameters<typeof f.write>[0], o?: Parameters<typeof f.write>[1]) => f.write(b, o),
        delete: async () => {
          await f.delete();
          deleteCalled();
          await holdDelete;
        },
      };
    },
  };
  const seedApp = await snapshotApp(
    mem3.objects,
    { lists: sql },
    {
      root: "root-tok",
      prepare: (db) => {
        fileTables(db);
      },
      signals: false,
    },
  );
  await seedApp.store.mutate((db) => {
    db.run(`insert into list (id, name, maker) values (1, 'L', 1)`);
    db.run(`insert into catboat_file (name, who, size, at, unheld) values (?, 1, ?, ?, ?)`, [
      fileName,
      4,
      Date.now() - 10_000,
      Date.now() - 10_000,
    ]);
  });
  await seedApp.stop();
  const sweepStarted = await snapshotApp(
    mem3.objects,
    { lists: sql },
    {
      root: "root-tok",
      files: { store: wrappedStore, after: 1 },
      signals: false,
    },
  );
  stops.push(async () => {
    releaseSweep?.();
    resumeDelete();
    await sweepStarted.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await onDelete;
  // Arm a blocked commit with `attach` queued behind it so `sweep()` sees `!needed()` before `run()`
  // and `neededIn()` catches the newly attached row inside the delete commit.
  holdSweep = new Promise<void>((r) => (releaseSweep = r));
  const sweepBlocker = sweepStarted.store.mutate((db) => db.run(`insert into list (name, maker) values ('Hold', 1)`));
  const attach = sweepStarted.store.mutate((db) =>
    db.run(`insert into item (list, text, file) values (1, 'pic', ?)`, [fileName]),
  );
  let sweepQueued = 0;
  const origSweepMutate = sweepStarted.store.mutate.bind(sweepStarted.store);
  sweepStarted.store.mutate = (fn) => {
    sweepQueued++;
    return origSweepMutate(fn);
  };
  try {
    resumeDelete();
    await until(() => sweepQueued >= 1);
  } finally {
    sweepStarted.store.mutate = origSweepMutate;
  }
  holdSweep = undefined;
  releaseSweep!();
  await sweepBlocker;
  await attach;
  await sweepStarted.stop();
  const reopenedSweep = await openSnapshotStore(mem3.objects, { owner: "sweep-check" });
  try {
    expect(reopenedSweep.db.query(`select name from catboat_file where name = ?`).get(fileName)).toEqual({
      name: fileName,
    });
  } finally {
    await reopenedSweep.release();
  }
  expect(await fileStore.file(rawKey).exists()).toBe(true);
});

test("compute on the snapshot store: formulas are worked out in the write, and doc sources read the store as committed", async () => {
  const mem = memoryObjects();
  // each upload takes a while, as a bucket's does: a write is read only once its snapshot is up
  const slow: ObjectStore = {
    ...mem.objects,
    put: (...a) => Bun.sleep(25).then(() => mem.objects.put(...a)),
  };
  const started = await snapshotApp(
    slow,
    { lists: sql },
    {
      root: "root-tok",
      secret: "snap-secret",
      mcp: true,
      compute: true,
      signals: false,
      snapshot: { owner: "inst-1", leaseTtlMs: 300_000 },
    },
  );
  await started.store.mutate((db) => {
    db.run(`insert into catboat_link (token, member, label) values (encrypt('bot-tok'), 1, 'Bot')`);
  });
  const srv = Bun.serve({ port: 0, routes: started.s.routes, websocket: started.s.websocket });
  stops.push(async () => {
    await srv.stop(true);
    await started.stop();
  });
  const door = async (name: string, args: object) =>
    (
      await (
        await fetch(new URL("/mcp/bot-tok", srv.url), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        })
      ).json()
    ).result;
  const cell = (name: string, fields: object) =>
    door("add_thing", { doc: "cells", kind: "a-cell", fields: { name, shared: [], ...fields } });
  const cells = async () =>
    Object.fromEntries(
      (
        JSON.parse((await door("read_doc", { doc: "cells" })).content[0].text) as {
          key: string;
          fields: { json: string | null };
        }[]
      ).map(({ key, fields }) => [key, fields.json === null ? undefined : JSON.parse(fields.json)]),
    );
  // a cell written commits, and a commit closes the database the store started with; what reads it is worked out in it
  expect((await cell("guests", { json: "3" })).isError).toBeUndefined();
  expect((await cell("seats", { formula: "{~/guests} * 2" })).isError).toBeUndefined();
  expect((await cells()).seats).toBe(6);

  // a doc source reads its doc once a write to it is committed, never the store as it was
  await cell("sources/members", { json: JSON.stringify({ kind: "doc", doc: "members", into: "~/members" }) });
  const name = async () =>
    ((await cells()).members as { kind: string; fields: { name: string } }[] | undefined)?.find(
      (m) => m.kind === "a-member",
    )?.fields.name;
  await until(async () => (await name()) === "Root");
  for (const renamed of ["Sam", "Pat"])
    await write(started.store, { doc: "members", kind: "a-member", key: 1, fields: { name: renamed } });
  await until(async () => (await name()) === "Pat");
  await Bun.sleep(100);
  expect(await name()).toBe("Pat");
});

test("a sign-in with no way in is refused before the snapshot is one of accounts", async () => {
  const { objects } = memoryObjects();
  const start = (signIn?: SignIn) => snapshotApp(objects, "", { root: "foo", signals: false, signIn });
  await (await start()).stop();
  await expect(start({ routes: () => ({}) })).rejects.toThrow("begins at /sign-in");
  const { s, stop } = await start();
  expect(await s.whoHas("foo")).toBe(1);
  await stop();
});

test("an app's first migration may read the files' tables, on a store in a bucket", async () => {
  const migration = `create table kept (name text);
    create trigger keep_name after insert on catboat_file begin insert into kept values (new.name); end;`;
  const { objects } = memoryObjects();
  const options = { root: "foo", signals: false, files: { file: () => Bun.file("nowhere") } };
  const { stop } = await snapshotApp(objects, { migration }, options);
  await stop();
});
