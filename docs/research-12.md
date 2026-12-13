# Research: the docs a write reaches (todo 12, deferred 122)

A brief for the research team, written 13 Dec 2026 at Peter's asking ("Both": the brief, and a team to work it).
What is already known is in todo 12's note (`todo.jsonl`) and `docs/deferred.md` §A; this says what is still asked,
and how an answer is checked.

## The question

After a write, catboat asks again every open doc whose view reads a table the write changed (`src/touched.ts`, and
`changed()` in `src/catboat.ts`), once for each person who has it open. Two costs follow, and they are separate:

1. **Too many docs asked (todo 12).** A write to one row asks every open doc whose view reads that row's table, when
   the row reaches few of them. Which docs a changed row reaches is to be known from the doc's view alone.
2. **One doc asked once per person (deferred 122).** One list open on a thousand pages is asked a thousand times,
   once for each who, whatever todo 12 does: 23 s a write in lists' bench. One asking of the view for every who that
   has it open is the shape §A names.

## What holds any answer

- **The spec's rule** (`docs/spec.md`): which docs a write could have changed "is known from the queries and their
  JSON alone", and an app says nothing new. Reach written by the app beside its triggers was built on 11 Dec, measured,
  and undone on Peter's word ("it is not a table it is a query that returns json"). It is not to be built again.
- **Today's table-level answer is the fallback.** A view whose reach can't be worked out is asked as it is now. A
  change of the store's shape, or a write by another connection, asks every open doc, as now.
- **Bun and its SQLite only**: no runtime dependency, nothing but `bun:sqlite`.
- **The oracle is today's full recompute**: ask every open doc again and compare. A prototype that misses one change
  the oracle sees, over a thousand random writes on each example, is wrong, whatever it saves.

## What is asked

1. **Which shapes of `doc_` view have a reach that can be worked out**, from the view's SQL or SQLite's plan of it
   (`explain`, as `src/touched.ts` reads it now). Every `doc_` view in `src/` and `examples/` (lists, cafe, spec,
   northwind, tasks, members, assemblies) sorted by shape: selection and projection, `json_object`, `union all`, joins,
   the cross join with `who`, `group by` and aggregates, correlated subqueries, `json_each`, recursive CTEs. For each
   shape, whether its reach can be derived, and how.
2. **How other systems derive it without being told**: Feldera's SQL-to-DBSP compiler, Rocicorp's Zero (live queries
   over SQLite replicas, many clients), Materialize, ReadySet and Noria, pg_ivm's supported subset, Convex's read
   sets. What each covers, and what each does outside it.
3. **A prototype of each part**, beside `src/`, never on `main`: todo 12's reach worked out from the view for the
   shapes it can be, with the fallback for the rest; and deferred 122's one asking for many. Each checked against the
   oracle, and measured before and after.

## How it is measured

`tests/lists/difference.ts` (`bun run bench`) times one write and its delta in lists' store as people and open docs
grow; its whole run is longer than five minutes, so a prototype runs the cases it needs. The cases that tell:

- a list each, a thousand people, all open (todo 12);
- one list shared, all open (deferred 122: 23 s a write);
- twenty lists each, thirty people at one of theirs, with members;
- Northwind, two hundred orders open: a line's quantity, and a supplier's contact (todo 12's note has both).

## What comes back

For each view shape, whether its reach is derived, and how; the systems' answers, with their sources; each prototype
as a patch, its oracle result and its numbers; and what stays open. The findings are added to this file, and what
is to be built is Peter's to say.

## Findings (13 Dec 2026)

Six agents worked the brief: a survey, a catalogue, a prototype of each part, and a check of each prototype by an
agent that applied its patch afresh and tried to refute it. Both patches, and every agent's whole answer, are kept
beside this file (`docs/research-12/12.patch`, `122.patch`, `results.json`); neither patch is applied. Times are on
a 4-core Linux container, where one list shared on a thousand pages took 38 s a write before either patch, against
the 23 s todo 12 recorded.

### The survey

The papers (DBSP, Gupta, Mumick and Subrahmanian) were not read: their hosts are outside this session's network, so
the survey rests on search results and memory, and says so of each system. What it holds: catboat needs only the
(who, doc) pairs a changed row could reach, which is a projection of the view's change, and linear; so a `union all`
is the union of its branches' reach, and a join's reach is the branch with the changed row in its table's place, the
other tables read by their indexes. The tables and indexes are the state DBSP keeps itself, so catboat keeps none.
Aggregates, `not exists` and `distinct` reach what their input reaches. Feldera derives almost all of SQL this way
and refuses at compile time what it can't; Zero derives a smaller language of its own (ZQL), not SQL.

### The views

28 `doc_` views and the views they read, in `src/` and the examples: the catalogue wrote the reach of 24 by hand,
of 4 in part, and found none missed over 1,000 writes on each of seven stores. The patch's reader works out fewer
(below; mended after Fable's review). Two shapes can't be: a view that reads the clock (`strftime('now')`), which changes with no write and
which today's answer misses the same way; and one that reads `sqlite_master`, which a change of shape already
answers by asking every doc.

### Todo 12: the reach, from the view (`12.patch`)

`src/reach.ts` (865 lines, new) reads each `doc_` view's SQL from `sqlite_master` into a tree and makes, for each
place a table is read, a query giving the (who, doc) pairs a changed row reaches, before and after the write. Temp
triggers keep the rows a write changed. A view and table it can't work out falls back to today's table-level answer,
with its reason.

| Case (ms a write)                                     | Before |  After |
| ----------------------------------------------------- | -----: | -----: |
| a list each, 1000 people all open, 10 items           |    504 |   2.79 |
| 20 lists each, 30 at one of theirs + members, 100     |     36 |   2.99 |
| 20 lists each, 30 at one of theirs + members, 1000    |    340 |     24 |
| Northwind, the VP at 200 orders: a line's quantity    |   4.54 |   3.78 |
| Northwind, the VP at 200 orders: a supplier's contact |   0.38 |   0.44 |
| one list shared, 1000 people all open                 | 37 725 | 38 084 |

Against the oracle: no change missed over 1,000 writes each on lists, cafe and Northwind (seeds 12, 7 and 99, and a
harder mix of deletes, no-op writes and changes of shape). `bun run verify` passes. The check refuted two claims,
neither seen in an example's view: a window whose partition spans docs (`row_number() over (partition by who)`) is
missed; and a number written again as another type (`1` as `1.0`, by plain SQL) is not told, because `1 is 1.0`
holds. Northwind falls back on `employee` (the recursive `below`), and on `shipper` and `supplier` (a field's
subquery bound to no outer row), so it still asks ten times the docs that change there; it falls back on ten pairs of a view and a table in all. A
bulk write itself is 1.7 to 6 times slower; the write and the delta together are quicker in two of the check's four
bulk cases and a little slower in two (536 → 549 ms, 272 → 292 ms; mended after Fable's review). The patch's reader
was not run against the oracle on spec, tasks, blank or the assemblies' views.

### Deferred 122: one asking for many (`122.patch`)

`changed()` asks a view once for every who that has one of its docs open (`who in (…) and (who, doc) in heard`,
grouped by who and doc), in place of once a person; one who alone is asked as now. Which docs are asked is unchanged.

| Case (ms a write)                                  | Before | After |
| -------------------------------------------------- | -----: | ----: |
| one list shared, 1000 people all open, 10 items    | 38 061 | 1 538 |
| a list each, 1000 people all open, 10 items        |    520 |    18 |
| 20 lists each, 30 at one of theirs + members, 100  |   38.8 |  41.6 |
| Northwind, each employee and the VP, a line's qty  |   22.0 |  15.6 |
| Northwind, the VP at 200 orders: a line's quantity |   4.39 |  4.85 |

Its own oracle missed nothing over 1,000 writes each on lists and Northwind, and `bun run verify` passes. The check
refuted two claims. **Order:** grouped by who and doc, a doc's things are read in the plan's order, not the order the
doc is opened in; after `create index item_text on item (list, text desc)` the oracle found 18,575 changes told
wrongly over 1,000 writes, against none before the patch. **Type:** answers are keyed by the view's own who, so a view
whose who is kept as text (`'1'`) while the link's is a number tells every page that everything is gone. Of the
1.5 s left on the shared list, 95% is the one asking making a thousand answers (75 MB of JSON) of which two differ:
the maker's and everyone else's.

### What stays open

- Neither patch is ready as it is: each has a refuted claim. The checks' mends: for todo 12, fall back where a
  window in the view reads the written table, unless it is partitioned by who and doc, and compare a kept row by
  `typeof` as well as `is`; for 122, key each answer by the who in `heard`, not the view's, which Fable's review found
  is not enough. The order has no mend yet.
- `touched.ts` on main stops seeing a write by another connection once it has told one, and catboat's own writes are
  refused after it (todo 155; Fable's review, and checked again).
- The two parts answer different costs and were not tried together: todo 12 says which docs are asked, 122 how.
- Which whos a view answers alike (the shared list's two answers) was not worked out from the view alone.
- `12.patch` adds 1,033 lines to `src/` (865 of them `src/reach.ts`) and takes 29 away; `src/` holds 4,525 now
  (mended after Fable's review).
- Found on the way, not either patch's: Northwind's `below` never ends if two employees report to each other (todo
  154).

## Addendum: Fable's review (13 Dec 2026)

Written by Fable at Peter's asking, from `results.json` read whole, both patches, the code they change, and scripts
of my own run on stores in memory (one on a file of its own, for a second connection), kept in
`/tmp/claude-0/s/880100728094/scratchpad/fable/`. Nothing but this section was changed.

### The Findings against the results

The tables' figures are `results.json`'s. Four sentences don't hold, and one thing is left out.

- **"The write and the delta together are as quick or quicker."** In two of the check's four bulk writes they are
  slower: ten thousand items across a thousand lists, 536 → 549 ms; all of them deleted, 272 → 292 ms.
- **"A library of about 6,400."** `src/` holds 4,525 lines in all its files, 3,231 of them TypeScript. `12.patch` adds
  1,033 lines to it and takes 29 away (`reach.ts` 865, `touched.ts` 155), with 291 lines of tests.
- **"The reach of 24 can be worked out from the view."** That is reach written by hand, by the catalogue, which
  checked it: none missed over 1,000 writes on each of seven stores (lists, aisles, cafe, spec, Northwind, tasks,
  blank). `reach.ts` works out fewer: it falls back on ten pairs of a view and a table, nine of them Northwind's, and
  the recursive `below` the catalogue counts as worked out is among them. So "not run against the oracle" is true of
  the patch's reader on spec, tasks and blank, not of the reach itself.
- **"For 122, key each answer by the who in `heard`."** That mend is not enough: see the type, below.
- **Left out: a fault on main.** The prototype's report says `touched.ts`'s kept `explain` holds a read open; the
  check left it unverified. It is so today. On a store in WAL (`src/app.ts` sets it), once catboat has told one
  write, a write by another connection is not seen (`pragma data_version` stays, and catboat reads the row as it
  was), and each write through catboat after it is refused, "that couldn't be written" (three of three). With the
  patch's `touched.ts` (prepare and finalize) the same script sees every write. It is a few lines and a test, to be
  taken from the patch whatever else is built, and it has no todo.

### Deferred 122, as a design

It asks nothing of an app. Neither refuted point has a mend that holds yet.

- **The type.** Where a view keeps who as text and the link's is a number, the patch's asking matches no row at all
  (`who in (select who from heard)`: 0 of 3, where main's `who = ?` matches), so keying by `heard`'s who mends
  nothing by itself. Joined to `heard` on `+h.who = d.who` it matches and answers `heard`'s who, but on the shared
  list that asking takes 4.1 s against the patch's 1.5 s, and no answer of its thousand is the patch's, text for
  text. One person's askings keep `who = ?`, and are mended by keying on that who.
- **The order.** The spec's query phase answers a doc "asked for one who and one doc", and lists' `doc_list` says no
  `order by`. On main, making the check's index reorders a list asked alone (b d a c e reads e d c b a), so the
  18,575 are a view that says no order, read by two plans. A view that says its order (an `order by` on a column not
  in its fields) kept it in the patch's asking and in main's `askAll`, through 300 changes of that column, two indexes
  and `analyze`: 116 docs, one shape, no proof. And main has the fault already, without the patch: one person with
  three docs open of a view that reads a table twice and says no order has, after one write, three revs kept that are
  not the docs asked alone. So the order is main's to settle before 122: whether an order a view doesn't say is
  something the delta gives is Peter's to say (the spec says the query says it); what catboat can hold is that every
  form of asking answers a doc as `ask` does, by a test on every example through an index and `analyze`.

### Todo 12, as a design

It asks nothing of an app, and all it adds is temp. Both refuted points are of one kind: the reader holds an
expression as a run of words, and what it has no rule for passes as if it had one. My probe of eleven more shapes
missed nothing on ten (a table read twice, a count bound by `=` and `<`, a group in a derived table and in a named
view, a count tested in `where`, a subquery in a subquery, `filter`, who from an `in`, a row held by a `min`,
`coalesce`), and on the eleventh 139 to 180 changes in 400 writes: a window inside a view that the doc's view names.
So the check's mend has to follow named views. I would turn the reader round: it falls back unless every clause is
one it has a rule for, since the fallback costs what today costs and a miss breaks the rule. `typeof` is enough for
the other point as far as I tried: words written in another case in a `collate nocase` column, or with a space after
in `collate rtrim`, are told, and `-0.0` for `0.0` reads the same in the doc. It leans on SQLite's double-quoted
strings for an app's `drop column`, as its report says.

### Size, and what to build first

I found no smaller route. SQLite's plan gives the tables a view reads and not what joins them (the catalogue), its
bytecode would need its registers followed (122's report), and a common table doesn't reach into a view's body (the
survey), so the view's SQL has to be read, and a thousand lines is about what that costs. In order:

1. `touched.ts`'s unfinished `explain`, on main: a fault today.
2. The order, on main: the test above, and lists' views saying theirs if Peter says so.
3. 122, mended: 46 lines added to `catboat.ts` and 34 taken away, for 38 s → 1.5 s on the shared list and 520 → 18 ms
   on a list each. The cost the check found is 38.8 → 41.6 ms on twenty lists each.
4. Todo 12 after, measured on top of 122. What 122 leaves for it is many docs of one view open and few reached: a
   list each, 18 → 2.8 ms (at 100 items, 143 → 3.5); twenty lists each, 41.6 → 3.0. It gives nothing on the shared
   list and little on Northwind (4.5 → 3.8 ms). I would keep the patch and its oracle, and build it when an app meets
   that cost. That turns round how the two stand now: 12 open, 122 deferred.

I would leave: which whos a view answers alike, the reach of Northwind's `below`, and the views that read the clock.

### Not settled, and what would settle it

- The order: Peter's word on an order a view doesn't say, then the test.
- The type: an asking that matches a who kept as another type and is as quick as the patch's. The one I tried isn't.
- The two patches together: they change the same lines of `changed()`, and no agent applied both.
- The reader on spec, tasks, blank and aisles: the catalogue's `oracle.ts` builds those stores.
- The times on Peter's Mac (23 s there, 38 s here), and the papers, which no agent read.
