# A design: the delta by branch, and a trial that knows its queries

Written 13 Dec 2026, at Peter's asking ("yes - write it up"), for Gemini to review; not built. This is its third
version, on the same day:

1. The first (0e84e79) moved the work to the trial: views sorted into shapes, each with a strategy proven there.
2. The second (75a66c3) took Gemini's review of it ([gemini-design-review.md](gemini-design-review.md)): no proof,
   shapes per table, the order of work changed.
3. This one follows Gemini's plan ([gemini-plan.md](gemini-plan.md)), which measured how far the delta goes with no
   reader of SQL at all, with Claude's review of that plan (below, "What the plan's review added"). Gemini agreed to
   the review and added two notes, both here (13 Dec, relayed by Peter).

It joins what the research in this folder found: [research.md](research.md) (todo 12 and deferred 122, with Fable's
addendum), [fable-view.md](fable-view.md), [gemini-reply.md](gemini-reply.md) (its 5, the trial) and
[firebase.md](firebase.md) (the likely uses). Peter's words that set it: "we can build the tests to see if a change
affects our document at build time", "it also must be possible to characterise the documents that will likely be
built and have pre-baked strategies for them - a change response classifier", and "would it not be good to quantify
'small' and to see where we can go?".

## The idea

Today the delta (`docs/spec.md`, runtime 9) asks again every open doc whose view reads a table a write changed, once
for each person who has it open, and compares the whole doc's JSON (`changed()` in `src/catboat.ts`, `src/touched.ts`).
Working out more finely which docs or things a write reaches, from the views alone, took an 865-line reader of SQL in
the research, and the checks still found shapes it got wrong.

This design reads no SQL expression. A view is split at its top-level `union all`, SQLite's own `explain` says which
tables each branch reads, and a write asks only the branches that read a table it changed, once for everyone who has
one of the view's docs open, kept per thing. It asks everything today's answer asks of the branches it asks, so
nothing needs proving: the trial says what each query costs, and the oracle (asking every open doc again and
comparing) stays in the tests, where it checks catboat's own code, the split included. Narrowing further, to the
things a row reaches (the shapes of the first version), is built only when an example measures that it is needed.

## The parts

Each is said in full in [gemini-plan.md](gemini-plan.md), under its heading there; what is added or changed here is
said beside it.

1. **Foundations and the page.** Todo 155 (`touched.ts`'s `explain` holds a read open); todos 156, 157 and 158 (a doc
   opened is sent whole; a page finds a thing by an index; a filled page's docs are asked once). `who` is text. An
   optional sixth column, `sort`, a thing's place: an unordered view promises no order, and a thing whose place
   changed moves (today it doesn't). rev is each thing's hash of `(kind, key, sort, fields)`, added modulo 2^64, made
   the same way by `page()`, the socket's first message and every delta.
2. **Kept per thing.** What is kept of each open doc is a hash per thing, held in a `Map` in the process (Gemini's
   note: a temp table would cost a write a thing), not `heard`'s one JSON text. A view that holds things inside
   others' `fields` (`doc_products`, aisles) is kept whole, as today. Each thing's `fields` is hashed as the text
   SQLite gives, never parsed, and a changed thing is told with that text put into its message as it is
   ([gemini-transforms.md](gemini-transforms.md), its 1): a thing unchanged is never parsed, and a thing changed
   is parsed only by the page. A thing that holds others is still parsed, until `inside` (below, For Peter to
   decide).
3. **Branches by `explain`.** A view is split at its top-level `union all` only when that is safe (no plain `union`,
   no outer `order by` or `limit`, no held things); otherwise it is one branch. Each branch's `main` tables come from
   its `explain`, through every subquery and view it reads. A write asks only the branches whose tables it changed.
4. **`asking (who, doc)`**, a temp table catboat keeps, filled with what is being asked: one doc, or a slice of those
   open. A branch is asked joined to it, once for all of them. A doc asked by what it shows (a week, a search) is a
   temp view that joins it: `docs/deferred.md` §2. `list()` in `src/catboat.ts`, `twice()` in `src/assemblies.ts`
   and `held()` in `src/files.ts` list only `main`'s docs, so a file shown only in such a doc must be held by another,
   or `files.ts` must keep it otherwise.
5. **The writer first, and one counter.** One counter, `gen`, counts up at each write, schema change, or write by
   another connection (`pragma data_version`, which `touched.ts` already reads at each write; on a timer too, while
   docs are open). A branch a write dirties is stamped with it; each open doc keeps the `gen` it was last asked at.
   The writer's own open docs are asked and told first, and `done` answers then; if 32 or fewer other open docs are
   behind, they follow at once, otherwise in slices of about 50, and writes that come meanwhile are asked in the same
   pass.
6. **The clock.** A branch reads the clock when its `explain` holds `current_time`, `current_date` or
   `current_timestamp`, or the string `'now'` beside a date function; this is seen through every view it reads
   (checked in `bun:sqlite`: a view over a view comparing with `strftime(…, 'now', '-1 day')` shows `String8 now` and
   `Function strftime`). Such a branch is dirtied on a timer, about once a minute, while one of its docs is open. No
   SQL is solved, and a reminder not yet due is caught too.
7. **The trial says each query's health** (building 3), for every `doc_` view of the store after the assembly, not
   only those it adds or changes: each branch's plan (`explain query plan`, asked as runtime asks it, with the copy's
   `sqlite_stat1` cleared so a five-row table doesn't hide a missing index), a table scanned where an index would
   serve, and the index; how the view was split, or why not; that it reads the clock; that it gives no `sort`; and
   what a write to each table costs on the copy. It is said in `tried`, to the agent at the door and to the person
   who would approve, and fails nothing.

## Measured

Gemini's figures, on Peter's Mac, are in [gemini-plan.md](gemini-plan.md). One of them measured again here, on a
4-core Linux container, by [branch-bench.ts](branch-bench.ts) (`bun docs/12/branch-bench.ts 1000`): one item ticked
on a list shared with everyone, `examples/lists/lists.sql` unchanged, every viewer asked at once joined to `asking`,
each row's fields hashed.

| Viewers | The item branch (Gemini) | The item branch (here) | The whole view, batched (here) |
| ------: | -----------------------: | ---------------------: | -----------------------------: |
|      50 |                  0.20 ms |                0.44 ms |                         4.4 ms |
|     200 |                  0.75 ms |                1.74 ms |                          71 ms |
|   1,000 |                  4.05 ms |                9.39 ms |                       4,199 ms |

`main` takes 38 s a write for the same list here ([research.md](research.md)). Asked with `who` as text against the
view's integer `who`, the join finds nothing: who as text comes first. Not measured yet: keeping the hashes, and
sending 1,000 messages.

## The ceiling

The figures are one write's time. A write to one doc asks every open doc of its branch, so the work of many people
writing to separate docs grows with their square: 1,000 people each with their own 100-item list open is 41 ms a
write in Gemini's table, and if each writes once every 10 s that is 100 writes a second, more than one core does.
The counter folds the writes that come during a pass into the next one, so the process stays answering, but is busy.
That is where narrowing earns its place: not to make one write quicker, but when many people write to many separate
docs.

## Later, and only when measured

- **Narrowing by key.** When an example's writes measure the ceiling above: a branch whose key is one table's
  primary key, with no sum, window or subquery, is asked only for the rows a write changed. The shapes of the first
  version (in git, 0e84e79 and 75a66c3) are where that goes after, a table as a branch reads it, each sound by how it
  is built, with the oracle in its tests.
- **A doc shared by everyone who may see it** (gemini-plan.md's Tier 2: a branch says `who = '*'`, and who may see is
  checked when a page asks): a 5,000-person leaderboard asked once, not 5,000 times. It takes part of who may see out
  of the view, against `docs/spec.md`'s "who is said inside the view", and is built only on Peter's word.

## What it changes in the spec

- **Runtime 2, 10 and 11**: a view may give `sort`; an unordered view promises no order; a thing whose place changed
  moves.
- **Runtime 2**: a doc may be asked by what it shows, through `asking`.
- **Runtime 3 and Words (`rev`)**: rev is made from the things' hashes and places.
- **Runtime 6**: "done, once what it changed has been published" becomes done once committed and published to the
  writer's own open docs, the others following when more than 32 are behind.
- **Runtime 9, the delta**: asks by branch, once for everyone, kept per thing. "Known from the queries and their JSON
  alone" holds; nothing is asked of an app; "never less, never different" is held by the tests' oracle.
- **Building 3, the trial**, says each view's health. It fails on nothing new.
- **Runtime 2, 9 and 11**, if `inside` is taken: a thing held by another names it, and is said once.
- **Words**: `who` is text; `sort`; `asking`; `inside`, if taken. Each is checked against the spec's Words before it is
  added.

What it doesn't change: who is said inside the view; the app's views, triggers and rules; Bun and SQLite only; one
process holds the store; the rule (an app never says what a write invalidates).

## For Peter to decide

Gemini and Claude agree on each.

- `sort`, an optional sixth column.
- rev from the things' hashes and places, added modulo 2^64.
- The writer's doc first, and runtime 6's words changed.
- `asking`, for docs asked by what they show: before the calendar and the search.
- No check against the oracle in the running app. If one is ever added, it is a tripwire: now and then, when idle and
  `data_version` has not moved, one open doc of a view that reads no clock is asked whole and compared, and a
  difference is logged loudly as a fault in catboat, never mended quietly.
- Tier 2, which changes the spec: not now.
- **`inside`, an optional column** ([gemini-transforms.md](gemini-transforms.md), its 3): a thing held by another
  names its holder (`'a-category/' || p.category`), and is said once, as its own row, never again inside its
  holder's `fields`. `tops()`, `held` and the whole doc kept for such a view leave `delta.ts`; the trial's check of
  a thing said twice is no longer needed; a thing moved to another holder is one row changed; and a holder's
  branch stops reading its things' table, where its own fields say nothing worked out from them (a count). It asks
  more than the note says: a column in the spec, as `sort` is, and `sort` for a thing's place in its holder; the
  page puts each element inside its holder's, and `page()` builds that tree. After `sort`.

## In order

1. Todos 155 and 159 (a write finds its thing by the key's index).
2. Todos 156, 157 and 158.
3. Who as text, `sort`, and rev from the things.
4. Kept per thing, `asking`, branches by `explain`, the writer first with one counter, the clock's timer: measured
   against `main` and [research.md](research.md), with the hashes kept and the messages sent.
5. The trial's health.
6. The examples [firebase.md](firebase.md) ranks, each grown in blank through the door and measured: a chat with
   history and an inbox, a poll and a leaderboard, a room booking calendar (over `asking`), search over SQLite's
   full-text index (FTS5, in Bun's SQLite here), and reminders (the clock's timer).
7. Narrowing by key, if 6 measures the ceiling.

## Built

On the branch `claude/fervent-turing-dq2wvd`, 13 Dec 2026 (Peter: "YES", then "fine", to finishing the plan),
each step under its CHANGELOG line:

- **1 and 2.** Todos 155 and 159; todos 156, 157 and 158.
- **3.** `sort`, and rev from the things' hashes and places. Who as text, as catboat asks it: a who said as a number
  or as its words finds the same docs (todo 165); the views still say who as they did.
- **4.** Kept per thing, branches (parts) by `explain`, `asking` for the docs asked together, the writer first with
  one counter (`gen`), the clock's and others' timers. Others behind are told a view at a time, not in slices of
  50: a view's asking costs much the same however many docs it is asked for, so slices asked it again for each
  (all told at 1,000 people took 2 to 4 times as long). Asked together, a view is joined to `asking`, or so and by
  who first, whichever has been seen to be quicker for it. A doc asked by what it shows (a week, a search) is not
  built: `docs/deferred.md` §2. Where things hold others, a thing at the top moves when its place changes too
  (todo 167).
- **5.** The trial's health, in `tried`, with what a write to each table costs, timed on the copy.
- **6.** Not built: todo 166.
- **7.** Narrowing by key: todo 12, weighed after 6.

What it measures is `tests/bench/results.md` and `bun run bench`.

## What the plan's review added

Claude's review of [gemini-plan.md](gemini-plan.md), each point agreed by Gemini:

- **The ceiling** is many writers to many docs, not one write's time (above).
- **Tier 2** takes part of who may see out of the view: it needs Peter's word.
- **One counter**, not one per branch and one per doc, which can't be compared.
- **The clock** must be found through every view a branch reads: Gemini checked that `explain` shows it, and Claude
  checked it again here.
- **Not measured**: keeping the hashes and sending the messages. Gemini's answer: the hashes in a `Map`.
- **The oracle** stays in the tests, not the trial: the only SQL read is the split at `union all`, and the tests hold
  it.
