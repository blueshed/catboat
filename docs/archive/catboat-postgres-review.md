# Review of `catboat-postgres` spike

**Verdict:** The spike confirms the core hypothesis is viable in narrow outline—doc views, `INSTEAD OF` triggers, and app-worded refusals do run on Postgres 18 alongside SQLite—and all 5 tests pass on Bun 1.4.5 (`17 expect()` calls, 1.63s). However, the claim that only SQLite's loose typing separates the two is overstated: 96 edits were needed across 423 non-comment lines (22.7%), the spike introduces silent semantic divergences on _SQLite itself_ (breaking `replace`, `reset`, and `agent` handling), and its Postgres compiler, prelude functions, sealing, and trial copy all have concrete bugs that fail under real CatBoat SQL and concurrency. It proves a demo of three hand-edited SQL files, not a drop-in Postgres backend for CatBoat or for agents writing SQL through the door.

Lens: `approach` (second opinion; no repo files modified except this review).
Environment: Bun 1.4.5, Docker 29.10.2, `postgres:18-alpine` at `127.0.0.1:55432`.

---

## Findings (most serious first)

### 1. Sealing is incompatible with CatBoat, leaks the production secret into trial copies, and relies on a single session-state connection

- **Files:** `compile.ts:94-118`, `stores.ts:187`, `stores.ts:201-204`, `stores.ts:274` (vs. `catboat/src/seal.ts:75,84,86`, `catboat/docs/spec.md` building 3).
- **Status:** measured (ran `bun -e` comparing `catboat/src/seal.ts` against Postgres `encrypt`/`decrypt` with secret `"a secret said to both"`).
- **Findings:**
  1. **Cross-database ciphertext incompatibility.** `catboat/src/seal.ts:75,84` uses `aes-256-ctr`, while `compile.ts:98,112` uses `aes-cbc/pad:pkcs`. Both prefix output with `sealed.`. With the same secret and `scryptSync` derivation, Postgres `decrypt()` returned `null` for every SQLite ciphertext (`"abc"`, `"the-first-link"`, `"a".repeat(32)`, `"a".repeat(64)`, `""`, `"café"`), and SQLite `unseal()` returned `null` for every Postgres ciphertext. Migrating a store silently invalidates every sealed link.
  2. **Production secret passed to trial copies.** `stores.ts:274` constructs `postgres(url, { schema: to, halves })` with the live store's real `halves`. That directly violates `catboat/docs/spec.md` building 3 ("The copy seals by a secret of its own, so nothing sealed in the store opens there"). Worse, `current_setting('catboat.sealing', true)` returned the full 64-hex-char sealing key inside SQL on both the live session and the trial copy—any untried assembly SQL can read the secret and call `decrypt()` on copied `catboat_link` rows.
  3. **Single-connection lock-in (`max: 1`).** `stores.ts:187` pins the pool to one connection because `search_path` and `catboat.sealing`/`catboat.marking` are session-level settings (`stores.ts:200-204`). Raising `max` for concurrency would drop both settings on newly opened connections unless moved to `SET LOCAL` per transaction (or passed per call).
  4. **Other sealing gaps.** `compile.ts:115-116` compares MACs with `=` instead of constant-time comparison (`timingSafeEqual` in `seal.ts:86`), and `compile.ts:113` swallows every decryption error with `exception when others then return null`. If `catboat.sealing` is set while `catboat.marking` is empty, `encrypt('hi')` silently produces ciphertext using an empty HMAC key (`sealed.jxnQrRd8I5owxsKkF8`). `decrypt()` also decrypts CBC-padded ciphertext before verifying the HMAC (both `seal.ts` and `compile.ts` use SIV-style deterministic IV = truncated HMAC of plaintext, so MAC cannot precede decryption, though CBC introduces PKCS padding where CTR does not).
  5. **What checked out:** Base64url newline stripping (`E'+/=\n'`) in `compile.ts:98` worked on an 80-char token (`hasNewline: false`, `hasPlus: false`, `hasEq: false`, round-trip matched). `encrypt(null)`/`decrypt(null)` return `null`, unset secret acts as identity, and plaintext is refused (`null`) when a secret is set.

### 2. Postgres `copy()` is not atomic, allows cross-schema writes to live tables, reuses deleted `autoincrement` IDs, and leaks/collides on `trial_N`

- **Files:** `stores.ts:180`, `stores.ts:254-291` (vs. `catboat/src/members.tables.sql:14`, `catboat/docs/spec.md` building 3).
- **Status:** measured (ran `bun -e` against `postgres:18-alpine` with `parent`/`child`/`self_ref`/`empty_id`/`"Order"`/`neg`/`neg2`/`explicit_fk` tables and a base-table trigger) and reasoned (mid-copy race, multi-process collision).
- **Findings:**
  1. **Live schema reachable and writable from the copy.** `stores.ts:200` sets `search_path = trial_N, catboat, public`, which only hides unqualified names. From inside `trial_1`, `select id, name from spike.member` read the live row, and `insert into spike.parent (id, name) values (999, 'from-copy!')` inserted directly into `spike.parent` (its trigger `spike.p_trg()` then executed without a pinned `search_path` and tried to insert into `trial_1.child`, failing only because `999` wasn't in `trial_1.parent`).
  2. **Reused `autoincrement` IDs break `agent/<id>` uniqueness.** `stores.ts:288` resets every identity sequence to `greatest(max(col), 1)`. If `catboat_link` row `4` was deleted (`max(id) = 3`), the copy resets the sequence to `3` and reissues `agent/4`—violating `catboat/src/members.tables.sql:14`. The real sequence state (`last_value`, `is_called`) should be copied instead. (Same risk for `catboat_assembly`.)
  3. **No snapshot isolation across tables (reasoned).** `stores.ts:266-273` copies tables one by one in separate autocommit statements with no `BEGIN ... REPEATABLE READ` transaction or lock. A write committing mid-copy produces a torn copy across tables, which can either fail the subsequent `alter table ... add foreign key` (`stores.ts:281`) or let a trial run against inconsistent state.
  4. **Unquoted SQL string interpolation breaks quoted identifiers.** `stores.ts:288` builds `pg_get_serial_sequence('${to}.${name}', '${column}')`. With a table named `"Order"` and column `"ID"`, `copy()` threw `relation "trial_2.order" does not exist`.
  5. **Schema collisions and leaks (reasoned).** `let copies = 0` (`stores.ts:180`) is a module-level counter; two processes or a restart both start at `trial_1`, and `drop schema if exists trial_1 cascade` (`stores.ts:258`) destroys the other's active trial. There is also no `try/catch` cleanup in `copy()`, so any mid-copy failure leaves `trial_N` behind.
  6. **Base-table triggers are not copied.** `like ... including all` (`stores.ts:268`) does not copy triggers. `assemblies.ts:49` compensates by calling `remake(copy)`, so triggers defined in `remake` exist, but any trigger created outside `remake` (e.g., by a migration) is silently absent in the trial copy.
  7. **What checked out:** Self-referencing FKs (`self_ref`) and `parent`/`child` FKs had `spike.` stripped by `pg_get_constraintdef` under `spike`'s `search_path` and resolved to `trial_1.*` (inserting into `trial_1.parent`/`trial_1.child` left `spike` counts untouched). An empty identity table (`empty_id`) correctly got `id = 1` on first insert. `id = 0` and `id = -5` worked (`next` got `id = 2`, skipping `1`).

### 3. `portable.ts` edits change CatBoat's behaviour on SQLite itself, and `who` as text breaks CatBoat's current runtime

- **Files:** `portable.ts:78-95`, `portable.ts:179-207`, `portable.ts:259-270`, `portable.ts:273-274`, `portable.ts:310-312`, `portable.ts:379-382`, `portable.ts:425-435`; `catboat/src/members.rules.sql:19,38,83`; `catboat/src/catboat.ts:323`, `catboat/src/files.ts:169`, `catboat/src/mcp.ts:266,309`, `catboat/src/sign-in.ts:40,78`.
- **Status:** measured (ran `bun -e` against both original SQLite SQL and portable SQLite/Postgres SQL) for edits; reasoned from `grep` of `src/*.ts` for runtime `who`.
- **Findings:**
  1. **`replace` edit drops the integer type check (`portable.ts:310-312`).** Replacing `typeof(new.fields ->> 'replace') <> 'integer' or new.fields ->> 'replace' <> 1` with `cast(new.fields ->> 'replace' as text) is distinct from '1'` silently changes SQLite's behaviour: `{ replace: "1" }` is now **accepted** on both SQLite and Postgres, whereas original CatBoat refused it (`write { replace: 1 } to replace a link`). Worse, `{ replace: true }` is **accepted on SQLite** (`true ->>` yields `1`) and **refused on Postgres** (`true ->>` yields `'true'`). By contrast, `revert` (`portable.ts:455-456`) kept `json_type(new.fields, '$.revert') is distinct from 'integer'`; `replace` should have done the same.
  2. **`yes()` changes SQLite truthiness (`portable.ts:78-95`, `compile.ts:10-11`).** SQLite treats `"hello"`, `"true"`, `"00"`, `"0.0"`, `" "`, `"{}"`, and `"[]"` as falsy (`0`); `yes()` treats all seven as truthy (`1`). Measured directly on Lists: `{ reset: "hello" }` left `item.done = 1` on original CatBoat SQLite, but **reset it to `0`** on both portable SQLite and portable Postgres.
  3. **Unedited `iif(new.fields ->> 'agent', 1, 0)` diverges between SQLite and Postgres (`catboat/src/members.rules.sql:19`).** Because `portable.ts` did not wrap `agent` in `yes()`, Postgres calls `iif(text, ...)` (which calls `yes()`), while SQLite uses native `iif()`. Measured: inviting `{ name: "AgentHello", agent: "hello" }` created an **agent** (`agent = 1`) on Postgres and a **human** (`agent = 0`) on SQLite.
  4. **`who` as text breaks CatBoat's JS runtime (reasoned).** `src/sign-in.ts:40,78` types `who` as `number`. `src/catboat.ts:323` (`provider && me !== ws.data.who`), `src/files.ts:169` (`s.who(link, true) === me`), `src/mcp.ts:266` (`t.who === me`), and `src/mcp.ts:309` (`s.who(token, true) !== me`) all use strict `===`/`!==`, so `"1" !== 1` rejects valid callers.
  5. **`a-table` silently deleted from `doc_code` (`portable.ts:379-382`).** Removing the `sqlite_master` branch drops schema inspection from `doc_code` on both databases (agents lose table definitions).
  6. **`last_insert_rowid()` replacement (`portable.ts:273-274`) only works for `member`.** Looking up `where name = trim(new.fields ->> 'name')` works there because `member.name` is `unique` and trimmed on insert, though it is not a general replacement for tables without a unique natural key (such as `examples/assemblies/chat/chat.sql`).
  7. **What checked out:** `is not` → `is distinct from` edits (including `portable.ts:279-280`) are semantically equivalent on SQLite 3.54.0. `string_agg` and `json_group_array(... order by ...)` both execute cleanly on Bun 1.4.5's SQLite 3.54.0 (whether Bun on Linux ships ≥ 3.44.0 was not checked here).

### 4. The compiler breaks on valid SQL constructs via regex matching

- **Files:** `compile.ts:122-196`.
- **Status:** measured (ran `toPostgres()` on 20 crafted inputs and executed `case ... end;` trigger output on Postgres 18).
- **Findings:**
  1. **`case ... end;` at the end of a statement splits the trigger in half (`compile.ts:184`).** The non-greedy `([\s\S]*?)\bend;` matches the `end;` of the `case` expression, truncating the PL/pgSQL function body, dropping any subsequent statements out of the trigger, and leaving a dangling `end;` outside. Executed on Postgres 18: both `out2` and `out3` failed with `syntax error at end of input`. (A `case ... end where ...;` only escaped by accident because `end` was not followed by `;`.)
  2. **Semicolon inside a string splits statements (`compile.ts:141`, `compile.ts:177`).** `statements.split(";")` breaks `'first; second'` and `'x;y'` into separate bogus PL/pgSQL lines. `create view if not exists v6 as select 'a;b' as s;` produces `$made$create view v6 as select 'a$made$; end if; end $view$;b' as s;`.
  3. **`glob` replacement runs _before_ `outsideQuotes()` (`compile.ts:155-160`).** Any string literal or double-quoted identifier matching `glob '...'` is corrupted:
     - `'x glob ''*.sql'''` → `'x ~ '^$'*.sql'''`
     - `"name glob '*.js'"` → `"name ~ '^.*\.js$'"`
     - `'not glob ''foo'''` → `'!~ '^$'foo'''`
  4. **Other pattern-matching failures measured:**
     - Block comments are not stripped (`/* integer primary key */` is rewritten inside the comment, `compile.ts:129-132,164-166`).
     - `json_object ('a', 1)` with a space before `(` is not rewritten (`compile.ts:169`).
     - Uppercase SQL (`CREATE TRIGGER ...`, `SELECT RAISE(ABORT, ...)`, `WITHOUT ROWID`) is not matched at all (`compile.ts:145,168,184`).
     - `create trigger ... update of <col>` (used in `examples/northwind/northwind.sql:28,58` and `examples/assemblies/search/search.sql:8`) is not matched (`compile.ts:184`).
     - `glob` with a non-literal column pattern (`name glob other_col`) is untouched (`compile.ts:158`).
     - `globbed()` (`compile.ts:136`) leaves an unclosed `[` unescaped (`'a[b'` → `'^a[b$'`), and Postgres POSIX `.` matches newlines (`'a\nb.sql' ~ '^.*\.sql$'` returned `true`).
     - `$rule$` inside a string literal terminates the PL/pgSQL dollar-quoted body early (`compile.ts:187`).
  5. **What checked out:** `select raise(abort, 'no') from a join b ...` (as in `lists.sql:92`) compiled cleanly. Apostrophes in `--` line comments were safely stripped before `outsideQuotes()`. `json_object(...)` inside single quotes was left untouched. `case ... end` inside a trigger `when` clause compiled cleanly.

### 5. Postgres prelude functions diverge from SQLite on awkward (and sometimes ordinary) inputs

- **Files:** `compile.ts:16-89`.
- **Status:** measured (ran `bun -e` calling every prelude function on both SQLite 3.54.0 and Postgres 18).
- **Findings:**
  1. **`json_each` (`compile.ts:51-61`):**
     - `json_each(text)` **crashes** on JSON objects (`cannot extract elements from an object`), scalars (`cannot extract elements from a scalar`), and JSON `null`. It only handles JSON arrays.
     - `json_each(jsonb, path)` returns **0 rows** for scalars (`$.x`, `$.arr[0]`) where SQLite returns 1 row with `key = null`.
     - `json_each(jsonb, path)` returns `key` as **`text`** for arrays (`"0"`, `"1"`), whereas SQLite and `json_each(text)` return `integer`. Measured directly with `min(p.key)` over 12 items (`f0.js`..`f11.js`): `json_each(text)` gave `2`, while `json_each(jsonb, '$.places')` gave `'10'` (`'10' < '2'`).
     - Boolean values come back as `"true"`/`"false"` instead of `1`/`0`, and nested JSON strings include Postgres's extra spaces (`[1, 2]` vs `[1,2]`).
  2. **`json_type` and `catboat_json_at` (`compile.ts:41-48`):**
     - Scientific notation numbers (`1e5`, `1.5e1`) return `'integer'` on Postgres (because `jsonb` normalises them to `100000`, `15` before the regex runs) vs `'real'` on SQLite.
     - `catboat_json_at` only splits on `.` (`string_to_array(substr($2, 3), '.')`), so array indexing (`$.a[0]`) and quoted keys (`$."a.b"`, `$.""`) return `null`.
  3. **`iif` (`compile.ts:19-24`):**
     - **Eagerly evaluates both branches** because it is a SQL function rather than a special form: `iif(0, 10/0, 42)` throws `division by zero` on Postgres where SQLite returns `42`.
     - Missing `bigint` and `numeric` overloads: `iif(count(*), 1, 0)` and `iif(1.5, 'a', 'b')` both error with `function iif(...) does not exist`.
     - `anycompatible` rejects mixed branch types: `iif(1, 'a', 2)` and `iif(true, 1, 'x')` throw `invalid input syntax for type integer`.
     - `iif('hello', 'a', 'b')` returns `'a'` on Postgres (via `yes()`) vs `'b'` on SQLite.
  4. **`json_patch` (`compile.ts:28-39`):**
     - SQL `NULL` target does not propagate: `json_patch(null, '{"a":1}')` returns `{"a": 1}` on Postgres vs `null` on SQLite. (All 28 non-NULL RFC 7396 cases matched, including nested objects, null deletions, arrays, empty keys, dotted keys, and scientific notation.)
  5. **`strftime` (`compile.ts:82-89`):**
     - Rejects every format except `'%Y-%m-%dT%H:%M:%SZ'` (raises an exception).
     - `'start of day'` returns `null` (caught by `invalid_datetime_format`) instead of `'2026-12-18T00:00:00Z'`.
     - `'2027-02-30T00:00:00Z'` returns `null` instead of SQLite's `'2027-03-02T00:00:00Z'`.
     - `'today'` is accepted as a valid timestamp on Postgres (`'2026-12-18T00:00:00Z'`) vs `null` on SQLite.
  6. **`json_group_array` and `json_group_object` (`compile.ts:63-68`):**
     - Untyped `null` or literal string arguments fail: `json_group_array(null)`, `json_group_array('a')`, `json_group_object(k, null)`, and `json_group_object(k, 'a')` all error with `could not determine polymorphic type because input has type unknown`.
     - `json_group_object(null::text, 1)` errors (`argument 1: key must not be null`) where SQLite returns `{}`.
     - `json_group_object(1, 'x')` (integer key) errors (`function json_group_object(integer, unknown) does not exist`).
     - Duplicate keys overwrite (`{"a": 2}`) on Postgres vs preserve both (`{"a":1,"a":2}`) on SQLite.
     - Both output spaces after `,` and `:`, changing the raw JSON text that CatBoat's `docs/spec.md` runtime 3 hashes as `rev`.
  7. **`yes` (`compile.ts:16-17`):**
     - No `integer` or `boolean` overload: `yes(1)` errors (`function yes(integer) does not exist`).
     - Case-sensitive (`yes('FALSE')` is `true`) and disagrees with SQLite native truthiness (finding 3.2).
  8. **`printf` (`compile.ts:76-80`):**
     - Rejects every format except `'%d %010d %s'`.
     - Negative integers pad left of the minus sign: `printf('%d %010d %s', 3, -5, 'hi')` gives `'3 00000000-5 hi'` vs SQLite's `'3 -000000005 hi'`.
     - `bigint` argument (`12345678901`) errors (`function printf(unknown, integer, bigint, unknown) does not exist`).

### 6. Postgres silently truncates check-constraint refusal messages at 63 bytes, and `stores.ts` leaks raw FK/unique constraint names

- **Files:** `stores.ts:332-334`, `catboat/src/assemblies.tables.sql:25`.
- **Status:** measured (inserted `'BAD!.sql'` into `catboat_assembly_code` on both stores); reasoned for FK/unique `e.constraint`.
- **Findings:**
  1. Postgres `NAMEDATALEN` is 64 (63 bytes max). On invalid `catboat_assembly_code.name`, SQLite threw `CHECK constraint failed: code is named as lists.sql, aisles.migration.sql, an-item.js or lists.css` (71 chars), while Postgres silently truncated it to `code is named as lists.sql, aisles.migration.sql, an-item.js or` (63 chars). CatBoat uses constraint names as user-facing refusal messages (`docs/spec.md` runtime 8).
  2. `stores.ts:332` (`if (constraint) throw new Error(constraint)`) forwards _every_ Postgres constraint name, not just `CHECK` constraints, so FK, unique, or PK violations leak raw Postgres identifiers like `member_name_key` or `item_file_fkey` instead of app words.

### 7. What the tests hide or leave untested (`both.test.ts`, `stores.ts`, `assemblies.ts`)

- **Files:** `both.test.ts:58-82`, `both.test.ts:92-106`, `both.test.ts:112-121`, `both.test.ts:278-296`, `both.test.ts:469-645`, `stores.ts:53-67`, `stores.ts:154`, `stores.ts:353`, `assemblies.ts:45-90`.
- **Status:** measured (`bun test` runs 5 passing tests, 17 `expect()` calls, 1.63s; also ran `tried()` directly to inspect masked messages).
- **Normalisations checked:**
  1. **`true`/`false` → `1`/`0` (`stores.ts:64`).** Hides a real wire/JSON difference. CatBoat's `docs/spec.md` runtime 3 states "The JSON's text is what is compared, hashed and published: nothing else stands for it," and `src/catboat.ts` / `src/mcp.ts` do not currently normalise booleans to integers.
  2. **Failed trial's wording masked (`both.test.ts:71-78`).** Measured directly: SQLite said `"no such table: main.a_table_nobody_made"`, Postgres said `"relation \"a_table_nobody_made\" does not exist"`. Masking it hides that both leak raw database error text, not CatBoat's sanitised refusal wording.
  3. **Members compared by `name` not `key`, and Dee/Eve's colours masked (`both.test.ts:69-70`, `both.test.ts:118`, `both.test.ts:281-296`).** Honestly documented and explicitly asserted (`expect([one.dee, other.dee]).toEqual([4, 5])`). Still, it means any client/URL storing numeric member keys sees divergent IDs after any refused insert that reached the table.
  4. **Link tokens renamed to `link#N` (`both.test.ts:59-63`).** Mostly harmless for random tokens, though it does not check token format/entropy.
  5. **What is _missing_ from the tests (not masked, simply never exercised):**
     - The 6th column `sort` (`place`) is never selected or compared (`stores.ts:154,353`).
     - No test checks `doc_code` with ≥ 2 JS files (so `json_group_array(... order by since, name)` and `places` ordering with ≥ 10 items are never stressed), nor `changed` with ≥ 2 files (`string_agg`), nor `a-table` (deleted in `portable.ts:379`).
     - No test sends `{ replace: "1" }`, `{ replace: true }`, `{ reset: "hello" }`, `{ agent: "hello" }`, or an invalid `catboat_assembly_code.name`.
     - `both.test.ts:100-103` infers `"nothing changed"` by diffing all docs across all readers rather than checking DB row changes (`total_changes()`), so writes to unread columns/tables would be misreported.
     - `assemblies.ts:81-89` is _not_ transactional (approval commits in `store.write()`, then `migrate()`, then `remake()` run separately, with no `catboat_forward` recording and no rollback if `migrate`/`remake` fails). `catboat_assembly_seen`, `revert` after migrations, and CatBoat's own test suite are never run.
     - Sealing compatibility with `catboat/src/seal.ts` is never tested—only that Postgres seals its own links and rejects them as plaintext.

### 8. `portable.md`'s ten habits are incomplete for CatBoat's existing examples

- **Files:** `portable.md:1-36`, scanned across `catboat/src/*.sql` and `catboat/examples/**/*.sql` (excluding `data.sql`).
- **Status:** measured (regex survey + manual reads of `japan.sql`, `cafe.sql`, `northwind.sql`, `search.sql`).
- **Additional habits / constructs required beyond the ten (plus the 2 unnumbered notes in `portable.md:20-22`):**
  1. **`insert or ignore` / `insert or replace`** (must become `on conflict do nothing/update`) — `tasks.sql`, `chat.sql`, `dungeon.migration.sql`, `dungeon.sql`.
  2. **`typeof(...)`** (replaced in `members.rules.sql` and dropped in one place, still used in `cafe.sql` (4), `cafe.tables.sql` (3), `northwind.tables.sql` (5), `japan.tables.sql` (3), `board.migration.sql` (1)).
  3. **Subqueries in `FROM` must be aliased** — `japan.sql:28,72,90,101,113`, `cafe.sql:23` (Postgres rejects alias-less subqueries; `japan.sql:65,82,94` also rely on `order by` inside a subquery to order a `union all` branch, which Postgres does not guarantee).
  4. **`update of <col>` in triggers** — `northwind.sql:28,58`, `search.sql:8` (also unmatched by `compile.ts:184`).
  5. **`case ... end;`** (triggers) — `dungeon.sql` (2), `japan.sql` (1) (breaks `compile.ts:184`).
  6. **`printf` shapes beyond `'%d %010d %s'`** — `japan.sql:50` (`printf('%02d:%02d', ...)`).
  7. **`strftime` formats beyond `'%Y-%m-%dT%H:%M:%SZ'`** — `bookings.sql` (4), `bookings.migration.sql` (2), `dungeon.migration.sql` (1).
  8. **`char(...)` → `chr(...)`** (and multi-arg `char(10, 10)`) — `japan.sql:106-107` (3), `northwind.sql` (6).
  9. **`date(...)`** — `northwind.sql` (3).
  10. **`like` is case-sensitive in Postgres** (SQLite is ASCII case-insensitive; needs `ilike` or `lower()`) — `northwind.sql` (8), `cafe.sql` (4).
  11. **Scalar `max(a, b)` / `min(a, b)` → `greatest()` / `least()`** — `dungeon.sql` (5).
  12. **`random()` returns float `0..1` in Postgres vs 64-bit signed int in SQLite** — `dungeon.sql` (2).
  13. **Check-constraint names ≤ 63 bytes** — `src/assemblies.tables.sql:25` (71 chars, truncated on Postgres).
  14. **FTS5 virtual tables (`match`, `rowid`)** — `search.migration.sql`, `search.sql` (no direct equivalent).
  15. **Implicit joins / cross joins without `on`** — `cafe.sql:39,45,51,55,69` and `japan.sql:59,70` (already a habit in `portable.md`, worth noting how frequently existing examples violate it).
  16. **Boolean expressions in `select` / `where` / `json_object`** — `northwind.sql:44-45` (`exists(...)`, `reports_to is null`), `cafe.sql:19,24,39,45,69`.
  - **Could an agent follow `portable.md`?** Reasoned: barely, for small apps, and not reliably at 16+ rules—especially because the habits require mental type-tracking across JSON extraction (`->>`), `cast`, `yes()`, `json_type()`, `is distinct from`, and Postgres-only failure modes like eager `iif()`, 63-byte constraint truncation, `bigint` from `count(*)`, and unknown-type polymorphic aggregates. Every time an app author or Blank agent writes through the door against SQLite, SQLite silently accepts the non-portable form until the app tries to move to Postgres.

### 9. Design trade-off: portable hand-written SQL vs. declarative compilation (`@blueshed/delta`)

- **Status:** reasoned (comparing this spike against `catboat/docs/archive/delta-plan.md` and `catboat/docs/store-contract.md`).
- **Cost to an agent writing an app:**
  - _Portable SQL (this spike):_ Low entry cost when targeting SQLite alone, high hidden tax when targeting both. The agent has to keep 15+ dialect rules in its head without compiler enforcement, and SQLite won't catch violations when writing through Blank's door. Fixing the regex compiler properly requires a real SQL parser/AST—turning a "short list of habits" into maintaining a SQLite-to-Postgres compiler.
  - _Declarative compilation (`@blueshed/delta`):_ Higher upfront constraint (the agent must stay inside `defineSchema`/`defineDoc`/`owns` instead of arbitrary SQL, and loses Blank's arbitrary SQL escape hatch on Postgres), **zero** dialect tax—one source compiles cleanly to SQLite _and_ Postgres with compile-time errors instead of silent runtime divergence, and no regex translation layer.
- **Holding up as apps grow:**
  - Portable hand-written SQL works as long as an app stays small (like Lists) and someone runs the entire test suite against _both_ databases on every change. As apps hit `cafe`/`japan`/`northwind`/`search`/`dungeon` complexity (CTEs, FTS5, `update of`, `case ... end;`, formatting, date arithmetic, identity ordering, `total_changes()`), the prelude + regex layer leaks continuously.
  - Declarative compilation holds up better across multiple backends (SQLite, GCS snapshot, Postgres) because schema types, joins, ownership, and migrations are already structured before DDL/triggers are emitted—leaving SQLite-native SQL as the explicitly SQLite-only mode (which matches `catboat/docs/store-contract.md:107-110`).

---

## Where this work should live (Question 9)

1. **Belongs in CatBoat _now_ (no Postgres needed):**
   - Nothing from `compile.ts`, `stores.ts`, `assemblies.ts`, or `portable.md`.
   - Two tiny, genuinely universal SQLite-compatibility fixes are worth keeping as optional cleanups only if wanted: keeping `is distinct from` (already standard SQL and SQLite), and fixing the `catboat_assembly_code` check constraint message length if Postgres is ever targeted—neither is urgent under `docs/spec.md`'s current SQLite-only contract.
   - Do **not** merge `portable.ts`'s `yes()`, `replace`, or `who`-as-text edits into `catboat` today; they break existing SQLite/runtime semantics.

2. **Belongs in CatBoat _later_, and after which todo:**
   - First finish **todo 303** (the async `Store` commit-before-publish boundary in `docs/store-contract.md`) and **todo 297** (wiring `src/snapshot.ts` through that seam). Without an async write/commit seam, multi-process Postgres cannot plug in cleanly.
   - Then, under **todo 304** (Postgres `Bun.SQL` adapter—which per `docs/spec.md` is a breaking change requiring a spec update first):
     - Fix `who` consistently across `src/sign-in.ts`, `src/catboat.ts`, `src/files.ts`, and `src/mcp.ts` (avoiding strict `===`/`!==` between string and number).
     - Adopt AES-256-CTR (or version the `sealed.` prefix) with constant-time MAC verification and **no** production secret in trial copies; do not rely on `max: 1` session settings.
     - Use a dedicated read-only role or template DB / `BEGIN ... REPEATABLE READ` snapshot + real sequence values (`last_value`, `is_called`) + unique schema names + `try/catch` cleanup for trials (or PGlite / `template DB` per `docs/store-contract.md:101`).
     - Record `a-table` DDL in CatBoat's own metadata rather than deleting `sqlite_master` from `doc_code`.
     - Replace `total_changes()` / temp-trigger dirty tracking (`src/touched.ts`) with Postgres-native `NOTIFY` / explicit `RETURNING` or row-count checks.
     - Choose the authoring model explicitly: either a **declarative compiler** (per `docs/store-contract.md:110` / `@blueshed/delta`) or a **Postgres-native dialect** for Postgres apps—not regex-translated SQLite.

3. **Should stay a spike / be thrown away:**
   - Throw away `compile.ts` (regex SQL translator + partial SQLite prelude), `portable.md` (the habit list), and the ad-hoc `assemblies.ts` / `stores.ts` prototypes. They served their purpose as an experiment: they showed the gap is much bigger than "SQLite's loose typing" (22.7% edit rate on the simplest three files, broken edge cases across every prelude function, and incompatible sealing/trial mechanics).
