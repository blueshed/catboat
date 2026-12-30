# Contracts

What the parts of catboat's library promise each other. [The spec](spec.md) says what the two loops promise an app and a page.

**Status:** it says what is built. A reason marked _(inferred)_ is read from the code: nobody had written it down.

## The whole shape

```mermaid
flowchart TB
  app["app: the list of features, and the start"]
  assemblies["assemblies: what an agent writes, and a person approves"]
  trials["trials: tried on a copy"]
  preview["preview: seen on a copy"]
  approval["approval: made live"]
  browser["browser: every module a page can load"]
  mcp["mcp: agents"]
  files["files"]
  compute["compute: cells, sources and needs, joined to an app"]
  needs["needs: what an app needs of them"]
  sources["sources: what the server brings in"]
  cells["cells: values and formulas"]
  cell-cards["cell-cards: cells on a page"]
  trail["trail: who wrote what"]
  undo["undo"]
  members["members: who is in"]
  people["people: who is asking"]
  to-postgres["to-postgres: a store moved"]
  snapshot["snapshot: a store in a bucket"]
  core["core: the loop, and what a store is"]
  app --> assemblies
  app --> compute
  app --> files
  app --> mcp
  app --> members
  app --> people
  app --> snapshot
  app --> to-postgres
  app --> trail
  app --> undo
  assemblies --> approval
  assemblies --> browser
  assemblies --> cell-cards
  assemblies --> mcp
  assemblies --> members
  assemblies --> needs
  assemblies --> people
  assemblies --> preview
  assemblies --> trials
  trials --> approval
  trials --> browser
  trials --> members
  trials --> needs
  trials --> preview
  preview --> approval
  preview --> browser
  preview --> cell-cards
  preview --> mcp
  preview --> members
  preview --> needs
  preview --> people
  preview --> trials
  preview --> undo
  approval --> cells
  approval --> compute
  approval --> members
  browser --> assemblies
  browser --> cell-cards
  browser --> members
  browser --> needs
  browser --> preview
  browser --> sources
  browser --> trail
  browser --> undo
  mcp --> compute
  files --> people
  compute --> cells
  compute --> needs
  compute --> sources
  needs --> cell-cards
  needs --> cells
  needs --> compute
  sources --> cell-cards
  sources --> cells
  sources --> needs
  undo --> trail
  members --> people
  to-postgres --> assemblies
  to-postgres --> compute
  to-postgres --> files
  to-postgres --> members
  to-postgres --> trail
  people --> core
```

An arrow is one part's code importing another's. People, the runtime and the store are the ground that features stand on. Every part
uses the last two, so only people's arrow is drawn to them. The arrows between the rest are all there are: a test compares them with the
imports (`tests/core/layout.test.ts`), and section 2 says why each is there. A feature with no arrow to another doesn't know of it.

## 1. The boundaries already there

| Boundary            | What it promises                                                                                                                                                                                                      | Where                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| A doc               | A document-relational mapping: the view `doc_…` maps rows to a document, and says who sees what of it; its triggers map each change back to rows, and say who may make it. People and agents go through the same two. | `docs/spec.md`, runtime 2, 8 |
| The store           | `DocStore`, and the questions the loop asks of it (`StoreHooks`). Any answer may be a promise, as PostgreSQL's must be.                                                                                               | `src/core/store.ts`          |
| Work inside a write | Written once, as a `Step`. SQLite runs it straight through, and PostgreSQL waits at each answer.                                                                                                                      | `src/core/in-write.ts`       |
| Who is asking       | `Auth`. Where none is given, everybody is let in as one person.                                                                                                                                                       | `src/core/who.ts`            |
| What files ask      | `FileStore`, five things files need of either database, and `Store`, a folder or a bucket for the bytes.                                                                                                              | `src/files/record.ts`        |
| Layers              | Ten, each run with nothing above it.                                                                                                                                                                                  | `tests/core/layers.ts`       |

## 2. The contract a feature answers

A feature is made from the SQL there is so far, and answers two things (`src/core/feature.ts`):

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

`trail()` and `undo()` answer it, on both databases, and `assemblies()` does but for wanting `remake`. An app can call them by hand.
Where it starts by `app()`, each feature it asks for is joined by it, from a list.

**Each feature has a file that says what it adds, `feature.ts` in its folder:** its docs, routes and page elements, in words, and how
it is made at a start (`AppFeature`, in `src/core/feature.ts`). There a public function of another shape is fitted to the contract. How it is
made on PostgreSQL is at the end of its `<name>.pg.ts`, as an app on SQLite is to load none of that.

```ts
type AppFeature<Name extends string, Start, Made> = {
  name: Name;
  /** It is served after all the others, whatever its place in the list. */
  isServedLast?: true;
  make: (start: Start) => Made | undefined;
};
```

`Start` is what this feature needs of a start, and no more: the database, the SQL so far (`sql`), what the app asked for (`asked`), and what the
features before it made (`made`). The lists are `src/app/features.ts` and, for PostgreSQL, `src/app/features.pg.ts`. The types hold each
list to giving every feature what it needs, and `makeFeatures` (`src/core/feature.ts`) makes a list, knowing none of them.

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

**`onCopy` (`src/core/feature.ts`) is how a feature is in Previews.** A Preview runs the app on a copy of its store, and formulas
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
4. **Assemblies need `remake` to serve**, which members make after them. No other feature does, so assemblies are given a function that
   answers it, to call as they are served, and `serve` doesn't take it.
5. **Assemblies have SQL to run before the app's migrations**, for stores from before 0.5: `migrations` on SQLite, and `promote`
   on PostgreSQL. It is an upgrade and not a way of joining. On SQLite it goes with the app's SQL, as the app's own migrations do
   (`madeAround`). On PostgreSQL the app gives it to members by name (`beforeMigrate`).
6. **`app()` answers at once, and `postgresApp()` later.** So each has its own few lines that serve the list. One written as
   a `Step` for both was longer to read than the two.

### What features still know of each other

A Preview's pass opens its copy of the app. SQLite keeps the copy with the pass. On PostgreSQL building says how to find one
(`copiesByPass`, beside the passes), as another server may have it. So files needn't be told of Previews. The door shows an agent the
images in a doc, and finds one half swept away as files do: by the store (`src/core/store.ts`).

Below, building is `assemblies/`, `trials/`, `preview/`, `approval/` and `browser/`; compute is `compute/`, `cells/`, `cell-cards/`,
`sources/` and `needs/`; and history is `trail/`. Within each of the first two the folders use one another, both ways in places.

| Arrow                    | What it is, and why it stays                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| files → people           | Passes. A pass stands in for a link, so it is people's. People are the ground.                                                                                                        |
| building → people        | Members, the app opened on a copy, and passes. The same.                                                                                                                              |
| door → compute           | One document, `compute/compute.md`, which an agent asks for by name. `briefing(…, true)` is an app's to call, and has to find it. No code is imported.                                |
| building → door          | Two types: what building gives the door, a Preview found and the words for agents. No code is imported.                                                                               |
| building → compute       | An assembly may hold a `.needs.json` and change cells. Compute alone knows whether a need is right, and how the cells settle after a migration. Its page modules too, as below.       |
| building → history, undo | Page modules alone. `browser/browser-modules.ts` names every module that a page can import, so that they are in an app compiled to one file, and Preview's frame loads Undo's button. |
| undo → history           | What a write does (`doing`), as the trail says it, and which of catboat's own docs can't be undone (`trail/catboat-docs.ts`).                                                         |

History knows the names of catboat's eight docs (`trail/catboat-docs.ts`), to leave private fields out. It is one table, and a test fails if
a doc is missing. Spread over the features, a forgotten `credentials` would be harder to see _(inferred)_.

## 3. Decisions

| Topic                               | Decision                                                                              | Why, and what was rejected                                                                                                                                                                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The contract's shape                | What the public functions answer already                                              | An app put together by hand goes on working, and no public function has to change. Rejected: a new contract of `tables`, `rules`, `serve` and `preview`. It is tidier alone, but each public function would be kept as a wrapper around it, or go in a breaking release. |
| How a feature gets what another has | By `made`, what the features before it made, of which its own type says what it needs | Each need can be read in the feature that has it, and the types refuse a list that doesn't meet it. Rejected: a registry that features put things in by a string, as catboat-slim's `ServerWiring` is, where a need that nothing meets is found as it runs.              |
| What makes the list                 | The app's own two files, one for each database                                        | Rejected: one list for both, as an app on SQLite would then load PostgreSQL's code; and features that add themselves as they are imported, as their order would be that of the imports.                                                                                  |
| How a feature joins a Preview       | It says so as it is served (`onCopy`)                                                 | Rejected: giving building the list. An app put together by hand gives it none, and its Previews would lose undo and formulas without a word.                                                                                                                             |
| Recording a write                   | In the write's own transaction                                                        | A write and its record stand or fall together. Rejected: keeping the record after the commit, as a crash between the two loses it.                                                                                                                                       |
| Which features are on               | The list says                                                                         | Rejected: a table of capabilities. One question is asked, whether compute is on.                                                                                                                                                                                         |
| Commands that describe themselves   | No                                                                                    | An agent has a few tools that write to any doc. What a doc takes is its view and triggers, which the agent reads in the doc `code`, and a refusal is in the trigger's own words. A description beside them would say each rule twice, and the two would drift.           |

**Not taken from catboat-slim:** documents kept as JSON and changed by JSON Patch (SQL keeps the rows, and the views say who sees
what); `DocProvider` (a view and its triggers are that boundary); `StorageBackend`, a store of keys and values (features keep rows, and
join them to the app's); attributes that tell a page which features are on (no page has asked). **Taken from it:** this document,
agreed before the code, with a reason for each decision and what was rejected.

## 4. Adding a feature

1. Write it in `src/<name>/`, one folder with none inside: what answers `{ sql, serve }`, its page elements, and PostgreSQL's half in
   `<name>.pg.ts`. It calls `onCopy` as it is served, if Previews are to have it. Its tests are in `tests/core/<name>/`.
2. Say what it adds in `src/<name>/feature.ts`, and at the end of `<name>.pg.ts`.
3. Put it in the two lists (`src/app/features.ts` and `src/app/features.pg.ts`), and give the app a way to ask for it (`AppOptions`,
   in `src/app/parts.ts`).
4. Give it its layer (`tests/core/layers.ts`), and draw it above.
5. If it has a doc, add that to `src/trail/catboat-docs.ts`; if it has tables, to `src/approval/copy.ts`
   and to the move to PostgreSQL (`src/to-postgres/`). If it has page elements, add them to `src/browser/`.

## 5. What may come between two steps

The loop is plain async, so wherever it waits, something else may go on: another write, a telling, somebody who comes or goes, an
approval, a stop, or a connection lost. SQLite itself answers at once, but the loop waits for it as for any store, so this is so on all
three. These are the places where it waits between two steps that belong together. `tests/core/app/overlaps.pg.test.ts` and
`answered.test.ts` there make something else happen at five of the questions the loop asks its store, on each kind of store.

**A write, its answer, and what pages are told**

| Between                                         | What may come                                                            | Why it is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Writes that wait for the same turn              | Each other                                                               | Those that wait together are made one after another, for 100 ms at most, and then told once (`ask` in `core/writing.ts`): asking the open docs again is most of what a write costs on PostgreSQL. A page hears only `done`, or why not, and only after that telling. An agent, or code, is answered with what its own write changed in that doc, read before and after it as part of the write, and with what was told of other docs, which may hold what a write told with it changed. One whose writer hasn't the doc open is told alone. A refusal waits for the telling too, and whoever is refused is told first, as the writers are, as what it was refused for may be what a write before it changed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A page's write, and an agent's or code's        | Each other                                                               | They share one order (`takePlace` in `core/writing.ts`). A page's write has its place as it is heard, code's as `s.write` is called, and an agent's once its doc has been opened, which is read first. Several servers on one PostgreSQL each keep an order of their own, and their writes take the schema's lock in turn. A store's `mutate` isn't in the order: await one before the other where that matters. Rejected: making the next write while one is told, as 0.5.1 did on PostgreSQL, as one may then be answered with another's.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A write kept, and its answer read               | Another server's write, code's own (`store.mutate`), or another telling  | Where the writer has the written doc open, it is read before and after the write, with nothing between: in the write's own transaction, and on SQLite in one step that waits for nothing (`reads` on the store's `Writer`). The answer is the difference, whatever else is told meanwhile. (SQL that takes no turn with the writes may still come between: todo 682.) An agent is answered with every field of each thing it changed, from the same reading (`fieldsOf` in `core/delta.ts`). On PostgreSQL what the app left for the commit (a deferred trigger) is done after both, so it isn't in the answer: pages are told of it, as from the end of the write the triggers say what is written themselves (`tellServers` in `postgres/listen.ts`), and whoever asks reads the doc again (todo 678). Rejected: `set constraints all immediate` before the second reading, as a trigger that relies on being deferred then keeps something else, or is refused, where somebody is answered; and the same in a savepoint that is undone, as what it reads then isn't what is kept. Where either reading fails, the write is kept and its answer has nothing of that doc: an agent is told so (`isUnread`). It is never answered from what the pages are told, as that may be another's. Other docs are answered as they were told, so another's change may be among theirs. What code wrote straight to SQLite before is in the first reading, so it is told to the pages and is no part of the answer. |
| A write that replaces its page's link, and told | A telling, which checks every page, or anybody else who asks whose it is | The new link is asked for in the write itself, and is on the page before anything can see that the old one has gone (`renew`). On PostgreSQL that is whenever the write may have changed whose a link is, in whichever table the app keeps them (`mayChangeLinks`). Whoever asks first puts it in the old one's place, and one who asked by the old at that moment asks again, as often as the link is replaced meanwhile (`whoIs` in `core/who.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A message heard, and its write made             | Another page's message, or an agent's write                              | A write has its place before anything is waited for (`placeWrite` in `core/socket.ts`), and all ask whose their page is side by side. It keeps it only while the store answers that. Where an app's hearer (`s.hear`) takes its time over it, or the page said something before it that isn't a write and isn't answered yet, the writes behind it go on, and it takes its place after: so a hearer may wait for any write, its own or one by the app's worker, and that write comes first. Rejected: a place kept while an app hears, with a mark on the hearer's own writes to let them by, as a worker's have no mark, and both waited for ever. Whatever a hearer answers that has a `then` is waited for, as it may be a promise of another realm, and nothing else is: a hearer that answers nothing keeps the write in its place. After such a wait, whose the page is is asked again. A page is heard in the order it speaks, and a write waits for none of that page's writes before it to be answered.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A message heard, and its write made             | Its page goes, or the server stops                                       | The write is made, if it had its place before the stop was through, though it gave that up to wait for a hearer or for what its page said before it (`takePlace` refuses any other after that, and the page comes back to the next server). Anything else the page asked is left (`hearMessage` in `core/socket.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A page let in, and its write made               | Its link replaced, or its member taken away                              | The store asks again in the write (`checkStillAllowed`; on PostgreSQL the link's row, in the transaction).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Pages checked, and told                         | A page's link taken away or replaced                                     | Nothing comes between. The open docs are read, and every page is asked after, at one moment of the store (`atOneMoment` on the store's hooks): one transaction of SQLite, or one snapshot of PostgreSQL. As that ends, those shut out are closed and the others are sent what was read, with no wait before either (`deliver` in `core/tell.ts`). So whatever a page is sent, its link opened as it was read, and a page shut out later is closed at the next telling. A page that came, or was given another link, after the moment began may have a link newer than it: the first isn't asked after, and the second comes back (`askAfterAll` in `core/who.ts`). On a store of this process's own nobody is asked after if nothing written may have shut anyone out. Elsewhere every page is, at each telling, as another server's write may be read before it is heard of; that is one query for all of them (`postgres/who.ts`). That somebody left is told after what closed their page, in a change of its own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A view asked again for several people           | It fails for one of them                                                 | Each of its docs is then asked by itself, so that the others are told (`askAgain` in `core/delta.ts`). Those that fail stay behind, and aren't asked again until something that the view reads is written, or views may have changed (one that was dropped has nothing left to read, and its pages are emptied): a view that fails for everybody then costs other writes nothing. A write that it does read asks each of them again, and so does any write where what failed may pass, such as a limit on time (`passing` on the store). Then none is asked by itself, and everybody who has the doc waits for that next write, though it was slow for one alone. Rejected: each by itself there too, as a view that is always over its limit then held up every write, to whatever table, by that limit times the people who have it open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

**A doc opened**

| Between                                   | What may come                        | Why it is right                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A doc read, and sent                      | A write that changes it              | It is told by the count of writes that it was read at (`writeCount`, `core/delta.ts`): read again where one came meanwhile, and put right by the telling that follows. |
| A doc asked for, and sent                 | Its page goes, or closes the doc     | Whether it still wants it is asked after each wait (`hasLeft` in `core/subscribe.ts`). What was opened for it is closed.                                               |
| A doc read for a page, and sent           | The page's link is taken away        | The page is asked after again once the doc is read, and is closed without it if it is shut out (`isStillIn` in `core/who.ts`).                                         |
| The parts of a doc's view read, and asked | An approval makes the view again     | The parts are looked at again once it has answered, and asked again if they are others (`core/read.ts`).                                                               |
| Docs read for a page's HTML               | A write between one doc and the next | Each has the `rev` it was read at. The page says it as it opens the doc, and is sent the doc whole if that isn't what it is now.                                       |

**Who is asking**

| Between                                                | What may come                                                              | Why it is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An account found, and its session made                 | The member is taken away, or invited again to sign in with another account | The session is made only while the member is there and the account is still theirs, and the browser is answered 403 where none was. On PostgreSQL it waits its turn with the writes (`createSession`), or one of the two would find the other's row, and fail. SQL of another program takes no turn, so the account's row and then the member's are held first (`holdAccount`, `holdMember`), in the order in which a member's removal deletes them, or each could wait for the other.                                                                                                                                                                                                                                                                                                                                          |
| A page let in, and its websocket open                  | Its link is replaced                                                       | It is asked again at its first message, and at each telling. Its first HTML is asked after once more when it is filled, and begun again if that is somebody else by then (`serve` in `core/routes.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A page open, and its link asked after                  | An app gives that link to somebody else                                    | Who it is now is held to who the page was opened as (`ifSame` in `links.ts`), and the page is shut if they differ.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A page's session or link found good, and a change told | Its time is up, with nothing written                                       | Every page's is asked at the moment the docs are read, so one that has ended by then is closed and sent nothing of them (`askAfterAll` in `core/who.ts`). On PostgreSQL those of all the pages are asked together (`postgres/who.ts`): one query for links, or two where guest links are turned off; where people sign in with accounts, one for their sessions and three for guests' links. An app's own provider is asked for each. Where its SQL fails for one, each is asked by itself, so that the others have their answer (`checkApart`). Where no open doc is to be told, they are asked only if a session or link may have ended (`mayHaveEnded` in `people/sign-in.ts`, `mayChangeLinks`). A member's link that runs out between the beginning of PostgreSQL's transaction and its first read still counts: todo 689. |
| Any question of whose a link or session is             | The connection is lost                                                     | It is thrown on, not taken for "nobody's": a route answers 503, an agent the same, and a page's socket closes to come again, still signed in. Where it is lost inside a write's transaction, that write is refused as one that couldn't be written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

**Starting and stopping**

| Between                                        | What may come                                                   | Why it is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One feature served, and the next               | The next can't start                                            | The start stops all that it had begun, and lets the store go, before it fails (`src/app/`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A migration and what is made after it          | A failure                                                       | On each store they are one transaction (`members.ts`). Compute's tables may stay, empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A message being answered, and the store closed | The server is stopped                                           | `drain` in `core/loop.ts` waits for the pages' messages, however slow the store is, then for agents' calls (`core/socket.ts`), then for the writes asked for by then, and tells every open doc. Then it does what `onStop` was given. What was written meanwhile, by those and by pages too, is made and told, and a write that is asked for after that is refused in words that say nothing was written. Only an app that hears a message (`s.hear`) has a limit, as it may never answer: 5 s once the writes asked for by then are made (`inItsTime` in `core/socket.ts`). Its page is then closed to come back, and what the page said after is still done. All who ask for the stop wait for the same one, but for what `onStop` was given: that waits for all but the stop, which waits for it. So code that writes until it is told to stop holds up nothing. (On PostgreSQL and on a store in a bucket the app's `stop` closes the pages first, and they open their docs again on the next server.) |
| One thing stopped, and the next                | The first fails                                                 | The others are stopped all the same, the store and its lease are let go, and then the stop fails (`drain` in `core/loop.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A write kept, and told                         | The connection is lost, or another server takes the bucket over | Pages are told a second later, or by the other server as they come back. The write is kept, and whoever wrote it is answered with what it changed in its own doc, which was read with it, but not in others: todo 659.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

**The features**

| Between                                                   | What may come                                      | Why it is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A write, its trail, its undoing and its formulas          | Another write                                      | All are in the write's transaction. An undo's step is claimed in it.                                                                                                                                                                                                                                                                                                                                                                                                               |
| A source's answer, and the cell it sets                   | Its source or credential is changed                | The write that sets the cell asks again whether the source is as it was, and a post's whether its credential is too. On PostgreSQL it asks too that this server still leads.                                                                                                                                                                                                                                                                                                       |
| Compute's copy on PostgreSQL, and a write                 | Another server's write                             | The copy reads the log of changes in the write's transaction before it works anything out.                                                                                                                                                                                                                                                                                                                                                                                         |
| A file's bytes kept, and its row; swept, and gone         | The same file kept again                           | Whoever keeps a file records it before its bytes. The sweep asks whether it is needed before it copies the bytes and before it deletes them, and one kept meanwhile is put back from that copy (`files/kept-files.ts`).                                                                                                                                                                                                                                                            |
| A Preview made, and opened                                | An approval, or its page goes                      | The approvals since are counted (`timesEnded` in `preview.ts`), and it is dropped where there was one. A doc is sent whole before any change to it. Whose the page is isn't asked again before that: todo 669.                                                                                                                                                                                                                                                                     |
| A Preview drawn, and seen                                 | Its draft is written again, or another is approved | Each message of the page says which draft it shows, on which version. One that opens or writes for an older draft is refused, and none is put in its place; one that says an older draft was seen counts for nothing. So only what was shown is taken as seen. A page from before 0.6 doesn't say which, and is told to load again once it says that it has seen one. What the server answers has the drawing's mark (`draw`), and the page leaves what isn't of the one it shows. |
| A Preview used, by its page, an agent or a file's address | It ends                                            | Its copy goes, and says so in the database's own words. So whoever meets a fault in a copy asks whether the Preview is still open, and answers that it has ended if not. On PostgreSQL its row goes before its copy does.                                                                                                                                                                                                                                                          |
| A pass given, and used                                    | Its holder is taken away                           | Whose it is is asked at each use.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A trial begun, and written down                           | The draft is edited; the server stops              | The trial is kept only for the draft and version it tried. A server that is stopping writes nothing, and the next start tries again.                                                                                                                                                                                                                                                                                                                                               |

A call that waits for nothing between two of its steps isn't here. One added later that does wait belongs in this list, with its
overlap in the tests.
