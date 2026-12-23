# Ideas to consider from clean-room builds

The comparison is finished. The first of its five ideas is todo 447, and the others are
[deferred](../deferred.md#z-four-ideas-from-other-builds-of-the-spec).

Two independent implementations (`catboat-reference` and `catboat-gemini`) were built from [spec.md](../spec.md) alone on Bun 1.5. Comparing both against `src/` surfaced five areas worth considering for the library, alongside a note on where the library's existing design is already stronger.

## 1. `moveBefore()` for in-place DOM reordering (`src/catboat-doc.ts`, `src/thing.ts`)

When a thing's `sort` order changes or a whole doc resyncs, `#put()` and `hold()` in `src/catboat-doc.ts` reposition existing elements with `before.after(el)`, `first.before(el)`, and `append(el)`. Those operations remove and reinsert the node, which drops input focus, closes an open `<dialog>` or popover, restarts CSS transitions, and reloads an `<iframe>` (for instance, a preview dialog inside `an-assembly`).

Both `catboat-reference` (`client.js`) and `catboat-gemini` (`src/client/catboat.js`) move already-connected siblings with `parent.moveBefore(el, refNode)` when `'moveBefore' in Element.prototype`, falling back to `insertBefore()` where unsupported (and implementing `connectedMoveCallback()` on `Thing` so custom elements do not re-run `connectedCallback()`). That holds runtime phase 11's guarantee ("what someone is typing, a dialog and where the page is scrolled stay") across sort-order moves as well as in-place attribute updates.

## 2. SQLite `setAuthorizer` vs TEMP-trigger table tracking (`src/touched.ts`, `src/assembly-sql.ts`)

Today `src/touched.ts` (~410 lines) tracks which tables a write touched by installing three TEMP `AFTER` triggers per user table (`catboat_touched *`), maintaining a `catboat_touched` temp table, registering a JS `catboat_tick` UDF, mapping `EXPLAIN` rootpages, and comparing `total_changes()` to catch virtual tables. Separately, `src/assembly-sql.ts` guards assembly SQL lexically (`own()` and `remade()`).

`catboat-reference` (`src/data/sqlite.ts`) uses `node:sqlite`'s `DatabaseSync.setAuthorizer()` in ~25 lines to do three jobs at once during statement preparation:

- record tables and clock functions read by each `UNION ALL` part (including through nested views and virtual tables);
- record tables written by DML, `INSTEAD OF` triggers, and cascading triggers;
- deny app SQL writes to `catboat_*`/`member` and reads of `link` inside SQLite's own compiler, rather than relying only on lexical checks.

**Trade-offs to verify before adopting:**

- **Precision vs simplicity:** `setAuthorizer` fires at prepare time, so a trigger whose `WHEN` clause does not match can over-invalidate a part (though `total_changes() === 0` still skips no-op writes). `src/touched.ts`'s TEMP triggers only record tables whose rows actually changed; benchmark high-fanout workloads (`bun run bench`) to check whether prepare-time over-invalidation matters.
- **Driver boundary:** `setAuthorizer` is exposed by `node:sqlite` (`DatabaseSync`), not `bun:sqlite`. Moving to `node:sqlite` requires checking performance, `serialize()`/`deserialize()`, and Linux CI parity across `src/store.ts` and `src/snapshot.ts`.
- **Diagnostics:** `EXPLAIN QUERY PLAN` is still required during trials (`health()` in `src/touched.ts`) to report row-by-row table scans.
- **Middle ground:** even if `src/touched.ts` keeps TEMP triggers for write precision, running assembly migrations and trial queries under an authorizer (if exposed) closes lexical SQL-guard bypasses at the engine level.

## 3. `node:vm` `SourceTextModule.link()` vs in-memory `Bun.build()` in trials (`src/assembly-sql.ts`)

`faults()` in `src/assembly-sql.ts` scans JS imports with `Bun.Transpiler`, walks sibling cycles manually, builds a virtual file map from `BROWSER_SOURCES`, and runs an in-memory `Bun.build()` with a custom `catboat-lib` plugin to verify import and export bindings.

`catboat-reference` (`src/build/trial.ts`) links ES modules without evaluating them using `node:vm`'s `SourceTextModule.link()` (~18 lines), letting the JS engine itself check syntax, missing local modules, missing named/default exports, re-exports, and cycles.

**Trade-offs:**

- `catboat-reference`'s trial error allowlist collapsed link/syntax failures into a generic string and failed later drafts on pre-existing broken modules. Keeping `src/assembly-sql.ts`'s per-file diagnostics and tolerance of pre-existing broken modules around `SourceTextModule.link()` would preserve trial UX while removing bundler plumbing from the trial child process.
- Verify `SourceTextModule` behaviour and memory overhead in Bun on Linux (`oven/bun:1.5.0`) before replacing `Bun.build()`.

## 4. Blank shell chrome and version-0 onboarding (`examples/blank/index.html`, `examples/blank/page.ts`)

`examples/blank/` places a permanent `<header class="shell">` at the top of the page (Undo, Assemblies popover button, Trail button, `<the-members>` avatar) and shows `#start` (`claude mcp add …`) at version 0 when an agent link exists.

Two UI ideas from the clean-room builds complement each other:

- **Floating corner trigger (`catboat v<N>`)** (`catboat-gemini`): moving blank's shell controls behind a compact floating bottom-right button and drawer leaves `/` unencumbered for whatever `<home-page>` layout an app grows into (especially apps with their own top navigation bar), while keeping the current app version and `code`/`assemblies`/`members` inspection one click away.
- **Optional starter assembly at version 0** (`catboat-reference`): alongside the `claude mcp add` command for agents, offering an optional one-click starter assembly on blank (`version === 0`, hidden once anything is approved) lets a person walk through trial → preview → approve immediately without setting up an agent first.

## 5. Multi-actor end-to-end walkthrough in a real browser

`tests/browser/smoke.ts` already verifies Blank Preview and all six examples in `Bun.WebView` at desk and phone widths. `catboat-reference`'s `walk.js` (~195 lines) adds a complementary pattern worth keeping in mind: a single temporary-store walkthrough that drives two distinct browser identities plus an MCP writer through the full building-and-runtime arc in one run — propose via MCP, preview isolation, approve, live cross-tab delta, append-only module load, revert, disconnect refusal, and server restart persistence.

## Where the library's current design is already stronger

- **Pinned `baseVersion` + `firstAfter` in `src/assemblies.ts` and `src/code.ts`:** serving the first non-empty version added after `baseVersion` keeps append-only hot-loaded modules singletons and cache-immutable across all browsers without relying on dynamic multiple `<script type="importmap">` support (which `catboat-reference` uses and older Safari versions lack).
- **Row-value redaction in trials (`fit()` / `written()` in `src/assembly-sql.ts`):** checks SQLite error text against literals actually present in SQL so trials surface useful diagnostics without leaking row values, avoiding both unredacted errors and `catboat-reference`'s overly opaque fallback.
- **Full spec coverage:** `LINK_KEY` encryption, `{ replace: 1 }` self-relink, guest pages and custom `Provider` sessions, content-addressed `files` with `anyone` access and sweeping, `trail`, precondition-guarded `undo`/`redo`, `> 32` paced publish, and fenced `snapshot` storage are all already integrated and tested.
