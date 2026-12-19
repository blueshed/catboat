import { afterEach, expect, test } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AbortedError,
  ConflictError,
  FencedError,
  gcsFileStore,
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

  const gcs = gcsObjectStore({ bucket: "b", prefix: "app/", credentials: null, fetch: fakeFetch });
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
  const badToken = gcsObjectStore({ bucket: "b", credentials: null, fetch: fakeFetch });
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

const savedEnv = {
  STORAGE_EMULATOR_HOST: process.env.STORAGE_EMULATOR_HOST,
  GOOGLE_APPLICATION_CREDENTIALS: process.env.GOOGLE_APPLICATION_CREDENTIALS,
  K_SERVICE: process.env.K_SERVICE,
  HOME: process.env.HOME,
};
afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

test("cooperative revision handoff drains predecessor without deadlocking while same-revision stays fenced", async () => {
  // 1. Same-revision overshoot still throws FencedError immediately.
  const mem = memoryObjects();
  let fencedA: Error | undefined;
  const a = await openSnapshotStore(mem.store, {
    owner: "a",
    revision: "blank-00001-aaa",
    leaseTtlMs: 10_000,
    renewEveryMs: 25,
    onFence: (e) => (fencedA = e),
  });
  await expect(
    openSnapshotStore(mem.store, {
      owner: "a2",
      revision: "blank-00001-aaa",
      leaseTtlMs: 10_000,
      renewEveryMs: 60_000,
    }),
  ).rejects.toBeInstanceOf(FencedError);

  // Queue an in-flight commit on A, then start revision 2 concurrently: A drains its commit and hands off cleanly.
  let unblockCommit!: () => void;
  const commitGate = new Promise<void>((r) => (unblockCommit = r));
  let commitStarted!: () => void;
  const commitBegan = new Promise<void>((r) => (commitStarted = r));
  mem.setBeforePut((key) => {
    if (key === "store.sqlite") {
      commitStarted();
      return commitGate;
    }
  });
  const pendingCommit = a.commit((db) => {
    db.run(`create table items (name text)`);
    db.run(`insert into items values ('from-rev-1')`);
  });
  await commitBegan;

  const bootingB = openSnapshotStore(mem.store, {
    owner: "b",
    revision: "blank-00002-bbb",
    leaseTtlMs: 10_000,
    renewEveryMs: 60_000,
    handoffPollMs: 15,
    handoffTimeoutMs: 5_000,
  });

  // Let A's renewal hit the handoffTo conflict, then unblock A's in-flight commit so B sees it.
  for (let i = 0; i < 200 && !fencedA; i++) await Bun.sleep(10);
  expect(fencedA).toBeInstanceOf(FencedError);
  mem.setBeforePut(undefined);
  unblockCommit();
  await pendingCommit;

  const b = await bootingB;
  expect(b.db.query<{ name: string }, []>(`select name from items`).get()?.name).toBe("from-rev-1");
  await a.release();

  // 2. release() after a handoff request also deletes the lease cleanly on ConflictError.
  const bBootingC = openSnapshotStore(mem.store, {
    owner: "c",
    revision: "blank-00003-ccc",
    leaseTtlMs: 10_000,
    renewEveryMs: 60_000,
    handoffPollMs: 15,
    handoffTimeoutMs: 5_000,
  });
  // Wait for C to stamp handoffTo onto B's lease, then release B (simulating SIGTERM before B's next renewal).
  for (let i = 0; i < 200; i++) {
    const raw = mem.map.get("store.lease");
    if (raw && new TextDecoder().decode(raw.bytes).includes('"handoffTo":"c"')) break;
    await Bun.sleep(10);
  }
  await b.release();
  const c = await bBootingC;
  expect(c.fenced).toBe(false);

  // 3. ConflictError during handoffTo write retries, non-conflict error propagates, and timeout throws FencedError.
  let conflictedOnce = false;
  mem.setBeforePut((key) => {
    if (key === "store.lease" && !conflictedOnce) {
      conflictedOnce = true;
      throw new ConflictError();
    }
  });
  let t = Date.now();
  await expect(
    openSnapshotStore(mem.store, {
      owner: "d",
      revision: "blank-00004-ddd",
      leaseTtlMs: 60_000,
      renewEveryMs: 60_000,
      handoffTimeoutMs: 20,
      handoffPollMs: 10,
      now: () => t,
      sleep: async (ms) => {
        t += ms;
      },
    }),
  ).rejects.toThrow("timed out waiting for lease handoff");

  mem.setBeforePut((key) => {
    if (key === "store.lease") throw new Error("storage unreachable");
  });
  await expect(
    openSnapshotStore(mem.store, {
      owner: "e",
      revision: "blank-00005-eee",
      leaseTtlMs: 60_000,
      renewEveryMs: 60_000,
      handoffTimeoutMs: 5_000,
    }),
  ).rejects.toThrow("storage unreachable");
  mem.setBeforePut(undefined);
  await c.release();

  // 4. Renewal throwing FencedError fences immediately, and deleteHandoff swallows storage errors cleanly.
  const fMem = memoryObjects();
  let fencedOnErr: Error | undefined;
  const fStore = await openSnapshotStore(fMem.store, {
    owner: "f",
    leaseTtlMs: 5_000,
    renewEveryMs: 15,
    onFence: (e) => (fencedOnErr = e),
  });
  fMem.setBeforePut((key) => {
    if (key === "store.lease") throw new FencedError("revoked");
  });
  for (let i = 0; i < 200 && !fencedOnErr; i++) await Bun.sleep(10);
  expect(fencedOnErr?.message).toBe("revoked");
  await fStore.release();

  const errHandoff: ObjectStore = {
    ...fMem.store,
    get: (key) => (key === "store.lease" ? Promise.reject(new Error("get boom")) : fMem.store.get(key)),
    delete: () => Promise.reject(new ConflictError()),
  };
  const gMem = memoryObjects();
  const gWrapped: ObjectStore = {
    ...gMem.store,
    get: (key) => (gFailing ? errHandoff.get(key) : gMem.store.get(key)),
    delete: (key, gen) => (gFailing ? errHandoff.delete(key, gen) : gMem.store.delete(key, gen)),
  };
  let gFailing = false;
  const gStore = await openSnapshotStore(gWrapped, { owner: "g", leaseTtlMs: 5_000, renewEveryMs: 60_000 });
  gFailing = true;
  await gStore.release();
});

test("gcsObjectStore & gcsFileStore support ADC (authorized_user, service_account), K_SERVICE, STORAGE_EMULATOR_HOST, and full blob lifecycle", async () => {
  const dir = mkdtempSync(join(tmpdir(), "catboat-gcs-"));
  try {
    // 1. STORAGE_EMULATOR_HOST without scheme: uses http:// and sends no Authorization header.
    process.env.STORAGE_EMULATOR_HOST = "127.0.0.1:4443";
    const emuHeaders: (string | null)[] = [];
    const emuUrls: string[] = [];
    const blobs = new Map<string, { bytes: Uint8Array; type: string }>();
    const emuFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      emuUrls.push(url);
      emuHeaders.push(new Headers(init?.headers).get("authorization"));
      const method = init?.method ?? "GET";
      if (url.includes("uploadType=media")) {
        const name = new URL(url).searchParams.get("name")!;
        blobs.set(name, {
          bytes: new Uint8Array(init?.body as Uint8Array),
          type: new Headers(init?.headers).get("content-type") ?? "",
        });
        return Response.json({ name });
      }
      const match = /\/o\/([^?]+)/.exec(url);
      const name = decodeURIComponent(match![1]!);
      if (method === "DELETE") {
        if (!blobs.delete(name)) return new Response(null, { status: 404 });
        return new Response(null, { status: 204 });
      }
      const found = blobs.get(name);
      if (!found) return new Response(null, { status: 404 });
      if (url.includes("alt=media")) return new Response(new Uint8Array(found.bytes));
      return Response.json({ name, generation: "1" });
    }) as typeof globalThis.fetch;

    const fsStore = gcsFileStore({ bucket: "test-b", prefix: "files/", fetch: emuFetch });
    const f = fsStore.file("abc.txt");
    expect(await f.exists()).toBe(false);
    expect(await f.write(new TextEncoder().encode("hello gcs"), { type: "text/plain" })).toBe(9);
    expect(await f.exists()).toBe(true);
    expect(await new Response(f.stream()).text()).toBe("hello gcs");
    expect(emuUrls[0]).toStartWith("http://127.0.0.1:4443/");
    expect(emuHeaders.every((h) => h === null)).toBe(true);
    // Default content type + stream cancel + delete (existing and 404 idempotent).
    await fsStore.file("raw.bin").write(new Uint8Array([1, 2, 3, 4]));
    expect(blobs.get("files/raw.bin")?.type).toBe("application/octet-stream");
    const reader = fsStore.file("raw.bin").stream().getReader();
    await reader.cancel();
    await f.delete();
    await f.delete(); // 404 idempotent
    expect(await f.exists()).toBe(false);

    // File store error handling (exists, write, stream, delete).
    const failFetch = (async () => new Response("err body", { status: 500 })) as unknown as typeof globalThis.fetch;
    const badFiles = gcsFileStore({
      bucket: "b",
      endpoint: "https://storage.googleapis.com",
      getToken: async () => "t",
      fetch: failFetch,
    });
    await expect(badFiles.file("x").exists()).rejects.toThrow("GCS file exists failed (500): err body");
    await expect(badFiles.file("x").write(new Uint8Array([1]))).rejects.toThrow(
      "GCS file write failed (500): err body",
    );
    await expect(new Response(badFiles.file("x").stream()).text()).rejects.toThrow(
      "GCS file get failed (500): err body",
    );
    await expect(badFiles.file("x").delete()).rejects.toThrow("GCS file delete failed (500): err body");
    delete process.env.STORAGE_EMULATOR_HOST;

    // 2. authorized_user ADC from file via GOOGLE_APPLICATION_CREDENTIALS + explicit path.
    const adcPath = join(dir, "adc.json");
    writeFileSync(
      adcPath,
      JSON.stringify({ type: "authorized_user", client_id: "cid", client_secret: "csec", refresh_token: "rtok" }),
    );
    process.env.GOOGLE_APPLICATION_CREDENTIALS = adcPath;
    let tokenBody = "";
    const adcFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://oauth2.googleapis.com/token") {
        tokenBody = init?.body instanceof URLSearchParams ? init.body.toString() : "";
        return Response.json({ access_token: "adc-tok", expires_in: 3600 });
      }
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer adc-tok");
      return Response.json({ generation: "7" });
    }) as typeof globalThis.fetch;
    const fromEnv = gcsObjectStore({ bucket: "b", fetch: adcFetch });
    expect(await fromEnv.head("store.sqlite")).toEqual({ generation: "7" });
    expect(tokenBody).toContain("grant_type=refresh_token");
    expect(tokenBody).toContain("refresh_token=rtok");
    const fromPath = gcsObjectStore({ bucket: "b", credentials: adcPath, fetch: adcFetch });
    expect(await fromPath.head("store.sqlite")).toEqual({ generation: "7" });

    // K_SERVICE bypasses GOOGLE_APPLICATION_CREDENTIALS and uses metadata server directly.
    process.env.K_SERVICE = "blank";
    let hitMetadata = false;
    const cloudRunFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("metadata.google.internal")) {
        hitMetadata = true;
        return Response.json({ access_token: "meta-tok", expires_in: 300 });
      }
      return Response.json({ generation: "9" });
    }) as typeof globalThis.fetch;
    expect(await gcsObjectStore({ bucket: "b", fetch: cloudRunFetch }).head("store.sqlite")).toEqual({
      generation: "9",
    });
    expect(hitMetadata).toBe(true);
    delete process.env.K_SERVICE;
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

    // Missing GOOGLE_APPLICATION_CREDENTIALS falls back cleanly to metadata server.
    process.env.GOOGLE_APPLICATION_CREDENTIALS = join(dir, "missing.json");
    hitMetadata = false;
    expect(await gcsObjectStore({ bucket: "b", fetch: cloudRunFetch }).head("store.sqlite")).toEqual({
      generation: "9",
    });
    expect(hitMetadata).toBe(true);
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

    // Default gcloud ADC path under $HOME/.config/gcloud/application_default_credentials.json when env unset.
    process.env.HOME = dir;
    hitMetadata = false;
    expect(await gcsObjectStore({ bucket: "b", fetch: cloudRunFetch }).head("store.sqlite")).toEqual({
      generation: "9",
    });
    expect(hitMetadata).toBe(true);

    // 3. service_account ADC signs verifiable RS256 JWT (with default and custom token_uri).
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    let signedAssertion = "";
    const saFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/token")) {
        signedAssertion = init?.body instanceof URLSearchParams ? (init.body.get("assertion") ?? "") : "";
        return Response.json({ access_token: "sa-tok", expires_in: 3600 });
      }
      return Response.json({ generation: "5" });
    }) as typeof globalThis.fetch;
    const saStore = gcsObjectStore({
      bucket: "b",
      credentials: {
        type: "service_account",
        client_email: "sa@proj.iam.gserviceaccount.com",
        private_key: privateKey,
      },
      fetch: saFetch,
    });
    expect(await saStore.head("store.sqlite")).toEqual({ generation: "5" });
    const [h, p, sig] = signedAssertion.split(".");
    expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(sig!, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(p!, "base64url").toString("utf8")).iss).toBe("sa@proj.iam.gserviceaccount.com");

    // 4. Unsupported credential type throws clearly.
    const badCreds = gcsObjectStore({
      bucket: "b",
      credentials: { type: "external_account" } as unknown as {
        type: "authorized_user";
        client_id: string;
        client_secret: string;
        refresh_token: string;
      },
      fetch: saFetch,
    });
    await expect(badCreds.head("store.sqlite")).rejects.toThrow("unsupported GCS credentials type: external_account");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
