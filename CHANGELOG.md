# Changelog

What each version of catboat changes, newest first; how a line is written is [CLAUDE.md](CLAUDE.md)'s. Before
0.1.0, each change was kept day by day: that record is [docs/history.md](docs/history.md).

## [Unreleased]

- Todo 316 open: archive pre-0.4.0 reviews (`001`–`043`) into `feedback/archive/`, move `0.1.0`–`0.3.16` out of
  `CHANGELOG.md` into `docs/archive/changelog-0.1-0.3.md`, sweep remaining `fixed` todos to
  `docs/archive/todo-closed.jsonl`, and trim duplicated history from open todos' notes.

- **Parallel test gate, `Bun.WebView` browser smoke suite, and test coverage gaps (`package.json`, `.github/workflows/verify.yml`, `CLAUDE.md`, `tests/core/`, `tests/blank/`, `tests/calendar/page.test.ts`, `tests/lists/page.test.ts`, `tests/browser/smoke.ts`; todo 317, review 071, findings 1–3 mended):**
  `bun run verify` ran 56 test files serially under `--isolate` (~30s), left real-browser behaviour (Preview CSP,
  Top Layer popovers, `:state()`, `dialog::backdrop`) unchecked in CI, left six Blank pattern UIs unexecuted, and
  left `tests/core` and `tests/lists` short of 100% standalone coverage. Switched `test` and `verify` to
  `--parallel` (preserving isolation and 100% merged coverage, bringing `verify` to ~4.7s), replaced real wall-clock
  waits in `clock.test.ts`, `doc.test.ts`, `failed-view.test.ts`, and `calendar/page.test.ts` with
  `jest.useFakeTimers()` held over the steps that need them, split `assemblies.test.ts` and `forward-0.4.test.ts`
  for parallel runs, replaced fixed `5ms` sweep sleeps in `files.test.ts` with polls, and awaited `settled(db)`
  before closing databases in `assemblies-trials`, `assemblies-order`, and `forward-0.4` (leaving `src/` unchanged).
  Added `bun run test:browser` (`tests/browser/smoke.ts`, plus a parallel `browser` job in
  `.github/workflows/verify.yml`) on Bun's built-in `Bun.WebView` with no added dependency (verified on macOS
  WKWebView and Chrome), exercising Blank Preview (CSP, SHA-256 import map, Blob Worker `connect-src 'none'`,
  double-Escape popover disarm, approval) and all six example apps at desk and phone widths. Added
  `tests/core/quality.test.ts` (`Bun.build` on all nine example HTML entrypoints, fallback-free CSS `var(--*)`
  resolution, a `Bun.Transpiler`-backed `confirm`/`alert`/`prompt` scan across `src/` and `examples/`, and
  `write.ts` CLI argument checks), ISO/IEC 18004 round-trip decoding and Reed-Solomon syndrome checks in
  `tests/core/qr.test.ts`, Happy-DOM UI tests for the remaining six Blank patterns (`tests/blank/patterns-pages.test.ts`),
  and tests restoring 100% standalone coverage for `tests/core` and `tests/lists`. Mended all three findings of
  review 071 (fake timers replacing the six added spies, `src/assemblies.ts` reverted in favour of awaiting trials
  in the tests, `quality.test.ts` scanner trimmed with `Bun.Transpiler`, `test:browser` noted in `CLAUDE.md`, and
  this entry); the four pre-existing timer spies (`doc.test.ts:47`, `thing.test.ts:205`, `said.test.ts:53`,
  `blank/order.test.ts:111`) are tracked as todo 317.

- **Guide, spec, and skill terminology aligned with 0.4 (`docs/spec.md`, `docs/guide.md`, `src/assemblies.md`, `README.md`, `.claude/skills/catboat/`, `.claude/skills/modelling-catboat/`; todo 253, review 070):**
  Stage 9 prose still used pre-0.4 terms (`store`, `the door`, `draw`, `step`, `Try`/`tried`, `sealed`, `turn`,
  `everyone's`, `taken back`, `who's in`, `first member`, `holder`, `skill` doc) alongside a few stale references.
  Updated `docs/spec.md`'s Words table and body, `src/assemblies.md`, `docs/guide.md`, `SKILL.md`, all nine `catboat`
  skill references (keeping served references under 10 KB, `elements` at 9,611 bytes), and `modelling-catboat/SKILL.md`
  to the settled vocabulary (`database`, `MCP endpoint`, `render`, `migration`, `Preview`/`tested`, `encrypted`,
  `version`/`draft`, `live`, `reverted`, `members`, `owner`, `parent`/`children`, `instructions` doc), fixed the broken
  `#the-door-and-files` TOC anchor in `server.md`, removed the dead `bun run blank:forward` line in `blank.md`, and
  replaced `catboat.route` with `catboat/route` in `docs/guide.md`. Mended all 4 findings of review 070: updated
  `docs/spec.md` and `src/assemblies.md`, cleared remaining leftovers in `blank.md` (`#starting-it-and-its-mcp-endpoint`,
  `<url>`) and `docs/guide.md` (`## A database is brought forward`, `## Backing up a database` + `README.md` link,
  `blob store`, `blank:in <url>`, `a folder copied by blank:out`), and clarified that the stored kind `a-migration`
  holds an assembly's whole SQL (both views/triggers and run-once migrations). Left `src/door.md` as-is (pinned by
  `tests/core/catboat.test.ts` and flagged as a separate reader).

- **MCP `2026-07-28` and `2025-11-25` on the door (`src/mcp.ts`, `docs/guide.md`, `tests/core/catboat.test.ts`; todo 313, reviews 067 and 069):**
  Clients speaking MCP `2026-07-28` were refused with HTTP `400`. Added `2026-07-28` and `2025-11-25` to the door
  (`initialize` and `ping` stay for `<= 2025-11-25` and answer `404`/`-32601` under `2026-07-28`), added
  `server/discover` with private caching hints (`CACHE_TTL_MS`), and moved version/header checks after parsing so
  `-32022` and `-32020` carry the request `id` (and notifications carrying an unsupported version still return `400`
  `-32022`). Mended all 6 findings of review 069: required `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` (on
  `tools/call`) and `_meta` version on `2026-07-28`; `404` on unknown/retired methods under `2026-07-28`; simplified
  `instructions` and renamed `DISCOVER_TTL_MS` to `CACHE_TTL_MS`; preserved notification version refusal; updated
  `docs/guide.md` and this entry.

- **Pre-release todo archive and doc sync (`todo.jsonl`, `docs/archive/todo-closed.jsonl`, `README.md`, `.claude/skills/catboat/reference/elements.md`; todos 284, 285, 303):**
  Archived the 10 `fixed` todos (`211`, `279`, `301`, `302`, `305`, `308–311`, `314`) from `todo.jsonl` to
  `docs/archive/todo-closed.jsonl`, leaving the 30 open todos. Synced stale notes on todo `303` (`309–311` are fixed)
  and todo `285` (Calendar uses the 6th `sort` column). Updated `README.md`'s example `doc_lists` view to join `asks`
  instead of `member` (matching `query.md`), documented `desktop` + `words` hot-append and `TRAIL=1`, and added the
  custom-element `kind` naming rule (`src/attrs.ts` `element()`) to the `catboat` skill's elements reference.

- **Shared stylesheet for the static examples and Calendar event panel (`examples/examples.css`, `examples/{lists,cafe,northwind,japan,calendar}/*.css`, `examples/assemblies/`, `examples/calendar/{index.html,page.ts}`, `docs/guide.md`, `README.md`, `.claude/skills/catboat/reference/blank.md`, `tests/calendar/page.test.ts`; review 068):**
  Added `examples/examples.css` over `catboat/page.css` so the five static examples share `--surface`, `--wash`,
  `--hover`, zero-specificity control defaults, uniform `:focus-visible` outlines (2px offset across light-DOM controls
  and nav links), `@media (hover: hover)` nav tints, `aria-current="page"` highlights using `--open-row` (replacing
  Japan's grey `--wash` and Northwind's 14% `--blue` tints), and `lost`/`out` form hiding (`form:is([id], *)` so
  ID-scoped flex forms hide when signed out). Mended all 10 findings of review 068: assembly writers inline
  `examples.css` via `exampleCss()` in `examples/assemblies/as-code.ts` so Blank assemblies keep those styles; removed
  invalid `:where(dialog::backdrop)` and unused `--danger`/`--radius`/`--radius-lg`/`.primary`/`.brand` rules from
  `examples.css` (keeping `dialog`, `dialog::backdrop`, and `.primary` in `calendar.css`); restored
  `min-block-size: var(--target)` on Calendar's mode buttons and `border: 1px solid transparent` on
  `the-event::part(action)`; deleted Northwind's conflicting `out` flex rule; restored `gap: 1px` grid lines and
  non-faded out-of-month borders in Calendar; noted the shared stylesheet in `docs/guide.md`, `README.md`, and
  `blank.md`. Calendar's event editor now opens as a sticky side panel beside the live grid on desktop and a bottom
  sheet with backdrop and `Escape` close on mobile (also loading the tab's window when opening `#/event/<id>`
  directly).

- **An assembly's × is tapped twice, and Escape answers it alone (`src/an-assembly.ts`, `src/thing.ts`, `src/page.css`, `tests/core/assemblies.test.ts`, `tests/core/thing.test.ts`; review 067, findings 4 and 7):**
  × on an assembly's row took it away at one click, with nothing asked, where a list's item and a link ask first. It
  is now `drop("Remove this assembly", "Remove?")`, `Thing`'s own twice, in the words an item's × has (it said "Take
  this assembly away"): the first click says "Remove?" and writes nothing, the second takes it away, and Escape, a
  click elsewhere or three seconds put it back. Escape on any × tapped once (`twice`) is now that ×'s alone
  (`preventDefault`): the panel or dialog it is in stays open, and the next Escape closes it; before, one Escape did
  both. What may be done to an assembly keeps to its row's end (`justify-content: flex-end`), so "Remove?", wider than
  ×, leaves the buttons beside it where they were, and on a narrow row stands on a line of its own beneath.

- **The trial ID for an agent is a panel of Preview's bar, and a click copies it (`src/an-assembly.ts`, `src/thing.ts`, `src/page.css`, `src/assemblies.md`, the `catboat` skill's elements reference, `tests/core/assemblies.test.ts`; review 067, findings 1, 2, 3 and 6):**
  Agent, in Preview's bar, was a `<details>` that opened in the bar's own line and pushed its buttons about, where the
  page's other ways in (who's in, Assemblies, the Trail) each open a panel over the page. It is now a button and a
  `popover` panel by it, placed and drawn as who's in is; on a phone the panel is as wide as the screen leaves, beneath
  its button. Agent is offered only while there is a trial ID to give: before one is said, and once its copy has ended
  or another assembly is approved, the button is hidden, its panel shut, and the ID and what was said of copying it
  cleared. The browser closes the panel at a click on its button, a click elsewhere on the page, and Escape, which
  leaves Preview open; a click in the frame is the frame's own and closes no panel of the page, so the element closes
  it when the page's window loses the keys to the frame (`blur`, with the frame the one that has them), and leaves it
  open when they go to another window, where the ID is pasted. In the panel the ID is words that select whole at a
  click, and at their end a button of two sheets named "Copy the trial ID" (`COPY`, Lucide's `copy`, beside `CLIP` in
  `catboat/thing`): a click on either copies it, and the panel says so beneath, since a notice at the page's top is
  behind Preview; where the browser has no clipboard or refuses, it says to select it. The bar's words keep 10rem, so
  on a phone its buttons go to a line beneath them.

- **A web component's worker runs in Preview (`src/an-assembly.ts`, `tests/core/assemblies.test.ts`, `docs/spec.md`, `docs/guide.md`, `src/assemblies.md`, the `catboat` skill's elements reference, todos 314, 315; review 067, finding 5):**
  Preview's frame is of an origin of its own under `default-src 'none'`, so a worker was refused there both ways: from
  an address, since the frame's origin is `null`, and from a Blob, since no `worker-src` let one. The frame's policy now
  has `worker-src blob:`, and nothing else of it changes: a worker's `fetch`, `XMLHttpRequest` and `WebSocket` are
  refused as the page's are (`connect-src 'none'`). The elements reference says the one way a web component has a
  worker (a function in its own file, started from a Blob of its text as a classic worker, ended when the element is
  taken off the page), and what it leaves to its writer: a module worker from a Blob doesn't start in Preview, the
  live page refuses a worker nothing its page may reach, a page has few WebGL contexts, an `AudioContext` waits for a
  tap, and an `AudioWorklet` isn't an assembly's to use. Found on the way and not mended: where a browser refuses the
  frame its own scripts, Preview says "Running it…" for ever, with Approve offered (todo 315).

- **Calendar example (`examples/calendar/`, `tests/calendar/`, `package.json`, `.env.example`, `README.md`, `CLAUDE.md`, `docs/deferred.md`, todo 306; review 066):**
  Added a standalone Calendar example (`bun run calendar`, port 3480, `CALENDAR`) built on `doc_` SQL views with no
  changes to `src/`, to exercise per-tab date windows, live cross-boundary moves, multi-day interval overlap, and keyset
  cursor paging (`(starts, id) > (?, ?)`) over 3,659 seeded events (2025–2028). Review 066's 12 findings are mended:
  month queries cover neighbouring-month grid cells, touch drags require a long-press so scrolling works and `Escape`
  cancels, `CHECK` constraints reject impossible dates and forms use `datetime-local`, collaborators cannot silently
  move an owner's event out of reach, agenda metadata uses one subquery driven from the member's visible calendars,
  stale `tab_window` rows are pruned after 30 days, share lookup refuses ambiguous names, resize buttons sit beside
  links instead of inside them, the mode toggle uses `aria-pressed`, the Week multi-day strip exposes day targets,
  `the-event` refreshes its calendar list when `calendars` updates, default day constants live in one place, and tests
  check real `doc_window` query plans and edge cases without timing asserts. `docs/deferred.md` (§4) records the
  measured 1× and 10× timings, including write cost with open windows. Todo 306 stays open for a desk and phone visual
  check.

- **Todos 164, 211, 279, 280, 293, 301, 302, 308–311 (review 065):**
  - Async work forced past `mutate()`'s type on local SQLite can no longer write to the database after `mutate()` exits, including via statements, `.as()`, or transaction mode helpers (todo 309; review 065, finding 4).
  - Writes to unwatched or virtual tables re-ask only open doc parts that read them (plus any regular tables written alongside them) instead of every open doc part (todo 310).
  - `writeSync` is no longer on the public `LocalDocStore` interface, and `catboat()` refuses a `LocalDocStore` not created by `sqliteDocStore()` in plain words (todo 311; review 065, finding 5).
  - Under a sign-in provider with `/sign-in`, unauthenticated pages redirect to `/sign-in`, closed sockets say `"Sign in to come in."`, and open pages navigate to `/sign-in` on a `4401` close; `docs/sign-in.md` matches (todo 211; review 065, finding 3).
  - `trail()` stores its row cap in the database instead of replacing text in SQL (todo 279; review 065, finding 6), and the café and japan examples share one QR `<dialog>` helper from `catboat/qr` (todo 279).
  - When a Preview pass expires, the server closes the copy, stays expired until Preview is closed or restarted, sends the expiry time, and the dialog explains the preview ended and offers `Preview again` (todo 301; review 065, findings 2 and 6).
  - Colliding historical `*.step.sql` files are skipped by both startup SQL and revert, and reverting refuses historical assemblies holding retired 0.3.x SQL, non-view DDL, unclosed comments, retired `typed()` imports, or incompatible client selectors using one shared `catboat_revert_restoring` view (todo 308; review 065, findings 1 and 6).
  - Map tiles in `examples/japan` send `referrerPolicy="origin"` so carried guest pages satisfy OpenStreetMap's tile policy without sending the link (todo 164, still to be tried on a phone).
  - Replaced undefined `--bg` with `Canvas` in the café and japan stylesheets, documented `src/page.css`'s custom properties and phone layout rules in the page reference (todo 280 stays open for `main:not([hidden])`), and noted `[data-*]` host-attribute matching in the elements reference (todo 302).
  - Recorded on todo 293 why `.ts` `with { type: "text" }` and `with { type: "file" }` fail in `bun build --compile` on Bun 1.4.5 when the same file is also imported normally; ignored `*.bun-build` artefacts (review 065, finding 7).

- **Async `DocStore` boundary (`src/store.ts`, `src/catboat.ts`, `src/touched.ts`, `src/snapshot.ts`, `src/trail.ts`, `src/assemblies.ts`, `package.json`, `docs/guide.md`, `docs/spec.md`, `docs/store-contract.md`, `.claude/skills/catboat/reference/writes-and-rules.md`; review 064, todos 303, 309–312):**
  Added `catboat/store` (`DocStore`, `SqliteDocStore`, `LocalDocStore`, `sqliteDocStore`, `snapshotDocStore`) so local
  SQLite and fenced snapshots (`catboat/snapshot`) share one async durability seam (`who`, `list`, `read`, `write`,
  `watch`, with `mutate`, `around`, and `recorded` on SQLite-backed stores). Named `DocStore` to stay distinct from
  `catboat/files`'s blob `Store`. `catboat()` now accepts `Database | LocalDocStore`, sharing one `touched(db)` tracker,
  `around`/`recorded` hooks, `writeSync`, and `watch` notifications instead of keeping a separate write path. Split
  `partQueries()` out of `src/touched.ts` (reused by `readDoc()`), added `take()` so direct `db.run` writes in `prior`
  are not dropped, and removed unused `real()`. `src/snapshot.ts` skips object-store uploads when serialized bytes are
  unchanged (preserving `pragma user_version` and similar header writes). `Recorded` and `Around` now receive the active
  transaction `db`, and `src/trail.ts` (caching prepared queries per handle) and `src/assemblies.ts` use it so staging
  commits never write to a stale outer handle; updated `writes-and-rules.md` to show `s.around((me, write, run, db) => …)`.
  `sqliteDocStore` runs idle `write()`/`mutate()` synchronously to preserve order with `catboat`'s `write()`, refuses
  `PromiseLike` returns from `mutate()` at compile time and runtime (with `"mutate() must be synchronous"`), rejects
  non-app errors from `DocStore.write()` instead of returning `{ no }`, and opens a `db.transaction()` only when
  recorders are present so `raise(rollback)` preserves trigger words. Follow-ups recorded in todos `309` (local async
  callback resuming past the type guard), `310` (virtual-table `["*"]` re-asking all open doc parts), `311`
  (`LocalDocStore.writeSync` on the exported type), and `312` (session lookup through `DocStore`).

- **Archived docs, benchmark, and due-dates example (`docs/archive/`, `docs/benchmark.md`, `examples/assemblies/due-dates.ts`, `tests/blank/due-dates.test.ts`):**
  Committed archived planning notes (`delta-plan.md`, `fresh-context.md`, `live-document.md`), the CB-03 benchmark
  draft (follow-ups in todos 299–302, 305), and the `due-dates` Lists assembly example with its Blank test (reusing
  `callTool` from `examples/assemblies/as-code.ts`).

- **Review 063 (`src/assembly-sql.ts`, `src/assemblies.ts`, `examples/blank/server.ts`, `.claude/skills/releasing-catboat/SKILL.md`, todos 307, 308):**
  - **Start stores with un-carriable `0.3.x` assemblies instead of deadlocking (review 063, finding 1):** live `0.3.x`
    code that cannot be carried automatically (`edits()`, `route()`, `names()`/`named()`, `doc_skill`, non-`this` field
    reads, ambiguous CSS selectors, or `.sql` DML) is now removed from `catboat_assembly_live` and placed in one
    waiting draft (`fails = 1`), applying proven carries to clean sibling files, omitting `*.step.sql` files that
    already ran (so approval never re-runs them), and recording the reasons in both `says` and `tested` so they
    survive edits. Un-carriable waiting drafts stay waiting with clean sibling files carried, `draft` bumped,
    `catboat_assembly_seen` cleared, and reasons appended to `says` and `tested` (`fails = 1`). Guarded the owner
    lookup when `member` is absent.
  - **Pre-flight structural checks before mutating (review 063, findings 2 & 4):** added read-only
    `preflightRetainedUpgrade(db)`, called at the start of `assemblies()` and before `fileTables()` in
    `examples/blank/server.ts`, so fatal `.html`/`.md` leftovers and live/waiting `skill.sql`/`instructions.sql`
    collisions leave `brought_forward`, `kept_file`, and `assembly` untouched. A multi-file `0.3.16` fixture is
    tracked in todo 307.
  - **Leave replaced (`historical`) assembly code intact (review 063, finding 3):** historical rows apply proven-safe
    carries/splits when clean and otherwise stay untouched as text (except pre-0.2.0 `.html`/`.md` leftovers, which
    the `catboat_assembly_code` `CHECK` constraint forbids); colliding historical `*.step.sql`/`skill.sql` renames are
    skipped. Guarding reverts to un-carriable historical assemblies is tracked in todo 308.
  - **Releasing skill (review 063, finding 5):** noted in `## Before` that Railway services tracking
    `blueshed/blank` `main` without a pinned commit deploy on push, so stores with assemblies should be copied before
    pushing a store-changing version.

- **Artwork (`docs/artwork/catboat-artwork-v2/`):** Added mascot pose sheets, app icon, banner, and theme artwork.

- **MCP door guidance for optional `name`, `code`, and incremental drafts (`src/mcp.ts`, `src/assemblies.md`, `tests/core/catboat.test.ts`, todo 305):**
  Small tool-calling models sent `null`, `""`, or guessed names for `read_instructions`'s optional `name`, missed the
  root instructions explaining `assemblies`, and tried adding migrations directly to `code`. `read_instructions` now
  says in its schema to leave `name` out for the first answer, treats `null` and `""` as omitted (still refusing
  non-string values), and tells unknown-name callers that omitting `name` says how the app works; `add_thing` on `code`
  redirects to `assemblies` for callers who see it; and `src/assemblies.md` notes that a large change can be written a
  file at a time with `edit_thing`.

- **Store contract and CB-03 follow-ups (`docs/store-contract.md`, `docs/deferred.md`, `todo.jsonl`, `docs/spec.svg`):**
  Recorded the proposed async `Store` contract and three-rung backend progression (fenced snapshot, local SQLite,
  Postgres `Bun.SQL` with `LISTEN/NOTIFY`) in `docs/store-contract.md`, noting `docs/spec.md`'s current SQLite-only
  `store` definition and separating implemented `src/snapshot.ts` invariants from open wiring work. Linked from
  `docs/deferred.md` Addendum Q and `todo 297`. Added todos `299`–`302` from the CB-03 run (same-turn draft preview
  requirement, undo/redo ledger, expired Preview pass UI flow, and CSS `[data-*]` reflection check) and todos
  `303`–`304` (async `Store` commit-before-publish boundary and Postgres `Bun.SQL` adapter). Updated `docs/spec.svg`
  for the new open todos.

- **Docs and todo spring clean (`todo.jsonl`, `docs/archive/`, `docs/guide.md`, `docs/deferred.md`, `CLAUDE.md`, `.claude/skills/catboat/reference/elements.md`):**
  Moved the 233 closed todos out of `todo.jsonl` into `docs/archive/todo-closed.jsonl` (leaving the 23 open items in
  `todo.jsonl`, with `CLAUDE.md` updated so new todo numbers continue past the highest in either file). Archived
  `docs/blank-spec.md` to `docs/archive/blank-spec.md` (and updated the link in `docs/guide.md`). Recorded four
  transform patterns worth weighing under `todo 294` in `docs/deferred.md` (Addendum Q) and added brief semantic
  element guidance to `.claude/skills/catboat/reference/elements.md`.

## [0.4.2] - 2026-12-18

- Reviews 061 and 062 (`feedback/061-d9331f2.md`, `diff` lens on a sealed 0.3.16 store brought to 0.4.1, with its
  addendum; `feedback/062-5fd87c4.md`, `diff` lens on passing `secret` to `database()`):
  - **A store sealed under 0.3.x starts (061 finding 1, 062 finding 1; `src/seal.ts`, `src/forward.ts`):** a store
    sealed from its first start keeps `seal(` and `unseal(` in its `members` view and five triggers (a store sealed
    under 0.4 keeps `encrypt(` and `decrypt(` instead). `fileTables`'s rename of `kept_file` read them before `app()`
    had given SQL the functions, and stopped every start on `no such function: unseal`. `forward(db)` now gives SQL
    the four names (`untold`) until the store is told its secret: a rename finds them, whoever opened the store, and
    a step that asks one for an answer is refused. `database()`, `app()` and `members()` signatures are unchanged.
  - **The sealed upgrade tests start from a sealed store (061 finding 3, 062 finding 2;
    `tests/core/forward-0.4.test.ts`):** `restore()` writes the 0.3.16 dump as a store sealed from the first kept it,
    and names the six views and triggers that say `seal(` and the two that say `unseal(`; the three replacements are
    the whole difference between the schemas of two Blank stores 0.3.16 made, with and without `LINK_KEY`. A new
    test holds a sealed store opened by `new Database` and brought forward by `fileTables`, a name asked before the
    secret is said, a first 0.4 start told the wrong secret and then the right one, and a store as a failed 0.4.1
    start left it. Real sealed 0.3.16 dumps (including cafe, japan and northwind) are tracked in todo 298.
  - **A store 0.4 has opened doesn't go back (061 finding 2, 062 finding 3; `docs/guide.md`):** the guide says so
    beside its advice to keep a copy: 0.3.16 runs its steps again, may stop on one, and leaves both step tables
    either way. `history()` is left as it is.

- **Fenced remote snapshot persistence (`src/snapshot.ts`, `package.json`):** Added standalone `openSnapshotStore()`
  and `gcsObjectStore()` (`catboat/snapshot`) using Bun built-ins only (`bun:sqlite` `serialize`/`deserialize` and
  `fetch`). Acquires an exclusive `store.lease` with a hard renewal deadline timer, lands a takeover barrier `PUT` on
  `store.sqlite` so delayed writes from an old owner fail with 412, runs synchronous mutations on deserialized staging
  copies before swapping `db`, handles ambiguous `PUT` outcomes with backoff retry and abort barriers (never claiming
  rollback when unsettled), caches metadata-server OAuth tokens, and uses GCS JSON API `uploadType=multipart` with
  `ifGenerationMatch` and `metadata.opId`. Added `tests/core/snapshot.test.ts`; wiring into `write`, `sign-in`,
  `files`, and assembly approval is tracked in todo 297.

- **Shared Preview + MCP trial ID (`src/catboat.ts`, `src/assemblies.ts`, `src/mcp.ts`, `src/an-assembly.ts`, `src/app.ts`, `src/page.css`, `examples/blank/server.ts`):**
  Added an optional `relay` callback on `catboat()` (replacing `server.publish`) and exposed `s.current(ws)`. Active
  Preview copies now carry a UUID `trial` ID shown in a collapsible `Agent` disclosure in the preview bar (stripped
  before posting to the sandboxed iframe and cleared when closed). Passing `preview: a.preview` to `app()`/`mcp()` adds
  an optional `trial` argument on document tools so a member's still-authorised agent can read and edit that exact
  private copy with live relay back to the preview frame. Consolidated trial doc-refusal rules (`trialRoot` /
  `trialRefuses`) in `src/assemblies.ts` so both Preview and MCP block `assemblies`, `assemblies/*`, and writes to
  `members`/`members/*`, while excluding file passes and live `store` image blocks. Closing the frame, closing the
  socket, revoking the agent link, changing the draft, or approving another assembly ends access. Updated
  `docs/spec.md`, `docs/live-document.md`, `src/assemblies.md`, and added `tests/blank/shared-trial.test.ts` (CB-02).

## [0.4.1] - 2026-12-18

- **Load browser modules without macros (`src/browser-modules.ts`):** Removed the `with { type: "macro" }` import
  (and `src/browser-sources.ts`), reading the browser `.ts` sources from disk beside `src/browser-modules.ts` at
  startup instead. Bun forbids executing macros inside `node_modules`, which stopped consumers such as
  `blueshed/blank` from starting on `v0.4.0`. Added a regression test checking every `src/` and `examples/` file
  with `macro: false`, and reopened todo 293 for single-binary browser-module embedding without macros.

## [0.4.0] - 2026-12-18

### From 0.3.16 (breaking changes)

- **Imports & server setup:** `catboat/door` → `catboat/mcp` (`door()` → `mcp()`, `{ said, named }` →
  `{ instructions, named }`); `app(db, sql, { root, guest, owner, ... })`, `route({ places, home, beside, opened })`,
  and `Thing.edits({ field, name, read, shown })` take options objects; `carried` → `guest`, `said` → `owner`.
- **Web components & CSS:** `Thing` field attributes moved to `data-*` (update CSS `[field]` selectors to
  `[data-field]`); `Thing.names()`/`named()` → `setName()`/`nameOf()`; `typed` removed (use native `<form>` + `sent()`);
  stored assembly scripts are served as native browser ES modules via import maps (`/_catboat/*`, `/code/v/*`).
- **SQLite tables, links & files:** Internal tables are prefixed `catboat_*` (`catboat_forward`, `catboat_link`,
  `catboat_file`, `catboat_sweeping`, `catboat_assembly*`, `catboat_trail`, `catboat_present`); `link` views expose
  `(token, who, agent)`; file fields and routes use `file:<sha256>.<ext>`; tables and seeds belong in run-once
  migrations while `members()`/`app()` SQL holds views and triggers only (`remade()`). Existing 0.3.16 stores are
  brought forward automatically on startup.

- **SQLite <3.50 standalone CLI compatibility (`src/assemblies.rules.sql`, `src/assemblies.ts`):** Replaced the
  dynamic expression inside `raise(abort, …)` in `catboat_approve_assembly` with literal `raise(abort, '…')` clauses
  (enriching the approver names in `assemblies.serve()`) so unencrypted stores open cleanly in standalone `sqlite3`
  CLIs prior to SQLite 3.50 (such as Ubuntu 24.04's SQLite 3.45).
- Review 060 (`feedback/060-397a18d.md`, pre-release `diff` review): all code & doc findings mended:
  - **Disable JS macro execution (`src/assembly-sql.ts`, `src/assemblies.ts`):** Configured `jsValidator` with Bun's
    native `new Bun.Transpiler({ loader: "js", macro: false })` so `scan()` and `transformSync()` reject every macro
    form (`with { type: "macro" }`, `assert { type: "macro" }`, `macro:` specifiers, and escaped forms) without
    evaluating them on draft or upgraded JS, moved `faults()` into the isolated trial subprocess, and ran the trial
    worker from `tmpdir()` with `--no-env-file` and `env: { CATBOAT_TRIAL: "1" }`.
  - **Instruction merge column parser (`examples/assemblies/as-code.ts`):** Replaced regex key matching with a top-level
    comma-splitting `SELECT` projection parser (`staticInstructionKey()`) handling inline comments, commas inside
    earlier columns (`coalesce(...)`), `distinct`/`all`, aliases (including single-quoted aliases), parenthesized
    literals, `collate`, `cast(... as text)`, and SQLite double-quoted literals so restricted same-name branches are
    refused instead of widened.
  - **Preview iframe navigation guard & deferred note (`src/an-assembly.ts`, `docs/deferred.md`):** Clarified CSP scope,
    tore down the preview frame on any `load` after its initial `srcdoc` load, and documented browser self-navigation in
    `docs/deferred.md` (Addendum P).
  - **MCP 2025-06-18 headers (`src/mcp.ts`, `docs/guide.md`):** Added `400` on unsupported `MCP-Protocol-Version` and
    `403` on cross-origin browser `Origin` headers.
  - **Upgrade checklist & todos (`CHANGELOG.md`, `todo.jsonl`):** Added the `From 0.3.16` checklist above and refreshed
    stale summaries on open todos `247` and `285`.
- Review 059 (`feedback/059-5f0ffe8.md`, `size` lens comparing `v0.3.16` to `5f0ffe8`): `src/` grew 7,025 → 8,737 lines
  (+24.4%, +16.7% excluding the 540-line 0.3.16→0.4.0 upgrade block), `examples/` shrank 14,584 → 13,995 lines (−66 lines
  across continuing examples), and `tests/` grew proportionately (15,776 → 19,786 lines, ratio 2.25 → 2.26). No
  pre-release trims or new todos recommended.
- Review 058 (`feedback/058-f569ac8.md`, `delete` lens on 0.4.0): all 6 findings mended:
  - **Stale doc and comment references (`CLAUDE.md`, `docs/guide.md`, `docs/deferred.md`, `.claude/skills/catboat/reference/`,
    `src/files.ts`, `examples/assemblies/as-code.ts`):** Updated remaining references from `read_skill`, `catboat/door`,
    `src/door.ts`, `door(s, ...)`, `{ said, named }`, and `catboat/script` to `read_instructions`, `catboat/mcp`,
    `src/mcp.ts`, `mcp(s, ...)`, and `{ instructions, named }`.
  - **Browser module registry & build cleanup (`src/browser-modules.ts`, `src/assemblies.ts`):** Replaced duplicate
    `IMPORT_MAP_ENTRIES` URLs and unused `sources` override with a single `PUBLIC_MODULES` list and local `BuiltModule`
    type.
  - **Shared helpers (`examples/assemblies/`, `examples/japan/`):** Reused `past()` from `src/sql.ts` inside
    `examples/assemblies/as-code.ts`, shared `callTool()` across all five assembly writers (`lists`, `japan`, `northwind`,
    `aisles`, `tasks`), and shared `wireDeckView()` in `examples/japan/components/japan-map.ts` across `page.ts` and
    `deck.ts`.
- Review 057 (`feedback/057-52672b5.md`, `diff` lens on stage 9): all 9 findings mended:
  - **Instruction merge safety (`examples/assemblies/as-code.ts`):** Forward quote- and comment-aware SQL scanning prevents
    internal comments from swallowing `where` clauses; `mergeInstructions()` only replaces exact unconditional generated
    branches for the incoming key, keeps computed keys intact, and refuses to overwrite custom/restricted same-name
    branches.
  - **MCP image bounds, error isolation, schemas & annotations (`src/mcp.ts`, `src/files.ts`):** `read_doc` shares `.sweeping`
    lookup via `openKept()`, streams image reads with immediate reader cancellation on overflow (`1 MiB` per image, `2 MiB`
    aggregate, `8` object attempts max), isolates per-image read failures without leaking backend errors, allows
    `fields: null` in write-tool `outputSchema` for removals and vanishing edits, and omits `destructiveHint: false` on
    unconstrained `add_thing`/`edit_thing` writes.
  - **Northwind cycles, Bookings wall-clock validation, and public file revalidation (`examples/northwind/northwind.sql`,
    `examples/assemblies/bookings/`, `src/files.ts`):** Added `employee_no_insert_cycle` `after insert` trigger to refuse
    multi-row insert cycles alongside updates; normalized Bookings checks with `'+0 minutes'` and null-safe `is` so `24:00`,
    `24:30`, invalid months, and missing/null timestamps are refused on both views and new tables (existing tables are
    protected on subsequent writes via view triggers); implemented quote-aware RFC 9110 weak `If-None-Match` (`*`, `W/`,
    lists), `HEAD`, and filename-sensitive ETags for public files.
- Stage 9 of 0.4.0 (todos 154, 276, 277, 278, 290, 291, 292 fixed):
  - **MCP spec alignment (`src/mcp.ts`, `src/app.ts`, todo 277):** Added MCP tool `annotations` (`readOnlyHint`,
    `destructiveHint`, `openWorldHint: false`), `outputSchema` and `structuredContent` alongside `content` text blocks,
    HTTP `404` on unknown/revoked `/mcp/:token` paths, and bounded `image` content blocks (up to 1 MiB each) in `read_doc`
    when a doc holds image files.
  - **Public file revalidation & automatic `#no` (`src/files.ts`, `src/said.ts`, todos 276, 278):** Files served to
    `anyone` now answer `cache-control: no-cache` with an `ETag`, `HEAD`, and `304 Not Modified` on `If-None-Match` (revoked
    public files still stop serving immediately). `say()` now creates `<p id="no" role="status">` when absent.
  - **Example correctness & instruction safety (`examples/assemblies/`, `examples/northwind/`, todos 154, 290, 291,
    292):** `mergeInstructions()` preserves existing `doc_instructions` branch conditions (`where`/`join`) verbatim
    when patterns, Tasks, or Aisles add their words (refusing unsupported or conflicting restricted SQL instead of widening
    restricted branches); Aisles updates agent instructions for grouping and ungrouping; Bookings validates real calendar
    dates and wall times (`strftime(..., '+0 minutes')`) on insert and update; Northwind's `below` CTE uses `union` and
    table triggers refuse direct update and multi-row insert reporting cycles.
- Review 056 (`feedback/056-864a057.md`, `diff` lens on stage 8): all 12 findings mended:
  - **Immutable versioned snapshots (`src/assemblies.ts`):** `/code/v/:version/:name` rejects nonexistent future
    versions (`version > maxVersion` → 404) and resolves absent/tombstoned names to the exact first approved non-empty
    assembly after `version` (`firstAfter`, `private, max-age=31536000, immutable`), preserving immutability across
    hot-append, delete-then-restore, and concurrent replacement races.
  - **Coherent guest reconnects & failed-prefix reloads (`src/code.ts`, `src/assemblies.ts`):** Pins guest `codePass`
    on first module load and triggers a coherent single reload if a reconnected socket rotates `codePass` or if a plan
    appends onto a failed module prefix; renews expired socket `codePass` tokens cleanly.
  - **Explicit pass scopes (`src/files.ts`, `src/assemblies.ts`):** Every pass carries `scope: "file" | "code" | "try"`
    so door file passes are rejected on `/code/p/` & `/code/try/`, live code passes are rejected on `/file/` &
    `/code/try/`, and try passes remain copy-bound.
  - **Per-draw Preview channel & pure-JS SHA-256 (`src/an-assembly.ts`, `src/relay.ts`, `src/frame.ts`):** Binds both
    directions of the Preview iframe relay to a fresh per-draw `data-draw` nonce, computes the CSP import-map SHA-256
    synchronously in pure JS so plain-HTTP LAN origins work without `crypto.subtle`, disables list-row Approve while
    pending or failed, labels Preview order accurately as plan load order, installs frame monitoring before dynamic
    bootstrap imports, rechecks `pendingOpens()` and `planGeneration()` at idle for slow docs opened during module
    evaluation, and catches missing `<*-page>` elements regardless of script filename.
  - **Trial library export checks & chunk-safe `/_catboat/` caching (`src/assemblies.ts`, `src/browser-modules.ts`):**
    `faults()` links against the embedded `catboat/*` sources so missing or retired library imports (e.g. `typed`) fail
    on the copy; `/_catboat/*` serves hashed chunks as immutable and stable entrypoints with `public, no-cache` +
    `ETag`/`304`, clearing cached build promises on transient failure.
  - **Scoped & validated retained JS/CSS upgrade (`src/assembly-sql.ts`):** Scopes doc field names per assembly,
    rewrites only custom-element/host CSS selectors (supporting spaced operators) and `this.getAttribute`/`hasAttribute`
    reads without touching native HTML attributes, refuses ambiguous selectors/non-`this` reads, strips comments before
    scanning, preserves aliased `typed as <name>` and existing `catboat` bindings, handles any-order options `route()`,
    and syntax-validates carried modules before committing.
- Stage 8 of 0.4.0 (todos 243, 248, 258, 272, 288, 289, 293 fixed; preview check part of 271):
  - **Native browser ES modules & versioned snapshot routes:** Deleted the regex module parser (`src/script.ts`),
    `new Function()` script runner, and global `catboat`. Stored web components now run as native browser ES modules
    served from immutable version-snapshot URLs (`/code/v/<version>/<name>` with live hot-append fallback when a new
    script joins an open page, `/code/p/<pass>/v/<version>/<name>` for `?link=` guest pages via socket `codePass`, and
    `/code/try/<pass>/<name>` with CORS + `no-store` for Preview). Library modules and `frame.js` are bundled once in
    memory (`src/browser-modules.ts` + build-time `src/browser-sources.ts` macro) and served at `/_catboat/:name` via
    an import map, working identically in dev and `bun build --compile` single binaries with zero disk access (verified
    end-to-end with a compiled `blank` binary). Trial static checks use `Bun.Transpiler().scan()`, cycle detection, and
    in-memory `Bun.build()`, supporting default imports/exports, namespace imports, re-exports, and `import` inside
    template strings.
  - **Hardened Preview frame & pending-trial progress:** Preview (`src/an-assembly.ts`) renders in an opaque-origin
    `<iframe sandbox="allow-scripts allow-forms">` with a strict CSP (`default-src 'none'`, hashed import map,
    `script-src` restricted to `/_catboat/` and `/code/`, host stylesheets loaded by `<link>`, images/media restricted
    to `/file/` and `data:`, `connect-src 'none'`, `form-action 'none'`). Opening Preview while a draft's store trial
    is pending shows progress and disables Approve until settled; `src/frame.ts` installs `Relay` before dynamically
    importing `catboat-doc`, awaits both `opened` and module settlement, and reports undefined `<*-page>` elements.
    Verified in headless Google Chrome across hot-append (`desktop` + `words` without reload), `/dungeon`, script
    replacement reload, relative ES imports in Preview, and CSP blocking external `fetch()`.
  - **Retained 0.3.16 JS/CSS upgrade carry (`todo 288`, review 055 finding 1):** `upgradeRetained()` in
    `src/assembly-sql.ts` pre-flight refuses un-carriable pre-0.4 JS/CSS (`lightsail`, `Thing.names()/named()`,
    positional `route()`, positional `edits()`) before mutating, and automatically carries retained 0.3.16 `typed`
    imports (local shim), global `catboat`, bare `getAttribute`/`hasAttribute` doc field reads, and CSS `[field]`
    selectors to `data-*` — verified live against `store-0.3.16.sql` on `blank()`.
- Review 055 (`feedback/055-1599270.md`, `diff` lens on stage 7): findings 2–8 mended (finding 1's retained JS/CSS
  upgrade handling remains tracked on open todo 288 for stage 8):
  - Socket writes now require explicit `fields` and reject unknown top-level keys (`id`, `body`, etc.) before dispatch
    so a legacy/malformed edit can never become an empty insert (`src/catboat.ts`).
  - `examples/assemblies/lists.ts` strips multi-line `<input\n id="new-link">` invitation forms from Blank's Lists
    assembly and tests assert neither `new-member` nor `new-link` survives.
  - Updated MCP-served skill references (`.claude/skills/catboat/reference/{elements,page-and-routes,patterns,server,members-and-links}.md`),
    `docs/guide.md`, and `README.md` to match Stage 7's `data-*`, shared observer, `<form>`, `route()`, `app()`,
    `guest`, and `catboat/mcp` APIs.
  - `src/thing.ts` isolates `changed()` and `render()` exceptions per component (logging and dispatching `ErrorEvent`
    so Try preview frames still capture faults while sibling updates proceed) and drains pending `MutationObserver`
    records before flushing so connect + synchronous attribute writes coalesce into a single render.
  - `src/files.ts` uses `guest ?? s.guest()` so an explicit `guest: false` opts out even after a guest page registers.
  - `src/attrs.ts` deduplicates case-colliding field names last-wins so server HTML and live DOM updates match.
  - `tests/dom.ts` checks HTML implicit-submission rules (`canImplicitSubmit`) before dispatching `submit` on Enter, and
    `tests/bench/observer.ts` provides a reproducible Chrome benchmark with render counts (`tests/bench/results.md`).
- Stage 7 of 0.4.0 (todos 249, 251, 252, 254, 260, 267, 274, 281 fixed; non-stored JS/TS APIs part of 253 and forms
  part of 284):
  - **DOM `data-*` fields & single shared `MutationObserver`:** Every server field now maps to `data-<field>` (`key`
    stays `key`, removing the `on*`/`key` exclusions in `src/attrs.ts` and the `drawn` WeakMap in
    `src/catboat-doc.ts` — stale `data-*` attributes are removed while non-`data-*` attributes stay untouched). `Thing`
    watches every connected instance with one shared `MutationObserver` per `Window`, flushing all dirty elements once
    per microtask batch with a `changed(name, was, now)` hook and no `observedAttributes` on any `Thing` subclass.
    Benchmarked in headless Chrome before building (`tests/bench/results.md`: 1,000 things 29.9 ms vs 30.5 ms = 0.98×;
    5,000 things 29.6 ms vs 30.0 ms = 0.99×).
  - **Native `<form>` submissions & shadow `[hidden]`:** Removed `typed()` from `catboat/thing`; replaced all call sites
    in `src/` and `examples/` with `<form>` + `submit` + `required` + `FormData` + `sent()`. Added
    `<style>[hidden]{display:none!important}</style>` to `Thing`'s shadow root and removed all six per-element copies.
  - **Unified library TS APIs:** Renamed `catboat/door` (`src/door.ts`) to `catboat/mcp` (`src/mcp.ts`, export
    `mcp(s, instructions, file)` at `/mcp/:token`), `carried` to `guest` (`<catboat-doc guest>`, `s.page(..., { guest: true })`,
    automatically inherited by `files()` — fixing Japan's guest-photo 401), `members` option `said` to `owner`,
    `Thing.names`/`named` to `setName`/`nameOf`, and switched `app()`, `route()`, `Thing.edits()`, and `blank()` to
    options objects (`app(db, sql, { root, secret, owner, signIn, trail, files, mcp })` auto-wires trail, files, and
    MCP into `s.routes`). Added `doc.add(kind, fields, by?)`.
  - **Removed legacy shims & fixed README SSR phrasing:** Deleted `renamed()` / `lightsail` rewrites, the old
    `"id" in m || "body" in m` socket shim, `a-leftover` (pre-0.4 `.html`/`.md` leftovers are now refused on upgrade),
    and `blank:forward`; updated `README.md` to describe pre-filled `<catboat-doc>` elements rendered once in the
    browser by Web Components.
- Review 054 (`feedback/054-567a749.md`, `diff` lens on stage 6): all 8 findings mended:
  - Waiting DDL-only `.sql` files whose name is currently live keep `name = ''` in `catboat_assembly_code` alongside
    `<stem>.migration.sql` so approving removes old live views/triggers and reverting restores them.
  - Pre-0.4.0 stores containing any existing `*.migration.sql` file (live, waiting, or historical) are refused upfront
    before mutating because `*.migration.sql` becomes run-once in 0.4.0.
  - Rewritten waiting drafts (split DDL or renamed `*.step.sql` / `skill.sql`) advance `draft` and clear
    `catboat_assembly_seen` so stale `{ draft, version }` approvals and Try previews are refused.
  - Lost-instructions reporting parses static literal keys directly from `doc_instructions`'s 4th (`key`) projection,
    preventing unrelated CSS/SQL comments from disclosing dynamic row keys.
  - Retired 0.3.x SQL detection in `upgradeRetained()` uses SQL tokenization so quoted identifiers (`"doc_skill"`,
    `"link" ("token", "who", "label")`) and aliased joins (`from "member_links" m`) are caught.
  - `past()` in `src/sql.ts` refuses unclosed `'`, `"`, `` ` ``, `[`, and `/*` tokens so a file cannot consume the next
    file when concatenated; `remadeHead()` refuses non-`main` schema qualifiers (`temp.v`, `"temp".v`, `[temp].tr`) on
    views and triggers.
  - Stripped approved tables record `assembly <id>: <name> (tables)` in `catboat_forward`, and `blank:out` checks those
    records so upgraded step-free stores with stripped DDL are refused for file export.
- Stage 6 of 0.4.0 (todos 265, 268, 269, 270, 273, 287 fixed; stored names part of 253, retained SQL part of 288, and
  single-binary trial worker part of 293):
  - Assemblies now use `draft`, `version`, `tested`, `fails` (`null` pending, `0` passed, `1` failed), `seen`,
    `*.migration.sql`, `instructions.sql`, `{ approve: { draft, version } }` (rejecting omitted, `null`, non-object,
    stale, behind, pending, failed, or edit-combined writes), and `{ revert: 1 }` (rejecting non-1 or combined code).
  - `doc_assemblies` returns `code` and `replaces` as real JSON objects and `a-plan` returns `scripts` as a real JSON
    array, giving read-write symmetry (`{ code: read.fields.code }` is unchanged, single-file edits merge, `null` drops
    a file from the draft, `""` removes a live file on approval).
  - Renamed MCP tool `read_skill` to `read_instructions` and doc `skill` (`doc_skill`) to `instructions`
    (`doc_instructions`) across core, examples, tests, docs, and skills.
  - Removed the transitional `retained` bypass in `src/sql.ts` and enforced per-file `remade()` validation on every
    live assembly `*.sql` file in both trials and approvals (review 053, finding 6); split all example assembly tables
    and indexes into `*.migration.sql` files.
  - Extracted shared trial, guard, and upgrade logic into `src/assembly-sql.ts` (`src/try.ts` is now a 5-line
    entrypoint), replaced manual timeout kills with native `Bun.spawn` `timeout` + `SIGKILL`, added single-binary
    `CATBOAT_TRIAL=1` trial worker support (`/$bunfs/`), scoped `health()` in trials to app doc views and modified
    built-ins (omitting unmodified built-in noise), and added safe lost-instructions reporting (`instructions no longer
says: ...`, redacting non-literal keys).
  - Added atomic `upgradeRetained()` migration for 0.3.16 stores: pre-flight scans every live, waiting, and
    historical/revert-reachable assembly before mutating, refusing filename collisions, retired 0.3.x SQL (`member_link`,
    `link (..., label)`, `member_links.label`, `doc_skill`, etc.), and unclassified DDL with an actionable report, while
    splitting proven `create [unique] table/index if not exists` statements and renaming `*.step.sql` / `skill.sql`.
  - Recorded the multi-view `doc_instructions` alternative in `docs/deferred.md` (O).
- Review 053 (`feedback/053-e0133f1.md`, `diff` lens on stage 5): findings 1–5 and 7 mended (finding 6's per-file
  assembly boundary tracked on open todo 265 for stage 6). Japan and Northwind now distinguish an existing store
  (including an empty one whose starter rows were deleted) from a new store before creating tables, atomically
  recording the seed step on upgrade while keeping a failed fresh seed retryable; `members()`, `app()`, `trail()` and
  `remake.parts()` enforce `remade()` on public SQL callbacks as well as strings (leaving only an internal transitional
  marker for retained assembly SQL until stage 6); `remade()` accepts only persistent views and triggers so temporary
  objects cannot survive a remake; schema equivalence compares `pragma_table_xinfo`, all index origins/columns/sort
  direction/collation/partial predicates, grouped foreign keys, triggers and behavioural constraint writes (plus a
  negative check that detects a lost rule); static-app tests exercise 0.3.16 upgrades, empty-store upgrades, seed
  rollback/retry, and persisted `default` token generation across plain, encrypted and legacy `seal(...)` stores; and
  `docs/guide.md` documents that `blank:out` refuses stores with steps.
- Stage 5 of 0.4.0 (todo 265, library and static-app half): added `remade()` in `src/sql.ts` to validate that
  every-start SQL contains only top-level persistent `create`/`drop` statements for views and triggers (properly
  skipping trigger bodies including `case ... end`), and enforced it on library modules and static apps. Split library
  tables and indexes (`members`, `assemblies`, `trail`, `files`) and static app tables and seeds (`lists`, `cafe`,
  `northwind`, `japan`) into run-once `forward()` migrations; updated `examples/assemblies/{lists,northwind,japan}.ts`
  to import `<app>.tables.sql` directly without regex extraction; and added fresh-vs-upgraded 0.3.16 schema metadata
  and constraint-behaviour equivalence plus static-app upgrade and restart/no-reseed tests in
  `tests/core/forward-0.4.test.ts`.
- Review 052 (`feedback/052-03b69b5.md`, `diff` lens on stage 4): findings 2–10 mended (finding 1 tracked on open todo
  288 for stage 6). `present` migration now requires both the exact 0.3.x shape (`who not null primary key without
rowid`) and an existing pre-0.4 member store (refusing ambiguous bare tables and leaving app `present (who)` tables
  untouched); `checkNames()` validates `catboat_*` case-insensitively with object kind and owned-table columns, checks
  `members`/`approvers`/`auditors`/`trail`, runs inside trial workers (`src/try.ts`), and bare `catboat()` checks
  `link (token, who, agent)`; `linkTables()` explicitly excludes `catboat_session`; `plain()` handles case-insensitive
  and spaced calls and runs on unencrypted assembly steps; `copy()` clears both `catboat_trail` and historical
  `trail_entry` (todo 295 fixed); the café withholds customer links from front-of-house agents (todo 296 fixed);
  `src/door.ts`'s `file_path` description advertises the full `file:<sha256>.<ext>` name; and the upgrade harness runs
  in Blank's production startup order alongside Lists upgrade recovery tests.
- Stage 4 of 0.4.0 (todos 245, 259, 261, 262, 263, 264, 266, 275 fixed; SQL `encrypt`/`decrypt` part of 253):
  internal catboat tables, views, triggers, indexes and temp tables are now prefixed `catboat_*` (with migration steps
  from 0.3.16), while `member` and shared views (`asks`, `member_links`, `link`, `members`, `approvers`, `auditors`)
  stay unprefixed and are validated at startup alongside rejecting unknown `catboat_*` app objects. `catboat_link`
  uses `autoincrement` and column `member`; `member_links` and `link` use `(token, who, agent)` with `link` created
  last (`create view if not exists link`) so apps need no `drop view if exists link`; rotating a link writes
  `{ replace: 1 }` in place (`path` is read-only) so `agent/<id>` stays stable. Encryption adds SQL `encrypt()` and
  `decrypt()` (keeping `seal`/`unseal` aliases) and enforces encrypted writes via temp triggers on every table behind
  `link` (excluding `catboat_session`), keeping unencrypted databases plain SQLite (verified with standalone `sqlite3`
  on an upgraded 0.3.16 store). File names use one `file:<sha256>.<ext>` form across `catboat_file`, `/file/<name>`,
  `doc.href()` and the door while keeping `<sha256>.<ext>` behind physical storage, `PUT` answers `201` with
  `Location: /file/file:<sha256>.<ext>`, and `fileTables(db)` lets `examples/lists` enforce
  `item.file references catboat_file (name)`.
- Review 051 (`feedback/051-6848607.md`, `diff` lens on stage 3): both findings mended. `docs/guide.md` now shows a
  guarded `forward()` step and notes the pre-0.4 fresh-store guard obligation (todo 265), and
  `tests/core/forward-0.4.test.ts` covers rollback and recovery when bootstrap copying fails mid-transaction (todo 286).
- Stage 3 of 0.4.0 (todo 286 fixed; runner half of todo 265): `forward()` bootstraps a single `catboat_forward`
  history table atomically from `brought_forward` (preserving step names and timestamps, refusing a store with both
  tables), exports `record()` so assembly steps and trials write to the same history, and runs every guarded step once
  on every store including fresh ones. `docs/guide.md` and the server reference document `catboat_forward` and the
  0.3.16 upgrade boundary; `tests/core/forward-0.4.test.ts` covers all five starting states, failed-step rollback and
  recovery, assembly step recording, and sign-in with an existing 0.3.16 session.
- The 0.4.0 upgrade's harness (review 046, findings 3 and 14, and its minimum migration acceptance tests):
  `tests/core/before/store-0.3.16.sql` is a store as 0.3.16 left it (members, an agent member, agents' links and
  one past its end, an account and a session, approved, replaced, taken-away and waiting assemblies with a step, a
  file a note holds, and the trail), and `tests/core/forward-0.4.test.ts` starts it, fresh stores, the same with its
  links sealed, and without the trail and files and then with them, each twice, as strict as Linux: whole, no row
  pointing nowhere, every view read, no step run or recorded twice, each caller reading, writing and refused as
  before, and the file a note holds let out after each start. A take-back reaches 1's code past 3, and old.css past
  2 on the store as 2 left it. Sign-in by an account and a step that fails are still todos 286 and 288's. The stages
  of 0.4.0 that change the store add to it.
- Todo 206 fixed: a delayed turn checks the open pages once, before its views, and marks what changed if anyone left,
  where it checked them once for each view. `bun run bench presence --file` has the provider read a file at each
  check: a server write seen through ten views by 256 pages made 2,560 checks after its answer, and now 768 (the pages
  once for each of three 10 ms turns), 2,816 to 1,024 in all, and its last change arrived at 35.00 ms where it was
  54.82. The bench says the fewest and most checks later where runs take different numbers of turns.
- Todo 244 fixed: a write the store has kept is answered done, never refused, whatever telling it meets. A view whose
  query fails is logged by name and its docs are left behind, not stamped as asked, while other views' docs are told;
  the next write asks it again, and a delayed turn at the same write doesn't. What the turns after a write and
  the tick ask logs what fails and goes on, where an error there ended the process.
- Todo 246 fixed: a server told to stop by SIGTERM (a deploy, `bun --watch`) or SIGINT takes its stores' `.pid` away,
  as one that exits does.
- Review 050 (`feedback/050-7581167.md`, `diff` lens on stage 2): all seven findings mended. Finding 1: a view that
  fails is left out of a delayed turn only at the gen it failed at, so a write that mends it while a turn waits is
  told by that turn. Finding 2: docs asked and not kept by the store's transaction, or not all published, are put back
  behind as they were, and the next tick asks again. Finding 3: a pass that fails is owed to the next tick, a second
  later, not given up or spun on; a page whose link can't be checked is closed to come back (1011), and the other pages
  are told. Finding 4: the upgrade harness keeps every trail entry, so it neither ages out nor leaves an hourly sweep
  running. Finding 5: the harness takes no AUTH from the process, walks each caller's permitted and refused writes,
  fetches the file after every start, sealed too, compares both assemblies' code, and takes 2 back to reach old.css,
  then starts again; the line above says only what it holds. Finding 6: a signal takes away only this process's own
  `.pid`s, then leaves what follows to an app that listens for it, or, with none, gives the signal again so the
  process ends as the signal ends it, not with exit 0. Finding 7: the test of one check a turn sets the clock, and
  counts the checks of one turn and of three.
- Todo 247 (open): the CHANGELOG's first line says catboat; the blank template's `packageManager` and `engines.bun`
  wait for the release.
- Review 049 (`feedback/049-70d3bac.md`, `spec` lens) answers review 046 of the 0.4.0 plan. It measures three of
  046's findings (an approval that names neither number can't be told from one that does; `member` as a view refuses
  an app's foreign key and its trigger; the plan's census of fields doesn't run), and adds: approved code need not be
  translated by reading it as text where its stores are few and known (288); `member` stays a table an app points at
  (259); two of the plan's new names say something else (260); a database brought forward is still read by SQLite
  alone (263); and blank compiled as one program serves its page but not its preview's script (todo 293, open).
- Todo 294 (open): a write is to be a JSON Patch (RFC 6902), from a page and at the MCP endpoint alike, where it is a
  message of catboat's own whose edit is a merge (RFC 7396, by SQLite's `json_patch`, which stays as how the library
  may apply one). It changes what runtime 6 to 8 give and take, so the spec says it first, with what is still to
  settle named on the todo. Todo 287's approval is then the patch's `test` of the draft and version shown; its shape
  `{ approve: { draft, version } }` stands until 294 is built.

- Review 048 of the example assemblies opens todos 290–292. Adding a pattern can widen the audience of
  existing instructions, Bookings accepts impossible dates, and Aisles leaves agents with the old item description.

- Review 047 (`feedback/047-de4b685.md`, `diff` lens on spec's retirement): both findings mended. Finding 1: the
  agent member's badge, tested only by spec's page, is tested again in core's member test: an agent invited is drawn
  with the label `Agent` and a drawing apart from a person's, and its name copies its whole `/mcp/` link and says so.
  Finding 2: todo 282 notes that eight observers remain in `examples/` and the joins left are Northwind's; todo 285
  says it is the runnable references to `examples/spec` that went, not the historical ones.
- `examples/spec` is retired (review 046, finding 19): it repeated lists' shape, and its tests, `bun run spec` and
  `SPEC` go with it. Coverage of `src/` stays whole without them. Deferred 24 no longer applies, and 83 keeps only
  Northwind's datalist. The dungeon is promoted: `bun run blank:dungeon <door>` writes it into blank, and the README's
  examples are split into apps built in code and apps grown in blank. The guide, `CLAUDE.md` and `.env.example` name
  japan (`JAPAN`). Todo 285 stays open for the rest; todo 288 notes the inventory of the local blank store (no code)
  and of `examples/assemblies`.
- Review 046 (`feedback/046-b40ad77.md`, `spec` lens on the 0.4.0 plan): todos 286 to 289 open. `docs/spec.md`
  adds the breaking-release rule; 0.4.0 targets upgrades from 0.3.16 databases, keeps `member` as a real shared table,
  uses `file:<sha>.<ext>` publicly with existing physical storage keys behind the adapter, adopts
  `{ approve: { draft, version } }`, and retires `examples/spec` first.
- Todo 285 open: align the examples portfolio with current capabilities (`sort`, public `anyone` and named file downloads, `catboat/trail`, `AUTH` sign-in, presence, `blank` assemblies showcase, and `japan` in `docs/guide.md`) and resolve `spec`'s overlap with `lists`.
- The guide and the door's modelling and patterns references show how a command can join an open desktop.
  A story test counts words in an unfinished note across approval and checks the command again on a fresh page.
- Review 045 records a preview reporting failure while the revised draft is still being tried (todo 258 open).

- Review 044, of each layer against the platform's own way (`approach`): todos 248 to 254 open. A script kept in the
  store is read by a reader of catboat's own where the browser has modules (248, deferred 82 brought back); a field
  named as one of HTML's own attributes acts as it, and nothing says so (249); a holder says again what it holds
  (250); a field left out of `observedAttributes` never draws its thing again, and nothing says so (251);
  `typed()` beside a form's submit (252); catboat's own words in a builder's references (253); and the README's
  "server-side rendered" (254). Each todo says its direction: a field as a `data-` attribute, a thing drawn again
  when any of them changes, and a form in place of `typed()`, as one change (249, 251, 252); a script kept in the
  store as a module the browser reads (248); a holder naming what it holds by kind and key (250); one word for one
  thing in the guide and the skill (253); and the README saying what arrives (254). Read after for the same fault
  elsewhere: the tables a view's part reads are worked out from SQLite's bytecode where `tables_used()` says them
  (255, open); what is known only by an error's words is a limit kept (`docs/deferred.md`, N, 256); and the skill's
  references are trimmed by pattern before the door says them (257, open).
- Review 044, part two: the same question asked of who's in, the building loop, files, the trail, the door, the
  server's own interface, the five apps and the builder's references. Todos 259 to 284 open. Names with no fence:
  an app's names share its store with about fifty of catboat's own, to be `catboat_…` where they are catboat's
  alone and listed where an app speaks to them (259), and one name stands for several things in the library's own
  interface (260). Said twice: a table and its step (265), a file's two names (275), an assembly as written and as
  read (269), what joins the trail, files and the door to an app (267), the approval's code and the trial's (273).
  Failing without a word: a link's `label` deciding whose it is (261), the table read for the view (262), a link
  kept unsealed (263), another's words lost from `skill.sql` (268), a page whose names disagree (271), a page with
  no line for a refusal (276), a control `hidden` doesn't hide (281). And the rest: a link replaced by any write to
  `path` (264), a default view replaced two ways (266), a trial's failure said only in a sentence (270), Try's
  frame made from text (272), what a store from before held handled at every read (274), the door beside MCP's own
  (277), a public file sent whole each time (278), the trail's limit and the QR dialog (279), what the shared
  stylesheet asks unsaid (280), two docs joined in script (282), a trigger counting letters and saying each field
  twice (283), and the examples doing one thing several ways (284).
- The words of review 044's finding 6 are settled, on todo 253: where a newcomer arrives with a word, the documents
  and the code use it (database, MCP endpoint, render, migration as a change run once, sign-in link and token, test
  and preview, revert, live, encrypted, the app's version and an assembly's draft, sort order, members, nested with
  parent and child, owner, instructions, guest page); a refusal stays, said once as a validation error; doc, who,
  thing, kind, key and fields stay, each said once with its nearest common word. Nothing is renamed yet: the spec's
  Words, its body and the code change together, in the version that changes what a store keeps.

## [0.3.16] - 2026-12-18

- A page runs the web components as modules run: the `code` doc holds a plan (`a-plan`: each script's name in its
  place, the assembly its code is from, and the app's turn), and the page runs nothing until the plan and every
  script it names, with that code, have come; then each in its place, after what it imports, in the order it
  imports them, and each once. Before, a script ran as soon as what it imported had run, so a.js importing c.js,
  then b.js, then c.js ran b, c, a, where modules run c, a, b. A script importing one that isn't there, in a
  circle, or one that failed doesn't run, and says so. Try's bar shows the order the scripts ran in. An open page
  told a new plan runs only what follows what it ran, unchanged; a script replaced, taken away or imported in
  another order loads the page again, once, and runs none of the new plan first, where before a script taken away
  left what it did and new scripts ran on a page already being loaded again. A take-back puts each name back where
  it stood (`assembly_code.since`, kept at approval), where before it came in last; an assembly may give its names'
  order (`places`), and `blank:out` writes it beside the files (`places.json`), so `blank:in` carries z.css before
  a.css into a fresh blank; a folder without it comes in by name. A name's place is now after every name
  everyone's, by name within an assembly, one view (`assembly_place`) saying it for approval and Try alike. A store
  from before is brought forward by a step, a name it took away put back where every name then stood. The page
  tests load a page again in a window of its own (`tests/dom.ts`, `loaded`), as a browser does. Review 040: todos
  223, 224 and 225 fixed.
- Review 043, of the library whole and the blank template: todos 240 to 242 fixed, 243 to 247 open.
  `write_assembly` and `undo_assembly` now require the writer to be in `asks`, so a non-member link (a customer's or
  guest's) cannot inject code into a waiting assembly (240); `made()` and `serve()`'s approval wrapper run steps,
  remakes and trial resets only when an actual pending assembly was approved, so a non-member or bogus key runs no
  step and bumps no schema version (241); and assembly trials run in a child process (`src/try.ts`) killed with
  `SIGKILL` on timeout (5 s default, scheduled asynchronously at start, with `Try` refusing untried or failed
  assemblies and `fit()` redacting doc-evaluation errors), so a non-terminating query fails cleanly without burning
  CPU or hanging the server or restarts (242). Open: frame egress policy
  (243), post-write query errors (244), reused agent `who` (245), `.pid` cleanup on signal (246), and release edges
  (247).
- The [modelling skill](.claude/skills/modelling-catboat/SKILL.md) starts from people's stories, the map and the
  Words, covers editable structure definitions and walking both write orders of concurrent edits (tested on PDB's
  1997 brief through Blank's door), and `read_skill` takes an optional `name` for references the server lists by `#`
  heading. Blank keeps `src/assemblies.md` in `read_skill`'s first answer and lists `modelling`, `query`, `writes`,
  `elements`, `page` and `patterns` by name (stripping YAML frontmatter and repository-only paragraphs), leaving room
  for an app's own words; named app skills in `doc_skill` are deferred (`docs/deferred.md`, 239). Review 042: todos
  233 to 238 fixed.
- An approval is of what was shown, on the app as it was shown. An assembly keeps the app's turn it was written
  against (`against`); Approve sends the turn it was shown on (`seen`) and is refused where another was approved
  since, where before a person's old approval of a proposal went through once its retry passed and replaced what had
  just been approved. One the app has moved past is approved only by a person who has tried it in a frame on the
  app as it is (`assembly_seen`). A frame open when another is approved says so, approves nothing, and offers Try
  again. An assembly's number is never given to another (`autoincrement`, by a step that makes the table again),
  as a withdrawn one's was given to the next written. Its row says what it adds, replaces (and from which),
  takes away and runs once, and what has changed since it was written. An agent is told a step runs on the rows
  there are when it is approved. Review 040 (of `docs/blank-spec.md`): todos 220, 221, 226 and 227 fixed; 223 to
  225 (imports first, an open page after an approval, positions through a take-back and a folder) open.
- Styles and web components stand in the order their names came in, then by name within a turn: a page opened
  fresh and a page open through the approvals draw the same sheets in the same order and run the same scripts in
  the same order, where a fresh page put them by name (`z.css` approved before `a.css` came after it). A name
  replaced keeps its place; one taken away and written again comes in anew. Migrations still run by name. A store
  from before keeps its order by name until the next approval (`assembly_live.since`, by a step). The page tests'
  happy-dom upgraded waiting elements in reverse, where a browser upgrades them in the page's order: they are put
  in order. Todo 222.
- The `code` doc says each thing's place (`sort`), as does `assemblies`: asked for three or more pages at once, a
  doc lost the order its view gave, and a new script was told before a new style. A style's sheet is drawn inside
  its `a-style`, so a page back after a style was taken away and written again draws the sheets in the doc's
  order, where moving the elements drew them in another; and the place is in the doc's `rev`, so such a page is
  told it. An assembly written again while its frame is open lets go of its copy before it is drawn again, where
  its frame was answered no; a frame counts a doc it is refused as a failure, where it said the page runs over
  nothing; a frame closed, or out of date, before its script came isn't drawn. The step that makes `assembly`
  anew quotes the names it drops; `changed` reads an unknown `against` as 0; `assembly_seen` is cleared with its
  assembly or member as `assembly_code` is. The frame's page has a test of its own. Review 041: todos 228 to 232
  fixed.

## [0.3.15] - 2026-12-17

- A file a doc comes to hold while a sweep waits on its store is kept: the sweep copies its bytes to a staging key and
  records `sweeping_file` before taking it away, serves from staging while gone, and puts it back (on this sweep or
  the next if a write fails or stops) when held again. An upload waits for any sweep before checking quota, and
  concurrent uploads of one file share one reservation and wait on one store write (while distinct files count against
  what their keeper may keep unheld). A page with a doc open is told a write by another
  connection though another page opens the doc first, where the second page's opening took the change unheard. The
  door asks again whose a link is once a message has come, so one replaced while it was on its way opens nothing. The
  README's backup with `cp` could miss the last writes, which SQLite's write-ahead file holds: the guide says how a
  store is backed up, stopped or while it runs (`vacuum into`), and restored. The guide says a doc opened is told its
  top whole, in one message. Review 039, findings 1 to 6.
- [docs/sign-in.md](docs/sign-in.md) consolidated into one current plan (including optional `GOOGLE_HD`, `catboat/iap`,
  and organisation lock-down), the finished `docs/12/` research archive removed (preserved in git at `v0.3.14`),
  `docs/presence.md` moved to [tests/bench/presence.md](tests/bench/presence.md) beside
  [tests/bench/results.md](tests/bench/results.md), [docs/deferred.md](docs/deferred.md) synced with built work
  (`catboat/trail`, batched asking, provider `/out`), and [todo.jsonl](todo.jsonl) references refreshed.

## [0.3.14] - 2026-12-17

- A provider is `{ cookie, who, out?, routes? }`, where it was one function, so signing in with another's account
  can be added without the library's own code changing. `who` is asked at every message and before each publish, and
  answers from what is kept here, never waiting; where someone signs in, which may wait on Google, is `routes`, added
  to `s.routes` with none replacing `/out` or `/live`. A session is read from the provider's own cookie alone: an
  address (`?link=…`) gives none, and `/in/<link>` signs nobody in unless the provider says what it does. `/out`
  ends the session by `out` and closes its pages with nobody writing. Review 035, checks A and F. What is left is
  todos 208 to 210: an invitation's end and who took it, guests, and Google.
- Signing out closes the session's own pages itself, then waits for the provider's `out`, which may now wait. The
  pages were closed only if `who` stopped answering for the session, so with no `out`, one that failed, or one that
  waited, they stayed open. A cookie that is nobody's closes nothing and checks no other page. A provider's cookie
  name no browser keeps stops the start, where it failed at sign-out. `secure()` takes a request made over https
  as secure whatever its `x-forwarded-proto` says, and reads the header in any case. The guide says what a
  provider's routes may replace, and a test starts `blank()` with a sign-in. Review 037, findings 2 to 6.
- Someone can sign in with another's account (`catboat/sign-in`). A sign-in is its routes, `/sign-in` first, and
  the last ends with `signedIn(req, account)`; catboat keeps the session, so every check on a session is catboat's
  whichever sign-in proved it. A session is one browser signed in, a row of the store (`member_session`) holding the
  hash of its cookie's random value. Taking the row away ends it, so a cookie, and any copy of it, can be made void:
  `/out` ends this browser's, replacing a member's link ends all of theirs, and removing a member ends theirs and
  their account. A session lasts 30 days. An account is a member's once their invitation, their own link, is
  opened before they sign in (`member_account`), and the first member's is `ROOT_TOKEN`. A sign-in needs neither the store nor the running app, so it was made a function of the settings
  alone. Todo 207, and review 037, finding 1. A page with no session still says to come in by a link (todo 211);
  there is no idle limit (todo 212), and a member can't see their sessions to end one (todo 213).
- A sign-in that names no account (an empty issuer or subject, or none) binds nobody, where it bound `""` to the
  member invited, or failed with a 500. A new `ROOT_TOKEN` ends the first member's sessions, as a replaced link
  ends another's: their link can't be replaced from the page. A link past its end is no invitation. `/out` asks
  the provider to end a session only if it is someone's or a page holds it, and closes its pages after the provider
  has, so a page opened while it waited closes too. A sign-in whose routes aren't an object is refused in words.
  Review 038, findings 1 to 5.
- A sign-in is installed by a setting: `AUTH` names a module, a package the app has installed or a file of its own,
  whose default export makes a sign-in from the settings, and `app()` takes it, so every app it starts (`blank`
  too) does, with no code of the app's changed. Unset, or `links`, a person's link signs them in. A name that can't
  be loaded or makes no sign-in stops the start, and nothing falls back to links. It is todo 208's `AUTH`, built.
- The bench is kept and is no step of a change. [CLAUDE.md](CLAUDE.md) no longer asks for a baseline and a repeat
  run before a performance change, and the gate never ran it. `bun run bench` and `tests/bench/` are as they were.

## [0.3.13] - 2026-12-17

- `bun run bench presence` counts checks as pages leave together and times delivery to the
  pages that stay. The [bench](tests/bench/presence.md) keeps the comparison for changes to come.
- A page replacing its own link stays in even when someone else leaves during the same write.
  Catboat finishes checking the other pages before checking the survivors again, so a group
  leaving together costs one more pass (review 035, finding 4, todo 202). Review 036 read that
  fix and found it holds. Its one finding is todo 206: a delayed turn checks every page once for
  each view, which costs nothing measurable by link but would cost a provider that reads a file.
- `catboat()` can ask a provider who is using a browser, so changing how members sign in leaves the
  app's rules for reading and writing alone. Links remain the default and still open the door for agents.
  If the provider throws, the affected page closes. A write already kept still reaches the other
  pages allowed to hear it. The [spec](docs/spec.md#7-the-websocket) covers both ways in (review 035,
  findings 1 and 2, todos 203 and 204).
- A page whose link has expired closes before it hears a delayed change or gets an answer to
  even a malformed message (review 035, finding 3, todo 205).
- Todo 12 is closed, and no more scaling is built for it. Catboat is for small groups, and with 1,000 people each
  holding a list open a write is answered in 1 to 2 ms (0.3.1). What is left, asking only the docs a changed row is
  in, is deferred under 12 (`docs/deferred.md`, A) until an app has more than a few hundred pages open at once, or a
  doc that many share.

## [0.3.12] - 2026-12-16

- Review 034 (Gemini, of `a068b45`) and its four findings mended. An assembly's SQL is refused, tried or approved,
  where a statement begins `end` (a trigger's own `end` aside), `savepoint` or `release`: `end; savepoint s;` kept
  what it had written though the approval was refused after it (todo 198). Or `pragma`: some set the server's SQLite,
  for the live store too (todo 199). Or a comment `/*` is left open, which took in the assemblies' own rules run after
  it (todo 200). `SWEEP_FILES=Infinity` stops the start, as any other number of days that isn't one does; and
  `docs/create.md` speaks of live blank no more, and lists `SWEEP_FILES` among the template's settings, which a
  release now puts in its `.env.example` (todo 201).
- A plan for signing in with an organisation's accounts and their second factor, in place of a link (`docs/sign-in.md`,
  196 in `docs/deferred.md`). It keeps who someone is in a file of its own, as an approved assembly's SQL can open a link,
  or make one. No code is changed.
- An assembly's SQL reaches no file but the store it is run on (todo 197). A draft is run on a copy in memory before anyone
  approves it, and its SQL could `attach` the live store by its path, write to it, and take its views away; or end its
  transaction and write a copy of the store to a file. A statement that begins `attach`, `vacuum`, `begin`, `commit` or
  `rollback` is refused now, tried or approved. What was approved before is run at a start as it was. SQL is read past its
  quoted words and comments in one place, `src/sql.ts`, where a view cut into its parts took `/*/` for a whole comment.
- A file no doc holds is kept for good, where it was swept after a day: something uploaded and not yet used was gone
  the day after. `SWEEP_FILES` (`.env.example`) says how many days one is kept before it is swept, and what isn't a
  number of days stops the start. An app that relied on the sweep has to say it. The 64 MiB one person may keep that no
  doc holds is as it was, so with no sweep it is reached, in the end, by files replaced or let go of.
- The `live` branch is gone: nothing is served from this repository now. What runs on Railway is made from the blank
  template. A release is three steps, not four, and the verify workflow runs for `main` alone.

## [0.3.11] - 2026-12-15

- Review 033 (Claude, of `d12d9e9`): no findings.
- A file is saved by the `name` its doc says beside it (`json_object('file', file, 'name', name)`), with the file's own
  ending, where it was saved as 64 hex digits (todo 189). It is sent in `content-disposition`, made fit for a header, and
  whole in `filename*` (RFC 6266). It is the name said to whoever is given the file: a member's own doc's, or the one
  said to `anyone`. Under two names in one doc, it is the first in order. A doc that says no `name` is answered as it
  was; one that already says a `name` beside its file has it used, with nothing to change. `s.called` answers it.
- `blank()` takes `{ max }`, the most bytes one file may be, as `files(s, store, { max })` does: an app started by it
  could keep none over 8 MiB, and had no way to say otherwise (todo 194).
- A PDF is still taken down, not shown in the browser, and why is said: deferred, as 195 (`docs/deferred.md`, F).

## [0.3.10] - 2026-12-15

- A file that a doc says to `anyone` is given to whoever has its address (`/file/<sha256>.<ext>?doc=…`), with no link,
  so an app can share a leaflet with someone who isn't a member, by its SQL alone. It is `no-store`, not kept
  for a year as a member's is, so it stops being given once the view stops saying it. `anyone` reads files and nothing
  else: a link an app's `link` view says is `anyone`'s opens nothing. Any other file is answered as it was. A file taken
  down is still named by its hash: deferred, as 189 (`docs/deferred.md`, F).
- Review 032 (of the above), its four findings: a public file is `no-store`, where `private, no-cache` left a copy in
  the browser and sent it whole each time all the same (todo 190); `anyone` is said in the `catboat` skill's
  `reference/query.md`, which blank's door serves too, and not in `src/assemblies.md`, in
  `reference/members-and-links.md`, and under Files in `docs/spec.md` (192). Two are limits kept, in
  `docs/deferred.md`, F: `doc_code`'s rows for `anyone`, which nothing reaches (191), and a view asked by whoever has no
  link (193).

## [0.3.9] - 2026-12-14

- Review 031 (of `b455a01`, an app grown from blank) and its addendum, all five findings mended (todos 184–188):
  `touched` tracks `(name, op)` with its O(1) trigger guard and drains prior touches before `write()` so staged no-op
  writes (insert into a staging table, zero real rows changed, delete from staging table leaving it empty) throw
  `Unchanged` without firing recorders, while deleting the last row of a real table (184) and staged writes into
  unwatched virtual tables such as FTS5 (188) still count as real changes and tell open docs; `src/page.css` wraps
  `catboat-doc > *, catboat-doc [key] [key]` in `:where(...)` so app element rules override it cleanly (185);
  `.claude/skills/catboat/reference/query.md` notes that `not null` must be left off a column guarded by a named
  check (186); `.claude/skills/catboat/reference/writes-and-rules.md` notes that `raise(abort, …)` accepts any SQL
  expression with a row-naming example (187).
- Fixed the flaky `tests/blank/clock.test.ts` socket race on Linux by waiting in `beforeAll` for the initial `members`
  presence update (`present="1"`) to arrive after the socket opens (todo 174).

## [0.3.8] - 2026-12-14

- Review 030 (of `2d0c90c`), all four findings mended (todos 180–183): removed `redial()`, `live`, `onCarried` from
  `src/catboat-doc.ts` and `tests/core/carried-redial.test.ts` so in-flight writes are never dropped, keeping the
  server-side `HTMLRewriter` selector (180); removed `wide()`, `inspect()`, and the trial note from `src/attrs.ts` and
  `src/assemblies.ts`, restoring `twice()` (181); restored `JSON.parse(this.getAttribute("shippers") ?? "[]")` in
  `.claude/skills/catboat/reference/elements.md` beside the held-things guidance (182); scoped `README.md`'s closing
  statement explicitly to `blank` and recorded `tsconfig.json`'s `"exclude": ["docs/movie/build"]` (183).
- `Thing.edits()` holds the submitted value in its input while the write is in flight instead of snapping back to the
  previous attribute value over network latency, restoring the doc's value once the write settles (todo 177).
- `docs/guide.md` and `.claude/skills/catboat/reference/elements.md` explain when a JSON list belongs as held child
  things rather than one attribute (todo 178).
- Carried pages (`s.page(..., { carried: true })`) stamp `carried` onto every `<catboat-doc>`, including route-filled
  docs without an initial `doc` attribute (todo 179).

## [0.3.7] - 2026-12-14

- `blank`'s audit trail is off by default and enabled only when `TRAIL=1` (keeping default `blank` free of
  `trail_entry` and the Trail button).
- Review 029 (of `21715df`'s uncommitted `TRAIL` flag), all four findings mended (todos 175–176): `blank` enables
  the trail only for `TRAIL=1` so `false`/`off` stay off (175); `docs/guide.md` documents that turning `TRAIL` off
  drops the views while preserving existing `trail_entry` rows unswept (176); `blueshed/blank`'s `.env.example` and
  `railway.md` updated for `TRAIL`; CHANGELOG line kept free of conversation quotes.
- The clock's test, that its page hears nothing as it ticks, failed once on Linux and passed again: todo 174.

## [0.3.6] - 2026-12-14

- The README says who builds catboat (Peter: "we should be honest that half the time you code and gemini reviews and
  then gemini codes and you review"), and 0.3.5's line for review 028 says Gemini mended it.
- blank's corner on an app's own dark page: the Trail and Assemblies buttons, and Copy, drew the page's light text
  on a white pill, unreadable; each now says its own words in `CanvasText` on `Canvas`, as its panel does. On a phone
  a panel spans the screen under the corner, where hung from its button it ran off the left edge.
- What blank's door says of the look: a dark page says `:root { color-scheme: dark; }`, so page.css and blank's
  corner (`#assemblies-btn`, `#trail-btn`) draw on a dark `Canvas` too, and the page leaves the corner room. An app
  grown from blank on 0.3.5 mends its own corner so, by an assembly.

## [0.3.5] - 2026-12-14

- Presence in `members` (Peter: "can we have presence in members too in this commit?"): `catboat` tracks each
  connected `who` in `present (who)` on first socket open and last socket close (cleared at start), exposed as
  `present: 1` on `a-member` in `members` and drawn as a green dot on `a-member` rows and online avatars in
  `the-members` strips.
- An audit trail (`catboat/trail`, `catboat/a-write`, deferred todo 6; Peter: "Let's plan audit trail"): an opt-in
  module that records every committed write in the same transaction (`s.recorded`), with a snapshot of who wrote and
  by which hand (person or agent, surviving link rotation and member removal), assembly `code` summarized by file
  name, configurable `maxFields`, `redact`, `limit` and `keep` retention, and a read-only `trail` doc visible to
  `auditors` (Root by default). Wired into `blank` behind a **Trail** popover at the top right, shown only to
  auditors once writes exist.
- What blank's door says, read whole as it is served (Peter: "Are we being sloppy?", then "Yes, make all three"):
  a rule is tested through the door only once a person has approved its assembly, for until then its docs are only
  on the trial's copy and in Try's frame (it said "once it is tried"); the desk-layout example is `home-page`'s, not
  the dungeon's; `@import "catboat/page.css"` is said as an app of its own's; the repository's files, commands and a
  todo are left out or said in words. The door cut each reference's first paragraph with its contents, the
  JavaScript note among them: it cuts the contents and the repository's own paragraphs alone, and a test holds both.
  `releasing-catboat` makes a version only once its review is mended, and once the door's words, if they changed,
  are read as served and checked against the code.
- Review 028 (Claude, of 497428c: the audit trail, presence, and the door's words; Peter: "do a review 028", then
  "let's fix 2 - 6"): all six findings mended by Gemini (todos 168–173): an add keeps the key of the thing it added
  when exactly one newly appears to its writer, else `null` (168); `blank` caps `trail_entry`
  (`keep: { rows: 1000, days: 90 }`) and `copy()` clears it on assembly trial copies (169); presence renamed from
  `here` to `present` (table, `members` field, parts) and documented in `docs/spec.md` runtime 7 (170); `present`
  created only in `src/members.sql` (171); `a-write` formats timestamps in the reader's local clock via
  `toLocaleString` (172); `member_colour` in `src/members.sql` defines a member's colour once for `members`,
  `doc_assemblies` and `trail` (173).
- What blank's door says, read as served for this version: the query reference no longer tells blank's agent of
  `bun run bench`, a command it can't run; that is said in a paragraph of the repository's own, which the door leaves
  out.

## [0.3.4] - 2026-12-13

- On Linux, the dungeon's held pieces arrived as text, not things: its view put a subquery in `json_object`
  without `json(…)`, which the query reference says to do, and macOS's SQLite (3.54.0) let pass while Linux's
  didn't (3.54.1, as Homebrew's shows it too). The gate on Linux had failed since 0.3.2, and 0.3.2 and 0.3.3 were
  tagged so; `releasing-catboat` now looks at Linux before a version is made.

## [0.3.3] - 2026-12-13

- Blank's template has a version, the catboat it is on, and both move together (Peter: "you put no version
  number in blank package.json and we have to bump it"): `docs/create.md` says each release takes it to the template,
  which Railway tells every deploy from it.
- How a version is released, in order, is a skill of its own, `releasing-catboat` (Peter: "we obviously need a release
  command in the CatBoat repo that tells you how to release this complex process"): the version and its tag, pushed,
  the blank template moved to it and walked as a visitor, and `live`, each on his word.

- What blank's door says, from Gemini reading 0.3.2's `read_skill` cold through blank (Peter: "Yes, make all four"):
  the door leaves out each reference's contents and gives a link as its words, for an agent there follows neither,
  and a test holds the door's words with the references under 40 KB, for a client read no more than about 45 KB of
  them, and the app's own go after; testing a rule through `s.write`, and `s.around` with `No`, are said as an app
  of its own's, an assembly's rules being its SQL; page.css's desk layout is said (`body` a grid at most `--page`
  wide, `--nav` and the rest, where a page's `<main>` stands in the narrow one), with how a page of one wide thing
  takes the width; a code's name is said (lower-case letters, digits, dots and hyphens, ending `.sql`, `.js`,
  `.css`, `.html` or `.md`), and that a later assembly holds only the names it adds or changes; a person's who
  is a number, an agent's words, and neither is read apart.

- Review 027 (Gemini, of 02cc54f), its one finding mended, none left a todo: the name rule said a code may end in
  `.html` or `.md`, which a new assembly is refused; it says `.sql`, `.js` or `.css`.

## [0.3.2] - 2026-12-13

- Blank's door tells an agent how each part of an assembly is written: after `src/assemblies.md`, the `catboat`
  skill's references for the query, writes and refusals, elements, and the page, which it named and never served.
  Gemini, growing an app with only the door, found `Thing`, `define`, `template` and how a web component writes
  named but not said (Peter: "At runtime the agent only has the documentation provided by the mcp server"). The
  references are written for that reader too: their examples JavaScript, what is the repository's said as its; a
  view's `sort` and `catboat/qr` said, which they hadn't. And a new one, patterns (a game, a board, a log), from
  what the dungeon Gemini grew had to work around: a board of things holding things, a move and an event, what is
  said once, and every page on a phone (Peter: "your game should work on the phone too").
- An eighth pattern, a dungeon (`examples/assemblies/dungeon/`, `bun run blank:pattern dungeon <door>`), written
  from what the door serves and nothing else, as the patterns reference says (Peter: "Would you like to write a
  dungeon assembly that would be perfect?", and "In examples"): each person a hero who sees as far as their light,
  on a board of squares holding what stands on them, the chamber they are in its heading; an agent its master, who
  sees all, and whom a person may whisper to. From Gemini's dungeon, read again for what it did well (Peter: "Don't tell me
  gemini did clever things and you ignored them"): the chamber as the board's heading, a whisper to the master, a rogue
  who picks locks, torches and the campfire on the board, a refusal that says where the key is, a fight that says what
  is left, a chest's draught, a natural 20 and a fumble, the tale's lines by what they tell, each square saying what a
  tap does there, R to roll, and a legend. Tried in blank at a desk
  and at 375 px. What it taught is in the reference: one step at a time, a page's own `<dialog>` given its look,
  and the part names page.css styles.

- Review 026 (Gemini, of 963eb93), each finding mended, none left a todo (Peter: "please address feedback 026"):
  - the dungeon's keys were read from the event's target, which a field in a shadow root (who's in, a name being
    changed) reaches the page as its host: typing W, A, S, D or R there moved the hero. The page reads the event's
    path, and the patterns reference says so;
  - the dungeon's rules: the master helped a fallen hero up as the member it stands for (refused: it writes their
    `hp`); a whisper to an id that is nobody, a piece or a square written with nothing, a piece put off the board, and
    beginning again with more heroes than the hall holds, each fell to SQLite's words or put a piece nowhere: each is
    refused in the dungeon's own, and the hall goes on past the Entry Hall as it fills; a hero the master moves sees
    where they are put; the master puts nothing on a torch or the campfire, nor a sprite there is no picture for; a
    square written as it is is "nothing changed";
  - the door's words: a step runs before the migration, so it makes the tables it fills (`src/assemblies.md` and the
    patterns reference); a view is asked for many docs together, never cut by `limit` (the query reference said one
    who at a time); `catboat/qr`, and `catboat` in reach without an import, are said; a link to the blank reference,
    which the door doesn't serve, is said in place; a field named as an HTML attribute acts as one and stays so, not
    "not yet: todo 76";
  - on a phone, what to say stays in its place under the table, not kept at the screen's foot over the pad; with the
    socket lost, the whisper box steps aside and the pad and the table dim;
  - the page writes each thing through its doc, not by an element's own `write`; a step that throws frees the next;
    no `<img>` with an empty `src` before I step in; an item or a trap isn't told with strength; a locked door says
    so; and the page has a test of its own in happy-dom (`tests/blank/dungeon.test.ts`);
  - the art's sprites are made into addresses once, its one export `spriteUrl`; its d20 is on the Roll button.

## [0.3.1] - 2026-12-13

- The rest of `docs/12/design.md`, its first two steps (Peter: "fine", to finishing the plan): a write by another
  connection is seen after a write is told, and catboat's own writes still taken (todo 155); a write finds its thing
  by the key's index, asked as the number its words say and as the words (159); a doc opened is told whole, in one
  message (156); a page finds each thing told by an index of its doc's things, not by looking through them (157);
  and a page filled by the server is asked once, its socket's open using what the fill asked where nothing has been
  asked or written since (158).
- A doc's view may say each thing's place, as a sixth column `sort` (`docs/12/design.md`, its third step). The doc is
  opened and filled in that order, whichever part of the view says a thing; a thing whose place changes is told
  with the thing it now comes after, and the page moves it there; one whose place is kept isn't moved, though it
  moves from one part to another (`tests/core/sort.test.ts`).
- A write is answered once the writer's own open docs are told (`docs/12/design.md`, its fourth step). If 32 or
  fewer others are behind, they are told before it too; more, and they follow a view at a time, for 10 ms a turn,
  a doc behind on many writes asked once (`gen`, one counter: each part of a view is stamped with the one it
  was last written at, each open doc keeps the one it was last asked at). Asked together, a view's part is joined
  to the docs being asked (`asking`, a temp table), not to every one open; and of the ways to ask (alone, joined,
  joined and by who first) the quickest each has been seen to be, for the view and the parts asked, is taken, each
  way tried once (bookings at 1,000 people asked together took 22 s as it was asked before, and takes 2). While a doc is open, a write by another
  connection is seen within a second, and a part that may read the clock (`current_time` and the like, or a date
  function: `explain` doesn't say what one is asked of) is asked again each minute. `bun run bench`, 1,000 people
  with a list open: a write is answered in 1 to 2 ms where it was 15 to 104; every doc is told in 12 to 106 ms (the
  bench waits for `behind()`, how many are still to be told, to be none). `tests/bench/results.md` is run again.
- An assembly's trial says, in `tried`, how each doc view of the store after it is asked (`docs/12/design.md`, its
  fifth step; `health` in `touched.ts`), and fails nothing for it: each view's parts, or why it is one where it says
  `union`; that it gives no `sort`; that it may read the clock; each table a part reads row by row to be asked for one
  doc, by SQLite's plan with what it knew of the tables' sizes forgotten; and how many parts a write to each table
  asks again, and what that costs, timed on the copy (below). It found that every doc of
  every app read all of `member_link` to be asked for one person (an agent's who, `'agent/' || id`, had no index):
  `members.sql` now makes one (`link_agent`), and `bun run bench`'s 1,000 people opening one shared list take 3 s,
  where they took 40 to 48.
- `docs/spec.md` and `docs/guide.md` say what the plan built: a thing's place (`sort`, a word: place), the write
  answered once the writer's own docs are told, the delta asked by parts, and the trial's health.
  `docs/12/design.md` says what was built of it, and what wasn't: who as text (todo 165), the examples grown in
  blank and measured (166), and a thing held in another moved when its place changes (167).

- Where things hold others, a thing at the doc's top whose place changes is told with the thing it now follows,
  and moved, though nothing else of it changed (todo 167, left before and now done: Peter, "why have you not
  completed your work?").
- The trial times what a write to each table costs on the copy (`tried`): one of its rows written as it is, with
  what its triggers do, and undone; and each part that reads it asked for one doc it says. Before, it said only
  how many parts it asks. And `docs/12/design.md`'s list of what was built, which the formatter had numbered
  wrong, is put right.

- A who said as words (`'1'`) is the who the view says as a number (`1`): before, a doc opened so had nothing in
  it, and a write so changed nothing (todo 165, the plan's "who is text"). catboat asks a who both ways, `who in (?,
?)`, as it asks a key (todo 159), and keeps one open doc for both; the views say who as they did.

- The patterns bench has search over SQLite's full-text index (FTS5): each person's words asked of notes everyone
  reads. At 1,000 people a write is answered in 2 ms and told to all in 300; its part that reads the index is
  asked at every write, as no trigger notes a virtual table. The bench's model of the delta skips virtual tables.
  Todo 166 says what is left: each pattern grown in blank through its door.

- Seven patterns grown in blank, each an assembly of its own beside the others, a page at its own path (todo 166):
  chat (rooms, the last 50 messages), an inbox each, polls, a leaderboard, bookings (a clash said, not refused),
  reminders (due by the clock) and search (SQLite's full-text index, whatever is typed taken as words). Each is a
  folder in `examples/assemblies/`, written through the door by `bun run blank:pattern <name> <door>`, adding its
  words to what an agent is told. The bench measures their SQL as it is grown.

- Review 025 (Gemini, of 3ea27e3), each finding mended, none left a todo:
  - a view remade with fewer parts, or taken away, while many docs of it were behind, crashed the server (`SQL query
cannot be empty`): such a doc is behind, and is told what it reads now; a view with no part is asked nothing;
  - many docs asked together of a view whose who is a number found each row twice (a who is put in `asking` both
    ways): each now matches a who of its own type, and a nested doc is told the thing that moved, not its holder whole;
  - a doc opened on a second page while its first was behind left the first untold: it is told first;
  - `<catboat-doc>` kept every thing it took away in its index, and what it held: it lets them go;
  - the poll's bars went stale when another choice was voted for (each choice now says the votes in all, `of`); a
    poll, a space or a room named that isn't there (`poll/999`, `room/1foo`) is refused in words, not a key error;
  - a date of a column alone (`date(at)`) was taken to read the clock, and asked each minute: now only a date asked
    of nothing, or where the query says `'now'`; the trial times a write to a table with no rowid by its key; and
    each way's cost is kept by a view's parts as they are, so a view remade, or a table given an index, is worked
    out again;
  - `name`'s import and `split` in `touched.ts` went unused (the bench cuts a view as catboat does now), `viewOf`'s
    words stood above `both`, and a line of this file said the trial's cost wasn't timed. Todo 12 says what is left.
- The bench's model of the delta leaves a view's `sort` aside: the leaderboard had stopped it.
- A store closed while many docs were still to be told threw from the timer that tells them (`drain`, asking which
  are behind of the closed store, since review 025's first mend): it is let be, as the rest of what was to follow is.
  The bench found it.
- `tests/bench/results.md` is run again, the seven patterns measured as they are grown in blank, search with them.

## [0.3.0] - 2026-12-13

- A write that leaves a doc's part reading as it did costs no more than its text's hash: it was read through, thing
  by thing, before its hash was looked at. And a view's docs are asked alone or together by what each has been seen
  to cost a doc (asking alone is timed as each is opened), where three or more were always asked together: one list
  shared by many is quicker together, a list each of many items quicker alone. `bun run bench`, a list each of 1,000
  items, 100 open: 163 ms a write, now 63 (72 before the plan); every case is now as quick as before it, or quicker.
- The plan of `docs/12/design.md` built into the library, its first step (Peter: "YES"): a doc's view is cut at
  its top-level `union all` into parts, and SQLite's `explain` says which tables each reads (`touched.ts`); after a
  write only the parts that read a table it changed are asked again, each part as one text a doc, and with three or
  more docs of a view open, once for everyone with one open (`catboat.ts`). A part whose text is as it was is passed
  by; in one that isn't, each thing is told where its hash isn't as it was, and a text many docs share is read once.
  A doc's rev is its things' hashes summed. A doc where a thing holds another is still told by `delta`. `bun run
bench`, ms a write, before and after: one list shared by 1,000 people, 42,055 → 19 (10 items) and 38,750 → 108
  (100); a list each, all open, 1,000 people, 529 → 26 and 592 → 189; but a list each of 1,000 items, 100 people,
  all open, 72 → 163, slower. The bench says docs open where it said what is kept, which is kept in memory now. The
  bench of patterns beside it (`tests/bench/`, Peter: "we could have a tests/bench folder").
- The README's How It Works is a drawing of its own (`docs/artwork/how-it-works.svg`), one look on a light page and a
  dark one, in place of the Mermaid chart GitHub drew with its words over its lines (Peter: "this looks aweful? Can
  we do anything?").
- The research of todo 12 and deferred 122, at Peter's asking (on whether catboat could scale on Postgres: "So
  asking a team to research effective solutions for 12 would be useless?", then "Both"): its brief and findings in
  `docs/12/research.md`, each part prototyped and checked, the patches kept beside it and not applied, and an
  addendum by Fable at Peter's asking ("Get fable to review the results and add an addendum"), which mended four of
  the findings' sentences. Found on the way: Northwind's `below` never ends on a cycle of two (todo 154); and
  `touched.ts` stops seeing another connection's writes once it has told one, after which catboat's own are refused
  (todo 155).
- The research of todo 12 moved to `docs/12/` (Peter: "move our documents and responses to docs/12"), with what came
  after it: Fable's view with nothing fixed (`fable-view.md`, Peter: "Ask fable for an unconstrained opinion"),
  Gemini's reply (`gemini-reply.md`), and how people have used Firebase and what it means for catboat's examples and
  a classifier of view shapes (`firebase.md`, its notes in `firebase-notes/`; Peter: "Can we not research how people
  have used firebase"). Measured on the page in Chromium on the way (Peter: "make sure … our json->dom or patch->dom
  are efficient and generic"): a doc opened without a rev is sent a message a thing, and grows with its square (todo
  156); each message a page hears looks through the doc for its thing (todo 157); a filled page's docs are asked
  twice (todo 158). And a design from all of it, for Gemini to review (`docs/12/design.md`; Peter: "we can build the
  tests to see if a change affects our document at build time", and "a change response classifier"): the trial sorts
  each view into shapes it knows, proves each shape's strategy on its copy, and says what each write will cost.
- The prompt Gemini was given to review the design, kept beside it (`docs/12/gemini-design-prompt.md`; Peter: "can
  you add your gemini prompt to docs/12").
- Gemini's review of the trial-classifier design, kept beside it (`docs/12/gemini-design-review.md`).
- The design written again from Gemini's review (Peter: "yes"): runtime first asks by branch and by thing with no
  reader of SQL; the trial says each view's plan, clock and cost and checks runtime against asking every doc again,
  failing on a difference; shapes come last, given to a table as a branch reads it, sound by how they are built, and
  only for what the examples show is slow; docs asked by what they show (a week, a search) have `asking`; and what
  the review changed is listed at its end.
- Gemini's zero-parser plan and measured `bun:sqlite` performance envelope (`docs/12/gemini-plan.md`; Peter: "would it
  not be good to quantify 'small' and to see where we can go?").
- The design written a third time, to follow Gemini's plan (Peter: "ok"): no SQL read but the split at `union all`,
  the trial says each query's health and fails nothing, and the oracle stays in the tests. Claude's review of the
  plan, which Gemini agreed to, is in it: many people writing to separate docs is the ceiling, not one write's time;
  one counter; the clock found through `explain`; Tier 2 only on Peter's word. One of the plan's figures measured
  again here by `docs/12/branch-bench.ts`: 9.4 ms for 1,000 viewers of the shared list's item branch, 4.2 s for the
  whole view.
- Gemini's note on the transforms from SQL row to DOM and back (`docs/12/gemini-transforms.md`; Peter: "our steps in
  spec.md prove that there are a lot of transforms from sql row to display dom and back - are we missing a trick>"):
  keeping the DOM as the sole boundary between `<catboat-doc>` and web components, hashing SQLite's `fields` string
  directly on the server, fixing `cast(key as text)` on writes via native keys kept in `heard`, and an optional
  `inside` column for nested things.
- Gemini's note taken into the design (Peter: "yes"): `fields` hashed and told as the text SQLite gives, never parsed
  on the server; `inside` among the decisions for Peter, with what it asks of the spec and the page; and a write
  finds its thing with its key cast to text, so no index on the key is used (todo 159: 0.241 ms on 5,000 items,
  against 0.007 ms by `key in (?, ?)`).
- A browser-side wish list from Gemini for Claude to review (`docs/12/wish-list.md`; Peter: "but that is just
  tinkering - surely we can wow with a better web somehow?", "I personally think 4 is good"): hot-swappable web
  components (todo 52) with View Transitions, ephemeral human and agent presence from `heard`, optimistic DOM writes
  and offline `rev` snapshots, and pointing at any element on screen to inspect or change the app behind it.
- The wish list, reviewed, said in `docs/deferred.md` (K, 160 to 163) and taken away from `docs/12` (Peter: "i think
  they can all go into deferred.md?", "then remove the wish list"): pointing at a thing to change the app, from the
  `code` doc the page already holds, wanting a way to reach an agent; a component changed in place, which needs an
  element taken down and made again (52), with View Transitions only for a page's own writes; who's here as a doc,
  through the same loop; and a write shown before it's answered, and a doc kept offline, each a promise changed.
- A QR code drawn as SVG, by catboat itself (`src/qr.ts`, as `catboat/qr`, and in reach of a blank assembly's
  components), and in the café: front of house opens a customer's carried order link as a QR code in a `<dialog>`
  (Peter: "your qr code idea should be implemented in our cafe example!"). By Gemini.
- `examples/japan/`, a trip as decks of cards (`bun run japan`, port 3470; its map is `docs/japan/map.svg`, and `bun
run blank:japan` writes it into blank as an assembly): one `<catboat-doc>` for each deck, shown as cards, as a
  timeline or on an OpenStreetMap map; a calendar of the week and the month (`<japan-calendar>`); photos uploaded; a
  deck's pocket link (`/deck?link=…`) as a QR code; and its words for an agent at the door. By Gemini.
- A QR code of 135 to 271 bytes (versions 7 to 10) now scans: `src/qr.ts` drew the timing lines before the
  alignment patterns, so the three of those that stand on a timing line were taken for a finder's and left out.
  Codes up to 134 bytes were right. Found by drawing each size in Chromium and reading it back with OpenCV, beside a
  reference encoder's; a test now holds version 7's alignment patterns. The pocket page's map may be refused its
  tiles, sending no Referer (todo 164).

## [0.2.0] - 2026-12-12

- lightsail is catboat (Peter: "If I were to rename lightsail to CatBoat - since AWS use lightsail - could we rename
  everyting?", "let's still use railway and bun create - and change blueshed/lightsail to blueshed/catboat - the
  artwork is in the folder", "and remove the lightsail artwork - leaving it in git history."): the repo is
  `blueshed/catboat`, the package `catboat` (`catboat/thing`, `catboat/said`…), the element `<catboat-doc>`, the
  door says `catboat`, and the skills are `catboat` and `reviewing-catboat`. The logo and icon are catboat's, and
  lightsail's are taken out. What a store kept from before, written as lightsail (`lightsail/thing`, `lightsail`,
  `<lightsail-doc>`), runs as it was approved, and links sealed before open as they did. The history, the reviews
  and the todos say lightsail, as they were written.

## [0.1.1] - 2026-12-12

Review 024 mended, and blank moved onto it (Peter: "as part of our release we need to update blank too").

- blank is a Railway template, `blank` at [railway.com/deploy/blank-template](https://railway.com/deploy/blank-template),
  with blueshed's mark (Peter: "Use the CLI", "can we use the blueshed svg logo with it?", "Yes, publish it"), and
  [docs/create.md](docs/create.md) says how it was made: from a project of its own, with the plain values and
  descriptions set in Railway's editor, kept only once **Apply** is clicked. Walked from its Deploy button: it
  signs in with its own token, shows Claude's way in, and keeps its store across a redeploy (Peter: "So you are
  giving up", "are you throwing away your work or doing properly now?", "Yes, write them").
- Review 024's nine findings are mended, todos 145–153 (Peter: "perhaps address feedback 024", "Yes, mend all
  nine"). With no LINK_KEY, `plain()` no longer hangs on a `seal(` left open, and leaves strings and comments as
  they are (145). Blank's `WRITER_TOKEN` is its writer's link at every start: an end given it is taken away, one
  said before opens nothing, and `#start` shows a link that hasn't ended (146); its carried pages have their files
  (147). A change that runs a component again has its notice said by the page loaded (148). A store, and an
  assembly's steps, check every view on a rename on a Mac as on Linux (149). LINK_KEY seals every member link,
  ended ones too (150). Copy with no clipboard says so; a notice isn't held on a phone, empty, or kept without an
  animation (151). A process that ends takes its `.pid` away, and a failed fetch of the frame's script or a page's
  shell is asked again (152). And four sentences 0.1.0 moved past; the door says its version (153).

## [0.1.0] - 2026-12-12

The first version with a number: lightsail as the [README](README.md), [docs/spec.md](docs/spec.md) and
[docs/guide.md](docs/guide.md) say it at this tag. What is deferred is [docs/deferred.md](docs/deferred.md); todo
12 (a write asks again every open doc whose view reads a table it changed) is open.

- An app starts on blank with `bun create blueshed/blank my-app` (Peter: "so are we ready for version 0.1.0? And
  should we implement create.md first?", "Build it into 0.1.0"). The library gives blank as `lightsail/blank`,
  and the template repo is a `main.ts` that starts it with its store beside the app, and lightsail at this tag.
  [docs/create.md](docs/create.md) says how it is made, and how a visitor tries it on Railway.
- Blank, with nothing approved, shows the first member the command that gives Claude its door, and the door's words
  have Claude say what can be made there, and ask, before it writes (Peter: "I don't think lists is right - I think
  we need the link to claude and then claude explains what can be done?").
- lightsail is MIT licensed, copyright blueshed.co.uk Ltd (Peter: "but I would like blueshed to own it", "legal name
  is blueshed.co.uk - a uk registered limited company", "Yes, add MIT"): `LICENSE`, and `license` and `author` in
  `package.json`.
- The changelog until now is [docs/history.md](docs/history.md), and this one starts here (Peter: "I would
  suggest moving the changelog to feedback and creating a new changelog from here on", "docs/history.md").
