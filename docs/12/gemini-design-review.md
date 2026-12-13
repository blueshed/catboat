# Gemini design review: the trial knows its queries

Reviewed against `claude/fervent-turing-dq2wvd` (`docs/12/design.md`, `docs/12/research.md`, `docs/12/fable-view.md`, `docs/12/firebase.md`, `todo.jsonl`) and the codebase (`src/`, `examples/`).

## 1. The shapes

The core structural mistake in `## The shapes` is a **unit mismatch**. `design.md` says each _branch_ of a view's top-level `UNION ALL` is sorted into one of the eleven shapes, and then asks that shape what a changed row of _each table_ reaches. Real views in this repo do not map one-to-one like that: a single branch has a different relationship to each table it reads.

Take branch 1 of `doc_order` (`examples/northwind/northwind.sql`, `the-order`). That one branch simultaneously has **six** of the eleven shapes:

- `orders` — row's own doc/thing (`'order/' || o.id`, `key = o.id`)
- `order_line` / `product` (via `a_line`) — correlated `sum(subtotal)`
- `customer`, `employee`, `shipper` (left joins) — foreign-key lookups
- `order_reader` → `sees` — visibility relation
- `below` (`employee`) — recursive tree
- `shipper` (in `json_group_array(...) from shipper`) — uncorrelated subquery

Likewise, branch 2 of `doc_spec` (`examples/spec/spec.sql`, `a-point`) reads `member` three different ways in one branch: a cross join for `who`, an author lookup (`b.name`), and a `NOT EXISTS` over all members inside `a_point.waits`.

You cannot classify a branch into one shape. You have to classify **each table occurrence inside a branch**, and take the union of strategies when a table appears more than once.

Once you classify per `(branch, table occurrence)`, three things follow:

- **Merged or split wrongly:**
  - **Shapes 1, 2, and 6 are the same strategy under `(kind, key)` asking.** If runtime only names candidate `(kind, key)` and lets SQLite work out `who` and `doc`, then a named doc (`lists`), a row-keyed doc (`'list/' || i.list`), and a cross join with `who` all emit the exact same thing: `(kind, row.id)`. Splitting them into three shapes only made sense when deriving `(who, doc)` in `12.patch`.
  - **Shape 9 merges `window` and `top N (LIMIT)`.** They have different blast radii. A `LIMIT 50` chat room (`room/<id>`) only affects that one doc; a window partitioned by `who` across docs (`row_number() over (partition by who)`) affects the whole _view_.
- **Missing shapes** (checked against existing views and the five planned examples):
  - **Nested things** (`doc_products` in `examples/northwind/northwind.sql`, `aisles`): editing a child row alters both the child thing and its old/new holder, and `tops()` in `src/delta.ts` needs holder membership to know whether a thing is top-level or `held`.
  - **`GROUP BY` with composite/derived keys** (`doc_sales` in `examples/northwind/northwind.sql`, polls/leaderboards): `key` is `o.employee || '/' || substr(o.ordered, 1, 7)`, not a single parent foreign key, and deleting the last row removes the group (both old and new keys are needed).
  - **`NOT EXISTS` / anti-joins** (`examples/spec/spec.sql`, `examples/assemblies/tasks/tasks.sql`): adding or renaming a `member` changes `waits` on every `a-point` in every spec; it is not a foreign-key lookup.
  - **Sibling overlap / self-joins** (booking calendar conflict badges, chat grouping with the previous message): changing row A alters row B in the same table.
  - **Virtual tables (`FTS5`)** (planned search example): SQLite forbids triggers on virtual tables, and `src/touched.ts` marks any view whose `EXPLAIN` contains `VOpen` as `blind = true` (whole-view fallback on every write).
  - **Parameterized / criteria-based docs** (`week/<monday>`, `search/<term>`, cursor pages): `design.md` has no shape or mechanism for a view to read the `doc` criteria passed to it.
- **The clock shape is not sound as stated.** Deriving "the next instant a comparison with `now` turns, from its rows" breaks on real SQL:
  - Even catboat's own `src/assemblies.sql` (`approved > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day')`) requires algebraically inverting `'-1 day'` to compute `approved + 1 day`. Once an agent writes `julianday('now') - julianday(due) > 0.5`, `coalesce(snoozed_until, due_at) <= now`, or `'localtime'` (DST), you are building a symbolic algebra solver.
  - A future reminder (`where due_at <= now`) is **not in the view's output rows yet** — the next flip instant lives in the base table, not the view's rows, and any write to that table can move the next flip earlier.
  - If you want server-side clock refreshes, either support **one tiny canonical pattern** (falling back to a periodic tick, e.g., once a minute, for views that reference `now`), or keep expiry rendering in the web component as `docs/deferred.md` §J originally argued.

## 2. The proof

Calling a randomized test on the trial copy a **proof** is the riskiest idea in `design.md`. It is a **falsifier**, not a proof, and runtime should **never** trust a strategy just because it passed randomized writes at trial time.

Why a trial pass gives false confidence:

- **Empty tables are the normal case in `blank`.** An assembly that creates a new table (`booking`, `message`, `vote`) is tried when that table has **zero rows**. A broken strategy sees zero diffs on an empty table and gets stamped "proven."
- **Synthesizing valid rows is hard.** Real schemas carry `CHECK` constraints (`examples/northwind/northwind.sql` requires five uppercase letters for customer IDs; `examples/cafe/cafe.sql` validates JSON roles in `member.said`), foreign keys, and trigger preconditions (DAG reachability in `examples/assemblies/tasks/tasks.sql`). Random writes either bounce off constraints or miss edge states (`NULL`s, `status = 'fired'`, `u.boss = 1`, `1` rewritten as `1.0`).
- **Later assemblies break earlier "proofs."** `design.md` only re-sorts _"each `doc_` view an assembly adds or changes."_ If Assembly 2 edits a helper view (`sees`, `an_order`, `a_line`), adds a `BEFORE DELETE` trigger (`member_leaves`), or adds an index, Assembly 1's untouched `doc_` view can silently become stale under its cached strategy.
- **Cost measurements on tiny trial data lie.** While SQLite's `EXPLAIN QUERY PLAN` actually does choose indexes (`SEARCH ... USING INDEX`) on empty tables when `ANALYZE` has not been run (verified in `bun:sqlite`), timing a view on 5 rows hides $O(N^2)$ joins and correlated subqueries until the store grows; and if `ANALYZE` _has_ run on a 5-row table, `sqlite_stat1` makes SQLite pick `SCAN` even when an index exists.

What would make the trial check genuinely valuable:

- **Flip the burden of proof:** **soundness must come from the classifier (closed-world construction: every clause of every referenced view accounted for, else `unknown`), never from randomized testing.** Use the trial oracle pass to catch library bugs and trigger surprises before approval, not to promote heuristic guesses into production.
- Drive trial writes through both the view's `INSTEAD OF` triggers and direct base-table mutations (insert, update each column including join/key/group columns and `NULL` toggles, delete, multi-row updates) with multiple distinct `who`s holding docs open. Re-run for **every `doc_` view whose transitive dependencies changed**, not just views edited in the assembly.
- For `EXPLAIN QUERY PLAN` health checks in `trial`, do not run `ANALYZE` on tiny tables (or seed synthetic large row counts in `sqlite_stat1` on the in-memory copy) so SQLite reports genuine missing indexes rather than small-table `SCAN`s.
- **When runtime should stop trusting a strategy:** on any `schema_version` change (re-classify all affected views), on any write by another connection (`pragma data_version` changed → full check for that cycle), on bulk writes above a row threshold (say > 100 changed rows in `Δ <table>` → one batched whole-view ask, avoiding `12.patch`'s 1.7–6× bulk-write penalty), and on any `VOpen` or nested-thing view.

## 3. The boundary

Neither "trial proves, runtime trusts blindly" nor "loose classifier patched by idle recompute" is right.

- **Pure "trial proves, runtime trusts"** leaves pages silently stale whenever a classifier bug slips past sparse trial data (such as Fable's finding of a window function hidden inside a named helper view).
- **Fable's idle recompute as a correctness safety net** masks bugs as "a short delay," fails MCP agents completely (`src/door.ts` opens the doc, writes, takes the immediate delta, and closes — it never sees an idle pass), causes humans to double-submit writes on stale screens, has no delivery channel to "tell the agent who wrote the view" days later, and leaves a revoked user viewing private rows until the idle timer reaches their doc if visibility-table reach is ever wrong.

**A cleaner boundary:**

1. **Correctness rests on a small, conservative, sound-by-construction classifier** (starting with branch-level `EXPLAIN`, which parses no SQL expressions at all) with strict fallback to whole-view.
2. **Trial falsifier + test suite** verify it before approval and in `bun run verify`.
3. **Optional low-frequency idle _audit_ as a P1 tripwire, never a crutch:** if a sampled idle check ever finds a diff on a deterministic view when `data_version` has not moved, treat it as a library bug — log loudly, turn off that `(view, table)` strategy until restart, record a notice in a diagnostics/assemblies view so the next human or agent sees it, and push the repair. Poll `pragma data_version` separately (it takes microseconds; never recompute open docs when `data_version` has not changed).

## 4. Order of work

I would change `## In order` in three ways:

1. **Before step 3 (thing as unit / 122 mended), settle `who` as text everywhere, the optional `sort` column, and todo 158 (double-ask on SSR load).** Step 3 cannot land cleanly without fixing the exact two faults (`who` type affinity and row order) that refuted `122.patch`.
2. **Put branch-level `touched` via `EXPLAIN` (~40 lines) and `trial` Health (~50 lines: `EXPLAIN QUERY PLAN`, clock warning, unordered warning) right after step 3 — before any shape classifier.** Branch-level `touched` + batched thing-level asking already drops the 1,000-person shared-list item tick from 38 s to ~15 ms and 1,000 separate lists to ~10–15 ms with zero SQL AST parsing and zero visibility risk. And `trial` health immediately helps agents add missing indexes in `blank`.
3. **Build the new examples (step 5) before the shape classifier + proof engine (step 4).** `design.md` itself says _"A shape is added when an app meets one that isn't here."_ Building chat, leaderboard, booking calendar, FTS5 search, and reminders on top of step 3 + branch-level `touched` will reveal which shapes are actually slow in practice and force the parameter wall (`asking` temp table + `temp view doc_*`, or filter rows) to be resolved first, rather than pre-baking a classifier for unbuilt views.

## 5. The decisions left for Peter

- **Order (optional 6th `sort` column): Yes.** It fixes a verified bug on `main` (`src/delta.ts` only sends `after` for new things, and `src/catboat-doc.ts` never moves an existing element when a sorted field changes), settles `122`'s ordering refutation cleanly, and stays backwards-compatible.
  - _Spec change:_ Runtime 2, 10, and 11 drop the false promise that an unordered view has a defined order, add `sort`, and let `catboat-doc.ts` reposition existing top-level elements.
- **`rev` from thing hashes (and `sort`): Yes, using 64-bit modular addition rather than XOR.** Hash `(kind, key, sort, fieldsHash)` per thing and combine with modular addition (XOR self-cancels duplicate hashes `h ^ h = 0`, and omitting `sort` misses reorders on reconnect). Ensure SSR (`page()` in `src/catboat.ts`), `join()`, and incremental updates compute the exact same hash, including for nested docs.
  - _Spec change:_ Words (`rev`) and runtime 3 change from hashing the doc's JSON text to combining its things' hashes and order.
- **Writer's doc first, others in slices: Yes, above a small threshold.** Synchronously update the writer's open docs (preserving `src/door.ts`) and track a monotonic `dirty_gen` per view/branch against `heard.gen` so bursts (like an agent adding 50 items) coalesce into one pass for other viewers. Keep fan-out synchronous below ~32 affected open docs so small groups and existing tests stay simple.
  - _Spec change:_ Runtime 6 relaxes _"done, once what it changed has been published"_ to _"done, once committed and published to the writer's own open docs; others follow."_
- **App-side checking vs trial-only: Conservative classifier + trial falsifier for correctness; optional loud tripwire audit at runtime.** Do not rely on trial fuzzing as a proof, and do not rely on idle recompute to excuse a sloppy classifier. Keep `pragma data_version` polling separate.

## 6. What is wrong

Concrete claims in `docs/12/design.md` that contradict the code, `research.md`, or itself:

1. **Direct internal contradiction on deriving `who` (lines 33, 45, 77, 80 vs line 63).** Lines 33, 77, and 80 say visibility relations and recursive trees reach _"the whole doc, for each person the row touches"_, and line 45 says `share` asks _"each list it touches whole."_ Line 63 says _"Who and doc are worked out by the view, never by catboat: a strategy only names candidates."_ You cannot narrow a `share` or `employee` write to "the people its row touches" without deriving `who` in catboat — the hardest part of `12.patch`, which failed on Northwind's `below`. Either visibility-table writes fall back to asking the whole view for everyone who has its docs open, or catboat _does_ derive `who`.
2. **Mismatched numbers in the example `tried` output (lines 44–45).**
   - Fable measured `1.6 ms` (`docs/12/fable-view.md`), _before_ updating 1,000 rows in `heard` and publishing 1,000 WebSocket messages, on a flat `INTEGER PRIMARY KEY`.
   - `38 ms a person` for a `share` write is `main`'s per-person loop, not step 3's batched asking (which `docs/12/research.md` measured at 1.5 s total = 1.5 ms/person).
   - A trial copy with 5 members cannot report `"1.5 ms for 1,000 people here"` or `"for 999 shares"`.
3. **Startup cloning and missed transitive view dependencies (lines 26, 51–54).**
   - If strategies are _"made again at every start from the same views"_ (line 51), storing them with the approval does nothing; and proving strategies _"at its start, on a copy"_ for static `.sql` apps (line 53) means calling `db.serialize()` (`src/assemblies.ts`) to clone the entire database into RAM and running random writes on every server boot.
   - Line 26 only sorts _"each `doc_` view an assembly adds or changes"_, missing existing `doc_` views whose helper views (`sees`, `an_order`, `a_line`) or table triggers changed.
4. **FTS5 and criteria-based docs glossed over (line 134).** Checked directly in `bun:sqlite`: FTS5 _is_ compiled into Bun's SQLite here (settling `docs/12/firebase.md`'s open question). However, `src/touched.ts` skips triggers on virtual tables and marks any view whose `EXPLAIN` contains `VOpen` as `blind = true` (forcing whole-view fallback on every write). And neither FTS5 search nor a `week/<monday>` booking calendar works cleanly in a `main` SQLite view without solving `docs/deferred.md` §2 (parameterized reads). If parameterized views live outside `main.docs` (e.g., `temp view` over an `asking` table), note that `src/files.ts`'s `held()` currently sweeps any file not found in `main.docs`.
5. **Nested things omitted completely (lines 59–64, 71–83).** `doc_products` (`examples/northwind/northwind.sql`) and `aisles` emit things both as standalone rows and nested inside a holder's `fields`. Asking only `('a-product', 7)` cannot tell `delta` whether `a-product 7` is top-level or `held` (`src/delta.ts`), and moving a product between categories must re-ask both old and new holders. `docs/12/fable-view.md` flagged this; `design.md` drops it.
6. **"catboat's own views (members, assemblies) never go through a trial" (lines 118–119).** Apps _do_ override `doc_members` (`examples/cafe/cafe.sql`), and assemblies can alter `doc_members` or `approvers` (`src/assemblies.ts` explicitly checks that `members`, `code`, and `assemblies` still answer after every assembly).
7. **Understating the SQL parser cost (line 122).** Claiming the classifier is smaller because it matches _"shapes, not every clause"_ repeats the exact bug Fable caught in `docs/12/research.md` (a window function hidden inside a named helper view slipping past `12.patch`). To be _"wrong only towards unknown"_, the classifier still has to parse every clause of every referenced view recursively and reject anything unhandled — smaller than `reach.ts` because it does not synthesize `Δ` SQL, but still a complete SQLite syntax recognizer, not a lightweight pattern matcher.
