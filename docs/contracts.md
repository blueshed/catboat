# Contracts

What the parts of catboat's library promise each other. [The spec](spec.md) says what the two loops promise an app and a page.

**Status:** it says what is built. A reason marked _(inferred)_ is read from the code: nobody had written it down.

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

On SQLite `serve` answers at once, as the start doesn't wait: what a promise answered there would be lost. On PostgreSQL it is waited
for.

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
3. **Files make their tables as their SQL is asked for**, on both databases, inside the start's transaction, so a start whose SQL fails
   leaves none. (One that fails later, as it begins to serve, leaves what its SQL made, the app's migrations too.) A store from 0.3 has them by older names: they are copied into the new ones and dropped, as SQLite renames none while a
   view reads what isn't there. A store in a bucket has them made before the app's migrations as well, as it always did, and a migration may read
   them.
4. **Assemblies need `remake` to serve**, which members make after them. No other feature does, so the app hands it over where it makes
   assemblies, and `serve` doesn't take it.
5. **Assemblies have SQL to run before the app's migrations**, for stores from before 0.5: `migrations` on SQLite, and `promote`
   on PostgreSQL. It is an upgrade and not a way of joining. On SQLite it goes with the app's SQL, as the app's own migrations do
   (`madeAround`). On PostgreSQL members are given it by name (`beforeMigrate`).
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
| building → history | Page modules alone. `browser-modules.ts` names every module that a page can import, so that they are in an app compiled to one file, and Preview's frame loads Undo's button.   |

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

## 5. What may come between two steps

The loop is plain async, so wherever it waits, something else may go on: another write, a telling, somebody who comes or goes, an
approval, a stop, or a connection lost. SQLite itself answers at once, but the loop waits for it as for any store, so this is so on all
three. These are the places where it waits between two steps that belong together. `tests/core/app/postgres/overlaps.test.ts` and
`answered.test.ts` there make something else happen at six of the questions the loop asks its store, on each kind of store.

**A write, its answer, and what pages are told**

| Between                                         | What may come                                                            | Why it is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Writes that wait for the same turn              | Each other                                                               | Those that wait together are made one after another, for 100 ms at most, and then told once (`ask` in `socket/write.ts`): asking the open docs again is most of what a write costs on PostgreSQL. A page hears only `done`, or why not, and only after that telling. An agent, or code, is answered with what its own write changed in that doc, read before and after it as part of the write, and with what was told of other docs, which may hold what a write told with it changed. One whose writer hasn't the doc open is told alone. A refusal waits for the telling too, and whoever is refused is told first, as the writers are, as what it was refused for may be what a write before it changed.                                                                                                                                                                            |
| A page's write, and an agent's or code's        | Each other                                                               | They share one order (`takePlace` in `socket/write.ts`). A page's write has its place as it is heard, code's as `s.write` is called, and an agent's once its doc has been opened, which is read first. Several servers on one PostgreSQL each keep an order of their own, and their writes take the schema's lock in turn. A store's `mutate` isn't in the order: await one before the other where that matters. Rejected: making the next write while one is told, as 0.5.1 did on PostgreSQL, as one may then be answered with another's.                                                                                                                                                                                                                                                                                                                                             |
| A write kept, and its answer read               | Another server's write, code's own (`store.mutate`), or another telling  | Where the writer has the written doc open, it is read before and after the write, with nothing between: in the write's own transaction, and on SQLite in one step that waits for nothing (`reads` on the store's `Writer`). The answer is the difference, whatever else is told meanwhile. An agent is answered with every field of each thing it changed, from the same reading (`fieldsOf` in `tell/open-doc.ts`). Other docs are answered as they were told, so another's change may be among theirs. The written doc is answered so too where code wrote straight to SQLite just before and that isn't told yet, and on PostgreSQL where the write is of the schema.                                                                                                                                                                                                                |
| A write that replaces its page's link, and told | A telling, which checks every page, or anybody else who asks whose it is | The new link is asked for in the write itself, and is on the page before anything can see that the old one has gone (`renew`). On PostgreSQL that is whenever the write may have changed whose a link is, in whichever table the app keeps them (`mayChangeLinks`). Whoever asks first puts it in the old one's place, and one who asked by the old at that moment asks again (`whoIs` in `who/pages.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A message heard, and its write made             | Another page's message, or an agent's write                              | A write has its place before anything is waited for (`placeWrite` in `socket/socket.ts`), and all ask whose their page is side by side. It keeps it only while the store answers that. Where an app's hearer (`s.hear`) takes its time over it, or the page said something before it that isn't a write and isn't answered yet, the writes behind it go on, and it takes its place after: so a hearer may wait for any write, its own or one by the app's worker, and that write comes first. Rejected: a place kept while an app hears, with a mark on the hearer's own writes to let them by, as a worker's have no mark, and both waited for ever. A page is heard in the order it speaks, and a write waits for none of that page's writes before it to be answered.                                                                                                                |
| A message heard, and its write made             | Its page goes, or the server stops                                       | The write is made. Anything else the page asked is left (`hearMessage` in `socket/socket.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A page let in, and its write made               | Its link replaced, or its member taken away                              | The store asks again in the write (`checkStillAllowed`; on PostgreSQL the link's row, in the transaction).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Pages checked, and told                         | A page's link taken away or replaced                                     | One telling at a time. The pages are checked before the docs are read, and again after it, before anything is sent (`closeShutOutSince` in `who/pages.ts`), as what was read may have been written after the first check. What code wrote straight to SQLite is taken note of only in the telling's own turn, so that one at work sees that there is some. The second asks only if something that can shut a page out was written since. On PostgreSQL another server's write can be read before it is heard of, so each reading of the open docs answers which transactions it saw, and every page is asked after where one of them wasn't heard of, or the reading doesn't say (`moments` in `src/store/postgres/read/moments.ts`). Rejected: asking after every page at every telling, which cost each write a question for each page. Then nothing is waited for until all is sent. |
| A view asked again for several people           | It fails for one of them                                                 | Each of its docs is then asked by itself, so that the others are told (`askAgain` in `tell/delta.ts`). Those that fail stay behind until the next write.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

**A doc opened**

| Between                                   | What may come                        | Why it is right                                                                                                                                                           |
| ----------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A doc read, and sent                      | A write that changes it              | It is told by the count of writes that it was read at (`writeCount`, `tell/open-doc.ts`): read again where one came meanwhile, and put right by the telling that follows. |
| A doc asked for, and sent                 | Its page goes, or closes the doc     | Whether it still wants it is asked after each wait (`hasLeft` in `socket/subscribe.ts`). What was opened for it is closed.                                                |
| A doc read for a page, and sent           | The page's link is taken away        | The page is asked after again once the doc is read, and is closed without it if it is shut out (`isStillIn` in `who/pages.ts`).                                           |
| The parts of a doc's view read, and asked | An approval makes the view again     | The parts are looked at again once it has answered, and asked again if they are others (`read/query.ts`).                                                                 |
| Docs read for a page's HTML               | A write between one doc and the next | Each has the `rev` it was read at. The page says it as it opens the doc, and is sent the doc whole if that isn't what it is now.                                          |

**Who is asking**

| Between                                                | What may come                                                              | Why it is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An account found, and its session made                 | The member is taken away, or invited again to sign in with another account | The session is made only while the member is there and the account is still theirs, and the browser is answered 403 where none was. On PostgreSQL it waits its turn with the writes (`createSession`), or one of the two would find the other's row, and fail. SQL of another program takes no turn, so the member's row is held first (`holdMember`).                                                                                                                                                                                                                                                                                            |
| A page let in, and its websocket open                  | Its link is replaced                                                       | It is asked again at its first message, and at each telling. The page's first HTML may have been filled after that: todo 663.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A page open, and its link asked after                  | An app gives that link to somebody else                                    | Who it is now is held to who the page was opened as (`ifSame` in `links.ts`), and the page is shut if they differ.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A page's session or link found good, and a change told | Its time is up, with nothing written                                       | On PostgreSQL every page's is asked again once the first that was found to end has (`mayHaveEnded` in `sign-in.ts`), and before each telling where the app's view `link` reads the clock (`mayChangeLinks`). Those of all the pages are asked together (`who/together.ts`): one query for links, or two where guest links are turned off; where people sign in with accounts, one for their sessions and three for guests' links. On SQLite they are asked before each telling. One that ends while the docs are being read gets that one change, as time writes nothing that would have it asked after again, and is shut at the next: todo 668. |
| Any question of whose a link or session is             | The connection is lost                                                     | It is thrown on, not taken for "nobody's": a route answers 503, an agent the same, and a page's socket closes to come again, still signed in. Where it is lost inside a write's transaction, that write is refused as one that couldn't be written.                                                                                                                                                                                                                                                                                                                                                                                               |

**Starting and stopping**

| Between                                        | What may come                                                   | Why it is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One feature served, and the next               | The next can't start                                            | The start stops all that it had begun, and lets the store go, before it fails (`src/app/`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A migration and what is made after it          | A failure                                                       | On each store they are one transaction (`members.ts`). Compute's tables may stay, empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A message being answered, and the store closed | The server is stopped                                           | `drain` in `loop.ts` waits for the pages' messages, then for agents' calls (`socket/under-way.ts`), then for the writes asked for by then, and tells every open doc. Then it does what `onStop` was given. What was written meanwhile, by those too, is made and told, and a write that is asked for after that is refused in words that say nothing was written: so code that writes until it is told to stop holds up nothing. (On PostgreSQL and on a store in a bucket the app's `stop` closes the pages first, and they open their docs again on the next server.) |
| One thing stopped, and the next                | The first fails                                                 | The others are stopped all the same, the store and its lease are let go, and then the stop fails (`drain` in `loop.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A write kept, and told                         | The connection is lost, or another server takes the bucket over | Pages are told a second later, or by the other server as they come back. The write is kept, but whoever wrote it is answered with no changes: todo 659.                                                                                                                                                                                                                                                                                                                                                                                                                 |

**The features**

| Between                                                   | What may come                                      | Why it is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A write, its trail, its undoing and its formulas          | Another write                                      | All are in the write's transaction. An undo's step is claimed in it.                                                                                                                                                                                                                                                                                                                                                                                                               |
| A source's answer, and the cell it sets                   | Its source or credential is changed                | The write that sets the cell asks again whether the source is as it was, and a post's whether its credential is too. On PostgreSQL it asks too that this server still leads.                                                                                                                                                                                                                                                                                                       |
| Compute's copy on PostgreSQL, and a write                 | Another server's write                             | The copy reads the log of changes in the write's transaction before it works anything out.                                                                                                                                                                                                                                                                                                                                                                                         |
| A file's bytes kept, and its row; swept, and gone         | The same file kept again                           | Whoever keeps a file records it before its bytes. The sweep asks whether it is needed before it copies the bytes and before it deletes them, and one kept meanwhile is put back from that copy (`kept-files.ts`).                                                                                                                                                                                                                                                                  |
| A Preview made, and opened                                | An approval, or its page goes                      | The approvals since are counted (`timesEnded` in `preview.ts`), and it is dropped where there was one. A doc is sent whole before any change to it. Whose the page is isn't asked again before that: todo 669.                                                                                                                                                                                                                                                                     |
| A Preview drawn, and seen                                 | Its draft is written again, or another is approved | Each message of the page says which draft it shows, on which version. One that opens or writes for an older draft is refused, and none is put in its place; one that says an older draft was seen counts for nothing. So only what was shown is taken as seen. A page from before 0.6 doesn't say which, and is told to load again once it says that it has seen one. What the server answers has the drawing's mark (`draw`), and the page leaves what isn't of the one it shows. |
| A Preview used, by its page, an agent or a file's address | It ends                                            | Its copy goes, and says so in the database's own words. So whoever meets a fault in a copy asks whether the Preview is still open, and answers that it has ended if not. On PostgreSQL its row goes before its copy does.                                                                                                                                                                                                                                                          |
| A pass given, and used                                    | Its holder is taken away                           | Whose it is is asked at each use.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A trial begun, and written down                           | The draft is edited; the server stops              | The trial is kept only for the draft and version it tried. A server that is stopping writes nothing, and the next start tries again.                                                                                                                                                                                                                                                                                                                                               |

A call that waits for nothing between two of its steps isn't here. One added later that does wait belongs in this list, with its
overlap in the tests.
