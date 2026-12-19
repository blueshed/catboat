import { expect, test } from "bun:test";

import {
  AbortedError,
  ConflictError,
  FencedError,
  gcsObjectStore,
  type ObjectMeta,
  type ObjectStore,
  openSnapshotStore,
  RejectedError,
} from "catboat/snapshot";

type Entry = { generation: string; bytes: Uint8Array; opId?: string };

function memoryObjects() {
  const map = new Map<string, Entry>();
  let gen = 0;
  let beforePut:
    | ((key: string, bytes: Uint8Array, opts: { ifGenerationMatch: string; opId?: string }) => Promise<void> | void)
    | undefined;
  let afterPutHook: ((key: string, meta: ObjectMeta) => Promise<void> | void) | undefined;
  let headOverride: ((key: string) => Promise<ObjectMeta | null> | ObjectMeta | null) | undefined;

  const store: ObjectStore = {
    async head(key) {
      if (headOverride) return headOverride(key);
      const e = map.get(key);
      return e ? { generation: e.generation, ...(e.opId ? { opId: e.opId } : {}) } : null;
    },
    async get(key) {
      const e = map.get(key);
      return e
        ? { generation: e.generation, bytes: new Uint8Array(e.bytes), ...(e.opId ? { opId: e.opId } : {}) }
        : null;
    },
    async put(key, bytes, opts) {
      await beforePut?.(key, bytes, opts);
      const cur = map.get(key);
      const currentGen = cur?.generation ?? "0";
      if (opts.ifGenerationMatch !== currentGen)
        throw new ConflictError(`want ${opts.ifGenerationMatch}, got ${currentGen}`);
      const nextGen = String(++gen);
      const entry: Entry = {
        generation: nextGen,
        bytes: new Uint8Array(bytes),
        ...(opts.opId ? { opId: opts.opId } : {}),
      };
      map.set(key, entry);
      const meta: ObjectMeta = { generation: nextGen, ...(opts.opId ? { opId: opts.opId } : {}) };
      await afterPutHook?.(key, meta);
      return meta;
    },
    async delete(key, ifGenerationMatch) {
      const cur = map.get(key);
      if (!cur) return;
      if (cur.generation !== ifGenerationMatch) throw new ConflictError();
      map.delete(key);
    },
  };

  return {
    store,
    map,
    setBeforePut(fn: typeof beforePut) {
      beforePut = fn;
    },
    setAfterPut(fn: typeof afterPutHook) {
      afterPutHook = fn;
    },
    setHead(fn: typeof headOverride) {
      headOverride = fn;
    },
  };
}

test("boot, lossless SQLite snapshot (views, triggers, rowids, BLOBs, WAL header), commit and reload", async () => {
  const mem = memoryObjects();
  const s = await openSnapshotStore(mem.store, {
    owner: "a",
    leaseTtlMs: 30_000,
    renewEveryMs: 60_000,
    configure: (db) => db.run("pragma foreign_keys = on"),
  });
  try {
    const out = await s.commit((db) => {
      db.run(`create table note (body text, data blob)`);
      db.run(`create table log (seen text)`);
      db.run(`create view v_note as select rowid, body, data from note`);
      db.run(`create trigger t_note after insert on note begin insert into log values (new.body); end`);
      db.run(`insert into note (rowid, body, data) values (42, 'hello', ?)`, [new Uint8Array([1, 2, 3])]);
      return db.query<{ rowid: number }, []>(`select rowid from note`).get()!.rowid;
    });
    expect(out).toBe(42);
    expect(s.db.query(`select rowid, body from v_note`).all()).toEqual([{ rowid: 42, body: "hello" }]);
    expect(s.db.query(`select seen from log`).all()).toEqual([{ seen: "hello" }]);

    // Local mutation error rolls back without uploading and leaves handle.db untouched.
    const before = mem.map.get("store.sqlite")!.generation;
    await expect(
      s.commit((db) => {
        db.run(`insert into note (rowid, body) values (43, 'bad')`);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(mem.map.get("store.sqlite")!.generation).toBe(before);
    expect(s.db.query(`select rowid from note`).all()).toEqual([{ rowid: 42 }]);

    // Async/thenable mutate() is explicitly rejected before uploading.
    await expect(s.commit((async () => 1) as any)).rejects.toThrow("synchronous");
    expect(mem.map.get("store.sqlite")!.generation).toBe(before);
  } finally {
    await s.release();
  }
  // M1: reading s.db after release/fence throws FencedError.
  expect(() => s.db).toThrow(FencedError);

  // Flip the stored snapshot header to WAL flags (2/2) and verify reload restores cleanly.
  const entry = mem.map.get("store.sqlite")!;
  entry.bytes[18] = entry.bytes[19] = 2;

  const reloaded = await openSnapshotStore(mem.store, { owner: "b", renewEveryMs: 60_000 });
  try {
    const row = reloaded.db
      .query<{ rowid: number; body: string; data: Uint8Array }, []>(`select rowid, body, data from v_note`)
      .get()!;
    expect(row.rowid).toBe(42);
    expect(row.body).toBe("hello");
    expect([...row.data]).toEqual([1, 2, 3]);
    expect(reloaded.db.query(`select seen from log`).all()).toEqual([{ seen: "hello" }]);
  } finally {
    await reloaded.release();
  }
});

test("H1/H2/M5/M6/L2: exclusive lease, same-owner refusal, renewal blip retry, hanging deadline, takeover barrier", async () => {
  const mem = memoryObjects();
  let t = 1_000;

  // M6: unexpired lease refused even under the same owner name.
  const a = await openSnapshotStore(mem.store, {
    owner: "a",
    leaseTtlMs: 1_000,
    renewEveryMs: 60_000,
    leaseMarginMs: 100,
    now: () => t,
  });
  await expect(openSnapshotStore(mem.store, { owner: "a", now: () => t })).rejects.toBeInstanceOf(FencedError);
  await expect(openSnapshotStore(mem.store, { owner: "b", now: () => t })).rejects.toBeInstanceOf(FencedError);

  // H2: old owner's delayed PUT against pre-takeover generation fails with 412 after B takes over.
  const preTakeoverGen = mem.map.get("store.sqlite")!.generation;
  t = 5_000;
  const b = await openSnapshotStore(mem.store, { owner: "b", leaseTtlMs: 1_000, renewEveryMs: 60_000, now: () => t });
  await expect(
    mem.store.put("store.sqlite", new Uint8Array([1]), { ifGenerationMatch: preTakeoverGen, opId: "late-a" }),
  ).rejects.toBeInstanceOf(ConflictError);
  await a.release();
  await b.release();

  // H1: hanging renewal hits hard deadline timer and fences before expiry.
  {
    const hangMem = memoryObjects();
    let fencedAt: Error | undefined;
    let releaseHang!: () => void;
    const hung = new Promise<void>((r) => (releaseHang = r));
    hangMem.setBeforePut((key, _bytes, opts) => {
      if (key === "store.lease" && opts.ifGenerationMatch !== "0") return hung;
    });
    const h = await openSnapshotStore(hangMem.store, {
      owner: "h",
      leaseTtlMs: 120,
      renewEveryMs: 30,
      leaseMarginMs: 40,
      onFence: (e) => (fencedAt = e),
    });
    for (let i = 0; i < 400 && !h.fenced; i++) await Bun.sleep(5);
    expect(h.fenced).toBe(true);
    expect(fencedAt?.message).toContain("deadline");
    expect(() => h.db).toThrow(FencedError);
    releaseHang();
    await h.release();
  }

  // M5: transient renewal error retries while margin holds, then 412 fences immediately.
  {
    const blipMem = memoryObjects();
    let leasePuts = 0;
    let fencedErr: Error | undefined;
    blipMem.setBeforePut((key) => {
      if (key !== "store.lease") return;
      leasePuts++;
      if (leasePuts === 2) throw new Error("transient 503");
    });
    const m = await openSnapshotStore(blipMem.store, {
      owner: "m",
      leaseTtlMs: 5_000,
      renewEveryMs: 20,
      leaseMarginMs: 100,
      onFence: (e) => (fencedErr = e),
    });
    for (let i = 0; i < 400 && leasePuts < 3; i++) await Bun.sleep(5);
    expect(m.fenced).toBe(false);
    expect(leasePuts).toBeGreaterThanOrEqual(3);
    blipMem.map.set("store.lease", { generation: "555", bytes: new Uint8Array() });
    for (let i = 0; i < 400 && !m.fenced; i++) await Bun.sleep(5);
    expect(m.fenced).toBe(true);
    expect(fencedErr).toBeInstanceOf(FencedError);
    await m.release();
  }

  // Wrong-shape lease JSON is ignored and emptyDb closes its handle if configure throws.
  mem.map.set("store.lease", { generation: "998", bytes: new TextEncoder().encode('{"owner":123}') });
  mem.map.delete("store.sqlite");
  await expect(
    openSnapshotStore(mem.store, {
      owner: "badcfg-empty",
      renewEveryMs: 60_000,
      configure: () => {
        throw new Error("bad empty pragma");
      },
    }),
  ).rejects.toThrow("bad empty pragma");
  expect(mem.map.has("store.lease")).toBe(false);

  // Non-412 error during lease acquisition propagates cleanly.
  {
    const errMem = memoryObjects();
    errMem.setBeforePut((key) => {
      if (key === "store.lease") throw new Error("lease store unavailable");
    });
    await expect(openSnapshotStore(errMem.store, { owner: "e1", renewEveryMs: 60_000 })).rejects.toThrow(
      "lease store unavailable",
    );
  }

  // Non-412 error during takeover barrier releases lease (even if delete throws) and propagates cleanly.
  {
    const errMem = memoryObjects();
    errMem.setBeforePut((key) => {
      if (key === "store.sqlite") throw new Error("barrier unavailable");
    });
    const flakyDelete: ObjectStore = {
      ...errMem.store,
      async delete() {
        throw new Error("delete failed");
      },
    };
    await expect(openSnapshotStore(flakyDelete, { owner: "e2", renewEveryMs: 60_000 })).rejects.toThrow(
      "barrier unavailable",
    );
  }
  // release() swallows delete failure cleanly; default sleep path runs on retry.
  {
    const relMem = memoryObjects();
    const rs = await openSnapshotStore(
      {
        ...relMem.store,
        async delete() {
          throw new Error("release delete failed");
        },
      },
      { owner: "e3", renewEveryMs: 60_000, maxRetries: 1, retryDelayMs: 1 },
    );
    let dropped = false;
    relMem.setAfterPut((key) => {
      if (key === "store.sqlite" && !dropped) {
        dropped = true;
        throw new Error("transient drop");
      }
    });
    await rs.commit((db) => db.run(`create table x (a int)`));
    await rs.release();
  }

  // L2: concurrent lease creation ConflictError maps to FencedError.
  {
    const raceMem = memoryObjects();
    raceMem.setBeforePut((key) => {
      if (key === "store.lease") raceMem.map.set(key, { generation: "1", bytes: new Uint8Array() });
    });
    await expect(openSnapshotStore(raceMem.store, { owner: "r", renewEveryMs: 60_000 })).rejects.toBeInstanceOf(
      FencedError,
    );
  }

  // Corrupt lease JSON is treated as unheld and overwritten cleanly; configure throw cleans up DB and lease.
  mem.map.set("store.lease", { generation: "999", bytes: new TextEncoder().encode("{bad") });
  await expect(
    openSnapshotStore(mem.store, {
      owner: "badcfg",
      renewEveryMs: 60_000,
      configure: () => {
        throw new Error("bad pragma");
      },
    }),
  ).rejects.toThrow("bad pragma");
  expect(mem.map.has("store.lease")).toBe(false);

  // Takeover barrier conflict during boot releases lease and throws FencedError.
  {
    const tkMem = memoryObjects();
    tkMem.setBeforePut((key) => {
      if (key === "store.sqlite") tkMem.map.set(key, { generation: "44", bytes: new Uint8Array(), opId: "other" });
    });
    await expect(openSnapshotStore(tkMem.store, { owner: "tk", renewEveryMs: 60_000 })).rejects.toBeInstanceOf(
      FencedError,
    );
    expect(tkMem.map.has("store.lease")).toBe(false);
  }
});

test("M3/M4: readers see only durable state, concurrent commits serialize, release drains renewal and commit", async () => {
  const mem = memoryObjects();
  const s = await openSnapshotStore(mem.store, { owner: "a", renewEveryMs: 60_000 });
  await s.commit((db) => db.run(`create table items (n integer)`));
  let releaseUpload!: () => void;
  const gate = new Promise<void>((r) => (releaseUpload = r));
  let inFlight = 0;
  let maxInFlight = 0;
  mem.setBeforePut(async (key) => {
    if (key !== "store.sqlite") return;
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    if (inFlight === 1) await gate;
    inFlight--;
  });
  const p1 = s.commit((db) => db.run(`insert into items values (1)`));
  const p2 = s.commit((db) => db.run(`insert into items values (2)`));
  await Bun.sleep(10);
  expect(s.db.query(`select n from items`).all()).toEqual([]);
  releaseUpload();
  await Promise.all([p1, p2]);
  expect(maxInFlight).toBe(1);
  expect(s.db.query(`select n from items order by n`).all()).toEqual([{ n: 1 }, { n: 2 }]);

  // release() drains an in-flight renewal so the lease is cleanly deleted (not left behind).
  let letRenewFinish!: () => void;
  const renewGate = new Promise<void>((r) => (letRenewFinish = r));
  const rMem = memoryObjects();
  let renewStarted!: () => void;
  const renewBegan = new Promise<void>((r) => (renewStarted = r));
  rMem.setBeforePut(async (key, _bytes, opts) => {
    if (key === "store.lease" && opts.ifGenerationMatch !== "0") {
      renewStarted();
      await renewGate;
    }
  });
  const rs = await openSnapshotStore(rMem.store, { owner: "rs", leaseTtlMs: 1_000, renewEveryMs: 25 });
  await renewBegan;
  const releasing = rs.release();
  await rs.release(); // idempotent second call
  letRenewFinish();
  await releasing;
  expect(rMem.map.has("store.lease")).toBe(false);
  await expect(rs.commit(() => {})).rejects.toBeInstanceOf(FencedError);
});

test("H3/M9/L1: ambiguous PUT outcomes, backoff, delayed PUT rejected after barrier, head error fences, RejectedError", async () => {
  const sleepCalls: number[] = [];
  const fakeSleep = async (ms: number) => {
    sleepCalls.push(ms);
  };

  // 1. Dropped response where first PUT landed -> backoff retry hits 412 with matching opId -> committed.
  {
    const mem = memoryObjects();
    const s = await openSnapshotStore(mem.store, {
      owner: "a",
      renewEveryMs: 60_000,
      maxRetries: 2,
      retryDelayMs: 50,
      sleep: fakeSleep,
    });
    await s.commit((db) => db.run(`create table t (v text)`));
    let dropped = false;
    mem.setAfterPut((key) => {
      if (key === "store.sqlite" && !dropped) {
        dropped = true;
        throw new Error("connection reset after commit");
      }
    });
    await s.commit((db) => db.run(`insert into t values ('kept')`));
    expect(sleepCalls).toEqual([50]);
    expect(s.fenced).toBe(false);
    expect(s.db.query(`select v from t`).all()).toEqual([{ v: "kept" }]);
    await s.release();
  }

  // 2. Abort barrier lands -> delayed original PUT against old generation fails with 412!
  {
    const mem = memoryObjects();
    const s = await openSnapshotStore(mem.store, {
      owner: "a",
      renewEveryMs: 60_000,
      maxRetries: 1,
      retryDelayMs: 10,
      sleep: fakeSleep,
    });
    await s.commit((db) => db.run(`create table t (v text)`));
    let captured: { bytes: Uint8Array; opts: { ifGenerationMatch: string; opId?: string } } | undefined;
    mem.setBeforePut((key, bytes, opts) => {
      if (key === "store.sqlite" && !opts.opId?.startsWith("abort-")) {
        captured = { bytes: new Uint8Array(bytes), opts };
        throw new Error("timeout");
      }
    });
    await expect(s.commit((db) => db.run(`insert into t values ('aborted')`))).rejects.toBeInstanceOf(AbortedError);
    expect(s.fenced).toBe(false);
    expect(s.db.query(`select v from t`).all()).toEqual([]);
    mem.setBeforePut(undefined);
    await expect(mem.store.put("store.sqlite", captured!.bytes, captured!.opts)).rejects.toBeInstanceOf(ConflictError);
    await s.release();
  }

  // 3. H3: head() throwing after 412 fences immediately instead of escaping unfenced.
  {
    const mem = memoryObjects();
    let fenced = false;
    const s = await openSnapshotStore(mem.store, { owner: "a", renewEveryMs: 60_000, onFence: () => (fenced = true) });
    mem.setBeforePut((key) => {
      if (key === "store.sqlite") mem.map.set(key, { generation: "55", bytes: new Uint8Array(), opId: "foreign" });
    });
    mem.setHead(() => {
      throw new Error("head unavailable");
    });
    await expect(s.commit((db) => db.run(`create table t (v text)`))).rejects.toBeInstanceOf(FencedError);
    expect(fenced).toBe(true);
    await s.release();
  }

  // 4. L1: RejectedError (400/401/403) fails fast without retry or fencing (on initial PUT and on retry).
  {
    const mem = memoryObjects();
    const s = await openSnapshotStore(mem.store, {
      owner: "a",
      renewEveryMs: 60_000,
      maxRetries: 2,
      sleep: fakeSleep,
    });
    await s.commit((db) => db.run(`create table t (v text)`));
    mem.setBeforePut((key) => {
      if (key === "store.sqlite") throw new RejectedError("bad request", 400);
    });
    await expect(s.commit((db) => db.run(`insert into t values ('x')`))).rejects.toBeInstanceOf(RejectedError);
    expect(s.fenced).toBe(false);
    expect(s.db.query(`select v from t`).all()).toEqual([]);
    let hit = 0;
    mem.setBeforePut((key, _bytes, opts) => {
      if (key !== "store.sqlite" || opts.opId?.startsWith("abort-")) return;
      if (++hit === 1) throw new Error("timeout");
      throw new RejectedError("forbidden", 403);
    });
    await expect(s.commit((db) => db.run(`insert into t values ('y')`))).rejects.toBeInstanceOf(AbortedError);
    expect(s.fenced).toBe(false);
    await s.release();
  }

  // 5. Foreign writer on 412 fences; exhausted margin during retry/abort fences.
  {
    const mem = memoryObjects();
    const s = await openSnapshotStore(mem.store, { owner: "a", renewEveryMs: 60_000 });
    mem.setBeforePut((key) => {
      if (key === "store.sqlite") mem.map.set(key, { generation: "77", bytes: new Uint8Array(), opId: "foreign-2" });
    });
    await expect(s.commit((db) => db.run(`create table t (v text)`))).rejects.toBeInstanceOf(FencedError);
    expect(s.fenced).toBe(true);
    await s.release();
  }
  {
    const mem = memoryObjects();
    let t = 1_000;
    const s = await openSnapshotStore(mem.store, {
      owner: "a",
      leaseTtlMs: 1_000,
      leaseMarginMs: 200,
      renewEveryMs: 60_000,
      maxRetries: 1,
      retryDelayMs: 10,
      now: () => t,
      sleep: async () => {
        t = 1_900;
      },
    });
    mem.setBeforePut((key) => {
      if (key === "store.sqlite") throw new Error("timeout");
    });
    await expect(s.commit((db) => db.run(`create table t (v text)`))).rejects.toBeInstanceOf(FencedError);
    expect(s.fenced).toBe(true);
    await s.release();
  }
  {
    const mem = memoryObjects();
    let t = 1_000;
    const s = await openSnapshotStore(mem.store, {
      owner: "a",
      leaseTtlMs: 1_000,
      leaseMarginMs: 200,
      renewEveryMs: 60_000,
      maxRetries: 0,
      now: () => t,
    });
    mem.setBeforePut((key) => {
      if (key === "store.sqlite") {
        t = 1_900;
        throw new Error("timeout");
      }
    });
    await expect(s.commit((db) => db.run(`create table t (v text)`))).rejects.toBeInstanceOf(FencedError);
    expect(s.fenced).toBe(true);
    await s.release();
  }
  {
    const mem = memoryObjects();
    let t = 1_000;
    const s = await openSnapshotStore(mem.store, {
      owner: "a",
      leaseTtlMs: 1_000,
      leaseMarginMs: 200,
      renewEveryMs: 60_000,
      now: () => t,
    });
    t = 1_900;
    await expect(s.commit((db) => db.run(`create table t (v text)`))).rejects.toBeInstanceOf(FencedError);
    expect(s.fenced).toBe(true);
    await s.release();
  }
  {
    const mem = memoryObjects();
    const s = await openSnapshotStore(mem.store, { owner: "a", renewEveryMs: 60_000, maxRetries: 0 });
    mem.setBeforePut((key) => {
      if (key === "store.sqlite") throw new Error("network gone");
    });
    await expect(s.commit((db) => db.run(`create table t (v text)`))).rejects.toBeInstanceOf(FencedError);
    expect(s.fenced).toBe(true);
    await s.release();
  }
});

test("M7/M8/L4: gcsObjectStore multipart upload, token caching, media 404 throws, status details & RejectedError", async () => {
  const calls: { url: string; body?: string }[] = [];
  let tokenFetches = 0;
  let tokenOk = true;
  let step: "ok" | "404" | "412" | "403" | "500" = "ok";
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body = init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : undefined;
    calls.push({ url, body });
    if (url.includes("metadata.google.internal")) {
      tokenFetches++;
      return tokenOk
        ? Response.json({ access_token: "tok", expires_in: 3600 })
        : new Response("denied", { status: 500 });
    }
    if (step === "404") return new Response(null, { status: 404 });
    if (step === "412") return new Response(null, { status: 412 });
    if (step === "403") return new Response("forbidden detail", { status: 403 });
    if (step === "500") return new Response("boom detail", { status: 500 });
    if (url.includes("alt=media")) return new Response(new Uint8Array([9, 8, 7]));
    return Response.json({ generation: "12", metadata: { opId: "op-1" } });
  }) as typeof globalThis.fetch;

  const gcs = gcsObjectStore({ bucket: "b", prefix: "app/", fetch: fakeFetch });
  expect(await gcs.head("store.sqlite")).toEqual({ generation: "12", opId: "op-1" });
  const got = await gcs.get("store.sqlite");
  expect([...got!.bytes]).toEqual([9, 8, 7]);
  expect(await gcs.put("store.sqlite", new Uint8Array([1, 2]), { ifGenerationMatch: "12", opId: "op-2" })).toEqual({
    generation: "12",
    opId: "op-1",
  });
  // M8: token fetched once and cached across head/get/put.
  expect(tokenFetches).toBe(1);
  const upload = calls.find((c) => c.url.includes("uploadType=multipart"))!;
  expect(upload.url).toContain("ifGenerationMatch=12");
  expect(upload.body).toContain('"metadata":{"opId":"op-2"}');
  await gcs.delete("store.lease", "12");

  step = "404";
  expect(await gcs.head("missing")).toBeNull();
  expect(await gcs.get("missing")).toBeNull();
  await gcs.delete("missing", "1");
  step = "412";
  await expect(gcs.put("x", new Uint8Array(), { ifGenerationMatch: "1" })).rejects.toBeInstanceOf(ConflictError);
  await expect(gcs.delete("x", "1")).rejects.toBeInstanceOf(ConflictError);
  step = "403";
  await expect(gcs.put("x", new Uint8Array(), { ifGenerationMatch: "1" })).rejects.toBeInstanceOf(RejectedError);
  step = "500";
  await expect(gcs.head("x")).rejects.toThrow("boom detail");
  await expect(gcs.get("x")).rejects.toThrow("boom detail");
  await expect(gcs.put("x", new Uint8Array(), { ifGenerationMatch: "1" })).rejects.toThrow("boom detail");
  await expect(gcs.delete("x", "1")).rejects.toThrow("boom detail");

  // M7: pinned media 404 throws (never returns null masquerading as an empty store).
  const gcsMedia = gcsObjectStore({
    bucket: "b",
    getToken: async () => "t",
    fetch: (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("alt=media")) return new Response("gone", { status: 404 });
      return Response.json({ generation: "1" });
    }) as typeof globalThis.fetch,
  });
  await expect(gcsMedia.get("store.sqlite")).rejects.toThrow("404");

  // Metadata token failure surfaces status and body; unreadable error body still formats status cleanly.
  tokenOk = false;
  const badToken = gcsObjectStore({ bucket: "b", fetch: fakeFetch });
  await expect(badToken.head("x")).rejects.toThrow("denied");
  const badBody = gcsObjectStore({
    bucket: "b",
    getToken: async () => "t",
    fetch: (async () => ({
      ok: false,
      status: 502,
      text: () => Promise.reject(new Error("unreadable")),
    })) as unknown as typeof globalThis.fetch,
  });
  await expect(badBody.head("x")).rejects.toThrow("502");
});

test("commit() discards staging if mutate() leaves an open transaction (review 075)", async () => {
  const mem = memoryObjects();
  const s = await openSnapshotStore(mem.store, { owner: "tx-leak", renewEveryMs: 60_000 });
  try {
    await expect(s.commit((db) => void db.run(`begin`))).rejects.toThrow("left an open transaction");
    expect(s.fenced).toBe(false);
  } finally {
    await s.release();
  }
});
