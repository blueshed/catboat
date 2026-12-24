// Async commit-before-publish boundary for `catboat`: `DocStore` lets local SQLite, fenced snapshots
// (`catboat/snapshot`), and future SQL backends share one durability seam while keeping local SQLite synchronous
// underneath. Named `DocStore` to stay distinct from `catboat/files`'s blob `Store`.
import { Database } from "bun:sqlite";

import { hash, pair, rev, type Thing, tops } from "./delta.ts";
import { enforceEncrypted } from "./members.ts";
import { applyPatch, checkDepth, deepEqual, PatchError, type PatchOp, validatePatch } from "./patch.ts";
import { seals } from "./seal.ts";
import type { SnapshotStore } from "./snapshot.ts";
import { type Invalidation, partQueries, type Touched, touched } from "./touched.ts";

// a write and what it tells ask more than twenty statements: kept, none is worked out again at the next
Database.MAX_QUERY_CACHE_SIZE = 200;

export type Who = string | number;
/** The who a doc says a file to for whoever asks (`catboat/files`): it reads files and nothing else, so no link is
 * its own, whatever an app's `link` says. */
export const ANYONE = "anyone";
export type { PatchOp };
export { PatchError };
export type Write = {
  doc: string;
  kind: string;
  key?: string | number | null;
  fields?: object | null;
  patch?: PatchOp[];
};

/** A refusal in words fit to be read, from what is done around a write (`around`): said as it is. */
export class No extends Error {}

/** A write that wrote no row: refused by its being nothing. Known by what it is, not by its words (todo 81), so an
 * app's own refusal in the same words is the app's. */
export class Unchanged extends Error {
  constructor() {
    super("nothing changed");
  }
}

/** A queued async write whose session or token was revoked before it reached the staging copy. */
export class RevokedError extends Error {
  constructor() {
    super("session or link revoked before write");
  }
}

/** What is done around a write, where SQL can't do it alone (a change of the store's shape): `run` is the write, and
 * `db` is the handle this write executes on (on a snapshot store, the staging copy — never close over an outer `db`). */
export type Around = (me: Who, write: Write, run: () => void, db: Database) => void;

/** What is done inside a write's transaction: called before the view is written, and if it answers a function, that
 * runs right after once rows were written (never on a refusal or a no-op). Runs inside any `around` transaction, or
 * in one of its own, so a refusal rolls both back. Always write to the `db` given (on a snapshot store, the staging
 * copy — never close over an outer `db`). */
export type Recorded = (me: Who, write: Write, db: Database) => void | (() => void);

/** Result of a committed (or no-op) doc write. `touched` holds affected table names, or `["*"]` when unknown. */
export type Written = { changed: boolean; touched: string[] };
/** Result of a write refused in the app's own words. */
export type Refusal = { no: string };

/** Auth/session persistence on a `DocStore`, keeping `catboat/sign-in` independent of direct SQLite handles (todo 312).
 * Read methods may return synchronously (SQLite) or asynchronously (Postgres, todo 304). */
export interface AuthStore {
  markAccounts(now: number, maxAgeMs?: number, idleMs?: number): Promise<void>;
  findSession(
    tokenHash: string,
    madeAfter: number,
    usedAfter: number,
    tx?: unknown,
  ): { member: number; sid: string } | null | Promise<{ member: number; sid: string } | null>;
  touchSession(tokenHash: string, now: number, staleBefore?: number): Promise<void>;
  createSession(
    tokenHash: string,
    sid: string,
    member: number,
    now: number,
    madeBefore: number,
    usedBefore: number,
    replaceTokenHash?: string,
  ): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
  findAccount(issuer: string, subject: string): number | null | Promise<number | null>;
  checkInvite(rawToken: string): boolean | Promise<boolean>;
  bindInvite(rawToken: string, issuer: string, subject: string): Promise<number | null>;
}

/** Synchronous-read specialization of `AuthStore` used by SQLite-backed stores. */
export interface SyncAuthStore extends AuthStore {
  findSession(tokenHash: string, madeAfter: number, usedAfter: number): { member: number; sid: string } | null;
  findAccount(issuer: string, subject: string): number | null;
  checkInvite(rawToken: string): boolean;
}

/** Database-neutral async boundary at runtime phase 8 (`triggers`). */
export interface DocStore {
  /** Account, invitation, and session persistence for `catboat/sign-in`. */
  readonly auth: AuthStore;
  /** Authorise a raw browser link or agent bearer token (`agent = true` never opens pages; never returns `ANYONE`). */
  who(token: string, agent: boolean): Promise<Who | null>;
  /** The docs `who` can read. */
  list(who: Who): Promise<string[]>;
  /** Read one doc as `who` may see it, returning top-level things (ordered by `sort` when present) and its `rev`. */
  read(who: Who, doc: string): Promise<{ things: Thing[]; rev: string }>;
  /** Validate, serialize, and durably commit one write before resolving or notifying watchers. Rejects non-app errors. */
  write(who: Who, msg: Write): Promise<Written | Refusal>;
  /** Subscribe to committed invalidations (`onChanged`). `onResubscribe` is accepted for reconnect-based backends
   * (e.g. Postgres `LISTEN/NOTIFY`); SQLite backends never drop a subscription and do not invoke it. */
  watch(onChanged: (touched: string[]) => void, onResubscribe?: () => void): () => void;
}

/** SQLite-backed `DocStore` adding `mutate()` and write hooks (`around`/`recorded`) on the same durable transaction. */
export interface SqliteDocStore extends DocStore {
  /** Synchronous-read auth persistence on SQLite. */
  readonly auth: SyncAuthStore;
  /** Currently committed database handle (on `SnapshotStore`, always read freshly; never cache across commits). */
  readonly db: Database;
  /** True when a fenced snapshot store has lost ownership (or been released). */
  readonly fenced?: boolean;
  /** Run synchronous non-doc mutation through the same serialized durability queue as `write()`, then notify watchers. */
  mutate<T>(work: (db: Database) => T extends PromiseLike<unknown> ? never : T): Promise<T>;
  /** Wrap each doc write inside the same durability boundary (`catboat/assemblies`). */
  around(f: Around): void;
  /** Run inside each doc write's transaction so side effects commit atomically with the write (`catboat/trail`). */
  recorded(f: Recorded): void;
}

/** Fixed-handle local SQLite `DocStore` that shares one `touched(db)` with `catboat()`. */
export interface LocalDocStore extends SqliteDocStore {
  /** Single `touched(db)` tracker shared with `catboat()` (never attach a second `touched(db)` on the same handle). */
  readonly touched: Touched;
}

type WriteSync = (me: Who, msg: Write, flush?: boolean) => { result: Written | Refusal; flushed: Invalidation };
type LocalHooks = {
  writeSync: WriteSync;
  watchDetail: (onChanged: (inv: Invalidation) => void) => void;
};
/** Internal hooks shared between `src/store.ts` and `src/catboat.ts` so `writeSync` stays off the public
 * `LocalDocStore` interface (todo 311) and `catboat` receives structured `Invalidation`s (todo 310). */
const locals = new WeakMap<LocalDocStore, LocalHooks>();
export const isLocalDocStore = (store: DocStore): store is LocalDocStore => locals.has(store as LocalDocStore);
export const localHooks = (store: LocalDocStore) => locals.get(store);

type SnapshotHooks = {
  writeAsync: (
    me: Who,
    msg: Write,
    onCommitted: (flushed: string[]) => void,
    skipWatcher?: (touched: string[]) => void,
    authorize?: () => boolean,
  ) => Promise<Written | Refusal>;
};
const snapshots = new WeakMap<SqliteDocStore, SnapshotHooks>();
export const snapshotHooks = (store: DocStore) => snapshots.get(store as SqliteDocStore);
export const isSqliteDocStore = (store: DocStore): store is SqliteDocStore =>
  locals.has(store as LocalDocStore) || snapshots.has(store as SqliteDocStore);

/** Metadata for one `union all` part of a `doc_*` view on an async backend (todo 304). */
export type DocViewPart = {
  reads: Set<string> | null;
  clock: boolean;
  sort: boolean;
};

/** Internal engine hooks registered by async SQL backends (e.g. `catboat/postgres`) so `catboat()` can run the full
 * runtime loop (SSR, delta, publish, presence, auth, MCP, files) without a SQLite `Database` handle (todo 304). */
export type AsyncHooks = {
  /** Whether what went wrong is of the moment, so it may go well the next time. */
  passing(e: unknown): boolean;
  readonly presence: boolean;
  readonly hasAccountMode: boolean;
  readonly hasValidLink: boolean;
  seal(link: string | null): string | null;
  unseal(kept: string | null): string | null;
  hasView(doc: string): Promise<boolean>;
  hasAssembliesFor(me: Who): Promise<boolean>;
  partsOf(view: string, tx?: unknown): Promise<DocViewPart[]>;
  invalidateParts(): void;
  ask(
    view: string,
    which: number[],
    docs: { who: Who; doc: string }[],
    tx?: unknown,
  ): Promise<Map<string, Map<number, string>>>;
  /** Run a read-only consistent snapshot across multiple views (`againAsync`); `isolate` wraps each view in a savepoint. */
  snapshot<T>(work: (isolate: <R>(fn: (tx: unknown) => Promise<R>) => Promise<R>) => Promise<T>): Promise<T>;
  /** Run batched read-only queries inside one transaction (e.g. `checkPagesAsync`). */
  read<T>(work: (tx: unknown) => Promise<T>): Promise<T>;
  authTouched(inv: Invalidation): Promise<boolean>;
  who(kept: string, agent: boolean, allowGuests: boolean, tx?: unknown): Promise<Who | null>;
  guestWhose(kept: string, tx?: unknown): Promise<Who | null>;
  ownToken(who: Who, tx?: unknown): Promise<string | null>;
  list(who: Who): Promise<string[]>;
  holds(who: Who, doc: string, value: string): Promise<boolean>;
  called(who: Who, doc: string, value: string): Promise<string | null>;
  present(who: Who, online: boolean): Promise<void>;
  close(): Promise<void>;
  writeAsync(
    me: Who,
    msg: Write,
    onCommitted: (flushed: string[]) => Promise<void>,
    skipWatcher?: (touched: string[]) => void,
    /** Whether the writer may, asked before the write; and asked again (`wrote`) in one that changed links. */
    authorize?: (tx: unknown, wrote?: boolean) => Promise<boolean>,
  ): Promise<Written | Refusal>;
  watch(onChanged: (touched: string[]) => void, onResubscribe: () => void): () => void;
};
const asyncStores = new WeakMap<DocStore, AsyncHooks>();
export const registerAsyncHooks = (store: DocStore, hooks: AsyncHooks) => void asyncStores.set(store, hooks);
export const asyncHooks = (store: DocStore) => asyncStores.get(store);

export type SqliteDocStoreOptions = {
  /** Secret used to seal links on every opened/deserialized `Database` handle (`catboat/seal`). */
  secret?: string;
};

/** A who or a key as SQLite is asked for it: as the number its words say, where they say one plainly ("5", not
 * "007"), and as words. A page sends a key as words, and a who may come as either; a view says each as it is, a
 * number or words, and SQLite finds neither by the other (todos 159, 165). Asked `in (?, ?)`, an index still serves. */
export const both = (v: string | number): [string | number, string] => [
  typeof v === "string" && /^(0|-?[1-9][0-9]*)$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : v,
  String(v),
];
/** The view a doc is said by, and a write goes through: `doc_` and its name's first word (`order/10248` is
 * `doc_order`). Each has its own triggers, so a write is heard by its own doc's alone. */
export const viewOf = (doc: string) => `doc_${doc.split("/")[0]}`;

/** Which of two places comes first, as SQLite orders them: none, then numbers, then words. */
const rank = (v: unknown) => (v == null ? 0 : typeof v === "number" ? 1 : 2);
export const first = (a: unknown, b: unknown) => rank(a) - rank(b) || (a! < b! ? -1 : a! > b! ? 1 : 0);

const schemaVersion = (db: Database) =>
  db.query<{ schema_version: number }, []>(`pragma main.schema_version`).get()!.schema_version;
const totalChanges = (db: Database) => db.query<{ n: number }, []>(`select total_changes() n`).get()!.n;

/** The view name for `doc` if a `doc_*` view exists in `db`, else `null`. */
export function viewIn(db: Database, doc: string) {
  const view = viewOf(doc);
  const there =
    /^doc_[a-z][a-z0-9_]*$/.test(view) &&
    db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view);
  return there ? view : null;
}

/** Look up a sealed token in `link` (never returning `ANYONE`). */
export function whoIn(db: Database, kept: string, agent = false) {
  return (
    db
      .query<{ who: Who }, [string, number, string]>(
        `select who from link where token = ? and (agent <> 0) = ? and who <> ?`,
      )
      .get(kept, agent ? 1 : 0, ANYONE)?.who ?? null
  );
}

const DEFAULT_MAX_AGE_MS = 8 * 3_600_000;
const DEFAULT_IDLE_MS = 30 * 60_000;
const UNEXPIRED_INVITE_SQL = `label is null and until is null and member <> 1
  and member in (select id from member where not agent)
  and member not in (select member from catboat_account)`;

/** Mark a store as account mode with its session limits and give pre-existing unbound person invites a 7-day expiry. */
export function markAccountsIn(db: Database, now: number, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
  db.run(
    `insert into catboat_auth (mode, at, max_age, idle) values ('accounts', ?, ?, ?)
     on conflict (mode) do update set max_age = excluded.max_age, idle = excluded.idle`,
    [now, maxAgeMs, idleMs],
  );
  db.run(
    `update catboat_link set until = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days') where ${UNEXPIRED_INVITE_SQL}`,
  );
}

/** Shared SQLite implementation of `DocStore.auth` (always reads `getDb()` freshly for snapshot safety). */
export function sqliteAuth(
  getDb: () => Database,
  run: <T>(work: (db: Database) => T) => Promise<T>,
  secret?: string,
): SyncAuthStore {
  const invitee = (db: Database, rawToken: string) => {
    const sealed = seals(db, secret).seal(rawToken)!;
    return (
      db
        .query<{ who: number }, [string]>(
          `select who from member_links where token = ? and agent = 0 and who not in (select member from catboat_account)`,
        )
        .get(sealed)?.who ?? null
    );
  };
  return {
    markAccounts(now, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
      const cur = getDb();
      const row = cur
        .query<{ max_age: number; idle: number }, []>(`select max_age, idle from catboat_auth where mode = 'accounts'`)
        .get();
      if (
        row?.max_age === maxAgeMs &&
        row.idle === idleMs &&
        !cur.query(`select 1 from catboat_link where ${UNEXPIRED_INVITE_SQL}`).get()
      )
        return Promise.resolve();
      return run((db) => void markAccountsIn(db, now, maxAgeMs, idleMs));
    },
    findSession(tokenHash, madeAfter, usedAfter) {
      return getDb()
        .query<{ member: number; sid: string }, [string, number, number]>(
          `select member, sid from catboat_session where token = ? and made > ? and used > ?`,
        )
        .get(tokenHash, madeAfter, usedAfter);
    },
    touchSession(tokenHash, now, staleBefore = now) {
      const row = getDb()
        .query<{ used: number }, [string]>(`select used from catboat_session where token = ?`)
        .get(tokenHash);
      if (!row || row.used >= staleBefore) return Promise.resolve();
      return run((db) => {
        db.run(`update catboat_session set used = ? where token = ? and used < ?`, [now, tokenHash, staleBefore]);
      });
    },
    createSession(tokenHash, sid, member, now, madeBefore, usedBefore, replaceTokenHash = "") {
      return run((db) => {
        db.run(`delete from catboat_session where made <= ? or used <= ? or token = ?`, [
          madeBefore,
          usedBefore,
          replaceTokenHash,
        ]);
        db.run(`insert into catboat_session (token, member, made, used, sid) values (?, ?, ?, ?, ?)`, [
          tokenHash,
          member,
          now,
          now,
          sid,
        ]);
      });
    },
    deleteSession(tokenHash) {
      return run((db) => {
        db.run(`delete from catboat_session where token = ?`, [tokenHash]);
      });
    },
    findAccount(issuer, subject) {
      return (
        getDb()
          .query<{ member: number }, [string, string]>(
            `select member from catboat_account where issuer = ? and subject = ?`,
          )
          .get(issuer, subject)?.member ?? null
      );
    },
    checkInvite(rawToken) {
      return invitee(getDb(), rawToken) != null;
    },
    bindInvite(rawToken, issuer, subject) {
      return run((db) => {
        const existing = db
          .query<{ member: number }, [string, string]>(
            `select member from catboat_account where issuer = ? and subject = ?`,
          )
          .get(issuer, subject)?.member;
        if (existing != null) return existing;
        const who = invitee(db, rawToken);
        if (who == null) return null;
        db.run(`insert into catboat_account (issuer, subject, member) values (?, ?, ?)`, [issuer, subject, who]);
        return who;
      });
    },
  };
}

/** The docs `me` can read from `docs`. */
export const listIn = (db: Database, me: Who) =>
  db
    .query<{ doc: string }, [Who, Who]>(`select distinct doc from docs where who in (?, ?)`)
    .all(...both(me))
    .map((d) => d.doc);

/** Programmer-error validation shared by `catboat.write()` and `DocStore.write()`. */
export function validateWrite({ doc, kind, key, fields, patch }: Write) {
  if (typeof doc !== "string" || typeof kind !== "string") throw new Error("a write names its doc and its kind");
  if (fields !== undefined && patch !== undefined) throw new Error("a write sends fields or patch, not both");
  if (patch !== undefined) {
    if (key == null) throw new Error("a patch names the thing's key");
    validatePatch(patch);
    return;
  }
  if (fields != null && (typeof fields !== "object" || Array.isArray(fields)))
    throw new Error("fields are a set of named values");
  if (fields != null) checkDepth(fields);
}

/** True only for deliberate app refusals (`No`, `PatchError`, trigger `raise`, or named `CHECK`), never store failures. */
export const isAppRefusal = (e: unknown) => {
  if (e instanceof No || e instanceof PatchError) return true;
  const { code } = e as { code?: string };
  return code === "SQLITE_CONSTRAINT_TRIGGER" || code === "SQLITE_CONSTRAINT_CHECK";
};

/** Why the store refused a write, in words fit to be read: the app's own (a trigger's `raise`, a named check), never
 * the store's, which name its tables. */
export function refusal(e: unknown) {
  const { code, message } = e as { code?: string; message: string };
  if (e instanceof No || e instanceof PatchError) return message;
  if (code === "SQLITE_CONSTRAINT_TRIGGER") return message;
  if (code === "SQLITE_CONSTRAINT_CHECK") return message.replace("CHECK constraint failed: ", "");
  console.error("a write the app has no words for:", message);
  return "that couldn't be written";
}

/** Execute one doc write against `view` and return `total_changes()` delta. */
export function applyWrite(db: Database, view: string, me: Who, { doc, kind, key, fields, patch }: Write) {
  const keys = both(key ?? "");
  const at = `who in (?, ?) and doc = ? and kind = ? and key in (?, ?)`;
  const n = totalChanges(db);
  if (patch != null) {
    const row = db
      .query<{ fields: string | null }, [Who, Who, string, string, string | number, string]>(
        `select '' || json(fields) fields from ${view} where ${at} limit 1`,
      )
      .get(...both(me), doc, kind, ...keys);
    if (!row) return 0;
    const current = (row.fields ? (JSON.parse(row.fields) ?? {}) : {}) as Record<string, unknown>;
    const next = applyPatch(current, patch);
    if (deepEqual(next, current)) return 0;
    db.query(`update ${view} set fields = ? where ${at}`).run(JSON.stringify(next), ...both(me), doc, kind, ...keys);
    return totalChanges(db) - n;
  }
  const json = JSON.stringify(fields ?? {});
  if (key == null)
    db.query(`insert into ${view} (who, doc, kind, fields) values (?, ?, ?, ?)`).run(both(me)[0], doc, kind, json);
  else if (fields == null) db.query(`delete from ${view} where ${at}`).run(...both(me), doc, kind, ...keys);
  else
    db.query(`update ${view} set fields = json_patch(fields, ?) where ${at}`).run(
      json,
      ...both(me),
      doc,
      kind,
      ...keys,
    );
  return totalChanges(db) - n;
}

/** Read one doc straight from `db`, computing the same `rev` and ordering as `catboat.ts`'s `whole()`. */
export function readDoc(db: Database, me: Who, doc: string): { things: Thing[]; rev: string } {
  const view = viewIn(db, doc);
  const found = view && partQueries(db, view);
  if (!found) return { things: [], rev: rev(0n) };
  type Row = { kind: string; key: string | number; fields: string | null; sort?: unknown };
  const rows: Row[] = [];
  let sum = 0n;
  for (const sql of found.queries) {
    const part = db
      .query<Row, [Who, string, string]>(
        `select d.kind, d.key, '' || json(d.fields) fields${found.sort ? ", d.sort" : ""} from (${sql}) d where d.who in (?1, ?2) and d.doc = ?3`,
      )
      .all(...both(me), doc);
    const seen = new Set<string>();
    for (const row of part) {
      rows.push(row);
      const n = pair(row.kind, row.key);
      if (seen.has(n)) continue;
      seen.add(n);
      sum += hash(n, row.fields, found.sort ? row.sort : undefined);
    }
  }
  if (found.sort) rows.sort((a, b) => first(a.sort, b.sort));
  const json = `[${rows.map((r) => `{"kind":${JSON.stringify(r.kind)},"key":${JSON.stringify(r.key)},"fields":${r.fields ?? "null"}}`).join(",")}]`;
  return { things: tops(json, doc), rev: rev(sum) };
}

const storeHooks = new WeakMap<SqliteDocStore, { arounds: Around[]; recorders: Recorded[] }>();

/** Run one write through a store's `around` and `recorded` hooks on `db` (optionally skipping caller hooks so
 * replay in `catboat/undo` doesn't recurse). Must run inside an active transaction when hooks expect rollback. */
export function applyWithHooks(
  store: SqliteDocStore,
  db: Database,
  me: Who,
  msg: Write,
  skipAround?: Around,
  skipRecorder?: Recorded,
): number {
  const view = viewIn(db, msg.doc);
  if (!view) return 0;
  const hooks = storeHooks.get(store);
  const arounds = hooks ? hooks.arounds.filter((f) => f !== skipAround) : [];
  const recorders = hooks ? hooks.recorders.filter((f) => f !== skipRecorder) : [];
  let delta = 0;
  const run = () => {
    if (!recorders.length) {
      delta = applyWrite(db, view, me, msg);
      return;
    }
    const done = recorders.map((f) => f(me, msg, db));
    delta = applyWrite(db, view, me, msg);
    if (delta > 0) for (const f of done) f?.();
  };
  arounds.reduce<() => void>((inner, f) => () => f(me, msg, inner, db), run)();
  return delta;
}

/** Execute one write with optional `around` and `recorded` hooks inside the same transaction. Only uses an outer
 * `db.transaction()` when `recorders` are present, so `raise(rollback, ...)` preserves the app's words otherwise.
 * Only deliberate app refusals become `{ no }`; store failures (`NOT NULL`, missing functions, etc.) throw. */
export function executeWrite(
  db: Database,
  since: Touched,
  me: Who,
  msg: Write,
  arounds: Around[] = [],
  recorders: Recorded[] = [],
): Written | Refusal {
  const view = viewIn(db, msg.doc);
  if (view) since.drain();
  let names: string[] = [];
  const apply = () => {
    const delta = applyWrite(db, view!, me, msg);
    names = delta > 0 ? since.written(delta) : [];
    return names.length > 0;
  };
  const run = () => {
    if (!view) return;
    if (!recorders.length) return void apply();
    const step = () => {
      const done = recorders.map((f) => f(me, msg, db));
      if (apply()) for (const f of done) f?.();
    };
    if (db.inTransaction) step();
    else db.transaction(step)();
  };
  try {
    arounds.reduce<() => void>((inner, f) => () => f(me, msg, inner, db), run)();
  } catch (e) {
    if (/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message)) {
      return { changed: false, touched: [] };
    }
    if (isAppRefusal(e)) return { no: refusal(e) };
    throw e;
  }
  return { changed: names.length > 0, touched: names };
}

/** Guard a `Database` handle handed to `sqliteDocStore.mutate()` (and statements/transactions created from it) so
 * async work forced past the TypeScript return-type guard cannot mutate the live database after `mutate()` returns or
 * throws (todo 309, review 064 A). */
function guardDb(real: Database) {
  let active = true;
  const open = () => {
    if (!active) throw new Error("mutate() database handle is closed after returning");
  };
  const wrapStmt = <S extends object>(stmt: S): S => {
    const proxy: S = new Proxy(stmt, {
      get(target, prop) {
        const val: unknown = Reflect.get(target, prop, target);
        if (typeof val !== "function") return val;
        return (...args: unknown[]) => {
          open();
          const out: unknown = Reflect.apply(val, target, args);
          return out === target ? proxy : out;
        };
      },
    });
    return proxy;
  };
  const guarded = new Proxy(real, {
    get(target, prop) {
      open();
      const val: unknown = Reflect.get(target, prop, target);
      if (typeof val !== "function") return val;
      return (...args: unknown[]) => {
        open();
        const out: unknown = Reflect.apply(val, target, args);
        if ((prop === "query" || prop === "prepare") && out != null && typeof out === "object") return wrapStmt(out);
        if (prop === "transaction" && typeof out === "function") {
          type TxFn = (...a: unknown[]) => unknown;
          const raw = out as TxFn & { deferred: TxFn; immediate: TxFn; exclusive: TxFn };
          const wrapTx =
            (fn: TxFn) =>
            (...txArgs: unknown[]) => {
              open();
              return Reflect.apply(fn, target, txArgs);
            };
          return Object.assign(wrapTx(raw), {
            deferred: wrapTx(raw.deferred),
            immediate: wrapTx(raw.immediate),
            exclusive: wrapTx(raw.exclusive),
          });
        }
        return out;
      };
    },
  });
  return { db: guarded, close: () => void (active = false) };
}

function runMutate<T>(db: Database, since: Touched, work: (db: Database) => T, given: Database = db) {
  since.drain();
  const beforeShape = schemaVersion(db);
  const beforeChanges = totalChanges(db);
  const value = work(given);
  // Check the inner return value before wrapping it so `snapshot.commit()` never misses a thenable.
  if (value != null && typeof (value as { then?: unknown }).then === "function") {
    throw new Error("mutate() must be synchronous");
  }
  const delta = totalChanges(db) - beforeChanges;
  const names = schemaVersion(db) !== beforeShape ? ["*"] : delta > 0 ? since.written(delta) : [];
  return { value, touched: names };
}

function watchers() {
  const all = new Set<(touched: string[]) => void>();
  return {
    watch: (onChanged: (touched: string[]) => void) => {
      all.add(onChanged);
      return () => void all.delete(onChanged);
    },
    notify(names: string[], skip?: (touched: string[]) => void) {
      if (!names.length) return;
      for (const fn of [...all]) {
        if (!all.has(fn) || fn === skip) continue;
        try {
          const out: unknown = fn(names);
          if (out != null && typeof (out as { then?: unknown }).then === "function") {
            (out as PromiseLike<unknown>).then(undefined, (e: unknown) =>
              console.error("store watcher failed:", (e as Error).message),
            );
          }
        } catch (e) {
          console.error("store watcher failed:", (e as Error).message);
        }
      }
    },
  };
}

class Skip extends Error {
  constructor(readonly result: Written | Refusal) {
    super();
  }
}

/** Local SQLite `DocStore` (owns `db`'s `catboat_touched` temp triggers and shares them with `catboat(store)`).
 * External-connection writes (`data_version`) are detected on the next `write()`/`mutate()` (or by `catboat()`'s
 * 1s poll while docs are open); no background timer is started here. */
export function sqliteDocStore(db: Database, { secret }: SqliteDocStoreOptions = {}): LocalDocStore {
  const { seal } = seals(db, secret);
  const since = touched(db);
  const w = watchers();
  const arounds: Around[] = [];
  const recorders: Recorded[] = [];
  let tail: Promise<unknown> = Promise.resolve();
  let busy = 0;
  // Run immediately when idle so `store.mutate()` followed by `catboat`'s `s.write()` in one turn keeps order;
  // re-entrant or queued calls wait behind `tail` in FIFO order.
  const serialize = <T>(fn: () => T): Promise<T> => {
    if (busy === 0) {
      busy++;
      try {
        return Promise.resolve(fn());
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      } finally {
        busy--;
      }
    }
    busy++;
    const next = tail.then(fn);
    tail = next
      .catch(() => {})
      .finally(() => {
        busy--;
      });
    return next;
  };
  const writeSync: WriteSync = (me, msg, flush = true) => {
    validateWrite(msg);
    const result = executeWrite(db, since, me, msg, arounds, recorders);
    // Preserve `prior` (direct `db.run` writes) and `data_version` invalidations rather than dropping them.
    // `catboat.write()` passes `flush = false` so a refused/no-op write leaves `prior` for `s.changed()`.
    const flushed =
      flush || ("changed" in result && result.changed)
        ? since.takeDetail()
        : { whole: false, blind: false, tables: [] };
    const names = flushed.whole || flushed.blind ? ["*"] : flushed.tables;
    if (names.length) {
      for (const fn of [...detailWatchers]) fn(flushed);
      w.notify(names);
    }
    return { result, flushed };
  };
  const mutate = <T>(work: (db: Database) => T extends PromiseLike<unknown> ? never : T): Promise<T> =>
    serialize(() => {
      const { value } = db.transaction(() => {
        const guarded = guardDb(db);
        try {
          return runMutate(db, since, work, guarded.db);
        } finally {
          guarded.close();
        }
      })();
      const flushed = since.takeDetail();
      const names = flushed.whole || flushed.blind ? ["*"] : flushed.tables;
      if (names.length) {
        for (const fn of [...detailWatchers]) fn(flushed);
        w.notify(names);
      }
      return value;
    });
  const detailWatchers = new Set<(inv: Invalidation) => void>();
  const store: LocalDocStore = {
    db,
    touched: since,
    auth: sqliteAuth(
      () => db,
      (work) => mutate(work as (db: Database) => never),
      secret,
    ),
    watch: w.watch,
    around: (f) => void arounds.push(f),
    recorded: (f) => void recorders.push(f),
    /* eslint-disable @typescript-eslint/require-await -- sync-backed async DocStore contract */
    who: async (token, agent) => whoIn(db, seal(token)!, agent),
    list: async (me) => listIn(db, me),
    read: async (me, doc) => readDoc(db, me, doc),
    /* eslint-enable @typescript-eslint/require-await */
    write: (me, msg) => serialize(() => writeSync(me, msg).result),
    mutate,
  };
  locals.set(store, {
    writeSync,
    watchDetail: (fn) => void detailWatchers.add(fn),
  });
  storeHooks.set(store, { arounds, recorders });
  return store;
}

/** `DocStore` over a fenced `SnapshotStore` (`catboat/snapshot`). Reads `snapshot.db` freshly on every call,
 * seals every handle consistently via one helper, skips uploads for refusals and no-ops, runs `around`/`recorded`
 * inside the staging transaction, and lets store errors reject unchanged. */
export function snapshotDocStore(snapshot: SnapshotStore, { secret }: SqliteDocStoreOptions = {}): SqliteDocStore {
  const w = watchers();
  const arounds: Around[] = [];
  const recorders: Recorded[] = [];
  const sealed = (db: Database) => (seals(db, secret), db);
  const stage = (db: Database) => {
    if (
      seals(db, secret).sealed &&
      db.query(`select 1 from sqlite_master where type in ('table', 'view') and name = 'link'`).get()
    )
      enforceEncrypted(db);
    return db;
  };
  async function commitWrite(
    me: Who,
    msg: Write,
    onCommitted?: (flushed: string[]) => void,
    skipWatcher?: (touched: string[]) => void,
    authorize?: () => boolean,
  ): Promise<Written | Refusal> {
    validateWrite(msg);
    let out: { result: Written; flushed: string[] };
    try {
      out = await snapshot.commit((staging) => {
        stage(staging);
        if (authorize && !authorize()) throw new RevokedError();
        const since = touched(staging);
        const result = executeWrite(staging, since, me, msg, arounds, recorders);
        // Refuse/no-op aborts `commit()` before any object-store upload and closes `staging`.
        if ("no" in result || !result.changed) throw new Skip(result);
        const flushed = since.take();
        return { result, flushed };
      });
    } catch (e) {
      if (e instanceof Skip) return e.result;
      throw e;
    }
    onCommitted?.(out.flushed);
    w.notify(out.flushed, skipWatcher);
    return out.result;
  }
  async function mutate<T>(work: (db: Database) => T extends PromiseLike<unknown> ? never : T): Promise<T> {
    const { value, touched: names } = await snapshot.commit((staging) => {
      stage(staging);
      return runMutate(staging, touched(staging), work);
    });
    w.notify(names);
    return value;
  }
  const store: SqliteDocStore = {
    get db() {
      return sealed(snapshot.db);
    },
    get fenced() {
      return snapshot.fenced;
    },
    auth: sqliteAuth(
      () => sealed(snapshot.db),
      (work) => mutate(work as (db: Database) => never),
      secret,
    ),
    watch: w.watch,
    around: (f) => void arounds.push(f),
    recorded: (f) => void recorders.push(f),
    /* eslint-disable @typescript-eslint/require-await -- sync-backed async DocStore contract */
    async who(token, agent) {
      const db = sealed(snapshot.db);
      return whoIn(db, seals(db).seal(token)!, agent);
    },
    async list(me) {
      return listIn(sealed(snapshot.db), me);
    },
    async read(me, doc) {
      return readDoc(sealed(snapshot.db), me, doc);
    },
    /* eslint-enable @typescript-eslint/require-await */
    write: (me, msg) => commitWrite(me, msg),
    mutate,
  };
  snapshots.set(store, { writeAsync: commitWrite });
  storeHooks.set(store, { arounds, recorders });
  return store;
}
