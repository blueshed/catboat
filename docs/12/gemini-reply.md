# Gemini reply: todo 12, deferred 122, and Fable's design

Checked against the code on `main` and the `claude/fervent-turing-dq2wvd` research branch (`docs/research-12.md`, `12.patch`, `122.patch`).

## 1. My own design, from the problem alone

First, I think the 38 s benchmark is pulling the library away from what it is meant to be. `README.md` says catboat is for small, trusted groups, not a thousand concurrent people holding open one list with 999 shares on every screen. Even on `main`, a 20-to-50-person group is already fast, and Northwind with 200 orders open is 4.5 ms a write (more than three times `src/catboat.ts`'s `OPEN = 64` cap per page).

That does not mean `main` is fine — it has real waste and real bugs — but I would **not** put a SQL parser or AST rewriter (865 lines or 400 lines) in a 3,200-line TypeScript library whose core feature is letting AI agents write arbitrary SQLite views at runtime. Every custom SQL analyzer is a second SQLite that will lag behind whatever SQL an LLM invents next.

What I would build instead has five small parts, roughly 150–200 lines total, using SQLite's own planner rather than parsing SQL semantics:

1. **Fix `touched.ts` first (todo 155).** In `src/touched.ts`, `db.query("explain ...")` caches the prepared statement and holds a WAL read snapshot open. Switch to `prepare` + `finalize`.
2. **Branch-level `touched` via `EXPLAIN`.** Almost every multi-kind view in the repo (`examples/lists/lists.sql` `doc_list`, `examples/northwind/northwind.sql` `doc_order` / `doc_customer` / `doc_supplier`, `examples/cafe/cafe.sql`, `src/members.sql`, `examples/assemblies/tasks/tasks.sql`) is a top-level `UNION ALL` of independent branches. In `doc_list`, the 999 `a-share` rows (37 ms of the 38 ms) do not read `item` at all. A ~40-line paren/quote scanner can split a view on top-level `UNION ALL` (only when there is no outer `ORDER BY`/`LIMIT`, no plain `UNION`, and no nested things; anything else stays one whole-view branch) and run SQLite's own `EXPLAIN` on each branch. Clean branches are skipped and their kept things stay untouched. That is syntactically trivial and semantically airtight because SQLite's planner still sees every table inside subqueries, CTEs, and inner views.
3. **One batched query per dirty branch across open `(who, doc)` pairs (122, mended).** Fix the two bugs that refuted `122.patch`: normalize `who` to text (eliminating the `1` vs `'1'` mismatch in SQLite's `IN (SELECT ...)` affinity rules), and settle order explicitly via an optional `sort` column (see §4). Together with branch-level `touched`, ticking an item on the 1,000-person shared list skips the 999-share branch completely and queries only 10 items × 1,000 people in one pass (~15 ms instead of 38 s), and 1,000 separate lists drop to ~10–15 ms — with zero SQL AST rewriting and zero visibility risk.
4. **Per-thing kept state in `heard`.** Keep hashes per `(who, doc, branch, kind, key)` instead of `JSON.parse`/`JSON.stringify` of a whole-doc `Kept` blob on every write (`src/catboat.ts`).
5. **Writer-first + generation-coalesced async fan-out.** Give each view/branch a monotonic `dirty_gen` and each open `(who, doc)` a `heard.gen`. On a write, bump `dirty_gen` for dirty branches, synchronously update and publish the **writer's** own open docs (which also preserves `src/door.ts`), and answer `done`. Above a small open-doc threshold, drain remaining `(who, doc)` rows where `heard.gen < dirty_gen` in slices (say 50 `who`s per tick). Under a burst of writes, other viewers coalesce multiple writes into one delta pass, and a rare heavy write (like adding a share to a 1,000-person list) never freezes the event loop.

## 2. Fable's design

**Where Fable is right:**

- **Never deriving `who` in TypeScript** is a clear improvement over `12.patch`. Visibility stays inside SQLite's view.
- **Thing-level state**, **optional `sort` column**, and **writer-first sliced fan-out** are all sound. Note that `sort` also fixes a bug already on `main`: `src/delta.ts` only sends `after` for _new_ things, and `src/catboat-doc.ts` never moves an existing element when its sort field changes.
- **Refusing client replicas, a custom query language, IVM, and `who`-equivalence** keeps catboat itself.

**Where Fable is wrong, and what it misses:**

1. **Asking by `(kind, key)` is not enough for aggregated, cross-row, or nested views — and its SQL reader ends up nearly as hard as `12.patch`.**
   - `doc_order` (`examples/northwind/northwind.sql`): editing an `order_line` changes both `('an-order-line', product)` and `('the-order', ord)` because `the-order` sums `a_line`. To find `('the-order', ord)`, Fable's reader still has to invert correlated subqueries, joins, and expressions — and still needs before/after row-capture triggers (`Δ <table>`) with the same bulk-write cost.
   - `doc_sales` (`examples/northwind/northwind.sql`): `key` is `o.employee || '/' || substr(o.ordered, 1, 7)` over a `GROUP BY`. SQLite cannot push `key = ?` through `GROUP BY` on an expression into an index; it scans anyway. The same happens when `kind` is a `CASE` expression (`src/assemblies.sql`) or branches are wrapped in `SELECT * FROM (... ORDER BY ...)`.
   - `doc_task` (`examples/assemblies/tasks/tasks.sql`): editing one `brick` changes `ready` and `can` on other bricks via `waits` and recursive `before_brick`.
   - `doc_products` (`examples/northwind/northwind.sql`): nested things. Moving a product between categories must re-query the old category, the new category, and the product; querying only `('a-product', id)` also cannot tell `tops()` (`src/delta.ts`) whether a thing is top-level or held inside another.
2. **Visibility-table writes break "never work out `who` or `doc`."** Suppose Sam is unshared from `list/1` (`delete from share`). If candidate generation only emits `('a-share', 2)`, Sam sees the share badge vanish while `the-list` and all 10 `an-item`s stay on Sam's screen — because `share` feeds `sees` (`examples/lists/lists.sql`), which gates every branch. So any write to a visibility table (`share`, `member`, `employee.reports_to`) either has to trace joins to every `(kind, key)` in the doc or fall back to whole-view. Any mistake in that analyzer is a **privacy leak** until the idle sweep gets around to Sam's doc.
3. **The in-app idle recompute hides faults and is the wrong place for all three jobs it tries to do.**
   - _It masks bugs as "a short delay"_, turning deterministic failures into load-dependent heisenbugs. And it is _not_ harmless delay: an MCP agent (`src/door.ts`) opens the doc, writes, takes the immediate delta, and closes — it never sees an idle sweep. A human who gets `done` with a stale screen clicks again and double-writes.
   - _"Tell the agent who wrote the view"_ has no channel in catboat: MCP agents are stateless HTTP callers and may not exist days later when a production write hits a bad view.
   - _External writes_ (`pragma data_version`) take microseconds to poll once todo 155 is fixed; you do not need to blindly recompute every open doc when `data_version` has not moved.
   - _Clock views_ (`'now'`) — note that catboat's own `src/members.sql` and `src/assemblies.sql` already violate `docs/deferred.md` §J's rule — should be handled explicitly (either only re-checking views that actually call `'now'`, or moving expiry display to the web component), not by sweeping every doc in the store.
   - Keep full-recompute oracle checking in **tests and `trial`**, where a diff fails loudly, not in production as a Band-Aid.
4. **`rev` as a combination of thing hashes** needs care: an order-independent combiner (like XOR of field hashes) misses reorders on reconnect, and XOR self-cancels identical hashes (`h ^ h = 0`). Including `sort` in each thing's hash and combining with 64-bit modular addition (or hashing the sorted tuple list) avoids both, provided SSR (`src/catboat.ts`) and incremental updates compute the exact same function.

## 3. Paged, criteria-based docs (calendar weeks/months, search)

Neither `main` nor Fable's design actually holds criteria-based docs, for the reason `docs/deferred.md` §2 already states: **a plain SQLite `main` view cannot see the `doc` string it is being asked for.**

- For a **calendar** (`week/2026-12-14`, `month/2026-12`), you can fake it with a bounded recursive CTE generating 500 weeks — which lets an empty week emit `prev` and `next`, and lets Fable's `(kind, key)` query naturally handle events spanning or moving between open weeks (one thing Fable's design genuinely shines at, provided there are no week-level aggregates or overlap/conflict flags). But that CTE pollutes `list_docs` (`src/catboat.ts`) and trials (`src/assemblies.ts`) with hundreds of empty weeks, and still cannot open `week/2099-01-05`.
- For **search** (`search/oat`) or arbitrary cursor pagination, a `main` view hits a brick wall: you cannot enumerate all possible search strings, so you are forced to write filter rows into a `main` table per user/tab (turning read navigation into disk writes and breaking shareable URLs).

**What a view needs to say (and a clean SQLite-native way to hold both):**

Give apps a read-only `temp` table `asking (who, doc)` managed by catboat (populated with the single requested `(who, doc)` on `ask`/`write`, or the open `(who, doc)` rows of that view on `askAll`), and allow criteria-based docs to be declared as `create temp view doc_week ...` / `create temp view doc_search ...` (with `create temp trigger ... instead of ...`).

Verified directly in SQLite:

- `doc_week` joins `asking q` to emit `the-week` (with `prev` and `next`, even for an empty week in any year) and `asking q join event e` for overlapping events. Zero disk writes, works for search, pagination, SSR, multiple tabs, and `INSTEAD OF` triggers.
- In `EXPLAIN`, `asking` shows `iDb = 1` (`temp`) while `event` shows `iDb = 0` (`main`), so `touched.ts` (filtering `p3 === 0`) still discovers exact `main` table dependencies — and in my branch-level design, the `the-week` branch reads _zero_ `main` tables, so event edits never re-run it.
- Both my design (batched `askAll` joining `asking` against indexed `event(start, end)`) and Fable's design (pushing `kind = 'an-event' and key = 42` into `doc_week` joined with `asking`) work on top of `asking`.

**Codebase catch to watch for:** three places assume every doc is enumerable in `main.docs` without parameters — `list()` (`src/catboat.ts`), `twice()` in trials (`src/assemblies.ts`), and **file GC `held()` in `src/files.ts`**. If an attachment is only shown inside a parameterized `temp view doc_week`, `files.ts` will think no doc holds it and delete the file on sweep unless the file also appears in a finite doc (like `event/<id>`) or `files.ts` checks tables/views differently.

## 4. What I would change in the spec's words or promises

1. **Order (`docs/spec.md`, runtime 2, 10, 11).** Drop the promise that an unordered view has a defined order (SQLite does not promise it, and `main` already breaks it under new indexes). Add an optional 6th column `sort` on `doc_*` views, and update runtime 10–11 so _edited_ things also move when their `sort` changes.
   - _Cost:_ Existing apps keep running unchanged (optional column); only ordered views add `sort`. One new word (`sort`) in the spec; ~40 lines in `catboat.ts`, `delta.ts`, `catboat-doc.ts`.
2. **`who` is text (`docs/spec.md` Words, `src/catboat.ts`).** Stop mixing integer `1` and text `'agent/2'` in the same column; make `who` text everywhere, as `key` is already compared as text on writes (`src/catboat.ts`).
   - _Cost:_ A few lines updated in `src/members.sql` and views/triggers that emit raw integer `member.id` as `who` (existing apps mostly join on `asks.member`, which stays integer). One line in Words; removes a whole class of SQLite affinity bugs.
3. **Write acknowledgement (`docs/spec.md`, runtime 6).** Relax _"done, once what it changed has been published"_ to _"done, once committed and published to the writer's own open docs; other open docs follow."_
   - _Cost:_ Zero app rewrites. One sentence changed in runtime 6. ~50 lines for `dirty_gen` + sliced fan-out (keep fan-out synchronous below a small threshold like 32 open docs so simple tests and small groups see no change).
4. **Criteria-based docs (`asking` + `temp view doc_*`, runtime 2).** Introduce one library-provided temp table `asking (who, doc)`, and clarify that only finite `main` views appear in `list_docs` and retain files in `files.ts`.
   - _Cost:_ Zero app rewrites for existing apps. One new name in the spec (`asking`), ~40 lines across `catboat.ts`, `touched.ts`, `members.ts`, `door.ts`.

I would **not** weaken **The Rule** (apps still never declare invalidation rules), and I would **not** add eventual-repair semantics to the delta phase.

## 5. One thing all of us have missed

**You have a building loop with an AI agent waiting on `trial` — and nobody is using it for query health.**

Every design so far (`main`, `12.patch`, `122.patch`, and Fable's) treats catboat like Materialize or Zero: a static runtime engine trying to outsmart arbitrary, opaque SQL after the fact — up to Fable running an idle recompute in production and wishing it could tell the agent who wrote the view.

Look at `src/assemblies.ts`: `trial` (building phase 3) _already_ runs every new view on an in-memory copy of the live store and hands plain-English feedback straight back to the agent before a human clicks Approve. Right now `trial` only checks syntax, foreign keys, and duplicate things. It does **nothing** about the queries themselves.

Put the intelligence in `trial` instead of building a runtime SQL compiler:

- Run `EXPLAIN QUERY PLAN` on every new or changed `doc_` view (and `askAll`) on the trial copy. If a view full-scans a table (`SCAN event`), tell the agent right there in `tried` so it adds the index before approval.
- Flag non-deterministic clock calls (`'now'`) in views so an agent knows the view only refreshes on writes.
- Check that `ask` and `askAll` agree on order (or warn when a view has no `sort` / `order by`), and measure the view's cost on the store's actual data before shipping it.
- If you ever do add a narrow reach optimizer later, run its oracle check and report any fallback reasons _in `trial`_, when the agent is actually present and able to simplify the view.

In a system whose SQL is written live by AI agents and gated by `trial`, a 50-line query-plan check in the building loop will prevent more real slowness — and more subtle bugs — than a 900-line SQL rewriter in the runtime loop.
