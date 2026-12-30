# Delta as a CatBoat implementation

Design plan for bringing `@blueshed/delta` (1.4.0, in `blueshed/dzql`) and CatBoat
(`blueshed/catboat`) onto one SQLite contract, so that `delta` compiles its SQL-expressible schema
and documents into a self-contained CatBoat store alongside its JSON and Postgres
(`@blueshed/delta/postgres`) backends, and (as a separate track) supports fenced cloud object
persistence and Google Cloud Run deployment.

_Revised 18 December 2026 against `@blueshed/delta` 1.4.0, addressing both the original [Review addendum](#review-addendum--18-december-2026) and its [Follow-up review](#follow-up-review-of-the-revised-plan--18-december-2026) below._

## Where both stand today

| Part               | `blueshed/catboat`                                                                                                                                                          | `@blueshed/delta` 1.4.0 (`blueshed/dzql`)                                                                                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source of truth    | SQL itself: tables, `doc_<name>` views and `INSTEAD OF` triggers ([spec.md](../spec.md))                                                                                    | TypeScript `defineSchema`, `defineDoc`, `owns`, `defineCustomDoc` (including JS `accept` and `shape` callbacks)                                                                                                  |
| SQLite store       | Self-contained: constraints, `doc_<name> (who, doc, kind, key, fields)` views, triggers, `link (token, who, agent)`                                                         | Plain tables in `ddl.ts` (temporal by default with `PRIMARY KEY (id, valid_from)`, no FKs or `CHECK`s); ~100 KB of TS (`write.ts`, `validate.ts`, `walk.ts`, `read.ts`) enforces rules and shapes docs           |
| JSON file          | Not built; stores are local SQLite files on disk or a volume ([create.md](../create.md))                                                                                    | `@blueshed/delta/json` runs SQLite in `:memory:`, loads a JSON file on start, and queues atomic file saves after commit (`file.ts`)                                                                              |
| Postgres           | Not a target                                                                                                                                                                | `@blueshed/delta/postgres` (with `Bun.SQL`, plus `@blueshed/delta/pglite`) compiles `defineSchema`, `defineDoc`, and `owns` via `packages/delta/src/compile/` (while still invoking JS shaping in `listener.ts`) |
| Live evolution     | `blank` grows at runtime through assemblies tried on `db.serialize()` copies and approved in one transaction                                                                | Schema changes are code edits, migrations (`delta migrations make`), and redeploys                                                                                                                               |
| Realtime & clients | Re-query touched `doc_` views, diff `(kind, key, fields)` hashes; `<catboat-doc>` Web Components and MCP door; incoming writes moving toward RFC 6902 JSON Patch (todo 294) | Structural RFC 6902 JSON Pointer ops (`/items/1/done`), undo ledger, temporal history; `railroad` and `dzql/rendering`                                                                                           |

As of `@blueshed/delta` 1.4.0, all three backends (JSON, SQLite, and Postgres) live inside one
package, with the Postgres SQL compiler in `packages/delta/src/compile/`. Meanwhile `delta/sqlite`
still interprets those same declarations in TypeScript over thin SQLite tables. Compiling the
SQL-expressible subset of `delta` onto CatBoat's SQLite contract fixes that asymmetry inside the
same package and connects the two codebases.

## Target architecture

The work splits into **two independent tracks** so the SQLite compiler ships without blocking on
cloud persistence and single-writer fencing:

- **Track A (Phases 1–3): Delta compiling to a CatBoat SQLite store.** Delivers one SQLite contract
  for Delta's SQL-expressible declarations, runnable by both Delta and CatBoat clients locally and
  portable up to Postgres via `@blueshed/delta/postgres`.
- **Track B (Phases 4–5): Fenced remote persistence and Google Cloud Run deployment.** Solves
  exclusive writer ownership, durable commit-before-publish, and lossless snapshots for serverless
  containers.

```
Track A: @blueshed/delta — defineSchema + defineDoc + owns (SQL-compilable subset)
           │
           ├──▶ SQLite compiler ──▶ CatBoat SQLite store
           │                        (tables + constraints + link + doc_<name> views + triggers)
           │                          ├── on disk / volume (.sqlite)
           │                          └── in :memory: (@blueshed/delta/json, or Track B GCS)
           │
           └──▶ Postgres compiler ─▶ @blueshed/delta/postgres (Bun.SQL / PGlite, multi-instance)
```

### Four explicit boundaries

1. **SQL-compilable subset vs. JavaScript callbacks (Finding 3).** `DocDef.accept` and
   `DocDef.shape` are arbitrary JavaScript functions used in existing Delta cases (and `shape` still
   runs in JS on Postgres). The SQLite compiler defines an explicit SQL-compilable subset and
   **fails compilation** on unsupported JS callbacks rather than silently omitting them. Rules that
   must enforce inside the SQLite store are declared in SQL-expressible form; callback-backed
   documents are explicitly marked as requiring the Delta server runtime and are never advertised as
   self-contained stores safe for direct `catboat(db)` or `catboat/door` writes. The Delta
   interpreter is not retired until this boundary is proven.
2. **Escape hatch vs. Postgres portability.** Everything in the SQL-compilable subset of
   `defineSchema`, `defineDoc`, and `owns` compiles to JSON, CatBoat SQLite, and Postgres.
   Hand-written SQLite `doc_<name>` views, `INSTEAD OF` triggers, and runtime `blank` assemblies are
   SQLite-native and do not auto-compile to Postgres.
3. **Incoming writes vs. outgoing publication (todos 287, 294).** CatBoat's todo 294 already directs
   incoming writes toward RFC 6902 JSON Patch (`add`, `replace`, `remove`, `test`), with todo 287
   requiring explicit tests on approvals. Incoming patch semantics and outgoing publication format
   (whole things vs. JSON Pointer ops) are separate decisions; sharing one SQLite store does not
   require collapsing both into one wire up front.
4. **Optional `delta` features and connection pragmas.** `temporal: true` (`valid_from` /
   `valid_to`, `current_<table>`, `open_at`) and `ledger: true` (undo/redo) compile into additional
   tables and SQL checks only when enabled, like `catboat/trail` ([trail.sql](../../src/trail.sql)).
   Because SQLite's `PRAGMA foreign_keys = ON` is a per-connection setting (not stored in the file),
   every `delta` and CatBoat connection enables it at open; external tools only enforce physical FKs
   when they enable it too, while `CHECK` constraints and triggers fire on every connection.

---

## Track A — Delta compiling to a CatBoat SQLite store

Keep the SQLite compiler inside `packages/delta` in `blueshed/dzql`, beside the existing Postgres
compiler in `packages/delta/src/compile/` (for example `compile/postgres/` and `compile/sqlite/`,
sharing the schema/doc analysis helpers).

### Phase 1 — Enforceable SQLite tables and upgrades in `delta`

Make `packages/delta/src/server/sqlite/ddl.ts` produce a self-contained SQLite schema that preserves
all existing Delta semantics, including temporal identity and atomic multi-op writes:

- **Non-temporal vs. temporal references (Finding 4):**
  - Enable `PRAGMA foreign_keys = ON` on every opened connection (`waitForLocks` / `createTables`).
  - For `temporal: false` tables (`PRIMARY KEY (id)`): emit
    `REFERENCES <parent>(id) DEFERRABLE INITIALLY DEFERRED` with the schema's cascade rules alongside
    existing indexes, so SQLite enforces referential integrity at `COMMIT` for both single-statement
    writes and multi-op batches removing parents and references in either order.
  - For `temporal: true` tables (Delta's default, `PRIMARY KEY (id, valid_from)`): do **not** emit
    `REFERENCES parent(id)` against a non-unique `id` column (which fails with `foreign key
mismatch`). Instead, represent logical identity and current-row references (`valid_to IS NULL`,
    with closed versions naming nothing) either through an explicit per-entity identity table
    (`<entity>_id (id INT PRIMARY KEY)`) plus current-row validation, or through SQL reference and
    cascade enforcement at the write boundary — preserving multiple historical versions per `id` and
    `open_at` reads.
- **Per-row constraints:** Emit `CHECK` constraints for booleans (`IN (0, 1)`), enums, non-empty
  strings, numeric/date formats, and declared bounds, plus existing `NOT NULL` and unique indexes.
- **Whole-write invariants reachable by every writer (Finding 5, Follow-up 1):**
  - Do **not** compile `noOverlap` or multi-op temporal reference checks into immediate per-row
    `BEFORE INSERT` / `BEFORE UPDATE` triggers, which reject valid atomic swaps (`[9,10)` ↔
    `[10,11)`) and out-of-order parent/child removals inside one write.
  - Compile final-state checks (`noOverlap` and temporal current-row references) into a single
    store-owned commit-check contract: a reserved table/trigger `catboat_check` invoked via
    `INSERT INTO catboat_check VALUES (1)` (whose `BEFORE INSERT` trigger validates every final-state
    invariant and raises `RAISE(ABORT, ...)` on violation, otherwise ignoring/deleting the sentinel
    row) inside the write transaction right before `COMMIT`.
  - **Every writer runs that same check before `COMMIT` and before publishing:**
    - A Delta multi-op batch executes all ops in one transaction, then runs `catboat_check` before
      `COMMIT` (including undo/redo).
    - A CatBoat page write or MCP door write (`src/catboat.ts` / `src/door.ts`) is a batch of one:
      `catboat(db)` auto-detects `catboat_check` at startup (just as it already detects `present` at
      [catboat.ts](../../src/catboat.ts#L118)) and executes it inside the write transaction before
      `COMMIT` and before publishing deltas.
  - Document explicitly that arbitrary external SQL outside those entry points enforces per-row
    `CHECK`, `NOT NULL`, unique indexes, and (with `PRAGMA foreign_keys = ON`) deferred non-temporal
    FKs, and must run `catboat_check` before `COMMIT` to enforce whole-write invariants.
- **Existing-store constraint upgrades (Finding 8):**
  - Because `CREATE TABLE IF NOT EXISTS` and `migrateSchema` skip unchanged columns, add a versioned
    store-upgrade step for existing SQLite stores whose TypeScript schema did not change.
  - Pre-validate existing current and historical rows against the new constraints and fail with a
    clear report (table, row id, column/rule) without modifying the file if invalid data exists.
  - Apply table rebuilds atomically inside a transaction (SQLite's standard 12-step rebuild
    procedure) with full rollback on error, preserving rows, indexes, temporal history, sequences,
    and migration records.

**Done when:**

1. Direct SQL writes against a `delta`-created store are refused by SQLite on per-row constraint
   violations (booleans, enums, bounds, duplicates, and non-temporal FKs with `foreign_keys = ON`).
2. Whole-write atomic checks pass range swaps, out-of-order parent/ref removals, and temporal
   parent/child versioning while refusing overlapping or dangling final states.
3. Fresh and upgraded stores from an unchanged schema have identical constraints, contents, and
   enforcement, and all `packages/delta/src/cases/` tests pass.

### Phase 2 — Compile `delta` docs to a complete CatBoat SQLite contract

Build a deterministic SQLite compiler inside `packages/delta/src/compile/` (beside the 1.4.0
Postgres compiler) for one small supported schema first, expanding across the SQL-compilable subset:

- **Complete minimum output contract (Finding 6):**
  - **Identity and `link` view:** Emit or bind CatBoat's required `link (token, who, agent)` view
    (wired to `@blueshed/delta/auth-link` or a declared member/link table, distinguishing `agent = 0`
    people from `agent = 1` agents) so `catboat(db)` and `door(s)` boot directly with no missing
    contract.
  - **Doc-name mapping:** Define a deterministic mapping from Delta's colon-separated prefixes
    (including hyphens such as `case-ruled:`) to CatBoat's slash-addressed doc names and valid SQLite
    `doc_<name>` view identifiers ([catboat.ts](../../src/catboat.ts#L84)).
  - **Thing and nesting contract:** For each `defineDoc`, emit `doc_<name> (who, doc, kind, key,
fields [, sort])` matching [the query](../spec.md#2-the-query) and [Its JSON](../spec.md#3-its-json):
    nested child collections are embedded as explicit `{ kind, key, fields }` values inside their
    holder's `fields`, **and** each nested thing is also emitted as its own row in the view so writes
    address it by `(kind, key)` ([delta.ts](../../src/delta.ts#L38)). Include deterministic ordering via
    `sort`.
  - **Ownership and permissions:** Compile `owns` paths and `shared` rules into SQL `WHERE` /
    `EXISTS` predicates on `who` in both the view and its write triggers.
- **Write triggers and shared final-state check (Follow-up 1):**
  - Emit `INSTEAD OF INSERT`, `INSTEAD OF UPDATE`, and `INSTEAD OF DELETE` triggers on each
    `doc_<name>` view that enforce ownership, defaults, server timestamps, `_delta_sequences` serial
    minting, field merges, cascades, optional `temporal` versioning or `ledger` recording, and
    plain-word `RAISE(ABORT, ...)` refusals.
  - Emit the `catboat_check` commit-check trigger so Delta batches, CatBoat page writes, and MCP
    door writes all execute the exact same final-state `noOverlap` and temporal-ref checks inside
    their transaction before `COMMIT` or publication.
- **JS callback boundary (Finding 3):**
  - Reject `defineDoc` definitions containing JS `accept` or `shape` callbacks during SQLite
    compilation unless a SQL-expressible form is declared, or unless the caller explicitly compiles
    in Delta-runtime-only mode (which marks the doc as requiring Delta's server wrapper).
- **Writable custom docs:** Allow SQLite custom docs to be supplied as a SQL `doc_<name>` view plus
  optional `INSTEAD OF` triggers alongside read-only `defineCustomDoc`.
- **Staged interpreter retirement:** Route SQL-compilable docs through the compiled views and
  triggers first; keep the existing TS interpreter for callback-backed docs until `acceptCases` and
  shaping cases are explicitly settled.

**Done when:**

1. The SQL-compilable subset passes `packages/delta/src/cases/` (`path`, `writes`, `owns`,
   `permissions`, `law`, `migrations`, `upgrades`, `cursor`, `isolation`).
2. Starting `catboat(db)` ([catboat.ts](../../src/catboat.ts)) and `door(s)` (door.ts)
   on the emitted SQLite file works with the documented boot sequence: signing in as two people and
   an agent, discovering permitted docs, rendering and editing/removing nested items by `(kind,
key)`, and refusing unauthorised or invalid writes in plain words.

### Phase 3 — Converge the runtime and client edge

Prove one app defined once in `delta` running through both client families and Postgres:

- **CatBoat runtime directly on compiled `delta` stores:** Boot `catboat(db)` on a `delta`-compiled
  store to get `<catboat-doc>` SSR + WebSocket deltas, `catboat/door` (MCP), `catboat/files`, and
  `catboat/touched` invalidation.
- **Batch-preserving `delta` wire adapter:** Translate an incoming RFC 6902 op batch (`add` /
  `replace` / `remove` on JSON Pointer paths) inside a single SQLite transaction against the compiled
  `doc_<name>` views + end-of-batch checks — preserving atomic multi-op batches, explicit `null` vs.
  omitted-field semantics, generated serial IDs, and `delta_ledger` undo/redo entries so existing
  `railroad` and `dzql/rendering` apps stay compatible.
- **Align with CatBoat todo 294 / 287:** Coordinate the adapter with CatBoat's planned move to RFC
  6902 JSON Patch incoming writes (`test` ops for concurrency/approval checks) while keeping
  whole-thing publication and op-stream publication cleanly decoupled.

**Done when:** One shared example app (`lists` or `cafe`) defined once in `delta` runs:

- with a `<catboat-doc>` Web Component page and MCP door,
- with a `railroad` / `dzql/rendering` page, and
- with `@blueshed/delta/postgres` on Postgres,

passing the same behaviour stories on all three (with any JS-callback boundary explicitly tested on
Delta, CatBoat, and the door).

---

## Track B — Fenced remote persistence and Google Cloud Run

Track B is independent of Track A and begins only once its ownership and commit contracts below are
settled and tested.

### Phase 4 — Lossless snapshots and durable commit boundary

Solve two separate problems clearly instead of conflating them: (a) how a store is serialized
losslessly, and (b) how an in-memory SQLite store commits durably to remote object storage without
losing writes or diverging across instances.

#### 1. Snapshot formats (Finding 7)

- **General lossless snapshot (`store.sqlite`, default for Cloud Run / `blank`):**
  - Persist `db.serialize()` and restore via `Database.deserialize()`.
  - Losslessly preserves every table, view, trigger, once-only step object, handwritten view,
    implicit `rowid`, BLOB, index, sequence, and assembly revert history with zero translation.
- **Structured JSON snapshot (`store.json`):**
  - Scoped explicitly to **declared-schema stores** (matching `delta/json`'s `{ tables, sequences,
ledger }` where DDL/views/triggers come from app code), **or**, if used for standalone CatBoat
    stores, defined to serialize full `sqlite_master` (`table`, `index`, `view`, `trigger`), explicit
    `_rowid_` for tables without an integer primary key, typed/BLOB values, sequences, and migration
    records. Never claim losslessness for a subset that omits views, triggers, or rowids.
  - Keep `exportJson(db)` / `importJson(db)` as an explicit interchange/inspection tool alongside the
    lossless binary snapshot.

#### 2. Lease-based exclusive ownership on GCS (Finding 1, Follow-up 2)

Cloud Run's `--max-instances=1` is **not** a hard mutex, and `ifGenerationMatch` on saves alone only
detects conflicts when a stale instance tries to write — an idle instance serving read-only
WebSockets would never receive a `412` and would keep serving stale data (including revoked links).

Establish exclusive ownership explicitly with a GCS lease object (`store.lease`) alongside
generation-conditional saves on `store.sqlite`:

- **Lease contract (`store.lease`):** A small JSON object `{ owner, leaseGen, expiresAt }` in the
  same bucket, mutated only with `ifGenerationMatch`.
- **Acquisition and handover:**
  - On boot, an instance may only serve reads or writes after acquiring `store.lease` (either when no
    lease exists, when `expiresAt` has passed, or after a previous owner yields on `SIGTERM`) and
    then loading the latest `store.sqlite` generation (`expectedGen`).
  - While an instance does not hold a valid, unexpired lease, it refuses reads, writes, and WebSocket
    upgrades (`503`), preventing split-brain serving during rolling deployments.
- **Renewal and stale-reader cutoff:**
  - The owner renews `store.lease` periodically (every `T/3`, e.g., every 10 s for a 30 s lease) via
    conditional `PUT` (`ifGenerationMatch`).
  - If a renewal returns `412` or fails to complete before `expiresAt - margin`: the instance
    **immediately** revokes its own ownership, stops serving reads and writes, and closes **all**
    open WebSockets — including read-only ones — so clients reconnect to the active owner and no
    revoked link or stale view persists beyond the bounded lease window.
  - After losing ownership, an instance does **not** automatically reload and fight for the lease
    while another healthy owner holds it; it exits (or waits in `503` readiness-failed state) so
    Cloud Run routes traffic to the active revision.
- **Belt-and-suspenders save precondition:** Every `store.sqlite` save still sends
  `ifGenerationMatch: expectedGen`, protecting against clock skew or an expired lease racing with a
  new owner.
- **Graceful handover (`SIGTERM`):** Stop accepting writes, drain any in-flight save, release the
  lease, and close WebSockets cleanly so the new revision acquires ownership immediately without
  waiting for lease expiry.

#### 3. Serialized commit, visibility, and deterministic recovery (Finding 2, Follow-up 3)

CatBoat's `write()` currently commits, publishes, and returns synchronously
([catboat.ts](../../src/catboat.ts#L768-L819)), and persistent mutations also occur directly in
[sign-in.ts](../../src/sign-in.ts#L63-L79) (sessions, bindings, logout) and
[files.ts](../../src/files.ts#L293) (file records). Transient `catboat_present` and `Try` copies are
not persisted.

For remote object persistence, wrap **all** persistent mutation paths (`write`, assembly approval,
sign-in/sign-out, file metadata writes) in one single-writer async commit boundary (mapping to
runtime phases 8–10, `door.ts`, `files.ts`, and `sign-in.ts`):

1. **Serialize:** Acquire an in-process write mutex so no two uploads overlap or complete out of
   order. Check that the local lease has sufficient remaining margin before starting.
2. **Stage before publishing:** Keep the pre-write serialized snapshot, run the SQLite mutation,
   assign a unique monotonic `opId` (stored both in GCS object metadata `x-goog-meta-op-id` and in a
   small committed-op marker inside the snapshot), and **do not** publish deltas or return `done` /
   HTTP 200 yet. Concurrent readers do not observe uncommitted/undurable state.
3. **Upload durably:** `PUT` the exact candidate snapshot bytes to GCS with
   `ifGenerationMatch: expectedGen` and `x-goog-meta-op-id: opId` (using Cloud Run's
   metadata-server OAuth token; no GCS FUSE mount). Latency must be measured for a named snapshot
   size and region (order-of-magnitude unmeasured estimate: ~100–200 ms in-region).
4. **Commit visibility on `200 OK`:** Advance `expectedGen` to the returned generation, publish the
   delta to open docs (phase 10), and return `done` / HTTP success.
5. **Failure and ambiguous-outcome recovery (never claim rollback while a `PUT` may still land):**
   - _Confirmed pre-acceptance rejection_ (local validation failure before send, `400`, `401`, `403`,
     or `412` where GCS metadata shows a **different** `opId` already advanced the generation): the
     request cannot commit. Restore pre-write state, publish nothing, and return a refusal (on `412`
     with a foreign `opId`, also fence the instance and close sockets).
   - _Transient / ambiguous outcomes_ (timeouts, disconnects, `408`, `429`, `5xx`): **never** declare
     rollback based on a `GET` that still sees `expectedGen`, because the original `PUT` may still
     be in flight and commit a moment later. Retain the exact candidate snapshot and `opId` under the
     write mutex and settle the outcome deterministically:
     - **Path 1 — Retry to commit:** Retry the identical snapshot with `ifGenerationMatch: expectedGen`
       and the same `opId` (bounded backoff while the lease holds):
       - `200 OK` → committed; advance `expectedGen`, publish, and acknowledge.
       - `412` → read GCS metadata (`GET`). If `x-goog-meta-op-id` (or the snapshot's op marker)
         matches `opId`, our earlier attempt committed — advance `expectedGen`, publish, and
         acknowledge. If another writer advanced it (different `opId`), fence this instance and
         close sockets; our original `PUT` against `expectedGen` can now never commit.
     - **Path 2 — Fence-out barrier to abort cleanly:** If the server decides to abort rather than
       keep retrying, upload a **barrier snapshot** containing the _pre-write_ bytes with
       `ifGenerationMatch: expectedGen` and `opId: abort-<id>`:
       - `200 OK` → GCS is now at `expectedGen + 1` with the pre-write state, which guarantees any
         delayed original `PUT` (conditioned on `expectedGen`) will be rejected with `412`. Only now
         may the server advance `expectedGen`, restore pre-write state, and report a confirmed
         rollback.
       - `412` → read GCS metadata to see whether our original `opId` won (commit & publish) or a
         foreign writer won (fence instance).
     - **Unsettled before lease expiry** (e.g. GCS unreachable): do **not** claim rollback. Report the
       outcome as unknown, fence the instance, and close all sockets.

Local development (`file://` path) can keep `delta/json`'s fast atomic temp-file + `fsync` + rename
path with optional async flush + `SIGTERM` drain when remote fencing is not needed.

**Done when:**

- All persistent mutations (doc writes, assembly approvals, file uploads, sign-in, and logout) pass
  through the durable boundary; transient `catboat_present` and `Try` copies do not trigger uploads.
- Simulated failure tests pass for: delayed original upload completing after a recovery `GET` (never
  reported as rolled back and later appearing committed), accepted upload with dropped response,
  retry returning `412` after own first attempt vs. after foreign writer, two concurrent writes
  never reordering uploads, a read-only WebSocket on instance B closed within the lease window after
  instance A modifies data and revokes a link (with zero writes on B), and logout/file-upload
  followed immediately by hard restart.
- Snapshot round-trip restores queries, permitted/refused writes, explicit rowids, sequences,
  once-only step views/triggers, and assembly revert history identically.

### Phase 5 — Google Cloud Run deployment

Package the fenced GCS persistence mode as an easy Cloud Run deploy path for `blueshed/blank` (and
`delta` templates):

- **Container (`Dockerfile` in `blueshed/blank`):** small `oven/bun` image running
  `NODE_ENV=production bun main.ts`, listening on `PORT` (`8080` on Cloud Run).
- **Cloud Run service settings:**
  - `--max-instances=1` as a routing hint to keep WebSockets co-located (with GCS `ifGenerationMatch`
    fencing from Phase 4 providing the actual single-writer safety during bursts and rolling deploys).
  - `--timeout=3600` (60-minute WebSocket cap; CatBoat's client reconnects with its `rev`).
  - `STORE=gs://<bucket>/store.sqlite` (or `store.json` for declared schemas),
    `FILES=gs://<bucket>/files`, `NODE_ENV=production`, plus generated `ROOT_TOKEN`, `WRITER_TOKEN`,
    and `LINK_KEY` in Cloud Run env vars or Secret Manager.
  - Service account granted `roles/storage.objectAdmin` on that bucket alone.
- **Entry point:**
  - Ship an **"Open in Cloud Shell"** badge
    (`https://shell.cloud.google.com/cloudshell/open?git_repo=https://github.com/blueshed/blank&tutorial=deploy/google.md`)
    alongside the existing Railway button ([create.md](../create.md)).
  - Clicking it clones the template into Cloud Shell and opens a one-step tutorial running
    `./deploy/google.sh`: enables `run.googleapis.com`, `storage.googleapis.com`, and
    `artifactregistry.googleapis.com`, creates the private bucket, mints the secrets, builds and
    deploys the service, and prints `/in/<ROOT_TOKEN>` and `/mcp/<WRITER_TOKEN>`.
  - Link auth works out of the box; Google OIDC (`catboat/google`) and Cloud IAP (`catboat/iap`)
    remain separate planned work in [sign-in.md](../sign-in.md) and are not supplied by this plan.
- **Document the ladder:** Update [create.md](../create.md) to compare local JSON / Cloud Run + GCS
  (requires GCP billing account), Railway + persistent volume (no-card free tier, direct local
  SQLite), and `@blueshed/delta/postgres` (multi-instance scale).

## Stories to prove

| Story                                                                                                  | What must be observed                                                                                                                                                                                    | Phase |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Direct SQL write violates a `delta` `CHECK`, `NOT NULL`, duplicate, or non-temporal FK rule            | SQLite refuses the write without `delta`'s TypeScript running (with `foreign_keys = ON` for FKs).                                                                                                        | 1     |
| Temporal parent has two versions, a current child, and a closed child; parent is closed/removed        | Reference rules hold for current rows, historical `open_at` reads remain intact, and no `foreign key mismatch` occurs on fresh or upgraded stores.                                                       | 1     |
| Bookings `[9,10)` and `[10,11)` swap ranges, or parent and reference are removed in either order       | Atomic Delta batch succeeds; creating an overlapping booking or removing a still-referenced parent through Delta, a CatBoat page, or the MCP door refuses without changing rows or publishing a delta.   | 1–2   |
| Existing `delta` SQLite store upgrades with an unchanged TS schema                                     | Valid store upgrades atomically to match a fresh store's constraints; invalid store is refused unmodified with a clear report, then upgrades cleanly after repair and survives two restarts.             | 1     |
| Compiled `delta` app (`lists`, `cafe`) boots directly under `catboat(db)` and `door(s)`                | Two people and an agent sign in via `link`, discover permitted docs, render/edit/remove nested items by `(kind, key)`, and see unauthorised writes refused in plain words.                               | 2     |
| `defineDoc` carries a JS `accept` or `shape` callback                                                  | Compiler refuses silent bypass; existing `acceptCases` and shaping cases behave consistently across Delta, CatBoat, and the MCP door according to the declared boundary.                                 | 2–3   |
| One app defined once in `delta` runs across all three targets                                          | Same stories pass via `<catboat-doc>` + MCP door, via `railroad` / `dzql/rendering` (preserving atomic op batches, nulls, IDs, and ledger), and via `@blueshed/delta/postgres`.                          | 3     |
| Store snapshot restores alone (including once-only step view/trigger, explicit rowid, and revert code) | Queries, permitted/refused writes, row identities, history, sequences, and assembly revert match the pre-restart store identically.                                                                      | 4     |
| Delayed upload completes after recovery `GET`, retry gets `412`, or foreign writer commits first       | No operation reported as rolled back ever appears committed later; lost-response upload reconciles cleanly; writes never upload out of order; logout and file upload survive immediate hard restart.     | 4     |
| Instance B holds a read-only WebSocket while instance A mutates data and revokes a link                | Even with zero writes on B, B loses lease renewal within the lease window, refuses further reads/writes, and closes the stale WebSocket; no acknowledged write disappears during rolling deploy overlap. | 4–5   |
| Visitor deploys `blueshed/blank` via Cloud Shell and approves an assembly                              | Cloud Run serves the app, `/in/<ROOT_TOKEN>` signs in, WebSocket reconnects across scale-to-zero and 60-minute cap, and the approved assembly persists across a new revision.                            | 5     |

## Settled decisions

- **Two independent tracks:** Track A (SQLite compiler and CatBoat runtime interop) proceeds first;
  Track B (GCS lease ownership, durable commit boundary, and Cloud Run deploy) follows behind its
  own ownership and recovery tests.
- **Compiler home:** Inside `packages/delta` in `blueshed/dzql` (`@blueshed/delta` 1.4.0), beside
  the existing Postgres compiler in `packages/delta/src/compile/`.
- **Default lossless cloud snapshot:** Binary `store.sqlite` (`db.serialize()` /
  `Database.deserialize()`) for arbitrary and `blank` stores; `store.json` is scoped to
  declared-schema stores (or explicit full-`sqlite_master` + `_rowid_` export).

## Open decisions before starting

1. **Temporal reference representation (Phase 1):** logical identity anchor tables (`<entity>_id`) +
   current-row checks vs. SQL write-boundary reference enforcement via `catboat_check` without extra
   anchor tables.
2. **Subdirectory layout in `packages/delta/src/compile/` (Phase 2):** split into `compile/postgres/`
   and `compile/sqlite/` with shared analysis helpers, or add a sibling directory without moving
   existing Postgres compiler files.
3. **JS `accept` / `shape` callbacks (Phase 2):** fail compilation outright unless replaced by
   SQL-expressible declarations, or support an opt-in "Delta-runtime-only" mode for callback docs.
4. **Incoming wire alignment (Phase 3):** keep a batch-preserving `delta` JSON Pointer adapter over
   compiled views alongside CatBoat's planned JSON Patch incoming writes ([todo 294](todo-open-0.6.jsonl)),
   or build both on one shared RFC 6902 write layer.

## Review addendum — 18 December 2026

Reviewed by Codex against CatBoat base commit `03b69b5` and Delta base commit `9772c0c7`, including the working copies inspected. Findings concern the proposed design and remain here for the plan to resolve.

Compiling Delta's declarations into CatBoat's views and triggers would let one app use Delta's clients, CatBoat's page and its agent door over the same data and rules. Keeping SQLite-native assemblies outside the Postgres portability promise is a useful boundary. The compiler can deliver that value independently of a new persistence backend or hosting platform.

The plan needs changes before implementation: its proposed constraints change existing Delta behaviour, its portability promise includes JavaScript rules, and its Cloud Run design can lose acknowledged writes. These are findings about the proposed design, not claims that the unbuilt compiler has failed tests.

### 1. High — An instance limit does not establish the single writer

**Plan:** `docs/delta-plan.md:194`, also `:165`. **Phase `process`.**

The plan relies on `--max-instances=1` to make an in-memory database and whole-object GCS saves safe. Cloud Run can exceed the limit temporarily, and a deployment can run an old revision with existing requests while a new revision handles new ones. Google explicitly documents both behaviours. [Cloud Run instance limits](https://docs.cloud.google.com/run/docs/configuring/max-instances-limits).

**[Reasoned failure]:** two instances load generation G. Each commits a different change and successfully uploads its whole snapshot. The later upload erases the other instance's acknowledged change. Atomic replacement prevents a partial object; it does not prevent this lost update. Existing WebSockets can also keep clients on independent copies of the store. CatBoat's contract requires one process holding the store (`docs/spec.md:166`), and its open-doc state is process-local (`src/catboat.ts:150`).

**Mend:** specify how exclusive ownership is established and transferred, including old WebSockets, deployment overlap and a writer losing ownership. Saves must carry the generation loaded, refuse a conflicting generation, and define recovery before accepting further writes. GCS supports this with `ifGenerationMatch`; a mismatch returns 412. That prevents overwriting a newer snapshot but does not itself synchronize live instances. [GCS request preconditions](https://docs.cloud.google.com/storage/docs/request-preconditions).

**Prove:** run two instances from the same generation, keep a WebSocket open on the old revision, write through both during a deployment, and show that no acknowledged write disappears and no client continues on an independently writable stale store.

### 2. High — Waiting for an upload needs a defined commit and publication boundary

**Plan:** `docs/delta-plan.md:170`. **Phase `query-again`.**

CatBoat's `write()` commits, publishes and returns synchronously (`src/catboat.ts:768`, `:809`, `:819`). The socket then sends `done` (`src/catboat.ts:1015`); the door consumes the return value immediately (`src/door.ts:104`). Its `around` hook is synchronous too (`src/catboat.ts:64`). Delta's existing JSON backend queues saves and logs failures after commit (`../blueshed/dzql/packages/delta/src/server/json.ts:144`); it supplies no durable acknowledgement boundary to reuse.

**[Reasoned failure]:** merely awaiting PUT at the HTTP edge leaves the changed data visible to pages before it is durable. A failed PUT leaves a committed in-memory write that cannot truthfully be reported as an ordinary rolled-back refusal. Overlapping uploads can also restore an older snapshot unless ordering is guaranteed. The plan says neither what readers see while saving nor how writes recover after a failed or ambiguously successful upload.

Saving only document writes also misses persistent changes made directly by sign-in and sign-out (`src/sign-in.ts:63`, `:67`, `:79`) and file uploads (`src/files.ts:293`). A successful logout followed by restart must not restore the ended session.

**Mend:** specify serialization, visibility, durable publication/acknowledgement, failure recovery and retry semantics for all persistent mutations. Map the change to runtime phases 8–10 and the door, files and sign-in paths. Keep transient presence and trial copies out of it.

**Prove:** an upload failing before acceptance, an accepted upload whose response is lost, two writes with reversed upload completion, an assembly approval, a file upload and logout followed immediately by a hard restart. The existing partial-object story alone does not establish durability. The quoted 100–200 ms latency is unmeasured and should be labelled an estimate until measured for a named snapshot size and region.

### 3. High — `defineDoc` includes executable rules that the compiler promise does not account for

**Plan:** `docs/delta-plan.md:52`, also `:109`. **Phase `query-again`.**

Delta's `DocDef` includes arbitrary JavaScript `accept` and `shape` functions (`../blueshed/dzql/packages/delta/src/schema.ts:171`, `:249`, `:252`). They are used by the shared cases: a document refuses edits of a label and blank names (`../blueshed/dzql/packages/delta/src/cases/writes.ts:286`), and another computes a booking's end (`:368`). Even the Postgres implementation still invokes JavaScript shaping (`../blueshed/dzql/packages/delta/src/postgres/listener.ts:788`). Its compiler does not prove these callbacks can be expressed as SQL.

**[Reasoned failure]:** routing the same document directly through `catboat(db)` bypasses callbacks that only the Delta server executes, changing permissions and stored values. Keeping the callbacks in Delta alone does not meet the promise of identical rules through the door and direct CatBoat writes.

**Mend:** define the SQL-compilable subset and fail compilation explicitly on unsupported rules, or provide an explicit SQL declaration for these rules and narrow the portability promise. Separate callback-backed documents from stores advertised as self-contained. Do not retire the interpreter before that boundary is tested.

**Prove:** the existing `acceptCases` and shaping cases through Delta, CatBoat and the MCP door, including refused writes and unchanged rows after refusal.

### 4. High — `REFERENCES parent(id)` does not work with Delta's temporal identity

**Plan:** `docs/delta-plan.md:76`. **Phase `query-again`.**

Delta enables temporal tables by default (`../blueshed/dzql/packages/delta/src/schema.ts:379`). Their primary key is `(id, valid_from)`, so an id may have several historical rows (`../blueshed/dzql/packages/delta/src/server/sqlite/ddl.ts:39`). The proposed foreign key targets `id` alone, which is not unique. SQLite requires the referenced columns to be a primary key or collectively unique. [SQLite foreign keys](https://www.sqlite.org/foreignkeys.html).

**Measured:** using Delta's actual `defineSchema` and `createTables`, then adding `child(parent_id references parents(id))`, an insert naming an existing parent fails with `foreign key mismatch - "child" referencing "parents"`. Adding uniqueness on `id` would instead prohibit keeping multiple versions.

Delta's `refs` also mean a _current_ row, while closed versions name nothing (`../blueshed/dzql/packages/delta/src/schema.ts:56`). A physical foreign key over historical rows does not implement that rule.

**Mend:** settle logical identity, current-row references, historical references and cascades before emitting FKs. Specify the temporal representation or SQL enforcement needed to preserve those meanings. State that external connections must enable foreign keys: this connection setting is not saved in the database file, so “any tool or connection” at plan line 43 needs qualification. [SQLite connection setting](https://www.sqlite.org/foreignkeys.html).

**Prove:** two versions of a referenced parent, a current child, a closed child, closing or removing the current parent, and a history read after the change, on both freshly compiled and upgraded stores.

### 5. Medium — Immediate overlap triggers reject writes that Delta accepts atomically

**Plan:** `docs/delta-plan.md:80`. **Phase `query-again`.**

Delta specifies overlap checks at the end of the whole write (`../blueshed/dzql/packages/delta/src/schema.ts:73`) and performs them after applying every op (`../blueshed/dzql/packages/delta/src/server/sqlite/write.ts:702`). The proposed `BEFORE INSERT` / `BEFORE UPDATE` trigger instead checks each intermediate row state.

**Measured:** with bookings 1=[9,10) and 2=[10,11), swapping their ranges inside one transaction fails on the first update under the proposed trigger. The final state has no overlap. Wrapping both statements in a transaction does not defer an ordinary SQLite trigger. The equivalent issue applies to immediate reference checks when one write removes a parent and its reference in either order; Delta explicitly tests that behaviour (`../blueshed/dzql/packages/delta/src/cases/writes.ts:758`).

**Mend:** specify the atomic multi-op write boundary and preserve checks against its final state, including undo/redo. If direct arbitrary SQL and existing Delta transaction semantics need different supported entry points, say so. Do not describe row triggers as a behaviour-preserving replacement without this decision.

**Prove:** a range swap succeeds; an overlapping final state refuses the whole write; a later failing op leaves no earlier change; parent/reference removals work in both orders.

### 6. Medium — Phase 2 promises a runnable store before defining its full runtime contract

**Plan:** `docs/delta-plan.md:95`, `:117`, `:133`. **Phase `query`.**

Phase 2 emits tables, doc views and triggers and promises that `catboat(db)` and `door(s)` work with no glue. Authentication alignment is deferred to Phase 3. CatBoat already requires `link(token, who, agent)` at startup (`src/catboat.ts:113`), and the door authenticates agent links (`src/door.ts:134`). **Measured:** a Delta-created store with a correctly shaped `doc_notes` view fails at startup because it has no `link` contract.

The same output contract needs a settled thing mapping. Plan line 98 offers flat things with holder fields as an alternative, but current CatBoat nests explicit `{kind,key,fields}` values, and each nested thing must also be its own view row for writes (`src/delta.ts:38`; `.claude/skills/catboat/reference/query.md:103`). A flat parent-id field alone establishes no nesting. Delta's document prefixes also need an explicit mapping: existing cases use names such as `case-ruled:`, whereas CatBoat dispatches slash-separated doc names to restricted `doc_` identifiers (`src/catboat.ts:84`, `:140`).

**Mend:** define the minimum compiler output before the Phase 2 gate: identity/link source, agent distinction, doc-name and kind/key mapping, nested rows and ordering. Move required identity integration into that phase, or narrow its gate to unauthenticated SQL conformance and leave server interoperability to Phase 3. Reference the agreed runtime contract instead of leaving alternative shapes to the implementer.

**Prove:** start the emitted store with the stated boot sequence, sign in as two people and an agent, discover permitted docs, render a nested item, edit and remove it by its kind/key, and refuse another person's writes.

### 7. Medium — The JSON snapshot omits information required by its lossless promise

**Plan:** `docs/delta-plan.md:153`. **Phase `stands`.**

The format retains table/index DDL but omits views and triggers, assuming they can be reconstructed from external app SQL or approved assemblies. That is not true of every CatBoat SQLite store, including the handwritten doc views expressly allowed by the plan. A view or trigger created only by a recorded once-only step is another case: restoring its migration record does not replay its DDL (`src/forward.ts:55`).

**Measured:** exporting the stated DDL subset from a store with an ordinary table and a doc view restores no view. Exporting its declared columns also turns an explicit rowid 42 into rowid 1 on insertion; a doc keyed by that rowid now identifies a different thing. “Primary-key order” does not cover tables without a declared primary key. These probes exercise the described format, not an exporter that has been implemented.

**Mend:** either choose the binary SQLite snapshot for the general lossless store, or specify all required schema, implicit identities and value encodings in the JSON representation. State any external code required to restore a restricted JSON format, and narrow “any store” accordingly. Preserve the migration record without losing objects created by steps.

**Prove:** restore with the snapshot alone; compare queries, permitted/refused writes, row identities, history and sequences, including a view and trigger created by a once-only step. Include retained code needed for revert, not just two forward approvals.

### 8. Medium — Existing stores need an explicit constraint-upgrade path

**Plan:** `docs/delta-plan.md:82`. **Phase `stands`.**

The plan requires new constraints in generated migrations but does not say how an existing store gains them when its TypeScript schema has not changed. `createTable` uses `IF NOT EXISTS`; `migrateSchema` compares column names and skips existing ones (`../blueshed/dzql/packages/delta/src/server/sqlite/ddl.ts:47`, `:107`, `:132`). **Measured:** creating today's boolean table and rerunning the unchanged-schema migration produces no migration; a raw value of 7 remains accepted.

Changing the DDL generator alone therefore leaves existing databases on the old enforcement rules. SQLite's documented general procedure for adding table CHECK/FK constraints rebuilds the table. [SQLite ALTER TABLE](https://www.sqlite.org/lang_altertable.html).

**Mend:** specify a versioned upgrade for existing stores, how invalid historical/current data is reported, and atomic rollback if reconstruction fails. Preserve rows, indexes, temporal history, sequences and migration records. Make fresh/upgraded equivalence part of Phase 1's done condition, rather than testing only newly created files.

**Prove:** upgrade an unchanged schema with valid data; refuse a store with invalid data without modifying it; repair and retry; restart twice; compare enforcement and contents with a fresh compiled store.

### Scope and order

Keep the compiler in Delta for its first implementation; it is the consumer of the declarations. Establish one small supported schema, its constraints and a complete CatBoat output contract first. Then prove the same app through both clients and the door. Cloud persistence and deployment can follow as separate work once their ownership and commit contracts are settled.

The wire decision should refer to existing todo 294, which already directs CatBoat's incoming writes toward JSON Patch, and todo 287 for mandatory approval tests. Whole-thing publication and incoming patch semantics are separate decisions; replacing both with one wire is not a prerequisite for a shared SQLite store. A compatibility adapter must preserve the whole atomic operation batch, null semantics, generated identifiers and ledger behaviour, not merely translate each operation independently.

The broad “everything compiles” and “no glue” claims should be narrowed before retiring the interpreter. The current Postgres compiler move also means that creating a new `packages/delta/src/compile/` needs a settled layout beside the compiler already moving there. Google/IAP modules named in Phase 5 are planned in `docs/sign-in.md`, not current package exports; do not count them as supplied by this work.

### Evidence

Ran `bun /private/tmp/catboat-delta-review.ts`, using disposable in-memory databases only. The probes measured the temporal FK mismatch, immediate-overlap rejection, missing-link startup refusal, omitted view and changed rowid, and unchanged-schema migration. The source snippets and starting states above describe each reproduction. No private example database was opened. Cloud Run/GCS failure scenarios are **[reasoned]**, checked against Google's current primary documentation; no deployment or cloud benchmark was run. Full application verification was not run for this plan review.

| Finding                            | Severity | Phase         |
| ---------------------------------- | -------- | ------------- |
| Exclusive cloud writer             | High     | `process`     |
| Durable commit and visibility      | High     | `query-again` |
| JavaScript rule boundary           | High     | `query-again` |
| Temporal identity and references   | High     | `query-again` |
| Whole-write constraint semantics   | Medium   | `query-again` |
| Complete compiler/runtime contract | Medium   | `query`       |
| Lossless store restoration         | Medium   | `stands`      |
| Existing-store constraint upgrades | Medium   | `stands`      |

### Follow-up review of the revised plan — 18 December 2026

The revision materially improves the plan. The compiler can now deliver value independently of cloud
hosting. The SQL-compilable subset, explicit callback refusal, complete identity/nesting contract,
binary snapshot default and existing-store upgrade tests address the corresponding original concerns
at the design level. Those decisions make a small shared-app implementation worth starting.

The original findings above describe the earlier draft; their line references are historical. The
opening claim that all eight findings are resolved is stronger than the revised design supports.
Three contract details remain below. The cloud details belong to Track B and need not delay Track A.

#### 1. Track A: every writer must reach the same final-state checks

**High — Phase 1, whole-write invariants; Phase 2, write triggers and atomic batch boundary.**

The plan correctly moves overlap and reference validation to the end of the batch, but Phase 2
explicitly pairs that validation only with multi-op Delta writes. A CatBoat page and the MCP door
still write straight to the doc view. Current `src/catboat.ts:797` applies that statement and
`src/catboat.ts:819` publishes it; `src/door.ts:105` uses that same method. None discovers a generated
Delta end-of-batch validator. Moving checks out of row triggers therefore leaves their enforcement
through these entry points unspecified.

**Settle:** a CatBoat or MCP write is a batch of one, and it must run the same final-state checks
before committing or publishing. Define how the compiled store exposes that requirement and how
each runtime invokes it. Either provide that common contract in CatBoat or revise the direct-boot
promise to name the required integration. For non-temporal references, also specify deferred FK
checking where parent/reference removals may arrive in either order: an ordinary immediate FK
would still reject the first statement.

**Prove:** create an overlapping booking and remove a still-referenced parent through Delta, a
CatBoat page and the MCP door. Each refuses without changing rows or publishing a delta. A valid
range swap and parent/reference removal in either order still succeed as a Delta batch.

#### 2. Track B: generation checks prevent overwrites but do not establish exclusive ownership

**High — Phase 4, fenced exclusive writer on GCS.**

Conditional saves now address the original lost-update scenario. However, loading a generation
does not acquire ownership, and detecting a conflict only on PUT leaves idle instances serving
stale data. **[Reasoned example]:** A and B load generation G; A saves successfully; B's clients
only read and never write. B receives no 412, closes no sockets and continues answering from G.
An update or link revocation on A never reaches B's in-memory store. Reloading after a 412 can also
make both instances eligible to compete again; it does not select one durable owner.

GCS's precondition checks the generation of the particular request; it supplies no notification to
other readers. [GCS request preconditions](https://docs.cloud.google.com/storage/docs/request-preconditions).

**Settle:** define acquisition and handover of exclusive ownership, including when a non-owner may
serve reads or publish. Alternatively, explicitly adopt optimistic competing writers and supply
the refresh/invalidation contract their readers need. Treat generation checks as protection against
stale saves, without assuming they alone implement ownership or realtime synchronization.

**Prove:** retain a read-only WebSocket on B while A changes data and revokes a link. B must refresh
or stop serving under a defined rule even though nobody attempts a write on B.

#### 3. Track B: a metadata read cannot prove a timed-out upload will never commit

**High — Phase 4, failure and ambiguous-outcome recovery.**

The new recovery step recognises ambiguous success, but “if not, restore pre-write state and fail”
is premature when the original upload may still be in flight. **[Reasoned example]:** PUT is delayed,
the client times out, a metadata GET still reports G, and the client reports failure. The original
PUT subsequently commits against G. The supposedly refused change is now durable.

Strong read-after-write consistency does not make a read wait for an outstanding write. Google's
retry guidance also groups 408, 429, 5xx, timeouts and disconnects as transient failures and describes
generation-conditional uploads as safely retryable; the blanket classification of 4xx/5xx as
confirmed pre-acceptance failures needs a narrower guarantee.
[GCS consistency](https://docs.cloud.google.com/storage/docs/consistency),
[GCS retries](https://docs.cloud.google.com/storage/docs/retry-strategy).

**Settle:** retain the exact snapshot and a unique operation identity during recovery. Define a
conditional retry or reconciliation protocol that establishes the operation's outcome, including
the original request completing late and another instance advancing the object. A 412 on a retry
may follow this operation's own successful first attempt. If the outcome cannot be established,
remain unavailable or report it as unknown; do not claim a confirmed rollback. A single absent
marker in the latest snapshot is insufficient unless marker retention is part of the contract.

**Prove:** delay the original upload until after the recovery GET, then let it complete. Also test
successful upload with lost response, a retry returning 412, and another writer committing before
reconciliation. No operation reported as rolled back may later appear as a committed change.

**Assessment:** proceed with the small Track A app after settling its shared validation boundary.
Keep Track B behind its ownership and recovery tests. Temporal representation remains an explicit
pre-build choice; compiler location and binary snapshot default should be stated once as decisions
rather than reopened as alternatives at the end. This follow-up checked the revised text, current
write paths and Google's primary documentation; it did not run a compiler or cloud deployment.
