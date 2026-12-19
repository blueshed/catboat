import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { type Catboat, catboat } from "catboat";
import { app } from "catboat/app";
import { members } from "catboat/members";
import { seals } from "catboat/seal";
import {
  AbortedError,
  ConflictError,
  FencedError,
  type ObjectMeta,
  type ObjectStore,
  openSnapshotStore,
} from "catboat/snapshot";
import { type DocStore, snapshotDocStore, type SqliteDocStore, sqliteDocStore } from "catboat/store";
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
      expect(await store.read(1, "missing")).toEqual({ things: [], rev: "0" });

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
