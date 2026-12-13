# A design: the trial knows its queries

Written 13 Dec 2026, at Peter's asking ("yes - write it up"), and written again the same day after Gemini's review of
it ([gemini-design-review.md](gemini-design-review.md); the first version is in git, at 0e84e79). Not built. It joins
what the research in this folder found into one change to the delta and the building loop:
[research.md](research.md) (todo 12 and deferred 122, with Fable's addendum), [fable-view.md](fable-view.md),
[gemini-reply.md](gemini-reply.md) (its 5, the trial) and [firebase.md](firebase.md) (the likely uses). Peter's words
that set it: "we can build the tests to see if a change affects our document at build time", and "it also must be
possible to characterise the documents that will likely be built and have pre-baked strategies for them - a change
response classifier".

## The idea

Today the delta (`docs/spec.md`, runtime 9) asks again every open doc whose view reads a table a write changed, once
for each person who has it open, and compares the whole doc's JSON (`changed()` in `src/catboat.ts`, `src/touched.ts`).
Working out more finely which docs or things a write reaches, from the views alone, took an 865-line reader of SQL in
the research, and the checks still found shapes it got wrong.

The design has three parts, built in this order:

1. **A runtime that needs no reader of SQL.** A view is asked once for everyone who has one of its docs open, and kept
   as a row per thing; each branch of its top-level `union all` is asked only when a table it reads changed, as
   SQLite's own `explain` of that branch says. Nothing in it can miss a change that today's answer catches.
2. **A trial that knows its queries** (building 3), where an agent is waiting for its words and a copy of the store
   holds real data: it says each view's plan, cost and clock, and checks runtime's answer against asking every open
   doc again.
3. **Shapes, later**, once the examples have shown which views are slow: a classifier that names, for each table a
   branch reads, the things a changed row reaches. It is sound by how it is built (each clause of the branch, and of
   every view it reads, is one it has a rule for, or the table is unknown), and the trial's check is a tripwire on it,
   not its proof.

## 1. The runtime, with no reader of SQL

- **Who is text.** A view gives `who` as text, as `key` already is on a write. `122.patch` failed partly on `1`
  against `'1'` (SQLite's affinity in `in (select …)`); one form removes that.
- **An order column.** A view may give a sixth column, `sort`, a thing's place. Today `src/delta.ts` sends `after`
  only for a new thing, and `src/catboat-doc.ts` never moves a thing whose place changed; with `sort` it does. A view
  without one says no order, and the trial says so.
- **The thing as the unit.** What is kept of each open doc is a row per thing, its hash and its place, not one JSON
  text (`heard`'s `kept`). A view is asked once for everyone who has one of its docs open, joined to what is open; a
  thing asked and not answered is gone, one answered and not kept is new. This is deferred 122, mended by the two
  above.
- **Branches by `explain`.** A view whose top level is `union all` (with no outer `order by` or `limit`, and no plain
  `union`) is split there, and `explain` is run on each branch, as `touched.ts` runs it on the view now. A write asks
  only the branches that read a table it changed; the others' things are kept as they are. Ticking an item on the
  1,000-person shared list then never asks the 999-share branch. No SQL expression is read: the split finds
  `union all` outside brackets and quotes, and SQLite's plan names the tables, through every subquery and view.
- **The writer's doc first.** Above a number of open docs (about 32), the writer's own open docs are asked and told
  first, and `done` answers then; the rest follow in slices, and writes that come while they do are asked together.
  Below it, nothing changes.
- **rev** is made from the things: each thing's hash of `(kind, key, sort, fields)`, added together modulo 2^64 (not
  XOR, where two equal hashes cancel). The page's fill (`page()`), the socket's first message and every delta make it
  the same way.

Gemini's estimate, not yet measured: the ticked item on the 1,000-person list from 38 s to about 15 ms, and a write to
one of 1,000 separate lists to 10 to 15 ms. The prototype running now (the thing as the unit, built on Fable's
design) will measure the third point; its results come into this folder.

## 2. At the trial

For every `doc_` view of the store after the assembly (not only those it adds or changes: a changed helper view, such
as `sees`, changes every view that reads it), on the copy it is already tried on:

1. **Health.** `explain query plan` of each branch, asked as runtime asks it: a table it scans where an index would
   serve, and the index. The copy's `sqlite_stat1` is cleared first, so a table of five rows doesn't hide a missing
   index. That it reads the clock (`'now'`), and so changes with no write. That it gives no `sort`. And what a write to
   each table it reads costs here, asked by branch, for the docs open on the copy.
2. **The check.** Writes aimed at every table each branch reads, through the view's `instead of` triggers and to the
   tables themselves: inserts, an update of each column (keys, the columns a join or a group reads, and to and from
   `null`), deletes, writes of many rows, and writes that change nothing, with docs open for several members. After
   each, what runtime would tell each page is compared with asking every open doc again. A difference fails the
   trial: it is a fault in catboat, not in the assembly, and is said as one.
3. **What wasn't checked.** A table with no rows on the copy (every table a new assembly adds) is checked only as far
   as the writes the check can make it hold, and the words say which tables those were.
4. **Words.** All of it is said in `tried`, to the agent at the door and to the person who would approve. For example:
   "`doc_list`: three branches. A write to `item` asks the `an-item` branch (n ms here, for the docs open on the copy). A write
   to `share` asks all three. `item` is scanned for `list = ?`: an index on `item(list)` would serve. No `sort`: its
   items keep the order they were first sent in."

What the trial failed on before stays as it is; health is said, not failed on.

## 3. Shapes, later

When the examples (In order, 5) show a view whose branches are still slow, a shape is written for it. A shape belongs
to one table as one branch reads it, not to the branch: the first branch of Northwind's `doc_order` reads `orders`
for its own row, `a_line` as a sum, `customer`, `employee` and `shipper` as lookups, `shipper` again with no row bound
(every shipper), and `order_reader` for who may see. A table a branch reads twice takes both strategies. A strategy
names things by kind and key, or a doc, or the whole branch; SQLite answers who and doc.

| A table, as a branch reads it                              | Seen in                          | A changed row reaches                                          |
| ---------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------- |
| the row's own thing (whatever names its doc, or its who)   | every app                        | its own thing, by its old and new key                          |
| a field that sums or counts children (`the-order`'s total) | cafe, Northwind, spec, tasks     | the parent thing, by the child's old and new column            |
| a field looked up from another row (a boss's name)         | Northwind, aisles                | the things whose column names that row                         |
| a `group by` on a made key (`doc_sales`, a poll's counts)  | Northwind; a poll, a leaderboard | the groups of its old and new values                           |
| a thing held in another's `fields` (`doc_products`)        | Northwind, aisles                | the thing, and its old and new holders                         |
| who may see (`sees`, `share`, `asks`, `staff`)             | every app                        | the branch, for everyone who has one of its docs open          |
| `not exists`, or any row of the table (a point's `waits`)  | spec, tasks                      | the branch                                                     |
| one row of a table against another of it (a booking clash) | a booking calendar               | the branch                                                     |
| a subquery bound to no row (every shipper)                 | Northwind, assemblies            | the branch                                                     |
| a recursive tree (`below`, `before_brick`)                 | Northwind, tasks                 | the branch                                                     |
| a window, or the top N (`rank() over`, `limit`)            | a leaderboard, a chat's last 50  | the branch                                                     |
| a virtual table (FTS5)                                     | search                           | the branch (`touched.ts` marks it blind today: the whole view) |
| unknown                                                    | any                              | the branch                                                     |

Who may see is asked again for everyone who has a doc of the view open, in one batch: naming only the people a row
touches would be catboat working out who, which is what broke `12.patch` on Northwind's `below`.

**The clock** isn't a shape. A view that reads `'now'` (catboat's own `members` and `assemblies` do) is asked again on
a tick, once a minute, while one of its docs is open; or what expires is drawn by the page's element, as
`docs/deferred.md` §J says. Working out when a comparison with `now` next turns would mean solving the SQL, and a
reminder not yet due isn't in the view's rows at all.

**Sound by construction.** The classifier reads each clause of a branch, and of every view it reads, recursively; a
clause it has no rule for makes that table unknown. That is a reader of SQLite's syntax, smaller than the research's
(it writes no SQL) but not small. It may instead read SQLite's own `explain` of the branch, where every clause is
already resolved; no one has tried that, and it is the first thing to try.

**Runtime stops trusting a strategy** when the schema changes (`schema_version`: the strategies are made again),
when another connection wrote (`pragma data_version`, which `touched.ts` already reads: every view is asked as today),
and when a write changed more than about 100 rows of a table (its branches are asked whole, once, which is cheaper
than following each row).

## 4. Docs asked by what they show

A calendar's week (`week/2026-12-14`) and a search (`search/oat`) are docs a `main` view can't list: it can't see
the doc it is asked for (`docs/deferred.md` §2). Gemini's answer, tried in SQLite: catboat keeps a temp table
`asking (who, doc)`, filled with what is being asked, and such a doc's view is a temp view that joins it. `explain`
shows `asking` in `temp` and the event table in `main`, so `touched.ts` still finds the tables a write reaches. Three
places assume every doc is in `main.docs`: `list()` in `src/catboat.ts`, `twice()` in `src/assemblies.ts`, and
`held()` in `src/files.ts`, which would sweep a file shown only in such a doc. This comes before the calendar and the
search examples, and asks a new word of the spec.

## What it changes in the spec

- **Runtime 2, 10 and 11**: a view may give `sort`; an unordered view promises no order; a thing whose place changed
  moves.
- **Runtime 3 and Words (`rev`)**: rev is made from the things' hashes and places.
- **Runtime 6**: "done, once what it changed has been published" becomes done once committed and published to the
  writer's own open docs, the others following (above the threshold).
- **Runtime 9, the delta**: asks by branch, once for everyone, kept per thing; later, by strategy. "Known from the
  queries and their JSON alone" holds, and nothing is asked of an app. "Never less, never different" is what the
  trial's check and the tests hold it to.
- **Building 3, the trial**, gives more: each view's plans, clock, order and costs, and the check. It fails on a
  difference the check finds.
- **Words**: `who` is text; `sort`; later `shape` and `strategy`; and `asking`, if §4 is built. Each is checked against
  the spec's Words before it is added.

What it doesn't change: who is said inside the view; the app's views, triggers and rules; Bun and SQLite only; one
process holds the store; the rule (an app never says what a write invalidates).

## For Peter to decide

Gemini's recommendation is given with each; Claude agrees with each.

- **`sort`, an optional sixth column.** Yes: it mends a bug on `main` and 122's order.
- **rev from the things' hashes and places**, added modulo 2^64. Yes.
- **The writer's doc first, the rest in slices**, above about 32 open docs. Yes, with runtime 6's words changed.
- **Checking in the app.** Not as a repair (Fable's idle recompute), which hides a fault as a delay and never reaches
  an agent at the door, which opens, writes and closes. As a tripwire: now and then, when idle and `data_version` has
  not moved, one open doc of a view that reads no clock is asked whole and compared. A difference is a fault in
  catboat: it is logged loudly, that view's strategies are turned off until a start, and it is said where the next
  person or agent sees it.
- **`asking`**, for docs asked by what they show (§4): before the calendar and the search.

## Limits

- The trial's check finds faults; it proves nothing. An empty table, or a case the copy doesn't hold, passes and can
  fail later. Soundness is the classifier's, by construction; the check, the tests and the tripwire catch what it got
  wrong.
- A view quick at its trial can slow as the store grows: its costs are said again from time to time, not only at the
  trial.
- Apps change catboat's own views too (cafe has its own `doc_members`), so the trial checks them as it checks the
  app's.

## In order

1. Todo 155, on main: `touched.ts`'s `explain` holds a read open (the research's patch mends it).
2. Todos 156, 157 and 158, on the page: a doc opened is sent whole, in one message; a page finds a thing by an index
   it keeps; a filled page's docs are asked once.
3. Who as text, and `sort`.
4. The thing as the unit, and branches by `explain` (§1): deferred 122, mended. The writer's doc first.
5. The trial's health and check (§2).
6. `asking` (§4), then the examples [firebase.md](firebase.md) ranks: a chat with history and an inbox, a poll and a
   leaderboard, a room booking calendar, search over SQLite's full-text index (FTS5, in Bun's SQLite here), and
   reminders, each grown in blank through the door, so each is tried as an agent's would be.
7. Shapes (§3), for what the examples show is still slow, each with its tests.

## What Gemini's review changed

From [gemini-design-review.md](gemini-design-review.md), each checked against the code:

- The first version said a visibility write reaches "the people its row touches", and also that catboat never works
  out who. It now asks the branch for everyone who has a doc of it open.
- "Proof" was the wrong word for random writes on a copy whose new tables are empty. Soundness is now the
  classifier's; the trial's check is a tripwire, and fails the trial.
- A shape was given to a branch; it is now given to a table as a branch reads it. Three shapes (a named doc, a doc
  named by the row, a cross join with who) were one, once asking is by kind and key. Added: a `group by` on a made
  key, held things, `not exists`, one row against another of its table, virtual tables. The window and the top N are
  split by what they reach.
- The clock as a shape (the next time a comparison turns) needed algebra on the SQL; it is now a tick.
- The trial re-checked only the views an assembly changed; it now checks them all.
- Strategies were to be kept with the approval and also made at a start, and proven on a copy at every start of an
  example; they are now made from the views at a start, and checked in the trial and the tests.
- The example `tried` words gave figures from Fable's benchmark as if measured on the copy.
- Docs asked by what they show (calendar, search) had no place; they are §4.
- The order of work: who as text, `sort` and 158 before the thing as the unit; branches by `explain` and the
  trial's health before any shape; the examples before the classifier.
