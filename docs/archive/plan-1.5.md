# Plan: Bun 1.5

Finished on 22 December 2026, and kept as it was written: SQLite on Linux is built without what `tables_used()` needs
(todo 255), so catboat reads a part's tables from its bytecode still.

Bun 1.5 was released on 18 December 2026 ([release notes](https://bun.com/blog/bun-v1.5)). catboat is pinned to
`bun@1.4.5` (`package.json`'s `packageManager`, which both CI jobs read). This plan has three parts: upgrade and fix
what breaks; try what 1.5 gives on work catboat already has open; and leave the rest until an app needs it. §1 (the
upgrade to Bun `1.5.0`), §2 item 1 (`bun lint` in `verify`), and §2 item 2 (`todo 293`) are done; only the Linux
`tables_used()` check remains.

## 1. Upgrade and keep `verify` passing

One commit:

- `packageManager` to `bun@1.5.0`, `@types/bun` to `^1.5`, and `bun.lock` refreshed. CI's `oven-sh/setup-bun` reads
  `bun-version-file: package.json`, so both jobs move with it.
- `bun run verify` and `bun run test:browser` pass. The release notes don't mention `Bun.WebView`, so the browser
  smoke suite, at desk and phone widths, is the only way to know it still works.
- If `@types/bun@^1.5` types `Bun.WebView`, [smoke.ts](../../tests/browser/smoke.ts) drops its own `BunWebView` and
  `WebViewCtor` declarations, written because 1.4.5's types have none.
- Its CHANGELOG line.

`bun upgrade` changes the Bun that every project on the machine runs, not only catboat.

### What 1.5 changes that catboat meets

| Change in 1.5                                                                           | Where catboat meets it                                                                                                                                                                                                           | What to check                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Bun.serve` runs in production mode unless `--hot` or `--watch` is used                 | `src/` never sets `development`; catboat's own `dev` comes from `NODE_ENV` ([app.ts](../../src/app.ts))                                                                                                                          | The examples run under `--watch`, so they're unaffected. `development` stays unset: a server started without `--watch` or `NODE_ENV` then answers an error with a plain 500, not its source, while catboat's own `dev` is still on (each page read again at each ask). |
| `Bun.build` builds for production by default                                            | [browser-modules.ts](../../src/browser-modules.ts) (`/_catboat/*`, `frame.js` among them), [assembly-sql.ts](../../src/assembly-sql.ts), [tests/dom.ts](../../tests/dom.ts), [quality.test.ts](../../tests/core/quality.test.ts) | Whether built output changes; [assemblies-stages.test.ts](../../tests/core/assemblies-stages.test.ts) reads inside it (`/_catboat/frame.js` holds `Relay`).                                                                                                            |
| `db.run("a; b; c")` throws at the first statement that fails                            | Whole SQL files run in one call: [assemblies.ts](../../src/assemblies.ts), [trail.ts](../../src/trail.ts), [members.ts](../../src/members.ts)                                                                                    | Whether a bad assembly still fails the same way on the copy, and whether the error an agent reads has changed (`docs/deferred.md`, N).                                                                                                                                 |
| `.changes` counts only the statement's own rows                                         | `sweep` in [trail.ts](../../src/trail.ts), the root link in [members.ts](../../src/members.ts)                                                                                                                                   | Both are plain deletes and updates on tables, so they should be unaffected. `touched.ts` counts by `total_changes()`, which the notes don't mention; `tests/core/touched.test.ts` holds it.                                                                            |
| SQLite 3.54.1 refuses to add, rename or drop a column named `rowid`, `oid` or `_rowid_` | An assembly's migration                                                                                                                                                                                                          | That it fails as a try on the copy does, with words an agent can act on.                                                                                                                                                                                               |
| SQLite 3.54.1 on Linux                                                                  | Todo 255: [touched.ts](../../src/touched.ts) reads which tables a part reads from its bytecode, and would ask `tables_used()` where SQLite has it                                                                                | Whether the SQLite Bun gives on Linux has `tables_used()`: todo 255's one open check. Nothing in `verify` or `test:browser` calls it, so a probe on Linux asks it once: `select * from tables_used('select 1')`.                                                       |
| The bundler targets Safari 16.4 and Chrome 111, and no longer polyfills `light-dark()`  | [page.css](../../src/page.css) uses `light-dark()`, and reaches a page through Bun's bundler (`@import "catboat/page.css"` in an HTML import's stylesheet)                                                                       | Safari has `light-dark()` from 17.5. If 1.4.5 polyfilled it, a phone on Safari 16 loses those colours. Look at one.                                                                                                                                                    |
| ICU 79.1 (CLDR 49) changes some `Intl` and `toLocale*` text                             | [a-write.ts](../../src/a-write.ts), the calendar's [format.ts](../../examples/calendar/components/format.ts)                                                                                                                     | The [calendar's page test](../../tests/calendar/page.test.ts) expects text `Intl` makes (`"January 2027"`).                                                                                                                                                            |
| `bun check` follows TypeScript 7.1, with target `es2026`                                | `bun check` in `verify`                                                                                                                                                                                                          | Whatever new type errors it reports.                                                                                                                                                                                                                                   |

A missing `Bun.file` response is now 404 where it was 500; [files.ts](../../src/files.ts) asks `exists()` and answers its
own 404, so it doesn't meet this. `.resolves`, `.rejects` and an async `toThrow()` must now be awaited; every one in
`tests/` is. Coverage, fake timers and WebSocket close codes also changed; from the code, none of those changes reach
catboat, and `verify` says so.

The upgrade also brings the release's security fixes, less CPU on an idle server (71–91%, as the notes measure it) and
faster gzip. A running app has them only when the blank template's release moves (`releasing-catboat` skill): blank's
`package.json` pins `packageManager`, `engines.bun` and `@types/bun` to 1.4.5, and that release moves all three to 1.5.
Blank has both fields now, so todo 247 is closed with it.

## 2. What to try

Each is a todo, and each is measured before it is kept.

1. **`bun lint`.** A linter built into Bun, with no dependency added, configured under `[lint]` in
   [bunfig.toml](../../bunfig.toml). Its type-aware rules (`typeAware = true`) read the async code in `store.ts`,
   `snapshot.ts`, `files.ts` and `assemblies.ts`, where a promise left unawaited is a fault no test may show.
   `bun lint --doctor` and a type-aware run come first; it joins `verify` if what it finds is real and not noisy.
   Done: `[lint]` (`typeAware = true`, 117 rules on `src/` and `examples/`, with a `tests/**` override relaxing 7 rules)
   now runs in `bun run verify` as `bun lint --max-warnings=0`.
2. **Blank as one program (todo 293).** It is held up because `with { type: "text" }` clashes with a normal import of
   the same file under `bun build --compile`, so [browser-modules.ts](../../src/browser-modules.ts) reads its sources with
   `readFileSync` at run time. 1.5 adds `bun compile`, `--asset`, `with { type: "bytes" }`, `?inline` and
   `import.meta.glob`. Measure the clash again; if it builds, the `readFileSync` can go and `/_catboat/*` (`frame.js`
   among them) is served from a compiled blank. What else a compiled blank needs:
   - [examples/blank/server.ts](../../examples/blank/server.ts) puts `BLANK` and `FILES`, unless they're set, beside
     `import.meta.dir`, which in a compiled program is inside `/$bunfs/` and can't be written. They fall back to
     `process.cwd()` there.
   - `AUTH=<module>` (`require(Bun.resolveSync(…))` in [app.ts](../../src/app.ts)) and the trial's `CATBOAT_TRIAL=1`
     start ([assemblies.ts](../../src/assemblies.ts)) are tried in the program.
     Done (todo 293): `bun build --compile examples/blank/main.ts` works with `with { type: "bytes" }` imports in
     [browser-modules.ts](../../src/browser-modules.ts) (134 MB binary, `/_catboat/frame.js` and `/_catboat/thing.js`
     return 200, `CATBOAT_TRIAL=1` self-exec trial settles `fails: 0`), and `defaultDir()` in
     [examples/blank/server.ts](../../examples/blank/server.ts) falls back to `process.cwd()` under `/$bunfs`.
     `bun compile --trim --explain=trim` produced 126.3 MB (only 0.9 MB trimmed), blocked by dynamic `require`
     (`src/app.ts:52`), and runtime `Bun.build` (`src/browser-modules.ts:51`, `src/assembly-sql.ts:243`) / `Bun.serve`.

## 3. Not now

- **Row hooks in place of temp triggers.** `db.onInsert`, `db.onUpdate` and `db.onDelete` were already in 1.4.5, as
  one `sqlite3_update_hook`. SQLite doesn't call it for a `WITHOUT ROWID` table, which [touched.ts](../../src/touched.ts)
  supports; for a `DELETE` with no `WHERE` on a table with no triggers; or for a row `INSERT OR REPLACE` removes. It is
  called before a commit, so a write rolled back has been told; a temp trigger's note rolls back with it. The temp
  triggers stay. Looked at again only if `docs/deferred.md`, A is built.
- **`[test] environment = "happy-dom"` and `--isolate=modules`.** The environment is set for every test file at once,
  and does none of what [tests/dom.ts](../../tests/dom.ts) does beyond registering happy-dom: it keeps Bun's own `fetch`
  and `WebSocket`, catches `confirm`, `alert` and `prompt`, and gives each page load in one file its own modules
  (`catboat-mod:`). `--isolate=modules` separates files, which `--parallel` already does.
- **HTTP/2:** Railway handles TLS in front of the app, and 1.5 has no WebSockets over HTTP/2, which `/live` needs.
- **`ws.pause()` and `ws.resume()`:** no slow socket has been seen.
- **`Bun.Archive` zip:** no export of a store and its files is asked for.
- **`Bun.diff`:** it could show what an assembly changes before a person approves it; a feature, built if one is
  wanted.
- **For [snapshot.ts](../../src/snapshot.ts) (todo 297):** 1.5's faster gzip on `db.serialize()`, and `Bun.FetchSession`
  for the object store's connections, are measured when it is wired in.
- **`Bun.SQL`'s `query.cancel()` and `transform`:** for the Postgres store (todo 304), when it is picked up.
- **`bun build --library --dts`:** for publishing to npm; `package.json` is `private`, and blank takes catboat's `.ts`
  by its GitHub tag.
