# Store contract and progression

Archived: each of its three stores is built (todos 297, 303 and 304). How they work is [the guide's](../guide.md), and the
contract itself is `src/store.ts`. The portable subset under Two authoring modes isn't built: an app's SQL is written for its own store.

One async boundary at runtime phase 8 (`triggers`) keeps the phases above it (`delta`, `publish`, `dom-change`, `component-again`), the building loop's UI/MCP layer, and web components unchanged across three Bun built-in backends.

> **Spec note:** `docs/spec.md` defines `database` as an app's SQLite file or its Postgres database (`catboat/postgres`), and names the async boundary `DocStore` (`catboat/store`) to stay distinct from `database` and `catboat/files`'s blob `Store`.

## The async pipeline

```text
(who, doc)
  -> store.read()     JSON things: (kind, key, fields) + rev (ordered by `sort` when provided)
  -> HTMLRewriter     <kind key="..." data-*="..."> inside <catboat-doc> (no server DOM)
  -> Thing component  data-* attrs, named parts, ::part() CSS
  -> write event      { doc, kind, key, fields | null, mark } over WebSocket / MCP door
  -> store.write()    [ async durable commit boundary: runtime phase 8 (triggers) ]
  -> delta            (prevHashes, nextThings) -> added / changed fields / removed + rev (phase 9)
  -> store.watch()    in-process (SQLite/GCS) | Bun.SQL LISTEN/NOTIFY (Postgres)
  -> publish          send committed changes to subscribed sockets (phase 10)
  -> DOM patch        update data-* and children by key in place; keep focus & drafts
```

## `DocStore` interface (`catboat/store`)

Implemented by `sqliteDocStore(db, { secret })` (returning `LocalDocStore`), `snapshotDocStore(snapshot, { secret })` (over `catboat/snapshot`, wired via `snapshotApp()` in `catboat/app`), and `openPostgresDocStore(sql, { secret, schema })` (`catboat/postgres`, `todo 304`), all accepted directly by `catboat()`. `catboat()`'s synchronous `s.write()` stays intact underneath for local SQLite; `DocStore` gives all three rungs one commit-before-publish seam:

```ts
export type Who = string | number;
export type Write = {
  doc: string;
  kind: string;
  key?: string | number | null;
  fields?: object | null;
  patch?: PatchOp[];
};
export type Written = { changed: boolean; touched: string[] }; // table names, [] on no-op, ["*"] when unknown/DDL
export type Refusal = { no: string };

export interface DocStore {
  /** Account, invitation, and session persistence for `catboat/sign-in`. */
  readonly auth: AuthStore;

  /** Authorise a raw browser link or agent bearer token (`agent = true` never opens pages; never returns `ANYONE`). */
  who(token: string, agent: boolean): Promise<Who | null>;

  /** List the docs `who` can read. */
  list(who: Who): Promise<string[]>;

  /** Read one doc as `who` may see it, returning top-level things (ordered by `sort` when present) and its `rev`. */
  read(who: Who, doc: string): Promise<{ things: Thing[]; rev: string }>;

  /** Validate, serialize, and durably commit one write before resolving or notifying watchers. Rejects non-app errors. */
  write(who: Who, msg: Write): Promise<Written | Refusal>;

  /** Deliver committed table invalidations to this Bun process (`onResubscribe` is for reconnect-based backends). */
  watch(onChanged: (touched: string[]) => void, onResubscribe?: () => void): () => void;
}
```

SQLite-backed stores (`SqliteDocStore`) also expose `readonly db`, synchronous `mutate(work)` (rejecting `PromiseLike` returns at compile time and runtime), and `around(f)` / `recorded(f)` (passing the active transaction `db` so snapshot hooks write to the staging copy rather than a stale outer handle). `preview()` is deferred until wired onto a backend that owns the frame copy.

Every persistent mutation routes through `write()` (or the same serialized commit hook): doc writes, assembly approval, `catboat_assembly_seen` (`src/assemblies.ts:465`), `catboat_present` (`src/members.tables.sql:47`; written on socket open/close at `src/catboat.ts:979`, `:1038`), sign-in sessions, link rotation, file metadata and sweeps, and trail rows. Only the ephemeral preview copy held in memory for an open frame is non-persistent.

On local SQLite the underlying work stays synchronous; the interface is async so remote snapshot uploads and Postgres queries share the same commit-before-publish contract.

### Async correctness invariants

Already enforced in `src/snapshot.ts` (wired via `snapshotApp()` in `src/app.ts`, `todos 297 & 303`):

- **Store-wide write serialization:** one mutex serializes every persistent write. Triggers write across tables and one write touches many docs, so per-doc locking is insufficient. On Postgres it is an advisory lock on the schema, which sessions, passes and presence don't take (`mutate(…, { lock: false })`): each says one row of its own.
- **No phantom rollback on ambiguous commits:** network timeouts or `5xx` responses on a conditional `PUT` never report rollback unless an abort barrier succeeds against the original generation.
- **Fencing primitive:** when a snapshot lease is lost or its deadline expires, `handle.db` throws `FencedError` and `onFence` fires. When `revision` (Cloud Run's `K_REVISION`) differs on startup, the new revision cooperatively requests handoff on `store.lease` so the warm predecessor drains any in-flight commit and releases the lease without deadlock, while same-revision instances stay fenced.
- **Keyless GCS storage:** `gcsObjectStore()` and `gcsFileStore()` share one auth chain (`STORAGE_EMULATOR_HOST` -> `GOOGLE_APPLICATION_CREDENTIALS` / gcloud ADC -> Cloud Run metadata server), so `store/` snapshots and `files/` blobs use one bucket and `roles/storage.objectUser` with no static keys.
- **Staging-copy isolation:** each snapshot mutation deserializes a staging copy while `handle.db` serves the last durable snapshot, swapping atomically on durable commit.

Also enforced across all three backends (`todos 303, 297 & 304`):

- **Never publish before durability:** `delta`, WebSocket publish, and publishing a new `a-plan` on approval (`app-again`) all wait until the write commits durably.
- **Side-effect tables commit with their write:** sign-in sessions, link rotation, file metadata and sweep, trail rows, `catboat_present`, and `catboat_assembly_seen` commit inside the same durable boundary as the mutation they belong to.
- **`forward()` steps complete before readiness.**
- **Reads, dry-run trials, and frame copies read the committed `db`**, never an uncommitted staging copy.
- **No stale cached `Database` handle across commits:** read `handle.db` per operation rather than closing over one opened at startup.
- **Readiness and socket close on fence:** serve `503` when fenced or not yet ready, close all open WebSockets in `onFence`, and call `release()` on `SIGTERM`.
- **Resync after reconnect:** `onResubscribe` re-checks open docs by `rev` after a dropped `LISTEN/NOTIFY` connection or reconnect.

## Three rungs (Bun built-ins only)

| Rung                                    | Built-in driver                                    | Durable commit                                                        | Multi-Bun sync                                                                                                      | Notes                                                              |
| --------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **1. Snapshot** (no volume / Cloud Run) | `bun:sqlite` (`serialize`/`deserialize`) + `fetch` | Mutex + conditional `PUT store.sqlite` (`ifGenerationMatch` + `opId`) | `store.lease` object; close all sockets on lease loss (`503` / reconnect)                                           | Files stored separately by SHA-256 (`catboat/files`).              |
| **2. Local SQLite file**                | `bun:sqlite`                                       | SQLite transaction                                                    | Local file (+ `data_version` poll to detect writes by other connections: `src/touched.ts:78`, `src/catboat.ts:647`) | Default zero-latency path for local dev and single-volume deploys. |
| **3. Postgres** (horizontal scale)      | `Bun.SQL` (`listen()`)                             | Postgres transaction + `NOTIFY` after commit                          | Session-mode `LISTEN/NOTIFY` across all Bun processes                                                               | Requires session-mode connections (no transaction-mode pooler).    |

## Blank and Postgres

Blank's architecture ports to Postgres; existing SQLite-dialect SQL (`json_group_array`, `json_each`, `raise(abort, ...)`, `sqlite_master`) and binary `db.serialize()` snapshots do not auto-translate.

| Blank piece                                                        | SQLite / `:memory:` + GCS             | Postgres (`Bun.SQL`)                                                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `code`, `assemblies`, `version`, `seen`                            | SQLite tables                         | Postgres tables (`src/assemblies.pg.{tables,rules,}.sql`, wired via `postgresAssemblies()`)                                                |
| **Dry-run trial** (building phase 3)                               | `db.serialize()` + child process      | JS validation (`faults()`) + isolated `trial_bg_*` schema (`search_path`, timeouts, `trialSql` required for draft SQL, orphan sweep)       |
| **Frame copy** (building phase 4, shared browser + MCP `trial` ID) | In-memory copy + `relay` + `trial` ID | Same `mcp.ts` + `an-assembly.ts` pointing at the frame's `trial_pv_*` `PostgresDocStore` handle, found by any replica in `catboat_preview` |
| **Approve** (atomic install)                                       | SQLite transaction                    | Advisory-locked transactional Postgres DDL (`BEGIN` -> DDL + views + triggers + unique `version` -> `COMMIT` + `NOTIFY "*"`)               |
| **App again** (open pages)                                         | Single-process publish of `a-plan`    | `NOTIFY "*"` wakes every Bun -> each invalidates view cache and publishes `a-plan` to its sockets                                          |
| **Assembly SQL**                                                   | SQLite views + `INSTEAD OF` triggers  | Postgres-native views + PL/pgSQL `INSTEAD OF` triggers (guided by `.claude/skills/catboat/reference/postgres.md`)                          |
| **Files, trail & undo**                                            | `catboat/files`, `trail`, `undo`      | `postgresFiles` (multi-replica `catboat_pass`), `postgresTrail`, `postgresUndo` (savepoint probes, MCP `file_path`/image blocks)           |

## Two authoring modes

- **SQLite-native (`doc_` views + triggers):** zero-translation assembly authoring on rungs 1 and 2.
- **Portable declarative subset (no JS callbacks):** compiles across rungs 1, 2, and 3 when an app needs horizontal Postgres scale.

## Related notes

- Semantic element guidance stays in `.claude/skills/catboat/reference/elements.md`.
- Four ways of moving things that were weighed before JSON Patch writes were built are in `docs/archive/deferred-closed.md`, Q.
