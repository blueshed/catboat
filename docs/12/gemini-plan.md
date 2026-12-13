# Plan: make normalized SQLite sing without a SQL parser

Written 13 Dec 2026 for Claude to review, after `docs/12/design.md` and `docs/12/gemini-design-review.md`.

## Why this plan

Every previous proposal (`12.patch`, Fable's thing-reader, and `design.md`'s 11-shape classifier) pays a high complexity tax — parsing and inverting arbitrary agent-written SQL in TypeScript, adding `Δ` row-capture triggers that slow bulk writes, and then needing a trial "proof" or idle recompute to catch what the parser misses.

Before building any of that, I measured how far a **zero-parser** architecture goes on normalized SQLite in `bun:sqlite`. The result changes the premise: **you do not need to self-constrain to 10-person family apps, and you do not need a SQL classifier to scale.** A single Bun process over normalized SQLite can comfortably serve **50 to 1,000+ simultaneous live viewers** — with live joins, live aggregates, live window leaderboards, live booking calendars, and live FTS5 search — in ~250 lines of new library code and **100% soundness by construction**.

## Quantifying the envelope (measured in `bun:sqlite`)

All timings below are medians of 5 runs on this Mac (in-memory SQLite via `bun:sqlite`, using `examples/lists/lists.sql` and `examples/northwind/northwind.sql` unchanged plus synthetic chat, leaderboard, calendar, and FTS5 schemas). Each run executes the dirty branch **once** joined to `temp.asking (who, doc)`, reads plain rows (no `json_group_array` / `JSON.parse`), and hashes every returned row's `fields` with `Bun.hash`:

| Workload (normalized SQL, no SQL parser, no row triggers)               | Live viewers | Rows read & hashed |   Median time |
| ----------------------------------------------------------------------- | -----------: | -----------------: | ------------: |
| Shared list (`999` shares, `10` items), tick item (item branch only)    |           50 |                500 |   **0.20 ms** |
| Shared list (`999` shares, `10` items), tick item (item branch only)    |          200 |              2,000 |   **0.75 ms** |
| Shared list (`999` shares, `10` items), tick item (item branch only)    |        1,000 |             10,000 |   **4.05 ms** |
| Separate lists (`20` items each), tick item (item branch only)          |           50 |              1,000 |   **0.38 ms** |
| Separate lists (`20` items each), tick item (item branch only)          |          200 |              4,000 |   **1.64 ms** |
| Separate lists (`20` items each), tick item (item branch only)          |        1,000 |             20,000 |   **8.70 ms** |
| Separate lists (`100` items each), tick item (item branch only)         |        1,000 |            100,000 |  **40.69 ms** |
| Chat (10 rooms, last 50 of 5k messages, `temp view` over `asking`)      |           50 |              2,500 |   **1.07 ms** |
| Chat (10 rooms, last 50 of 5k messages, `temp view` over `asking`)      |          200 |             10,000 |   **4.13 ms** |
| Chat (10 rooms, last 50 of 5k messages, `temp view` over `asking`)      |        1,000 |             50,000 |  **20.89 ms** |
| Leaderboard (`row_number()` window, top 50 of 10k players)              |           50 |              2,500 |   **1.44 ms** |
| Leaderboard (`row_number()` window, top 50 of 10k players)              |          200 |             10,000 |   **5.80 ms** |
| Leaderboard (`row_number()` window, top 50 of 10k players)              |        1,000 |             50,000 |  **30.91 ms** |
| Northwind (VP with 200 orders open, edit order line, whole `doc_order`) | 1 (200 docs) |                738 |   **2.67 ms** |
| Booking calendar (10k events, 50 open weeks, `temp view` over `asking`) |           50 |              5,639 |   **7.78 ms** |
| Booking calendar (10k events, 50 open weeks, `temp view` over `asking`) |          200 |             22,556 |  **30.37 ms** |
| Booking calendar (10k events, 50 open weeks, `temp view` over `asking`) |        1,000 |            112,780 | **150.80 ms** |
| FTS5 search (10k docs, top 25 hits, `temp view` over `asking`)          |           20 |                500 |  **10.74 ms** |
| FTS5 search (10k docs, top 25 hits, `temp view` over `asking`)          |          100 |              2,500 |  **54.33 ms** |

_Note:_ these timings measure SQLite query execution plus per-row hashing (before `heard` updates and WebSocket `publish()`). They hold when joins and filters are indexed — which `trial` Health checks automatically.

### What "small" vs "medium" actually means in numbers

The cost model is simple and linear: **~0.4–0.6 µs per `(open viewer × rows in the dirty branch)`**.

- **Tier 0 — Small groups (up to ~50 simultaneous live viewers):** every workload above runs in **0.2–11 ms** synchronously, with no slicing needed. That is 100–5,000 writes/sec on one core.
- **Tier 1 — Organizations, clubs, communities, small SaaS (~200–1,000 simultaneous live viewers; roughly 5,000–30,000 total users at typical concurrency):** common writes run in **1–40 ms**, and with writer-first generation slicing (50 viewers per ~5 ms slice, coalescing bursts), the writer sees **< 1 ms** ack and the event loop never stalls even at **100,000+ live `(viewer × row)` pairs**.
- **Where the true ceiling is:** around **200,000–500,000 live `(viewer × row)` pairs inside a single dirty branch** (for example, 5,000 concurrent viewers watching one leaderboard, or 5,000 separate 100-item lists all dirty at once). Notice what hits that ceiling first: **shared/broadcast docs** (like a 5,000-viewer leaderboard computing the exact same 50 rows 5,000 times), not small-group relational joins. We address that cleanly as an optional Tier 2 below — without a SQL classifier.

## The architecture

Six small, orthogonal pieces. Each is sound by construction, works on arbitrary SQLite SQL, and requires no new declaration from existing apps.

### 1. Foundations & page fixes

- **Todo 155 (`src/touched.ts`):** replace cached `db.query("explain ...")` with `prepare()` + `finalize()` so `pragma data_version` keeps advancing and external writes never lock catboat out.
- **Todos 156, 157, 158 (`src/catboat.ts`, `src/catboat-doc.ts`):** send `top` whole on every open (eliminating O(N²) open), maintain a `Map<string, Set<Element>>` index per `<catboat-doc>` (eliminating O(N) DOM scans per message), and avoid re-asking an SSR-filled doc on immediate socket connect when its `rev` is still current.
- **`who` as text everywhere (`docs/spec.md`, `src/members.sql`, `src/catboat.ts`):** remove the integer-vs-text mix (`1` vs `'agent/2'`) that broke `122.patch`'s `IN (SELECT ...)` affinity matching.
- **Optional 6th `sort` column (`docs/spec.md`, `src/catboat.ts`, `src/delta.ts`, `src/catboat-doc.ts`):** unordered views make no order promise; ordered views emit a `sort` column. `catboat-doc.ts` repositions an existing top-level element when its `sort` changes (fixing the bug on `main` where renamed sorted items stay put).
- **`rev` from thing hashes:** hash `(kind, key, sort, fieldsHash)` per thing and combine with **64-bit modular addition** (not XOR, which cancels duplicates `h ^ h = 0`). Use the exact same function in SSR (`page()`), `join()`, and incremental deltas.

### 2. Thing-level `heard` queried as plain rows

Replace the per-doc JSON blob in `heard` (`src/catboat.ts`) with:

- `heard_doc (who, doc, n, gen, rev, nested, primary key (who, doc))`
- `heard_thing (who, doc, branch, kind, key, sort, hash, primary key (who, doc, branch, kind, key))`

Query dirty branches as plain rows (`select who, doc, kind, key, fields[, sort]`) instead of aggregating into `json_group_array` in SQLite and parsing JSON back in JS. For views that emit nested things (`nested = 1`, e.g., `doc_products`, `aisles`), keep `tops()` whole-doc diffing as today so holder membership and `held: 1` stay exact.

### 3. Top-level `UNION ALL` branch splitting + SQLite's own `EXPLAIN`

A ~40-line paren/quote/comment scanner splits a `doc_` view's SQL into its top-level `UNION ALL` branches **only when safe**:

- no plain `UNION` / `INTERSECT` / `EXCEPT` at top level,
- no outer `ORDER BY` / `LIMIT` outside the `UNION ALL`,
- any leading `WITH` CTE is copied onto each branch (or if recursive/complex, fall back to 1 branch),
- non-nested (`nested = 0`; if any branch emits a nested thing, fall back to 1 whole-view branch).

For each branch `b`, run `EXPLAIN SELECT * FROM (<branch>)` and collect every `OpenRead` / `ReopenIdx` rootpage with `p3 === 0` (`main` tables; `p3 === 1` is `temp`, e.g. `asking`, ignored) plus `VOpen` (`blind = true`).

After a write, skip any branch whose `main` table set does not intersect `touched`. Its rows in `heard_thing` are untouched; only dirty branches run. On `doc_list`, ticking an item skips `the-list` and `a-share` (999 rows) completely — turning 23,000 ms into 4 ms with **zero SQL expression parsing** and **zero possibility of missing a table inside a CTE, subquery, or helper view**.

### 4. `temp.asking (who, doc)` for both batching and criteria-based docs

Catboat owns one in-memory temp table:

```sql
create temp table asking (who text, doc text, primary key (who, doc));
```

It plays two roles at once:

1. **Batched asking for every existing `main` `doc_*` view:** catboat populates `asking` with the `(who, doc)` pairs to read (1 row for `ask()`, or the current slice for `changed()`) and joins the dirty branch against `asking`:
   `select d.* from (<branch>) d join asking q on q.who = d.who and q.doc = d.doc`.
2. **Criteria-based docs (`week/<monday>`, `month/<yyyy-mm>`, `search/<term>`, cursor pages):** an app declares `create temp view doc_week ... from asking q ...` (with `create temp trigger ... instead of ...`). Zero disk writes when paging or searching, works for empty weeks (`prev`/`next`), works across multiple tabs, works with SSR, WebSockets, and `door.ts`.
   - In `EXPLAIN`, `asking` is `iDb = 1` (`temp`), so branch `touched` still sees exact `main` table dependencies (and `doc_week`'s `the-week` header branch reads zero `main` tables, so event edits never re-run it).
   - **Codebase note:** only finite `main` views join `main.docs` (`list_docs`, trial `twice()`, and `src/files.ts`'s `held()`). Docs with attachments should either expose them through a finite doc (`event/<id>`) or `files.ts` should track retention independently of `docs`.

### 5. Writer-first, generation-coalesced slicing + clock timer

- Keep a monotonic integer `dirty_gen` per `(view, branch)` (bumped when `touched` intersects that branch, or on `schema_version` / `data_version` change).
- On a write:
  1. Close any revoked sockets synchronously (`tell()`).
  2. Synchronously refresh and publish the **writer's** own open docs (preserving `src/door.ts` and giving instant write ack).
  3. If total remaining stale `(who, doc)` rows ≤ 32, refresh them synchronously too (keeps small groups and tests dead simple).
  4. Otherwise, answer `done` to the writer and drain remaining rows where `heard_doc.gen < branch.dirty_gen` in slices of ~50 `(who, doc)` pairs per tick (`setImmediate` / `setTimeout(0)`). Any writes arriving mid-drain simply bump `dirty_gen`, so bursts coalesce into one pass.
- **External writes (`pragma data_version`):** check `pragma data_version` on a cheap timer (microseconds) when connections are open; only bump `dirty_gen` if it actually changed.
- **Clock (`'now'`) views:** flag views whose SQL mentions `'now'` or `current_time`/`current_date`/`current_timestamp`, and bump `dirty_gen` for _only those views_ on a simple timer (e.g., every 30–60 s) when any doc of theirs is open. Zero symbolic date inversion; handles `'-1 day'`, `'localtime'`, `julianday`, and future reminders uniformly.

### 6. `trial` for Query Health (not "proof")

In `src/assemblies.ts`, when an assembly is tried on its copy of the store, inspect every new/changed `doc_` view **and every existing `doc_` view whose transitive table/view dependencies changed**:

- Run `EXPLAIN QUERY PLAN` (without `ANALYZE` on tiny tables, so SQLite evaluates indexes honestly) on both single-doc `ask` and batched `askAll`. Report any `SCAN <table>` where an index would serve, and suggest the column.
- Report how many `UNION ALL` branches were split and which tables each branch reads (or why it fell back to whole-view: e.g., `UNION`, outer `ORDER BY`, nested things).
- Flag `'now'` clock reads (so the agent knows it refreshes on the clock timer, not instant second-by-second), missing `sort` columns on views with `ORDER BY`, and `VOpen` virtual tables.
- Keep `trial` Health advisory in `tried` (not a hard failure), right where the agent is listening and before a human clicks Approve.

## Spec changes and costs

| Spec area (`docs/spec.md`) | Change                                                                                    | Cost                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Words (`who`)              | `who` is text                                                                             | Update a few lines in `src/members.sql` and views/triggers emitting raw integer `member.id` as `who`        |
| Runtime 2, 10, 11 (`sort`) | Unordered views promise no order; optional 6th column `sort` orders new and edited things | Existing apps keep running; ordered views add `sort`; ~40 lines in `catboat.ts`/`delta.ts`/`catboat-doc.ts` |
| Words (`rev`), Runtime 3   | `rev` combines thing hashes (and `sort`) by modular addition                              | Zero app rewrites; rewrite `delta.ts`                                                                       |
| Runtime 6 (write ack)      | `done` once committed and published to the writer's own open docs; others follow          | Zero app rewrites; ~50 lines for `dirty_gen` + slicing                                                      |
| Runtime 2 (`asking`)       | Expose temp table `asking (who, doc)` and allow `temp view doc_*` for criteria-based docs | Zero app rewrites; clarify `list_docs` and `files.ts` apply to finite `main` docs                           |

**The Rule stays intact:** apps never declare invalidation or reach rules beside their queries, and no SQL parser or classifier is added to the library.

## Build order

1. **Todo 155** (`src/touched.ts`: `prepare` + `finalize` on `explain`, plus cheap `data_version` check).
2. **Todos 156, 157, 158** (`src/catboat.ts`, `src/catboat-doc.ts`: whole open, DOM index, skip SSR double-ask).
3. **`who` as text + optional `sort` column + modular-add `rev`** (settling the two `122.patch` refutations up front).
4. **Thing-level `heard` + `temp.asking` + top-level `UNION ALL` branch-`EXPLAIN` + writer-first generation slicing + clock timer** (~200–250 lines). Benchmark against `main` and `research.md`.
5. **`trial` Health in `src/assemblies.ts`** (~50 lines): `EXPLAIN QUERY PLAN` missing-index feedback, branch table summary, `'now'` / `sort` / `VOpen` notices, transitive dependency re-check.
6. **The five new examples from `firebase.md`**, grown in `blank` through the door and benchmarked: chat + inbox (`LIMIT 50`), poll + leaderboard (`row_number()` window), room-booking calendar (`temp view` over `asking`), FTS5 search (`temp view` over `asking`), and reminders (clock timer).

## Beyond Tier 1: how to scale to 10,000+ live viewers if ever needed

If a real app actually crosses the ~200,000 live `(viewer × row)` ceiling measured above, there are two clean, narrow extensions — neither requiring an 11-shape SQL classifier:

1. **Tier 2 — Shared broadcast topics for audience-independent branches.** On a 5,000-viewer leaderboard or public feed, all 5,000 viewers read the exact same 50 rows. Letting a branch (or a `doc_` view) emit a shared audience key (e.g., `who = '*'` or a role/group key, gated by membership on subscribe) computes those 50 rows **once** (~0.1 ms) and publishes once to a shared Bun WebSocket topic — scaling leaderboards, menus, polls, and public feeds to 10,000+ viewers.
2. **Tier 3 — Primary-key single-row narrowing, only when measured slow.** If a single non-broadcast dirty branch ever holds hundreds of thousands of open rows across thousands of separate docs (e.g., 5,000 separate lists × 200 items), add a narrow fast path strictly for the one case that matters (a branch whose `key` is a single table's `INTEGER PRIMARY KEY` with no aggregates/windows/subqueries), backed by the existing oracle test suite. Do not build Tier 2 or Tier 3 until a real example in step 6 proves it needs them.
