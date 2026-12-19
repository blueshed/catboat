# Feedback — `catboat-postgres` spike

**Target** `/Users/peterb/Workshop/catboat-postgres` (unversioned spike: `portable.ts`, `compile.ts`, `stores.ts`, `assemblies.ts`, `both.test.ts`, `portable.md`) · **Reviewer** Gemini Helium · **Lens** `approach` · **Full findings** [catboat-postgres-review.md](catboat-postgres-review.md)

## Summary

The spike passes all 5 tests on Bun 1.4.5 and `postgres:18-alpine` (17 `expect()` calls, 1.63s), confirming that doc views, `INSTEAD OF` triggers, and app-worded refusals can run on Postgres 18. It does **not** prove the broader claim that only SQLite's loose typing separates the two: 96 edits were needed across 423 non-comment lines (22.7%), several edits alter SQLite's own behaviour, and the compiler, prelude, sealing, and trial copy fail under realistic CatBoat SQL and concurrency.

## Actionable feedback (by priority)

### P0 — Do not merge as-is; keep out of `catboat`

- **Sealing (`compile.ts:94-118`, `stores.ts:187,201-204,274`):** Uses `aes-cbc/pad:pkcs` while `catboat/src/seal.ts:75,84` uses `aes-256-ctr` (zero cross-compatibility under the same `sealed.` prefix), passes live production `halves` into trial copies (violating `docs/spec.md` building 3), exposes the key via `current_setting('catboat.sealing', true)`, pins `max: 1` for session state, uses non-constant-time MAC `=` comparison, and swallows decryption errors with `exception when others`.
- **Trial copy isolation (`stores.ts:180,254-291`):** `search_path` leaves `spike.*` readable and writable from `trial_N`; resetting identity sequences via `max(col)` reuses deleted `agent/<id>` numbers (violating `src/members.tables.sql:14`); copying tables in autocommit statements gives no snapshot isolation; unquoted `${to}.${name}` fails on quoted identifiers (`"Order"`); module-level `let copies = 0` collides across restarts/processes; failed copies leak schemas; base-table triggers outside `remake()` are dropped.
- **SQLite regressions (`portable.ts:78-95,310-312,379-382`, `src/members.rules.sql:19`):** Dropping `typeof(...)` on `replace` lets `{ replace: "1" }` pass on both DBs and lets `{ replace: true }` pass on SQLite while failing on Postgres. `yes()` turns `"hello"`, `"true"`, `"00"`, `"0.0"`, `" "`, `"{}"`, and `"[]"` truthy (`{ reset: "hello" }` resets items on portable SQLite/Postgres but not original SQLite). Unedited `iif(new.fields ->> 'agent', 1, 0)` creates an agent on Postgres and a human on SQLite for `{ agent: "hello" }`. `a-table` was deleted from `doc_code`. `who` as text breaks strict `===`/`!==` comparisons in `src/catboat.ts:323`, `src/files.ts:169`, `src/mcp.ts:266,309` against `src/sign-in.ts:40,78`.

### P1 — Architectural gaps to resolve before building todo `304`

- **Compiler (`compile.ts:122-196`):** Regex translation splits triggers on `case ... end;`, breaks on `;` inside strings, runs `glob` replacement _before_ `outsideQuotes()`, rewrites inside block comments, misses uppercase SQL / `update of <col>` / spaced `json_object (` / non-literal `glob`, leaves unclosed `[` unescaped in regex, matches newlines with `.`, and breaks on `$rule$` in strings.
- **Prelude (`compile.ts:16-89`):** `json_each(text)` crashes on objects/scalars/`null`; `json_each(jsonb, path)` returns text array keys (`'10' < '2'`) and omits scalar rows; `catboat_json_at` fails on array indices and quoted keys; `json_type` misclassifies scientific notation; `iif` evaluates both branches eagerly (`iif(0, 10/0, 42)` divides by zero) and lacks `bigint`/`numeric` overloads or mixed branch types; `json_patch(null, ...)` drops SQL `NULL`; `strftime` rejects non-default formats, `'start of day'`, and `'2027-02-30'`, while accepting `'today'`; `json_group_array`/`json_group_object` fail on untyped `null`/string literals, null object keys, and integer keys, and insert whitespace that alters `rev`; `yes()` has no `integer`/`boolean` overload; `printf` pads left of `-` (`00000000-5`) and lacks `bigint`.
- **Constraint errors (`stores.ts:332-334`, `src/assemblies.tables.sql:25`):** Postgres truncates constraint names at 63 bytes (clipping the 71-char `catboat_assembly_code` message), and `if (constraint) throw new Error(constraint)` leaks raw FK/unique/PK names.
- **Authoring surface (`portable.md`):** CatBoat's other examples (`cafe`, `japan`, `northwind`, `search`, `dungeon`, `bookings`, `chat`) hit at least 16 additional dialect gaps beyond the 10 habits (`insert or ignore`, `typeof()`, alias-less subqueries in `FROM`, `update of`, `case ... end;`, other `printf`/`strftime` formats, `char()`, `date()`, case-sensitive `like`, scalar `max`/`min`, integer `random()`, 63-byte constraint names, FTS5/`rowid`, implicit joins, boolean expressions).

### P2 — Test gaps in `both.test.ts`

- Normalisations in `stores.ts:64` (`true`/`false` → `1`/`0`) and `both.test.ts:71-78` (masking raw failed-trial wording) hide real differences against `docs/spec.md` runtime 3 and building 3.
- Missing coverage: `sort` (`place`), ≥ 2 JS files / ≥ 10 `places` entries, ≥ 2 `changed` files (`string_agg`), `a-table`, `{ replace: "1" }`/`{ replace: true }`/`{ reset: "hello" }`/`{ agent: "hello" }`, invalid `catboat_assembly_code.name`, transactional approval + `catboat_forward`, `catboat_assembly_seen`, `revert` after migrations, cross-DB sealing, and CatBoat's own test suite.

## Next steps (mapped to `catboat/todo.jsonl`)

1. **Now:** Leave `compile.ts`, `portable.md`, `stores.ts`, and `assemblies.ts` out of `catboat` (keep `review.md` and this file as the spike's record). Only `is distinct from` (already standard SQL and SQLite) and keeping check-constraint names ≤ 63 bytes are safe standalone cleanups if wanted later.
2. **Next:** Land **todo `303`** (async `Store` commit-before-publish boundary) and **todo `297`** (wire `src/snapshot.ts`).
3. **After `303` / `297`, under todo `304`** (spec update first per `docs/spec.md`):
   - Unify `who` comparison across `src/sign-in.ts`, `src/catboat.ts`, `src/files.ts`, and `src/mcp.ts`.
   - Use AES-256-CTR (or versioned prefix), constant-time MAC check, separate trial secret, and per-transaction/call key handling instead of `max: 1`.
   - Isolate trial copies via a read-only/restricted role or template DB, `REPEATABLE READ` snapshot, real sequence state (`last_value`, `is_called`), unique schema names, and `try/catch` cleanup.
   - Store `a-table` DDL in CatBoat metadata and replace `total_changes()` / temp-trigger tracking with Postgres-native `NOTIFY` / row counts.
   - Pick either a **declarative compiler** (as in `@blueshed/delta` / `docs/store-contract.md:110`) or a **Postgres-native dialect** rather than regex-translating arbitrary SQLite SQL.
