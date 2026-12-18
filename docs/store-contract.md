# Store contract and progression

One async boundary at runtime phase 8 (`query-again`) keeps the phases above it (`delta`, `publish`, `dom-change`, `component-again`), the building loop's UI/MCP layer, and web components unchanged across three Bun built-in backends.

> **Spec note:** `docs/spec.md` currently defines `store` as "an app's SQLite file", not a database. Extending that contract to Postgres (todo `304`) is a breaking change under `docs/spec.md`'s rule: `docs/spec.md` must be updated first (or the multi-backend interface given a distinct name checked against Words) and name the databases it supports.

## The async pipeline

```text
(who, doc)
  -> store.read()     JSON things: (kind, key, place?, fields) + rev
  -> HTMLRewriter     <kind key="..." data-*="..."> inside <catboat-doc> (no server DOM)
  -> Thing component  data-* attrs, named parts, ::part() CSS
  -> write event      { doc, kind, key, fields | null, mark } over WebSocket / MCP door
  -> store.write()    [ async durable commit boundary: runtime phase 8 (query-again) ]
  -> delta            (prevHashes, nextThings) -> added / changed / removed + rev (phase 9)
  -> store.watch()    in-process (SQLite/GCS) | Bun.SQL LISTEN/NOTIFY (Postgres)
  -> publish          send committed changes to subscribed sockets (phase 10)
  -> DOM patch        update data-* and children by key in place; keep focus & drafts
```

## Proposed async `Store` interface

Today `write()` in `src/catboat.ts:772-823` executes synchronously, returns `Told[]`, and throws `Unchanged` or a refusal. The interface below is the proposed contract (todo `303`) so remote snapshot uploads and Postgres queries share one commit-before-publish seam:

```ts
export type Who = string | number;
export type Write = { doc: string; kind: string; key?: string | number; fields: Record<string, unknown> | null };
export type Thing = {
  kind: string;
  key: string | number;
  place?: number | string;
  fields: Record<string, unknown> | null;
};
export type Written = { changed: boolean; touched: string[]; rev?: string };
export type Refusal = { no: string };

export interface Store {
  /** Authorise a browser cookie/link or agent bearer token (`agent = true` never opens pages). */
  who(token: string, agent: boolean): Promise<Who | null>;

  /** Read one doc as `who` may see it, ordered by `place` (`sort`) when provided. */
  read(who: Who, doc: string): Promise<{ things: Thing[]; rev: string }>;

  /** Execute and durably commit one write before resolving. Never publish before durability. */
  write(who: Who, msg: Write): Promise<Written | Refusal>;

  /** Deliver committed doc/table invalidations to this Bun process. */
  watch(onChanged: (touched: string[]) => void, onResubscribe: () => void): () => void;

  /** Optional: create an isolated frame copy for Blank's shared browser + MCP preview. */
  preview?(
    owner: Who,
    applyDraft: () => Promise<void>,
  ): Promise<{
    id: string;
    store: Store;
    close(): Promise<void>;
  }>;
}
```

Every persistent mutation routes through `write()` (or the same serialized commit hook): doc writes, assembly approval, `catboat_assembly_seen` (`src/assemblies.ts:465`), `catboat_present` (`src/members.tables.sql:47`; written on socket open/close at `src/catboat.ts:979`, `:1038`), sign-in sessions, link rotation, file metadata and sweeps, and trail rows. Only the ephemeral preview copy held in memory for an open frame is non-persistent.

On local SQLite the underlying work stays synchronous; the interface is async so remote snapshot uploads and Postgres queries share the same commit-before-publish contract.

### Async correctness invariants

Already enforced in standalone `src/snapshot.ts` (not yet wired into `app()`, todo `297`):

- **Store-wide write serialization:** one mutex serializes every persistent write. Triggers write across tables and one write touches many docs, so per-doc locking is insufficient.
- **No phantom rollback on ambiguous commits:** network timeouts or `5xx` responses on a conditional `PUT` never report rollback unless an abort barrier succeeds against the original generation.
- **Fencing primitive:** when a snapshot lease is lost or its deadline expires, `handle.db` throws `FencedError` and `onFence` fires.
- **Staging-copy isolation:** each snapshot mutation deserializes a staging copy while `handle.db` serves the last durable snapshot, swapping atomically on durable commit.

Required when wiring `todo 303` and `todo 297` (not yet built):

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

| Blank piece                                                        | SQLite / `:memory:` + GCS             | Postgres (`Bun.SQL`)                                                                                |
| ------------------------------------------------------------------ | ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `code`, `assemblies`, `version`, `seen`                            | SQLite tables                         | Postgres tables                                                                                     |
| **Dry-run trial** (building phase 3)                               | `db.serialize()` + child process      | Isolated `trial_<id>` schema (`search_path`), template DB, or `PGlite`                              |
| **Frame copy** (building phase 4, shared browser + MCP `trial` ID) | In-memory copy + `relay` + `trial` ID | Same `mcp.ts` + `an-assembly.ts` pointing at the frame's `Store` handle                             |
| **Approve** (atomic install)                                       | SQLite transaction                    | Transactional Postgres DDL (`BEGIN` -> DDL + views + triggers + version -> `COMMIT` + `NOTIFY`)     |
| **App again** (open pages)                                         | Single-process publish of `a-plan`    | `NOTIFY` wakes every Bun -> each publishes `a-plan` to its sockets                                  |
| **Assembly SQL**                                                   | SQLite views + `INSTEAD OF` triggers  | Postgres-native views + `INSTEAD OF` triggers + RLS, or compiled from a portable declarative subset |

## Two authoring modes

- **SQLite-native (`doc_` views + triggers):** zero-translation assembly authoring on rungs 1 and 2.
- **Portable declarative subset (no JS callbacks):** compiles across rungs 1, 2, and 3 when an app needs horizontal Postgres scale.

## Related notes

- Semantic element guidance stays in `.claude/skills/catboat/reference/elements.md`.
- Transform patterns deferred for `todo 294` (JSON Patch writes and backend-independent element adapters) are recorded in `docs/deferred.md` Addendum Q.
