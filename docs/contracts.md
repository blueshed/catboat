# Contracts

What the parts of catboat's library promise each other. [The spec](spec.md) says what the two loops promise an app and a page.

**Status: Peter hasn't approved this.** It says what is built. A reason marked _(inferred)_ is read from the code: nobody had written
it down.

## The whole shape

```mermaid
flowchart TB
  app["app: lists the features, and starts them"]
  building["building: an assembly tried, previewed, approved"]
  door["door: agents"]
  files["files"]
  compute["compute"]
  history["history: trail, undo"]
  people["people: who is asking"]
  runtime["runtime: the loop. A doc read, written and told"]
  store["store: SQLite, a snapshot of it, or PostgreSQL"]
  app --> building
  app --> door
  app --> files
  app --> compute
  app --> history
  app --> people
  building --> door
  building --> compute
  building --> history
  building --> people
  door --> compute
  files --> people
  people --> runtime
  runtime --> store
```

An arrow is one part's code importing another's. People, the runtime and the store are the ground that features stand on. Every part
uses the last two, so only people's arrow is drawn to them. The arrows between the rest are all there are: a test compares them with the
imports (`tests/core/layout.test.ts`), and section 2 says why each is there. A feature with no arrow to another doesn't know of it.

## 1. The boundaries already there

| Boundary            | What it promises                                                                                                                                                                                                      | Where                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| A doc               | A document-relational mapping: the view `doc_…` maps rows to a document, and says who sees what of it; its triggers map each change back to rows, and say who may make it. People and agents go through the same two. | `docs/spec.md`, runtime 2, 8   |
| The store           | `DocStore`, and the questions the loop asks of it (`StoreHooks`). Any answer may be a promise, as PostgreSQL's must be.                                                                                               | `src/store/store.ts`           |
| Work inside a write | Written once, as a `Step`. SQLite runs it straight through, and PostgreSQL waits at each answer.                                                                                                                      | `src/store/in-write.ts`        |
| Who is asking       | `Auth`. Where none is given, everybody is let in as one person.                                                                                                                                                       | `src/runtime/who/auth.ts`      |
| What files ask      | `FileStore`, five things files need of either database, and `Store`, a folder or a bucket for the bytes.                                                                                                              | `src/features/files/record.ts` |
| Layers              | Ten, each run with nothing above it.                                                                                                                                                                                  | `tests/core/layers.ts`         |

## 2. The contract a feature answers

A feature is made from the SQL there is so far, and answers two things (`src/runtime/feature.ts`):

```ts
type Feature<Sql, Store> = {
  /** That SQL with the feature's own around it. It is run at each start, at each approval, and on each copy. */
  sql?: Sql;
  /** Join the live app, by the loop's hooks, and answer the feature's routes if it has any. `store` is the app's. */
  serve?(s: Catboat, store: Store): MaybePromise<object | void>;
};
```

It isn't new. `trail()` and `undo()` answered it already, on both databases, and `assemblies()` did but for wanting `remake`. An app
can still call them by hand. What is new is that every feature is joined by it. `src/app/features.ts` makes and orders them for both
databases, and is given how each is made on one (`src/app/parts.ts`, `src/app/postgres/postgres.ts`), where a public function of
another shape is fitted to it.

```mermaid
flowchart LR
  A["make each, in order, from the SQL so far"] --> B["members run all the SQL"] --> C["serve each, assemblies last"]
  C -. "onCopy" .-> D["a Preview's copy of the app is joined, in the order served"]
```

**They are made in one order: assemblies, compute, trail, undo, files, door.** They are served in it too, but for assemblies, which
are last (`tests/core/app/features.test.ts`).

- **Assemblies** are made first, as what is live of them is the app's own SQL, and the rest works on their docs too. They are served
  last, as they begin at once to try the drafts that wait, and a start that another feature refuses is to leave those alone.
- **Compute** is before the trail and undo, as they keep what is written to its docs. It is served before undo, so that undo
  keeps what a write's formulas became.
- **The trail and undo** are after every doc there is.
- **Files and the door** have routes, and no view. The door is given what the others have.
- **Members** aren't in the list. They run it: their own views, then the list's SQL, then their rules.

Once served, a feature joins the loop by `s.around` (do something in place of a write, or about it), `s.recorded` (keep something in the
write's own transaction), `s.hear` (a page's messages), `s.store.watch` (which tables a commit changed), `s.onStop`, and `onCopy(s, …)`. On PostgreSQL the first two are the store's, as
what they are handed is a connection.

**`onCopy` (`src/runtime/feature.ts`) is how a feature is in Previews.** A Preview runs the app on a copy of its store, and formulas
and undo work there. A feature that a copy has too says so as it is served (`onCopy(s, (copy) => …)`), and a Preview calls
`joinCopy(s, copy)`. So building attaches no feature by name, on either database, and one added later is in Previews without building
being changed.

### Each feature against it

| Feature    | `sql`                                                | `serve`                                                    | On a copy                                                |
| ---------- | ---------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------- |
| Assemblies | their views and rules                                | tries, previews, approves; the routes a page reads code by | nothing: a Preview doesn't build                         |
| Compute    | its docs and rules, if it may start                  | formulas in each write; sources                            | formulas; examples in place of sources                   |
| Trail      | its doc                                              | records each write; trims hourly                           | nothing                                                  |
| Undo       | its doc                                              | keeps each write's undoing; does an undo                   | the same, with the same options                          |
| Files      | none of its own; makes its tables as it is asked for | `/file/:name`; sweeps                                      | nothing. A file is read through the copy a pass opens    |
| Door       | none                                                 | `/mcp/:token`                                              | nothing. An agent joins a Preview through the app's door |

### Where it is hard

1. **People don't fit, and stay out.** Members run the app's SQL between their views and their rules, and answer `remake`,
   which makes it all again. One contract for the runner and what it runs would need a before, an after and an answer that no feature uses.
   One thing goes the other way: members look for the table `catboat_cell`, to let compute read as each member (the view `asks`).
2. **Whether compute is on depends on the app**, as an app may have a doc of its own called `cells`. SQLite knows as compute is made, and
   PostgreSQL only inside the start's transaction. So compute answers `on()` beside the two. Only what is served asks it (compute itself, the
   door and assemblies), and by then both databases know.
3. **Files make their tables as their SQL is asked for**, on both databases, inside the start's transaction, so a start that fails
   leaves none. It can't be sooner for every store: one from 0.3 has the tables by older names, and SQLite renames none while a view reads
   what isn't there. A store in a bucket has them made before the app's migrations as well, as it always did, and a migration may read
   them.
4. **Assemblies need `remake` to serve**, which members make after them. No other feature does, so the app hands it over where it makes
   assemblies, and `serve` doesn't take it.
5. **Assemblies have SQL to run before the app's migrations**, for stores from before 0.5: `migrations` on SQLite, and `promote`
   on PostgreSQL. It is an upgrade and not a way of joining, so members are still given it by name.
6. **`app()` answers at once, and `postgresApp()` later.** So each has its own few lines that serve the list. One written as
   a `Step` for both was longer to read than the two.

### What features still know of each other

A Preview's pass opens its copy of the app. SQLite keeps the copy with the pass. On PostgreSQL building says how to find one
(`copiesByPass`, beside the passes), as another server may have it. So files needn't be told of Previews. The door shows an agent the
images in a doc, and finds one half swept away as files do: by the store (`src/store/kept-file.ts`).

| Arrow              | What it is, and why it stays                                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| files → people     | Passes. A pass stands in for a link, so it is people's. People are the ground.                                                                                                  |
| building → people  | Members, the app opened on a copy, and passes. The same.                                                                                                                        |
| door → compute     | One document, `compute.md`, which an agent asks for by name. `briefing(…, true)` is an app's to call, and has to find it. No code is imported.                                  |
| building → door    | Two types: what building gives the door, a Preview found and the words for agents. No code is imported.                                                                         |
| building → compute | An assembly may hold a `.needs.json` and change cells. Compute alone knows whether a need is right, and how the cells settle after a migration. Its page modules too, as below. |
| building → history | Page modules alone. `browser-modules.ts` names every module that a page can import, so that they are in an app compiled to one file.                                            |

History knows the names of catboat's eight docs (`catboat-docs.ts`), to leave private fields out. It is one table, and a test fails if
a doc is missing. Spread over the features, a forgotten `credentials` would be harder to see _(inferred)_.

## 3. Decisions

| Topic                               | Decision                                           | Why, and what was rejected                                                                                                                                                                                                                                               |
| ----------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The contract's shape                | What the public functions answer already           | An app put together by hand goes on working, and no public function has to change. Rejected: a new contract of `tables`, `rules`, `serve` and `preview`. It is tidier alone, but each public function would be kept as a wrapper around it, or go in a breaking release. |
| How a feature gets what another has | By arguments, in the one place that makes the list | Each need can be read there. Rejected: a registry that features put things in, as catboat-slim's `ServerWiring` is. Two features here need anything of another.                                                                                                          |
| How a feature joins a Preview       | It says so as it is served (`onCopy`)              | Rejected: giving building the list. An app put together by hand gives it none, and its Previews would lose undo and formulas without a word.                                                                                                                             |
| Recording a write                   | In the write's own transaction                     | A write and its record stand or fall together. Rejected: keeping the record after the commit, as a crash between the two loses it.                                                                                                                                       |
| Which features are on               | The list says                                      | Rejected: a table of capabilities. One question is asked, whether compute is on.                                                                                                                                                                                         |
| Commands that describe themselves   | No                                                 | An agent has a few tools that write to any doc. What a doc takes is its view and triggers, which the agent reads in the doc `code`, and a refusal is in the trigger's own words. A description beside them would say each rule twice, and the two would drift.           |

**Not taken from catboat-slim:** documents kept as JSON and changed by JSON Patch (SQL keeps the rows, and the views say who sees
what); `DocProvider` (a view and its triggers are that boundary); `StorageBackend`, a store of keys and values (features keep rows, and
join them to the app's); attributes that tell a page which features are on (no page has asked). **Taken from it:** this document,
agreed before the code, with a reason for each decision and what was rejected.

## 4. Adding a feature

1. Write it in `src/features/<name>/`, answering `{ sql, serve }`, with PostgreSQL's half in `postgres/`. It calls `onCopy` as it is
   served, if Previews are to have it.
2. Give the app a way to ask for it (`AppOptions`, in `src/app/parts.ts`).
3. Put it in the order (`src/app/features.ts`), and say how each database makes it (`src/app/parts.ts`,
   `src/app/postgres/postgres.ts`).
4. Give it its layer (`tests/core/layers.ts`), and draw it above.
5. If it has a doc, add that to `src/features/history/catboat-docs.ts`; if it has tables, to `src/building/schema/catboat-tables.ts`
   and to the move to PostgreSQL (`src/app/to-postgres/`).
