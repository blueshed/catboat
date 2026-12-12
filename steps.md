# Regularising the lightsail pipeline: implementation steps

A step-by-step plan to make the runtime and building loops in `src/` more **DRY**, **KISS**, and **performant**, while strictly holding to [docs/spec.md](docs/spec.md) (*The rule*: every phase keeps what it gives, and nothing new is asked of an earlier phase or of the app) and [CLAUDE.md](CLAUDE.md).

## Guardrails

- **No generic pipeline framework.** Keep direct functions and plain data; do not introduce `Stage` / middleware / ETL base classes.
- **One step at a time.** Run `bun run verify` after every step. Remember `verify` enforces formatting, types, and **100% line and function coverage** across `src/`.
- **Measure performance changes.** Capture a baseline with `bun run bench` before starting, and compare after Steps 2 and 5.
- **No app SQL changes.** Nothing here asks an app's views, triggers, or components for anything new.
- **Housekeeping at the end.** Update `CHANGELOG.md` under `## [Unreleased]`, update any resolved/progressed entries in `todo.jsonl`, and run `bun run phases` if `todo.jsonl` changes.

---

## Step 1 — Single-pass field splitting and shared tree walk (`src/attrs.ts`)

**Phase:** `json`, `dom`, `dom-change`  
**Why:** Right now `attrs()` calls `owns()` (which iterates `fields`, calls `things()`, and allocates a new object via `Object.fromEntries`) and then iterates again. Callers that need both attributes and children call `attrs()` *and* `held()` back-to-back, running `things()` and the `element()` regex twice per field. Recursive traversal over `held(t.fields)` is also re-implemented in four places.

### Changes

1. In `src/attrs.ts`, add two small primitives and build the existing exports on top of them:
   - `split(fields: Fields | null)` (single pass over `Object.entries(fields ?? {})`): separates own fields vs. held child things in one loop, preserving exact existing semantics:
     - A field whose value is a thing (`isThing`) or a list of things (`Array.isArray(v) && v.every(isThing)`) goes to `held` (an empty array `[]` holds nothing and is **not** an own field or attribute).
     - Every other field goes to `own`.
   - `walk(things: Held[], visit: (t: Held, inside: Held[]) => void)` (or generator): traverses things and their nested `held` children in order.
   - Keep `attrs(key, fields)` producing `[string, string][]` without calling `Object.fromEntries`: skip `name === "key"`, `value == null`, and `!named(name)`.
   - Keep `owns` and `held` exported (or update callers directly—check `package.json` `exports` and tests first; `attrs.ts` is internal, not in `package.json` `exports`).
2. Update callers to avoid double passes and duplicate tree walks:
   - `src/lightsail.ts`:
     - `tag()` — split once for both attributes and children.
     - `flat()` — split once for `own` and `inside`.
     - `tops()` — use shared tree walk to collect `inside`.
   - `src/lightsail-doc.ts`:
     - `draw()` — split once for both attributes (`attrs`) and children (`held`).
   - `src/attrs.ts`:
     - `twice()` — use shared tree walk.
   - `src/door.ts`:
     - Replace local `everywhere()` with the shared tree walk.

### Verify

- `bun run verify` passes at 100% coverage with zero behavioral changes.

---

## Step 2 — Remove `O(N²)` loops in server diff and client DOM reconciliation

**Phase:** `delta` (`src/lightsail.ts`), `dom-change` (`src/lightsail-doc.ts`)  
**Why:** Both the server's delta ordering and the client's DOM child reconciliation currently do linear scans inside loops, creating `O(N²)` work when many things are added or synced whole.

### Changes

1. **Server (`difference()` in `src/lightsail.ts`):**
   - Replace `shown.findIndex((s) => name(s) === name(t))` inside `where(t)` with a `Map<string, number>` built once over `shown`.
   - Cache or compute `name(t)` once per thing in `difference()` / `tops()` / `flat()` instead of re-calling `JSON.stringify([t.kind, t.key])` multiple times per element.
   - Evaluate replacing `JSON.stringify([t.kind, t.key])` for thing identity with a zero-JSON delimiter key (e.g. `` `${t.kind}\0${t.key}` ``) while keeping `pair(who, doc)` as `JSON.stringify([who, doc])` for WebSocket topics. (Confirm with tests that `key` is always compared as text, matching SQL `cast(key as text)` and DOM `getAttribute("key")`.)
2. **Client (`hold()` in `src/lightsail-doc.ts`):**
   - Index `was` and `top` (from `el.closest("lightsail-doc")?.children`) into `Map<string, Element>` keyed by `` `${c.localName}\0${c.getAttribute("key")}` `` so each lookup in `things.map(...)` is `O(1)` instead of `was.find(...) ?? top.find(...)`.
   - Replace `for (const c of was) if (!kids.includes(c)) c.remove()` with a `Set(kids)` lookup (`O(N)` instead of `O(N²)`).

### Verify

- Add/confirm tests covering:
  - inserting multiple new top-level things in one write in the right `after` order;
  - whole-doc resync (`#whole`) preserving existing elements, reordering, moving a thing between top and a holder, and firing `gone` for removed elements.
- `bun run verify` passes at 100% coverage.
- Run `bun run bench` and note any improvement.

---

## Step 3 — Separate pure read (`read`) and extract pure phase functions

**Phase:** `subscribe`, `query`, `json`, `dom`, `delta`, `door`  
**Why:**
1. `src/door.ts` currently calls `s.open(me, doc)` and `s.close(me, [doc])` on `read_skill` and `read_doc`, writing and deleting rows in the `heard` temp table on every stateless HTTP read.
2. `src/lightsail.ts` packs pure data transforms (`rev`, `tag`, `tops`, `holding`, `flat`, diffing) inside the 435-line `lightsail(db, secret)` closure alongside stateful SQL/WebSocket code.

### Changes

1. **Add `read(me: Who, doc: string)` on `lightsail(db, secret)`:**
   - Runs Phase 2 (`ask(me, doc)`) + Phase 3 (`tops(things)`) without touching `heard`.
   - Update `src/door.ts`:
     - Use `s.read(me, "skill")` in `read_skill`.
     - Use `s.read(me, a.doc)` in `read_doc`.
     - **Keep** `s.open(me, a.doc)` / `finally { s.close(me, [a.doc]) }` for write tools (`add_thing`, `edit_thing`, `remove_thing`), because `s.write()` relies on `heard` to compute and return the delta for `a.doc`.
2. **Extract pure Phase 3 / 4 / 9 functions out of the `lightsail()` closure:**
   - Move `rev`, `tag`, `holding`, `tops`, `flat`, and the pure diff calculation (`diff(who, doc, beforeJson, afterJson) -> Told[]`) to top-level pure functions (either at the top of `src/lightsail.ts` or in a small internal helper file like `src/diff.ts` if it keeps `src/lightsail.ts` noticeably cleaner).
   - Keep `difference()` inside `lightsail()` as a thin 3-line wrapper that calls `diff(...)` and updates `heard` when changed.

### Verify

- `bun run verify` passes at 100% coverage (check that no unused branches or uncovered helper exports are introduced).

---

## Step 4 — Replace WebSocket monkey-patching in `src/assemblies.ts` with a clean hook

**Phase:** `socket` (`src/lightsail.ts`), `frame` (`src/assemblies.ts`)  
**Why:** `src/assemblies.ts` currently overwrites `s.websocket.message` and `s.websocket.close`, re-parsing every incoming WebSocket frame with `JSON.parse(String(text))` and re-running `select who from link` on every message. `lightsail` already has `s.around` for write hooks; a matching hook for side-channel socket messages removes the duplication and monkey-patching.

### Changes

1. In `src/lightsail.ts`, add a minimal hook (e.g., `s.side(onMessage, onClose)` or `s.intercept(...)` — pick a name matching the codebase's plain-English style):
   - In `websocket.message`, **after** parsing JSON and resolving `me = whose(ws.data.link)` (and closing with `4401` if `me == null`), pass `(ws, me, m)` to any registered handler. If the handler returns `true` (handled), return early; otherwise continue normal `lightsail` dispatch.
   - In `websocket.close`, notify any registered close cleanup handler before closing docs.
2. In `src/assemblies.ts`:
   - Register the trial-frame handler (`m.try != null`) via the hook instead of mutating `s.websocket.message` and `s.websocket.close`.
   - Remove the duplicate `JSON.parse`, duplicate `own` link query, and manual fallback to the saved `message`/`close` references.
   - Preserve exact behavior when a link has been revoked (since `lightsail` already checked `whose(ws.data.link)` and closed with `4401` before calling the hook).

### Verify

- All `tests/core/assemblies.test.ts` and `tests/blank/` tests pass unchanged.
- `bun run verify` passes at 100% coverage.

---

## Step 5 — Automatic dirty-view filtering and shared-doc batching in Phase 9 (`delta`)

**Phase:** `delta` (`src/lightsail.ts`) — addresses `todo 12` and `todo 43`  
**Why:** Every write currently re-queries every open doc of every connected user (including `doc_code` ~25 kB and `doc_members` on an item tick, and re-running `doc_list` 1,000 times separately when 1,000 people share one list). This step speeds up Phase 9 **without** asking the app to declare any extra views or triggers.

### Part A — Automatic table→view dirty filtering

1. **Derive `view → Set<baseTable>` automatically from SQLite (zero app config):**
   - For each `doc_*` view in `sqlite_master`, inspect `EXPLAIN SELECT * FROM "${view}"` (SQLite's own compiler bytecode):
     - Every `OpenRead` opcode on the main db (`p3 === 0`) carries a `rootpage` in `p2`.
     - Map `rootpage → tbl_name` via `select rootpage, tbl_name from sqlite_master where rootpage is not null`.
     - If a view reads `sqlite_master` (`rootpage === 1`), uses virtual tables (`VOpen`), or otherwise references something outside normal base tables, mark it as **always dirty** (safe fallback so nothing is ever missed).
   - Cache this map keyed by `pragma schema_version` so any `remake()` (from `members` or `assemblies`) automatically invalidates and rebuilds it on the next write.
2. **Track which base tables a write actually mutated:**
   - Maintain a temp table `_dirty (tbl text primary key)` (created alongside `heard`), cleared at the start of each `write()`.
   - For each base table referenced by at least one `doc_*` view (skipping temp tables and `sqlite_*`), create three tiny temp triggers (`after insert`, `after update`, `after delete`) that record the table name into `_dirty` using `insert into temp._dirty (tbl) values ('...') on conflict do nothing` (note: use `on conflict do nothing`, **not** `insert or ignore`, per the `todo 12` upsert finding).
   - Rebuild temp triggers whenever `pragma schema_version` changes (and drop stale temp triggers for dropped tables).
   - When `s.changed()` is called directly (outside `write()`, e.g. after `untried()` in `assemblies.ts`), treat all views as dirty.
3. **Filter in `changed()`:**
   - Compute `dirtyViews`: every view that depends on at least one table in `_dirty` (plus any "always dirty" views).
   - In `changed()`, skip any `(who, doc)` whose `viewOf(doc)` is not in `dirtyViews`.
4. **Oracle test (mandatory):**
   - Add a test in `tests/core/` that runs a sequence of writes (including nested things, cross-table cascades, `members`, `assemblies` approval/remake, and `s.changed()`) and asserts that dirty-filtered `changed()` produces the **exact same deltas** as re-querying every open doc.

### Part B — Batch across `who` for shared docs

1. Check the symmetric case to `askAll(who, view)` in `src/lightsail.ts`:
   - Currently `changed()` groups `heard` by `who`, then by `view`, batching when one `who` has `>= TOGETHER` docs of one `view`.
   - When `>= TOGETHER` distinct `who`s have the **same `(view, doc)`** open (e.g., `one list shared, all open` in `bun run bench`), test batching by `(view, doc)`:
     ```sql
     select who, json_group_array(json_object('kind', kind, 'key', key, 'fields', json(fields))) things
     from ${view}
     where doc = ? and who in (select who from heard where doc = ?)
     group by who
     ```
   - **Benchmark before committing to Part B:** verify with `bun run bench` that SQLite's query plan actually wins on `one list shared, all open` and does not regress `a list each, all open` or `20 lists each, 30 people at one of theirs + members`. Only keep Part B if the benchmark shows a clear win.

### Verify

- Run `bun run bench` before and after; record the measured before/after numbers in `todo.jsonl` (`todo 12`, `todo 43`) and `CHANGELOG.md`.
- Run `bun run phases` if `todo.jsonl` changed.
- Run `bun run verify` — 100% coverage, zero format/type issues.

---

## Suggested execution order

| Order | Step | Risk | Main payoff |
|---|---|---|---|
| 1 | Step 1 (`src/attrs.ts` single-pass + walk) | Low | DRY, fewer allocations on every render/diff |
| 2 | Step 2 (`O(N)` server `where` + client `hold`) | Low | Eliminates `O(N²)` cliffs on large docs |
| 3 | Step 3 (`read()` + pure stage extraction) | Low | Cleaner phase boundaries, zero `heard` churn on HTTP reads |
| 4 | Step 4 (`assemblies.ts` socket hook) | Low | Removes monkey-patching & duplicate parsing |
| 5 | Step 5 (automatic dirty views + shared-doc batching) | Medium | Major write-speed win (`todo 12`, `todo 43`) while keeping *The rule* |
