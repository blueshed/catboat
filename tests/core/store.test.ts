import { Database } from "bun:sqlite";
import { expect, jest, test } from "bun:test";

import { type Catboat, catboat, OPEN } from "catboat";
import { app } from "catboat/app";
import { mcp } from "catboat/mcp";
import { members } from "catboat/members";
import { seals } from "catboat/seal";
import { sessions, type SignIn } from "catboat/sign-in";
import {
  AbortedError,
  ConflictError,
  FencedError,
  type ObjectMeta,
  type ObjectStore,
  openSnapshotStore,
} from "catboat/snapshot";
import {
  type AsyncHooks,
  asyncHooks,
  both,
  type DocStore,
  registerAsyncHooks,
  RevokedError,
  snapshotDocStore,
  type SqliteDocStore,
  sqliteDocStore,
  viewIn,
} from "catboat/store";
import { trail } from "catboat/trail";

const SECRET = "a-store-contract-secret";
const ROOT = "root-link";

const SCHEMA = `
  create table if not exists note (
    id integer primary key,
    owner integer not null references member,
    text text not null constraint "a note needs words" check (trim(text) <> ''),
    place integer not null default 0
  );
  create table if not exists side (id integer primary key, body text not null);
  create table if not exists audit (id integer primary key, doc text not null);
`;

const VIEWS = `
  create view doc_notes (who, doc, kind, key, fields, sort) as
  select a.who, 'notes', 'a-note', n.id, json_object('text', n.text, 'owner', n.owner), n.place
    from asks a join note n on n.owner = a.member
  union all
  select a.who, 'notes', 'a-note', n.id, json_object('text', n.text, 'owner', n.owner), n.place
    from asks a join note n on n.owner = a.member
  union all
  select a.who, 'notes', 'a-holder', 0,
    json_object('count', (select count(*) from note where owner = a.member),
      'items', json(coalesce((select json_group_array(json_object('kind', 'a-note', 'key', id, 'fields', json_object('text', text, 'owner', owner))) from note where owner = a.member), '[]'))),
    -1
    from asks a;

  create view doc_readonly (who, doc, kind, key, fields) as
  select a.who, 'readonly', 'a-row', 1, json_object('ok', 1) from asks a;

  create view doc_side (who, doc, kind, key, fields) as
  select a.who, 'side', 'a-side', s.id, json_object('body', s.body) from asks a join side s;

  create trigger add_note instead of insert on doc_notes
  when new.doc = 'notes' and new.kind = 'a-note' begin
    select raise(abort, 'agents do not add notes') where exists (select 1 from asks where who = new.who and agent);
    select raise(rollback, 'rolled back by rule') where new.fields ->> 'text' = 'ROLLBACK';
    insert into note (owner, text, place)
      select a.member, trim(new.fields ->> 'text'), coalesce(cast(new.fields ->> 'place' as integer), 0)
      from asks a where a.who = new.who;
  end;

  create trigger edit_note instead of update on doc_notes
  when old.kind = 'a-note' begin
    update note set text = trim(new.fields ->> 'text'),
      place = coalesce(cast(new.fields ->> 'place' as integer), place)
      where id = old.key and (text is not trim(new.fields ->> 'text')
        or coalesce(cast(new.fields ->> 'place' as integer), place) is not place);
  end;

  create trigger drop_note instead of delete on doc_notes
  when old.kind = 'a-note' begin
    delete from note where id = old.key;
  end;
`;

function memoryObjects() {
  const map = new Map<string, { generation: string; bytes: Uint8Array; opId?: string }>();
  let gen = 0;
  let puts = 0;
  let onStorePut: ((key: string, opId?: string) => Promise<void> | void) | undefined;
  const objects: ObjectStore = {
    async head(key) {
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
      if (key === "store.sqlite") {
        puts++;
        await onStorePut?.(key, opts.opId);
      }
      const cur = map.get(key);
      if (opts.ifGenerationMatch !== (cur?.generation ?? "0")) throw new ConflictError();
      const generation = String(++gen);
      map.set(key, { generation, bytes: new Uint8Array(bytes), ...(opts.opId ? { opId: opts.opId } : {}) });
      return { generation, ...(opts.opId ? { opId: opts.opId } : {}) } satisfies ObjectMeta;
    },
    async delete(key, ifGenerationMatch) {
      const cur = map.get(key);
      if (!cur) return;
      if (cur.generation !== ifGenerationMatch) throw new ConflictError();
      map.delete(key);
    },
  };
  return {
    objects,
    storePuts: () => puts,
    setOnStorePut: (fn: typeof onStorePut) => {
      onStorePut = fn;
    },
  };
}

function seed(db: Database) {
  db.run("pragma foreign_keys = on");
  seals(db, SECRET);
  members(db, "", { root: ROOT, secret: SECRET });
  db.run(SCHEMA);
  members(db, VIEWS, { root: ROOT, secret: SECRET });
}

async function contractSuite(
  name: string,
  make: () => Promise<{ store: SqliteDocStore; close: () => Promise<void>; puts?: () => number }>,
) {
  test(`${name}: who, list, read, write, mutate, hooks, watch, refusals, errors, and FIFO queue`, async () => {
    const { store, close, puts } = await make();
    try {
      expect(await store.who(ROOT, false)).toBe(1);
      expect(await store.who(ROOT, true)).toBeNull();
      expect(await store.who("missing", false)).toBeNull();
      expect(await store.list(1)).toEqual(["members", "notes", "readonly"]);
      expect(await store.read(1, "missing")).toEqual({ things: [], rev: "~0" });

      const events: string[][] = [];
      const stop = store.watch((t) => events.push(t));
      const before = puts?.() ?? 0;

      // No view / no trigger / trigger raise(abort) / raise(rollback) / named CHECK (0 uploads on SnapshotStore).
      expect(await store.write(1, { doc: "nowhere", kind: "x", fields: { a: 1 } })).toEqual({
        changed: false,
        touched: [],
      });
      expect(await store.write(1, { doc: "readonly", kind: "a-row", fields: { ok: 2 } })).toEqual({
        changed: false,
        touched: [],
      });
      expect(await store.write(1, { doc: "notes", kind: "a-note", fields: { text: "   " } })).toEqual({
        no: "a note needs words",
      });
      expect(await store.write(1, { doc: "notes", kind: "a-note", fields: { text: "ROLLBACK" } })).toEqual({
        no: "rolled back by rule",
      });
      if (puts) expect(puts()).toBe(before);
      expect(events).toEqual([]);

      // Programmer errors reject rather than returning `{ no }`.
      await expect(store.write(1, { doc: 1 as unknown as string, kind: "a-note", fields: {} })).rejects.toThrow(
        "a write names its doc and its kind",
      );
      await expect(store.write(1, { doc: "notes", kind: "a-note", fields: [] })).rejects.toThrow(
        "fields are a set of named values",
      );

      // Non-app SQLite errors (NOT NULL, missing function) reject instead of becoming `{ no }` (review finding 4).
      await store.mutate((db) => {
        db.run(`create trigger bad_null instead of insert on doc_side when new.kind = 'null'
          begin insert into side (body) values (null); end;
          create trigger bad_fn instead of insert on doc_side when new.kind = 'fn'
          begin select missing_fn(); end;`);
      });
      const beforeErrs = puts?.() ?? 0;
      await expect(store.write(1, { doc: "side", kind: "null", fields: {} })).rejects.toThrow();
      await expect(store.write(1, { doc: "side", kind: "fn", fields: {} })).rejects.toThrow(/missing_fn/);
      if (puts) expect(puts()).toBe(beforeErrs);

      // Concurrent writes serialize strictly FIFO and notify watchers with affected table names.
      const [w1, w2] = await Promise.all([
        store.write(1, { doc: "notes", kind: "a-note", fields: { text: "Second", place: 20 } }),
        store.write(1, { doc: "notes", kind: "a-note", fields: { text: "First", place: 10 } }),
      ]);
      expect(w1).toEqual({ changed: true, touched: ["note"] });
      expect(w2).toEqual({ changed: true, touched: ["note"] });
      expect(events.slice(-2)).toEqual([["note"], ["note"]]);

      const after = await store.read(1, "notes");
      expect(after.things.map((t) => [t.kind, t.key])).toEqual([["a-holder", 0]]);
      expect(after.rev).not.toBe("0");

      // No-op edit changes nothing (and uploads nothing on SnapshotStore).
      const beforeNoop = puts?.() ?? 0;
      expect(await store.write(1, { doc: "notes", kind: "a-note", key: 2, fields: { text: "First" } })).toEqual({
        changed: false,
        touched: [],
      });
      if (puts) expect(puts()).toBe(beforeNoop);

      // Edit + delete through the doc.
      expect(await store.write(1, { doc: "notes", kind: "a-note", key: 1, fields: { text: "Renamed" } })).toEqual({
        changed: true,
        touched: ["note"],
      });
      expect(await store.write(1, { doc: "notes", kind: "a-note", key: 2, fields: null })).toEqual({
        changed: true,
        touched: ["note"],
      });

      // Async mutate() is refused at compile time (PromiseLike) and at runtime before any partial commit lands.
      const eventsBeforeAsync = events.length;
      const resumedErrors: string[] = [];
      await expect(
        store.mutate(
          // @ts-expect-error mutate() rejects async callbacks at compile time
          async (db) => {
            db.run("insert into side (body) values ('partial')");
            // eslint-disable-next-line @typescript-eslint/unbound-method -- intentionally detaching method to test closed-db guard
            const run = db.run;
            const stmt = db.query("insert into side (body) values ('stmt-leak')");
            const asStmt = db.query("insert into side (body) values ('as-leak')").as(Object);
            const tx = db.transaction(() => db.run("insert into side (body) values ('tx-leak')"));
            await Promise.resolve();
            // On snapshot, staging is already closed; on local SQLite, guardDb closes the handle/statements/tx (todo 309, review 065 finding 4).
            for (const attempt of [
              () => db.run("insert into side (body) values ('leaked')"),
              () => run.call(db, "insert into side (body) values ('bound-leak')"),
              () => stmt.run(),
              () => asStmt.run(),
              () => tx(),
              () => tx.immediate(),
            ]) {
              try {
                attempt();
              } catch (e) {
                resumedErrors.push((e as Error).message);
              }
            }
          },
        ),
      ).rejects.toThrow("mutate() must be synchronous");
      expect(resumedErrors).toHaveLength(6);
      for (const msg of resumedErrors) expect(msg).toMatch(/closed/i);
      expect(events.length).toBe(eventsBeforeAsync);
      expect(store.db.query<{ n: number }, []>("select count(*) n from side").get()!.n).toBe(0);

      // mutate(): data change notifies table name, no-op notifies nothing (and skips upload), DDL notifies ["*"].
      await store.mutate((db) => db.run("insert into note (owner, text, place) values (1, 'Direct', 5)"));
      expect(events.at(-1)).toEqual(["note"]);
      const beforeMutateNoop = events.length;
      const beforeMutateNoopPuts = puts?.() ?? 0;
      expect(await store.mutate(() => 42)).toBe(42);
      await store.mutate((db) => db.run("update note set text = 'Nope' where 0"));
      expect(events.length).toBe(beforeMutateNoop);
      if (puts) expect(puts()).toBe(beforeMutateNoopPuts);
      await store.mutate((db) => db.run("create table extra (id integer primary key)"));
      expect(events.at(-1)).toEqual(["*"]);

      // around() and recorded() receive the active tx handle and commit atomically (even on snapshot staging).
      const hookLog: string[] = [];
      store.around((_me, _w, run, tx) => {
        hookLog.push("around-before");
        expect(tx).toBeDefined();
        run();
        hookLog.push("around-after");
      });
      store.recorded((_me, w, tx) => () => {
        hookLog.push("recorded-after");
        tx.run("insert into audit (doc) values (?)", [w.doc]);
      });
      const beforeHookRefusal = store.db.query<{ n: number }, []>("select count(*) n from audit").get()!.n;
      expect(await store.write(1, { doc: "notes", kind: "a-note", fields: { text: "   " } })).toEqual({
        no: "a note needs words",
      });
      expect(hookLog).toEqual(["around-before"]);
      expect(store.db.query<{ n: number }, []>("select count(*) n from audit").get()!.n).toBe(beforeHookRefusal);

      hookLog.length = 0;
      expect(await store.write(1, { doc: "notes", kind: "a-note", fields: { text: "Hooked", place: 30 } })).toEqual({
        changed: true,
        touched: ["note"],
      });
      expect(hookLog).toEqual(["around-before", "recorded-after", "around-after"]);
      expect(store.db.query<{ n: number }, []>("select count(*) n from audit").get()!.n).toBe(beforeHookRefusal + 1);

      // Throwing sync watcher, rejecting async watcher, and mid-notify unsubscribe (review finding 10).
      const seen: string[][] = [];
      let unsubLater: () => void = () => {};
      const badSync = store.watch(() => {
        unsubLater();
        throw new Error("sync boom");
      });
      // eslint-disable-next-line @typescript-eslint/no-misused-promises -- intentionally testing rejected async watcher
      const badAsync = store.watch(async () => {
        throw new Error("async boom");
      });
      const never = store.watch(() => seen.push(["should-not-run"]));
      unsubLater = never;
      const good = store.watch((t) => seen.push(t));
      const err = console.error;
      console.error = () => {};
      try {
        expect(
          await store.write(1, { doc: "notes", kind: "a-note", fields: { text: "After boom", place: 40 } }),
        ).toEqual({ changed: true, touched: ["note"] });
        await Promise.resolve();
      } finally {
        console.error = err;
      }
      expect(seen).toEqual([["note", "audit"]]);
      badSync();
      badAsync();
      never();
      good();
      stop();

      // Agent link honours `agent = 1`.
      await store.mutate((db) =>
        db.run("insert into catboat_link (token, member, label) values (encrypt('agent-tok'), 1, 'Bot')"),
      );
      const bot = await store.who("agent-tok", true);
      expect(bot).toBeString();
      expect(await store.write(bot!, { doc: "notes", kind: "a-note", fields: { text: "No" } })).toEqual({
        no: "agents do not add notes",
      });

      expect(store.db.query<{ n: number }, []>("select count(*) n from note").get()!.n).toBe(4);
    } finally {
      await close();
    }
  });
}

void contractSuite("sqliteDocStore", async () => {
  const db = new Database(":memory:");
  seed(db);
  return { store: sqliteDocStore(db, { secret: SECRET }), close: async () => db.close() };
});

void contractSuite("snapshotDocStore", async () => {
  const mem = memoryObjects();
  const snap = await openSnapshotStore(mem.objects, {
    owner: "a",
    configure: (db) => {
      db.run("pragma foreign_keys = on");
      seals(db, SECRET);
    },
  });
  const store = snapshotDocStore(snap, { secret: SECRET });
  await store.mutate((db) => seed(db));
  return { store, puts: mem.storePuts, close: () => snap.release() };
});

test("sqliteDocStore preserves direct db.run() writes in prior and shares touched() with catboat()", async () => {
  const db = new Database(":memory:");
  seed(db);
  const store = sqliteDocStore(db, { secret: SECRET });
  const events: string[][] = [];
  store.watch((t) => events.push(t));

  // `writeSync` stays off the public `LocalDocStore` interface (todo 311), and a store not made by `sqliteDocStore()`
  // is refused in plain words (review 065 finding 5).
  expect("writeSync" in store).toBe(false);
  expect(() => catboat({ ...store })).toThrow("catboat() takes a store made by sqliteDocStore()");
  // Direct write on `db` before a store write must still be notified (review finding 2).
  db.run("insert into side (body) values ('direct')");
  expect(await store.write(1, { doc: "notes", kind: "a-note", fields: { text: "Via store" } })).toEqual({
    changed: true,
    touched: ["note"],
  });
  expect(events.at(-1)).toEqual(["side", "note"]);

  // Direct write before a no-op write on `store` is still flushed to watchers.
  db.run("insert into side (body) values ('direct-2')");
  expect(await store.write(1, { doc: "readonly", kind: "a-row", fields: {} })).toEqual({
    changed: false,
    touched: [],
  });
  expect(events.at(-1)).toEqual(["side"]);

  // `catboat(store)` shares `store.touched` and pushes live updates when `store.write()` / `store.mutate()` run (review finding 3).
  const s = catboat(store, SECRET);
  const relayed: { who: unknown; doc: string; kind: string; key: unknown }[] = [];
  const t = catboat(store, SECRET, undefined, (c) => relayed.push(c));
  const open = t.open(1, "side");
  expect(open).toHaveLength(2);
  await store.write(1, { doc: "side", kind: "a-side", fields: {} }); // no-op trigger check
  await store.mutate((on) => on.run("insert into side (body) values ('live-mutate')"));
  expect(relayed.some((c) => c.doc === "side" && c.kind === "a-side")).toBe(true);

  // `s.write()` on a no-op leaves an earlier direct write in `prior` for `s.changed()`.
  relayed.length = 0;
  db.run("insert into side (body) values ('direct-3')");
  expect(() => s.write(1, { doc: "readonly", kind: "a-row", fields: {} })).toThrow("nothing changed");
  expect(relayed).toEqual([]);
  t.changed();
  expect(relayed.some((c) => c.doc === "side" && c.kind === "a-side")).toBe(true);

  // `store.mutate()` followed immediately by `s.write()` in the same turn keeps order (review 064, C).
  const ordered: string[] = [];
  const p = store.mutate((on) => {
    on.run("insert into side (body) values ('first-mutate')");
    ordered.push("mutate");
  });
  s.write(1, { doc: "notes", kind: "a-note", fields: { text: "after-mutate" } });
  ordered.push("sync-write");
  await p;
  expect(ordered).toEqual(["mutate", "sync-write"]);
  expect(db.query<{ n: number }, []>("select count(*) n from side where body = 'first-mutate'").get()!.n).toBe(1);

  // Re-entrant write queued from a watcher during `store.mutate()` waits behind `tail` in FIFO order.
  let queued: Promise<unknown> | undefined;
  let queuedFail: Promise<unknown> | undefined;
  const unwatchQueue = store.watch(() => {
    if (queued) return;
    queued = store.write(1, { doc: "notes", kind: "a-note", fields: { text: "reentrant" } });
    queuedFail = store.mutate(() => {
      throw new Error("queued boom");
    });
  });
  await store.mutate((on) => on.run("insert into side (body) values ('triggers-reentrant')"));
  unwatchQueue();
  expect(await queued).toEqual({ changed: true, touched: ["note"] });
  await expect(queuedFail!).rejects.toThrow("queued boom");
  // Idle synchronous throw returns a rejected promise without wedging the queue.
  await expect(
    store.mutate(() => {
      throw new Error("idle boom");
    }),
  ).rejects.toThrow("idle boom");
  expect(await store.mutate(() => "ok-after-boom")).toBe("ok-after-boom");

  // Calling `s.around` and `s.recorded` forwards to `store` cleanly.
  let ran = 0;
  s.recorded(() => () => void ran++);
  s.write(1, { doc: "notes", kind: "a-note", fields: { text: "Sync" } });
  expect(ran).toBe(1);
  // Invalid `s.write()` still throws the programmer error verbatim (not `"that couldn't be written"`).
  expect(() => s.write(1, { doc: 1 as unknown as string, kind: "a-note", fields: {} })).toThrow(
    "a write names its doc and its kind",
  );
  // Synchronous mutate() supports non-function properties, statements, `.as()`, and transaction mode helpers (review 065 finding 4).
  expect(
    await store.mutate((on) => {
      expect(on.inTransaction).toBe(true);
      const q = on.query<{ n: number }, []>("select count(*) n from side").as(Object);
      expect(q.columnNames).toEqual(["n"]);
      const tx = on.transaction(() => (q.get() as { n: number }).n);
      return tx.deferred() + tx.immediate() + tx.exclusive();
    }),
  ).toBeGreaterThan(0);
  // Closing `db` ends cleanly.
  db.close();
});

test("snapshotDocStore seals on first read without configure, uploads pragma user_version, commits-before-publish, and propagates FencedError / AbortedError", async () => {
  const mem = memoryObjects();
  const snap1 = await openSnapshotStore(mem.objects, {
    owner: "a",
    maxRetries: 0,
    retryDelayMs: 0,
    configure: (db) => {
      db.run("pragma foreign_keys = on");
      seals(db, SECRET);
    },
  });
  const s1 = snapshotDocStore(snap1, { secret: SECRET });
  await s1.mutate((db) => seed(db));

  // `pragma user_version` changes bytes with no touched rows: must still upload (review finding 6).
  const beforePragma = mem.storePuts();
  await s1.mutate((db) => db.run("pragma user_version = 7"));
  expect(mem.storePuts()).toBe(beforePragma + 1);

  const order: string[] = [];
  s1.watch(() => order.push(`watch:${snap1.db.query<{ n: number }, []>("select count(*) n from note").get()!.n}`));
  mem.setOnStorePut(() => void order.push("put"));
  expect(await s1.write(1, { doc: "notes", kind: "a-note", fields: { text: "Durable" } })).toEqual({
    changed: true,
    touched: ["note"],
  });
  expect(order).toEqual(["put", "watch:1"]);

  // Ambiguous PUT failure followed by successful abort barrier rejects with AbortedError (never `{ no }`).
  let failOnce = true;
  mem.setOnStorePut(() => {
    if (failOnce) {
      failOnce = false;
      throw new Error("network blip");
    }
  });
  await expect(s1.write(1, { doc: "notes", kind: "a-note", fields: { text: "Aborted" } })).rejects.toBeInstanceOf(
    AbortedError,
  );
  expect(order).toEqual(["put", "watch:1"]);
  await snap1.release();

  // Reopen the sealed snapshot with NO `configure` hook and call `read("members")` FIRST (review finding 5).
  const snap2 = await openSnapshotStore(mem.objects, { owner: "b" });
  const s2: DocStore = snapshotDocStore(snap2, { secret: SECRET });
  expect((s2 as SqliteDocStore).db.query<{ user_version: number }, []>("pragma user_version").get()!.user_version).toBe(
    7,
  );
  const membersDoc = await s2.read(1, "members");
  expect(membersDoc.things[0]!.fields).toMatchObject({ path: `/in/${ROOT}` });

  // After release/fence, who/list/read/write reject with FencedError rather than returning `{ no }`.
  await snap2.release();
  await expect(s2.who(ROOT, false)).rejects.toBeInstanceOf(FencedError);
  await expect(s2.list(1)).rejects.toBeInstanceOf(FencedError);
  await expect(s2.read(1, "notes")).rejects.toBeInstanceOf(FencedError);
  await expect(s2.write(1, { doc: "notes", kind: "a-note", fields: { text: "Late" } })).rejects.toBeInstanceOf(
    FencedError,
  );
});

test("catboat/trail writes into snapshot staging via Recorded's db argument, never the outer handle (review 064, B)", async () => {
  const outer = new Database(":memory:");
  outer.run("pragma foreign_keys = on");
  seals(outer, SECRET);
  const t = trail(outer, VIEWS);
  members(outer, "", { root: ROOT, secret: SECRET });
  outer.run(SCHEMA);
  members(outer, t.sql, { root: ROOT, secret: SECRET });

  const mem = memoryObjects();
  const snap = await openSnapshotStore(mem.objects, {
    owner: "a",
    configure: (db) => {
      db.run("pragma foreign_keys = on");
      seals(db, SECRET);
    },
  });
  const store = snapshotDocStore(snap, { secret: SECRET });
  await store.mutate((db) => {
    const snapTrail = trail(db, VIEWS);
    members(db, "", { root: ROOT, secret: SECRET });
    db.run(SCHEMA);
    members(db, snapTrail.sql, { root: ROOT, secret: SECRET });
  });
  t.serve({ recorded: (f) => store.recorded(f) } as Catboat);

  expect(await store.write(1, { doc: "notes", kind: "a-note", fields: { text: "On snapshot" } })).toEqual({
    changed: true,
    touched: ["note"],
  });
  expect(outer.query<{ n: number }, []>("select count(*) n from catboat_trail").get()!.n).toBe(0);
  expect(store.db.query<{ doc: string; op: string }, []>("select doc, op from catboat_trail").all()).toEqual([
    { doc: "notes", op: "add" },
  ]);

  await snap.release();
  outer.close();
});

test("readDoc matches catboat()'s things and rev across multi-part, nested, sorted, and empty views", async () => {
  const db1 = new Database(":memory:");
  const db2 = new Database(":memory:");
  members(db1, "", { root: ROOT, secret: SECRET });
  db1.run(SCHEMA);
  const { s } = app(db1, VIEWS, { root: ROOT, secret: SECRET });
  seed(db2);
  const store = sqliteDocStore(db2, { secret: SECRET });

  for (const w of [
    { doc: "notes", kind: "a-note", fields: { text: "B", place: 2 } },
    { doc: "notes", kind: "a-note", fields: { text: "A", place: 1 } },
    { doc: "notes", kind: "a-note", fields: { text: "C", place: 2 } },
  ]) {
    s.write(1, w);
    await store.write(1, w);
  }

  const routes = s.page("/", () => new Response('<catboat-doc doc="notes"></catboat-doc>'));
  const srv = Bun.serve({ port: 0, routes: { ...routes, ...s.routes }, websocket: s.websocket });
  try {
    const html = await (await fetch(srv.url, { headers: { cookie: `link=${ROOT}` } })).text();
    const pageRev = /rev="([^"]+)"/.exec(html)![1]!;
    const got = await store.read(1, "notes");
    expect(got.things).toEqual(s.read(1, "notes"));
    expect(got.rev).toBe(pageRev);

    const roRoutes = s.page("/", () => new Response('<catboat-doc doc="readonly"></catboat-doc>'));
    const roSrv = Bun.serve({ port: 0, routes: { ...roRoutes, ...s.routes }, websocket: s.websocket });
    try {
      const roHtml = await (await fetch(roSrv.url, { headers: { cookie: `link=${ROOT}` } })).text();
      const roRev = /rev="([^"]+)"/.exec(roHtml)![1]!;
      expect(await store.read(1, "readonly")).toEqual({ things: s.read(1, "readonly"), rev: roRev });
    } finally {
      await roSrv.stop(true);
    }
  } finally {
    await srv.stop(true);
    db1.close();
    db2.close();
  }
});

test("snapshotDocStore.auth persists all AuthStore operations durably and enforces encryption on staging (todos 297, 312)", async () => {
  const mem = memoryObjects();
  const snap = await openSnapshotStore(mem.objects, {
    owner: "a",
    configure: (db) => {
      db.run("pragma foreign_keys = on");
      seals(db, SECRET);
    },
  });
  const uploads = () => mem.storePuts();
  const store = snapshotDocStore(snap, { secret: SECRET });
  try {
    await store.mutate((db) => seed(db));
    await store.auth.markAccounts(100);
    // Calling again once recorded with matching limits and no unexpired invites skips uploading.
    const beforeMark = uploads();
    await store.auth.markAccounts(200);
    expect(uploads()).toBe(beforeMark);
    expect(store.auth.checkInvite(ROOT)).toBe(true);
    expect(await store.auth.bindInvite("nope", "iss", "sub")).toBeNull();
    expect(await store.auth.bindInvite(ROOT, "iss", "sub")).toBe(1);
    expect(store.auth.findAccount("iss", "sub")).toBe(1);
    expect(store.auth.checkInvite(ROOT)).toBe(false);
    await store.auth.createSession("h1", "s1", 1, 1000, 0, 0);
    expect(store.auth.findSession("h1", 500, 500)).toEqual({ member: 1, sid: "s1" });
    // Fresh session skips upload; stale session updates `used` (todo 325).
    const beforeFreshTouch = uploads();
    await store.auth.touchSession("h1", 1500, 900);
    expect(uploads()).toBe(beforeFreshTouch);
    await store.auth.touchSession("h1", 2000, 1500);
    expect(uploads()).toBe(beforeFreshTouch + 1);
    expect(store.auth.findSession("h1", 500, 1500)).toEqual({ member: 1, sid: "s1" });
    // Replacing a session atomically removes the earlier token hash (todo 330).
    await store.auth.createSession("h1b", "s1b", 1, 2100, 0, 0, "h1");
    expect(store.auth.findSession("h1", 0, 0)).toBeNull();
    expect(store.auth.findSession("h1b", 0, 0)).toEqual({ member: 1, sid: "s1b" });
    // Plaintext tokens are refused inside staging copies when `secret` is configured (`enforceEncrypted`).
    await expect(
      store.mutate((db) => db.run("insert into catboat_link (token, member) values ('plaintext-bad', 1)")),
    ).rejects.toThrow("a link is kept encrypted");
    await store.auth.deleteSession("h1b");
    expect(store.auth.findSession("h1b", 0, 0)).toBeNull();
    // Leave one session committed and confirm it survives reopening a fresh SnapshotStore.
    await store.auth.createSession("h2", "s2", 1, 3000, 0, 0);
  } finally {
    await snap.release();
  }
  const reopened = await openSnapshotStore(mem.objects, { owner: "b" });
  try {
    const store2 = snapshotDocStore(reopened, { secret: SECRET });
    expect(store2.auth.findAccount("iss", "sub")).toBe(1);
    expect(store2.auth.findSession("h2", 0, 0)).toEqual({ member: 1, sid: "s2" });
  } finally {
    await reopened.release();
  }
});

test("catboat() async DocStore engine path: SSR, WS, coalescing, auth, guest links, presence, clock, and errors (todo 304)", async () => {
  const db = new Database(":memory:");
  db.run("pragma foreign_keys = on");
  seed(db);
  db.run(`
    create view if not exists link_with_guest (token, who, agent) as
      select token, who, agent from member_links
      union all
      select 'guest-tok', 'guest/1', 0;
  `);
  const local = sqliteDocStore(db, { secret: SECRET });
  const { seal, unseal } = seals(db, SECRET);

  let failAsk = false;
  let failCheck = false;
  let isInElsewhere = true;
  let failRead = false;
  let failPresent = false;
  let failSnapshot = false;
  let forceRevoke = false;
  let elsewhere: (() => Promise<void>) | undefined;
  let watchCb: ((t: string[]) => void) | undefined;
  let resubCb: (() => void) | undefined;

  const makeAsyncStore = (
    overrides: Partial<AsyncHooks> = {},
  ): { store: DocStore; trigger: (t: string[]) => void; resub: () => void } => {
    const asyncAuth = {
      markAccounts: (now: number, maxAgeMs?: number, idleMs?: number) => local.auth.markAccounts(now, maxAgeMs, idleMs),
      findSession: (h: string, m: number, u: number) => Promise.resolve(local.auth.findSession(h, m, u)),
      touchSession: (h: string, n: number, s?: number) => local.auth.touchSession(h, n, s),
      createSession: (h: string, sid: string, m: number, n: number, mb: number, ub: number, r?: string) =>
        local.auth.createSession(h, sid, m, n, mb, ub, r),
      deleteSession: (h: string) => local.auth.deleteSession(h),
      findAccount: (i: string, s: string) => Promise.resolve(local.auth.findAccount(i, s)),
      checkInvite: (t: string) => Promise.resolve(local.auth.checkInvite(t)),
      bindInvite: (t: string, i: string, s: string) => local.auth.bindInvite(t, i, s),
    };
    const store: DocStore = {
      auth: asyncAuth,
      who: (token, agent) => local.who(token, agent),
      list: (me) => local.list(me),
      read: (me, doc) => local.read(me, doc),
      write: (me, msg) => local.write(me, msg),
      watch: (onChanged, onResubscribe) => {
        watchCb = onChanged;
        resubCb = onResubscribe;
        return () => {
          watchCb = undefined;
          resubCb = undefined;
        };
      },
    };
    const baseHooks: AsyncHooks = {
      passing: () => false,
      presence: true,
      hasAccountMode: false,
      hasValidLink: true,
      seal,
      unseal,
      hasView: async (doc) => viewIn(db, doc) != null,
      hasAssembliesFor: async () => false,
      partsOf: async (view) => local.touched.parts(view).map(({ reads, clock, sort }) => ({ reads, clock, sort })),
      invalidateParts: () => {},
      ask: async (view, which, docs) => {
        if (failAsk) throw new Error("view boom");
        const parts = local.touched.parts(view);
        const by = new Map<string, Map<number, string>>();
        for (const { who: w, doc } of docs) {
          const map = new Map<number, string>();
          for (const i of which) {
            const p = parts[i]!;
            const row = db
              .query<{ things: string }, [string | number, string, string]>(
                `select json_group_array(json_array(d.kind, d.key, json_quote('' || json(d.fields))${p.sort ? ", d.sort" : ""})) things from (${p.sql}) d where d.who in (?1, ?2) and d.doc = ?3`,
              )
              .get(...both(w), doc);
            if (row && row.things !== "[]") map.set(i, row.things);
          }
          if (map.size) by.set(JSON.stringify([String(w), doc]), map);
        }
        return by;
      },
      snapshot: async (work) => {
        if (failSnapshot) throw new Error("snapshot boom");
        return work((fn) => fn(undefined));
      },
      read: async (work) => {
        if (failRead) throw new Error("read boom");
        return work(undefined);
      },
      authTouched: async (inv) =>
        inv.whole || inv.tables.some((t) => ["catboat_link", "catboat_session", "member"].includes(t)),
      who: async (kept, agent) => {
        if (failCheck) throw new Error("check boom");
        // another way in of member 1's, as a second sign-in is
        if (unseal(kept) === "elsewhere") return isInElsewhere ? 1 : null;
        return (
          db
            .query<{ who: string | number }, [string, number]>(
              `select who from link where token = ? and (agent <> 0) = ?`,
            )
            .get(kept, agent ? 1 : 0)?.who ?? null
        );
      },
      guestWhose: async (kept) => (unseal(kept) === "guest-tok" ? "guest/1" : null),
      ownToken: async (me) =>
        db
          .query<{ token: string }, [string | number, string]>(
            `select token from link where who in (?, ?) and agent = 0`,
          )
          .get(...both(me))?.token ?? null,
      list: (me) => local.list(me),
      holds: async () => true,
      called: async () => "file.png",
      present: async (me, online) => {
        if (failPresent) throw new Error("present boom");
        if (online) db.run(`insert or ignore into catboat_present (who) values (?)`, [both(me)[0]]);
        else db.run(`delete from catboat_present where who = ?`, [both(me)[0]]);
      },
      close: async () => {},
      writeAsync: async (me, msg, onCommitted, _skip, authorize) => {
        if (forceRevoke) throw new RevokedError();
        if (authorize && !(await authorize(undefined))) throw new RevokedError();
        const res = await local.write(me, msg);
        if (authorize && msg.doc === "members") await authorize(undefined, true);
        await elsewhere?.();
        if ("changed" in res && res.changed) await onCommitted(res.touched);
        return res;
      },
      watch: (onChanged, onResubscribe) => store.watch(onChanged, onResubscribe),
      ...overrides,
    };
    registerAsyncHooks(store, baseHooks);
    return {
      store,
      trigger: (t) => watchCb?.(t),
      resub: () => resubCb?.(),
    };
  };

  // Startup guards for non-SQLite DocStore.
  expect(() => catboat(makeAsyncStore({ hasAccountMode: true }).store, SECRET)).toThrow(
    "refusing to start in link mode",
  );
  expect(() => catboat(makeAsyncStore({ hasValidLink: false }).store, SECRET)).toThrow("does not have the columns");

  const { store, trigger, resub } = makeAsyncStore();
  const s = catboat(store, SECRET);

  // SQLite-only APIs fail cleanly on non-SQLite DocStore.
  expect(() => s.db).toThrow("no SQLite Database handle");
  expect(() => s.around(() => {})).toThrow("requires a SQLite DocStore");
  expect(() => s.recorded(() => {})).toThrow("requires a SQLite DocStore");
  expect(await s.holdsAsync(1, "notes", "x")).toBe(true);
  expect(await s.calledAsync(1, "notes", "x")).toBe("file.png");
  expect(await s.hasAssembliesForAsync(1)).toBe(false);
  expect(await s.readAsync(1, "notes")).toEqual([{ kind: "a-holder", key: 0, fields: { count: 0, items: [] } }]);
  await s.changedAsync();
  s.changed();
  // Also exercise SQLite-path `changedAsync()` and direct async helpers (`listAsync`, `hasViewAsync`, `writeAsync`).
  const sLocal = catboat(local, SECRET);
  await sLocal.changedAsync();
  expect(await s.listAsync(1)).toContain("notes");
  expect(await s.hasViewAsync("notes")).toBe(true);
  await s.writeAsync(1, { doc: "notes", kind: "a-note", fields: { text: "direct" } });
  await s.writeAsync(1, { doc: "notes", kind: "a-note", fields: { text: "auth-ok" } }, undefined, () => true);

  // Server with SSR, guest page, WS, and MCP door.
  const shell = () =>
    new Response('<!doctype html><catboat-doc doc="notes"></catboat-doc><catboat-doc></catboat-doc>', {
      headers: { "content-type": "text/html" },
    });
  const srv = Bun.serve({
    port: 0,
    routes: {
      ...s.page("/", shell),
      ...s.page("/guest", shell, { guest: true }),
      ...s.routes,
      "/mcp/:token": mcp(s),
    },
    websocket: s.websocket,
  });

  try {
    // /in/:link + SSR (authenticated and unauthenticated guest)
    expect((await fetch(`${srv.url}in/${ROOT}`, { redirect: "manual" })).status).toBe(302);
    expect((await fetch(`${srv.url}in/bad`)).status).toBe(401);
    const ssrRes = await fetch(srv.url.toString(), { headers: { cookie: `link=${ROOT}` } });
    expect(ssrRes.status).toBe(200);
    const guestSsr = await fetch(`${srv.url}guest?link=guest-tok`);
    expect(await guestSsr.text()).toContain("guest");

    // WebSocket open, pipelined messages, write, close, OPEN limit, malformed, revocation, link replacement follow!
    const msgs: Record<string, unknown>[] = [];
    const waiters: ((m: Record<string, unknown>) => void)[] = [];
    const wsOrigin = `http://127.0.0.1:${srv.port}`;
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/live`, {
      headers: { cookie: `link=${ROOT}`, origin: wsOrigin },
    } as any);
    const closedP = new Promise<number>((r) => (ws.onclose = (e) => r(e.code)));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as Record<string, unknown>;
      const w = waiters.shift();
      if (w) w(m);
      else msgs.push(m);
    };
    const next = () =>
      msgs.length ? Promise.resolve(msgs.shift()!) : new Promise<Record<string, unknown>>((r) => waiters.push(r));
    await new Promise<void>((r) => (ws.onopen = () => r()));

    // Open, write (triggers nested/wholly diff + plain diff), coalesced external notify, resubscribe, error branches.
    ws.send(JSON.stringify({ open: "notes" }));
    expect((await next()).doc).toBe("notes");
    ws.send(JSON.stringify({ doc: "notes", kind: "a-note", fields: { text: "first" }, mark: 1 }));
    const firstMsg = await next();
    expect(["a-note", "a-holder"]).toContain(String(firstMsg.kind));
    let done1 = await next();
    if (!("done" in done1)) done1 = await next();
    expect(done1).toEqual({ doc: "notes", done: 1 });
    // Async hearer interception & pass-through.
    s.hear({
      async message(sock, m) {
        if (m.ping !== 1) return false;
        await Promise.resolve();
        sock.send(JSON.stringify({ pong: 1 }));
        return true;
      },
      close() {},
    });
    ws.send(JSON.stringify({ ping: 1 }));
    expect(await next()).toEqual({ pong: 1 });
    // Malformed & bad-shape WS messages + close doc.
    ws.send("not json");
    expect(await next()).toEqual({ no: "that isn't a message" });
    ws.send(JSON.stringify({ doc: "notes", bad: 1, mark: 2 }));
    expect((await next()).mark).toBe(2);
    // Coalesce two rapid notifies in one turn, plus resubscribe.
    trigger(["note"]);
    trigger(["side"]);
    resub();
    await Bun.sleep(20);
    // Broken view isolated inside snapshot + snapshot error logged cleanly.
    failAsk = true;
    await s.changedAsync();
    failAsk = false;
    failSnapshot = true;
    await s.changedAsync().catch(() => {});
    failSnapshot = false;
    // Open limit guard (OPEN = 64) + close.
    for (let i = 0; i < OPEN; i++) ws.send(JSON.stringify({ open: `missing_${i}` }));
    let limitMsg: Record<string, unknown> | undefined;
    for (let i = 0; i <= OPEN; i++) {
      const m = await next();
      if (m.no === "too many docs are open on this page") {
        limitMsg = m;
        break;
      }
    }
    expect(limitMsg?.no).toBe("too many docs are open on this page");
    // RevokedError during WS write closes socket with 4401.
    forceRevoke = true;
    ws.send(JSON.stringify({ doc: "notes", kind: "a-note", fields: { text: "revoked" }, mark: 9 }));
    expect(await closedP).toBe(4401);
    forceRevoke = false;

    // Socket check error closes with 1011 (UNCHECKED), and own link replacement follows new token!
    const ws2 = new WebSocket(`ws://127.0.0.1:${srv.port}/live`, {
      headers: { cookie: `link=${ROOT}`, origin: wsOrigin },
    } as any);
    const closed2 = new Promise<number>((r) => (ws2.onclose = (e) => r(e.code)));
    await new Promise<void>((r) => (ws2.onopen = () => r()));
    failCheck = true;
    await s.changedAsync();
    expect(await closed2).toBe(1011);
    failCheck = false;

    // Outer pg.read() error in checkPagesAsync also closes active sockets with 1011 (UNCHECKED).
    const ws2b = new WebSocket(`ws://127.0.0.1:${srv.port}/live`, {
      headers: { cookie: `link=${ROOT}`, origin: wsOrigin },
    } as any);
    const closed2b = new Promise<number>((r) => (ws2b.onclose = (e) => r(e.code)));
    await new Promise<void>((r) => (ws2b.onopen = () => r()));
    failRead = true;
    await s.changedAsync();
    expect(await closed2b).toBe(1011);
    failRead = false;

    // A second page of theirs opens a doc that has changed since the first was told of it (reviews 025, 039).
    await s.openAsync(1, "notes");
    db.run(`insert into note (owner, text) values (1, 'queued-before-join')`);
    trigger(["note"]);
    const afterJoin = await s.openAsync(1, "notes");
    expect(JSON.stringify(afterJoin)).toContain("queued-before-join");
    s.close(1, ["notes"]);
    db.run(`insert into note (owner, text) values (1, 'behind-before-join')`);
    failSnapshot = true;
    await s.changedAsync().catch(() => {});
    failSnapshot = false;
    const afterCatchup = await s.openAsync(1, "notes");
    expect(JSON.stringify(afterCatchup)).toContain("behind-before-join");
    s.close(1, ["notes"]);
    s.close(1, ["notes"]);
    // Mid-open generation bump: `joinAsync` re-reads so it never stores a stale snapshot under the newer `gen`.
    const hooksS = asyncHooks(s.store)!;
    const origAskS = hooksS.ask.bind(hooksS);
    let bumpedMidOpen = false;
    hooksS.ask = async (...args) => {
      const res = await origAskS(...args);
      if (!bumpedMidOpen) {
        bumpedMidOpen = true;
        db.run(`insert into note (owner, text) values (1, 'raced-mid-open')`);
        await s.changedAsync();
      }
      return res;
    };
    const afterRace = await s.openAsync(1, "notes");
    hooksS.ask = origAskS;
    expect(JSON.stringify(afterRace)).toContain("raced-mid-open");
    s.close(1, ["notes"]);

    // What a page has, put together from what it is sent, whatever is being told as it opens (review 096, finding 1).
    const tab = async (link = ROOT) => {
      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/live`, {
        headers: { cookie: `link=${link}`, origin: wsOrigin },
      } as any);
      const shut = new Promise<number>((r) => (ws.onclose = (e) => r(e.code)));
      const has = new Map<string, object>();
      ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data));
        for (const t of m.things ?? [m]) {
          if (t.fields === null) has.delete(`${t.kind} ${t.key}`);
          else
            has.set(`${t.kind} ${t.key}`, {
              ...(t.some ? has.get(`${t.kind} ${t.key}`) : {}),
              ...t.fields,
            });
        }
      };
      await new Promise<void>((r) => (ws.onopen = () => r()));
      return { has, shut, open: () => ws.send(JSON.stringify({ open: "members" })), gone: () => ws.close() };
    };
    const kept = async () => new Map((await s.readAsync(1, "members")).map((t) => [`${t.kind} ${t.key}`, t.fields]));
    const says = async (page: { has: Map<string, unknown> }, name: string) => {
      for (let n = 0; n < 200 && !JSON.stringify([...page.has]).includes(`"${name}"`); n++) await Bun.sleep(1);
      expect(page.has).toEqual(await kept());
    };
    const called = (name: string) => db.run(`update member set name = ? where id = 1`, [name]);
    const first = await tab();
    first.open();
    await says(first, "Root");
    // written, and not yet told: the second page reads it as it opens, and the first is told it then
    called("Unheard");
    const second = await tab();
    second.open();
    await says(second, "Unheard");
    await says(first, "Unheard");
    // a page of theirs signed out since, which nothing has told this server of, is shut and not told, as the others
    // are, when one more opens (review 097, finding 1)
    const gone = await tab("elsewhere");
    gone.open();
    await says(gone, "Unheard");
    isInElsewhere = false;
    called("Since");
    const third = await tab();
    third.open();
    await says(third, "Since");
    await says(first, "Since");
    expect(await gone.shut).toBe(4401);
    expect(JSON.stringify([...gone.has])).not.toContain("Since");
    third.gone();
    // one change is being told, asked before the next was written, as both pages go and one comes back
    let asked = () => {};
    let answer = () => {};
    const isAsked = new Promise<void>((r) => (asked = r));
    const mayAnswer = new Promise<void>((r) => (answer = r));
    hooksS.ask = async (...args) => {
      const res = await origAskS(...args);
      hooksS.ask = origAskS;
      asked();
      await mayAnswer;
      return res;
    };
    called("Older");
    trigger(["member"]);
    await isAsked;
    called("Newer");
    first.gone();
    second.gone();
    while (s.heard().length) await Bun.sleep(1);
    const back = await tab();
    back.open();
    await says(back, "Newer");
    // and as one more page of theirs opens
    const beside = await tab();
    beside.open();
    await Bun.sleep(5);
    answer();
    await says(beside, "Newer");
    trigger(["member"]);
    await s.changedAsync();
    await says(back, "Newer");
    await says(beside, "Newer");
    called("Root");
    back.gone();
    beside.gone();
    while (s.heard().length) await Bun.sleep(1);

    // A doc whose things hold none, opened so: what changes in it is told by the fields that changed.
    await s.openAsync(1, "members");
    const named = (name: string) => s.writeAsync(1, { doc: "members", kind: "a-member", key: 1, fields: { name } });
    const { name } = (await s.readAsync(1, "members")).find((t) => t.kind === "a-member")!.fields as { name: string };
    expect(await named("Rosa")).toEqual([
      {
        doc: "members",
        who: 1,
        kind: "a-member",
        key: 1,
        some: 1,
        fields: { name: "Rosa" },
        rev: expect.stringMatching(/^~/),
      },
    ]);
    await named(name);
    s.close(1, ["members"]);

    // Own link replacement: invite Bob, connect as Bob, replace Bob's link from Bob's own socket -> stays open, though
    // what changed elsewhere is told after the write is kept and before it is told itself.
    await local.write(1, { doc: "members", kind: "a-member", fields: { name: "Bob" } });
    const bobRow = (await local.read(1, "members")).things.find((t) => (t.fields as { name: string }).name === "Bob")!;
    const bobLink = (bobRow.fields as { path: string }).path.slice(4);
    const asBob = async (link: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/live`, {
        headers: { cookie: `link=${link}`, origin: wsOrigin },
      } as any);
      await new Promise<void>((r) => (ws.onopen = () => r()));
      return { ws, closed: new Promise<number>((r) => (ws.onclose = (e) => r(e.code))) };
    };
    const { ws: wsBob, closed: bobUnchecked } = await asBob(bobLink);
    const bobMsgs: Record<string, unknown>[] = [];
    let bobWait: ((m: Record<string, unknown>) => void) | undefined;
    wsBob.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as Record<string, unknown>;
      if (bobWait) {
        const fn = bobWait;
        bobWait = undefined;
        fn(m);
      } else bobMsgs.push(m);
    };
    elsewhere = () => s.changedAsync();
    wsBob.send(JSON.stringify({ doc: "members", kind: "a-member", key: bobRow.key, fields: { replace: 1 }, mark: 7 }));
    const bobTold = async () => bobMsgs.shift() ?? (await new Promise<Record<string, unknown>>((r) => (bobWait = r)));
    expect(await bobTold()).toEqual({ doc: "members", done: 7 });
    elsewhere = undefined;
    // A doc that can't be read is told so at its page, which stays open.
    failAsk = true;
    wsBob.send(JSON.stringify({ open: "notes" }));
    expect(await bobTold()).toEqual({ doc: "notes", no: "that couldn't be read" });
    failAsk = false;
    // A page whose message couldn't be answered, as who it is couldn't be asked, is closed to come back.
    failCheck = true;
    wsBob.send(JSON.stringify({ open: "notes" }));
    expect(await bobUnchecked).toBe(1011);
    failCheck = false;
    // Revoking Bob's link externally closes his page with 4401 inside checkPagesAsync; present error branch runs on close.
    const bobNow = (await local.read(1, "members")).things.find((t) => t.key === bobRow.key)!.fields as {
      path: string;
    };
    const { closed: bobClosed } = await asBob(bobNow.path.slice(4));
    failPresent = true;
    db.run(`delete from catboat_link where member = ?`, [bobRow.key]);
    await s.changedAsync();
    expect(await bobClosed).toBe(4401);
    await Bun.sleep(20);
    failPresent = false;
  } finally {
    await srv.stop(true);
    await s.drain();
  }

  // Async provider + guest `?link=` + throwing provider + ANYONE guard + async sign-in `sessions()` + clock tick!
  const fakeSignIn: SignIn = {
    routes(signedIn) {
      return { "/sign-in": (req) => signedIn(req, { issuer: "iss", subject: "sub" }) };
    },
  };
  let providerMode: "ok" | "anyone" | "throw" = "ok";
  const asyncStore2 = makeAsyncStore();
  const baseProvider = sessions(asyncStore2.store, fakeSignIn);
  // Sync `.who()` refuses async stores while `.whoAsync()` returns the Promise!
  expect(() => baseProvider.who("nonexistent")).toThrow("use whoAsync()");
  expect(await baseProvider.whoAsync!("nonexistent")).toBeNull();
  const wrappedProvider = {
    ...baseProvider,
    whoAsync: async (tok: string, tx?: unknown) => {
      if (providerMode === "anyone") return "anyone";
      if (providerMode === "throw") throw new Error("provider fail");
      return baseProvider.whoAsync!(tok, tx);
    },
  };
  const sAuth = catboat(asyncStore2.store, SECRET, wrappedProvider);
  // Trigger provider.attach callback path + whoOfAsync + guest + ANYONE/throw branches.
  expect(await sAuth.whoAsync("bad")).toBeNull();
  providerMode = "anyone";
  expect(await sAuth.whoAsync("anything")).toBeNull();
  providerMode = "throw";
  expect(await sAuth.whoAsync("anything")).toBeNull();
  providerMode = "ok";

  const srvAuth = Bun.serve({
    port: 0,
    routes: {
      ...sAuth.page(
        "/g",
        () => new Response('<catboat-doc doc="notes"></catboat-doc>', { headers: { "content-type": "text/html" } }),
        {
          guest: true,
        },
      ),
      ...sAuth.routes,
    },
    websocket: sAuth.websocket,
  });
  try {
    expect((await fetch(`${srvAuth.url}g?link=guest-tok`)).status).toBe(200);
    // Provider cookie-only resolution path (`resolveAsync` without `?link=`) + `whoOfAsync`.
    expect((await fetch(`${srvAuth.url}g`)).status).toBe(200);
    expect(await sAuth.whoOfAsync({ url: `${srvAuth.url}g`, cookies: new Bun.CookieMap() } as never)).toBeNull();
    // Upgrade error path when async resolve throws.
    const badStore = makeAsyncStore({
      guestWhose: () => Promise.reject(new FencedError("gone")),
    });
    const sBad = catboat(badStore.store, SECRET, wrappedProvider);
    const srvBad = Bun.serve({
      port: 0,
      routes: { ...sBad.page("/g", () => new Response(""), { guest: true }), ...sBad.routes },
      websocket: sBad.websocket,
    });
    expect(
      (await fetch(`${srvBad.url}_live/g?link=guest-tok`, { headers: { origin: srvBad.url.origin } })).status,
    ).toBe(503);
    await srvBad.stop(true);
    await sBad.drain();
  } finally {
    await srvAuth.stop(true);
  }

  // Clock tick interval on async DocStore using fake timers.
  jest.useFakeTimers();
  try {
    await sAuth.openAsync(1, "notes");
    jest.advanceTimersByTime(60_000);
    await sAuth.drain();
  } finally {
    jest.useRealTimers();
  }
});
