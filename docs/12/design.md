# A design: the trial knows its queries

Written 13 Dec 2026, at Peter's asking ("yes - write it up"), for Gemini to review. Not built. It joins what the
research in this folder found into one change to the building loop and the delta: [research.md](research.md) (todo
12 and deferred 122, with Fable's addendum), [fable-view.md](fable-view.md), [gemini-reply.md](gemini-reply.md) (its
5, the trial) and [firebase.md](firebase.md) (the likely uses, and the shapes to pre-bake). Peter's words that set it:
"we can build the tests to see if a change affects our document at build time", and "it also must be possible to
characterise the documents that will likely be built and have pre-baked strategies for them - a change response
classifier".

## The idea

Today the delta (`docs/spec.md`, runtime 9) asks again every open doc whose view reads a table a write changed, once
for each person who has it open, and compares the whole doc's JSON (`changed()` in `src/catboat.ts`, `src/touched.ts`).
Working out more finely which docs or things a write reaches, from the views alone, took an 865-line reader of SQL in
the research, and the checks still found shapes it got wrong.

This design moves that work to where a view arrives: the trial (building 3), where an agent is waiting for its words
and a copy of the store holds real data. There catboat sorts each view into shapes it knows, gives each a strategy
written and tested once in the library, proves the strategy on the copy against asking every open doc again, and
says what it found. A view, or part of one, that it can't sort or prove keeps today's answer. At runtime a write only
fires what was proven.

## At the trial

For each `doc_` view an assembly adds or changes, on the copy it is already tried on:

1. **Sort.** Each branch of the view's top-level `union all` is sorted into one of the shapes below, by the view's
   SQL (`sqlite_master`) and SQLite's plan of it (`explain`, as `touched.ts` reads it now). A branch that matches no
   shape, or has a clause no shape has a rule for, is **unknown**.
2. **Strategy.** For each branch and each table it reads, the shape's strategy says what a changed row (its old and
   new values) reaches: things by kind and key, docs by name, or the whole view. A table that decides who may see
   (a visibility relation) always reaches the whole doc for the people its row touches.
3. **Proof.** Random writes, aimed at every table each branch reads (visibility tables, deletes, writes that change
   nothing and writes to two tables at once included), on the copy, with the docs opened for several of its members.
   After each, what the strategies would tell each page is compared with asking every open doc again. A strategy
   that misses one change is not kept: that branch and table keep today's answer.
4. **Health.** For each view: a table its plan scans where an index would serve, and the index; that it reads the
   clock (`'now'`), and so changes with no write; that it says no order; and what it costs on this store, asked whole
   and asked by thing, for each person who has a doc of it open.
5. **Words.** All of it is said in `tried`, to the agent at the door and to the person who would approve: each view's
   branches and their shapes, what a write to each table will cost, and what keeps today's answer, and why. For
   example: "`doc_list`: `the-list` a doc's own row, `an-item` children by `list`, `a-share` a visibility relation;
   a write to `item` asks one thing for whoever has its list open (1.5 ms for 1,000 people here); a write to `share` asks each list
   it touches whole (38 ms a person here, for 999 shares)".

What the trial fails on stays as it is; health is said, not failed on.

## At the approval, a start, and after

The strategies an approval made are kept with it, as `tried` is, and made again at every start from the same views
(building 6): what runtime takes is still the views, and what catboat made of them. An app whose SQL is not grown by
assemblies (the examples, run from their own `.sql`) has its strategies made and proven at its start, on a copy, and
said in its log.

## After a write

A write's rows are noted by temp triggers, as `touched.ts` notes its tables now. Each proven strategy gives the
things or docs the rows reach; everything else is today's table-level answer. The things reached are asked of their
view once for everyone who has one of its docs open (`where kind = ? and key = ?`, joined to what is open: Fable
measured 1.5 ms for one item for 1,000 people, where asking that list whole is 38 ms a person). What is kept of each
open doc is a row per thing with its hash, not one JSON text; a thing asked and not answered is gone, and one
answered and not kept is new. Who and doc are worked out by the view, never by catboat: a strategy only names
candidates.

## The shapes

From the 28 `doc_` views catalogued in the research ([results.json](results.json)), and the likely uses in
[firebase.md](firebase.md). Each is written and tested once, in the library.

| Shape                                                       | Seen in                          | A changed row reaches                                                   |
| ----------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------- |
| a named doc's rows (`lists`, `menu`, `kitchen`)             | lists, cafe, Northwind           | its own thing                                                           |
| a doc named by the row's own column (`'list/' \|\| i.list`) | lists, cafe, Northwind, tasks    | its own thing, in the docs its old and new values name                  |
| a field that sums or counts children (`the-order`'s total)  | cafe, Northwind, spec, tasks     | the parent thing, by the child's column                                 |
| a field looked up from another row (a boss's name)          | Northwind, aisles                | the things whose column names that row                                  |
| a visibility relation (`sees`, `share`, `asks`, `staff`)    | every app                        | the whole doc, for each person the row touches                          |
| a cross join with who (every member sees every spec)        | spec, cafe, Northwind, tasks     | its own thing, for everyone who has the doc open                        |
| a subquery bound to no row (every shipper)                  | Northwind, assemblies            | every open doc of the view, as today                                    |
| a recursive tree (`below`, `before_brick`)                  | Northwind, tasks                 | the whole view, for each person the row touches                         |
| a window, or the top N of a doc's rows (`rank() over`)      | none yet (a leaderboard)         | the whole doc                                                           |
| the clock (`until`, a day after approval)                   | catboat's members and assemblies | an asking at the next time a comparison with `now` turns, from its rows |
| unknown                                                     | any                              | today's answer                                                          |

A shape is added when an app meets one that isn't here, with its tests and its oracle, as a deferred thing is built
when an app meets it.

## What it changes in the spec

- **Building 3, the trial**, gives more: each view's branches and their shapes, the strategies proven, and the health
  and costs, in words. It fails on nothing new.
- **Building 5, the approval**, keeps the strategies with the assembly; **building 6** makes them again at a start.
- **Runtime 9, the delta**, takes the strategies, which catboat made from the queries: "known from the queries and
  their JSON alone" holds, and nothing is asked of an app. The rule's "never less, never different" is what the proof
  checks, on the copy.
- **Words**: two new ones, `shape` (what a branch of a doc's view is, of those catboat knows) and `strategy` (what a
  changed row of a table reaches, for a shape). Neither is SQL's, the browser's or Bun's.

What it doesn't change: who is said inside the view; the app's views, triggers and rules; Bun and SQLite only; one
process holds the store.

## Decided elsewhere, for Peter

These come with it but are separate choices, each said in [fable-view.md](fable-view.md) or
[gemini-reply.md](gemini-reply.md):

- **Order.** An optional sixth column a view gives for a thing's place, so a renamed item in a sorted list moves on
  open pages (today it stays where it was).
- **rev** as a combination of the things' hashes (and their places), kept without reading the doc.
- **The writer's own doc first**: done once it is told, other docs following in slices that later writes share.
- **Checking in the app as well as at the trial.** Fable would ask one open doc whole when idle and compare; Gemini
  would keep the check at the trial and in the tests, where a difference fails loudly. This design is Gemini's: the
  trial proves, and runtime trusts what was proven.

## Limits

- The proof is a sample of writes, not a proof: data the copy doesn't have (an empty table, a case not yet met) can
  pass and miss later. The writes are aimed at every branch and table to narrow that; catboat's own views (members,
  assemblies) never go through a trial, and their tests keep the oracle.
- A view quick at its trial can slow as the store grows: its costs could be said again from time to time, not only
  at the trial.
- Sorting a view needs a reader of its SQL, smaller than the research's (shapes, not every clause), and wrong only
  towards unknown.

## In order

1. Todo 155, on main: `touched.ts`'s `explain` holds a read open (the research's patch mends it).
2. Todos 156 and 157, on the page: a doc opened is sent whole, in one message; a page finds a thing by an index it
   keeps (each todo says what was measured in Chromium).
3. The thing as the unit at runtime, with only the unknown strategy: each view asked once for everyone who has one
   of its docs open, as rows, compared per thing. This is deferred 122, mended.
4. The sorting, the first shapes and the proof, in the trial; the health and costs said.
5. The examples [firebase.md](firebase.md) ranks: a chat with history and an inbox, a poll and leaderboard, a room
   booking calendar, search over SQLite's full-text index (FTS5, in Bun's SQLite here), and reminders, each grown in
   blank through the door, so each is tried, sorted and proven as an agent's would be.
