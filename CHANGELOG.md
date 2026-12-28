# Changelog

What each version of catboat changes, newest first; how a line is written is [CLAUDE.md](CLAUDE.md)'s. Earlier versions:
[0.4](docs/archive/changelog-0.4.md), [0.1 to 0.3](docs/archive/changelog-0.1-0.3.md), and before 0.1.0, day by day,
[docs/archive/history.md](docs/archive/history.md).

## [Unreleased]

- **To upgrade from 0.5: put `await` before `s.read`, `s.write`, `s.open` and `s.list` wherever an app's own code calls them, in its
  tests and scripts too.** The guide lists every call that changed (A database is brought forward). The type check misses a
  forgotten `await` on a write: the code goes on before the write is kept, and a refusal isn't thrown where it is caught, nor said
  anywhere. So run Bun's type-aware lint (`typeAware = true` under `[lint]` in `bunfig.toml`), whose `no-floating-promises` finds it,
  and the app's tests. An app that only starts and serves changes nothing.
- The browser suite (`bun run test:browser`) uses every example and every assembly. Each example is started by its own `main.ts` on a
  new store, and a change made on one page is seen on a second. Each folder of `examples/assemblies/` is written in through
  Blank's door, seen in Preview, approved there and used, on SQLite; and on PostgreSQL, those with no SQL that is SQLite's alone
  (clock, desktop, harbour, headcount and words). An error on a page, or a word in a server's log, fails it, and so does a folder that
  its table leaves out. It takes about 50 seconds more on GitHub.
- Every feature joins an app by one contract, and one file has them in one order for both databases (`src/app/features.ts`): given the
  SQL so far, a feature answers it with its own around it, and what to do as the app is served. They were joined by name, in a file
  for each database. Files' tables are made inside the start's transaction on SQLite too, so a start that fails leaves
  none. An app imports and gives what it did (`PostgresAppOptions` is written by way of `AppOptions`, and what `app()` answers is listed
  in another order). A test holds which part of the library imports which to the drawing in `docs/contracts.md`.
- Building and the door know nothing of files. On PostgreSQL a Preview's pass is looked for where every pass is
  (`src/features/people/links/postgres/pass.ts`), as on SQLite. Finding a file that a sweep left half taken away is said beside the store of
  files (`src/store/kept-file.ts`), so the door shows an agent an image without asking files' code. `openKept` is imported from
  `catboat/files` as it was.
- A Preview no longer names the features that its copy of the app has. Compute and undo each say, as they join an app, how they join a
  copy of it (`src/runtime/feature.ts`), on both databases, so building imports neither's attaching, and a feature added later can be in
  Previews with building as it is. An app that has turned compute or undo off has neither in a Preview, on SQLite as on PostgreSQL.
  Nothing in catboat reads `undoOptionsOf` now: it is kept, as an app can import it (650).
- Undo keeps what a write's formulas became, and a test holds it, on both databases: compute has to be served before undo, and no
  test failed when it wasn't.
- What the parts of the library promise each other is a document (`docs/contracts.md`): the one contract a feature answers, the order
  features are put in, what each still knows of another and why, and what was rejected.
- What stopped somebody who read the library with no knowledge of it is made plain. The first file (`src/store/store.ts`) says what
  a doc, a thing, a who and an assembly are. Two functions that were named as questions, and changed what they were asked about,
  are named for what they do (`endWrite`, `takeChainDepth`). Told in one place now are when a page is told of a write, how a source that feeds
  itself is stopped, what a sweep of files leaves if it stops partway, PostgreSQL's settings for a transaction, the states of a
  Preview, and why the parts of an app go in the order they do. What the code does is as it was. What wasn't mended is
  647 to 649.
- What puts an app together is written for somebody reading the code for the first time (`src/app/`). Opening a store and its lock,
  the settings taken from the process, the features in the order that they need each other, and an app whose store is in a bucket
  are each a file (`database.ts`, `settings.ts`, `parts.ts`, `snapshot-app.ts`), and `app.ts` is the start that uses them. The start on PostgreSQL
  goes in the same order. The move to PostgreSQL has its four steps at the top of `to-postgres.ts`. An app starts, stops and moves as it
  did, and imports the same names; `postgresApp`'s third argument is shown as `options`.
- The building loop is written for somebody reading the code for the first time (`src/building/`). What approving does, in
  order, is one file for both databases (`approval.ts`). A trial is parted into the process it runs in, the check of an assembly's
  scripts and needs, and the words it answers (`trial/`). Previews are parted from what each database does for them
  (`preview.ts`, `preview-copies.ts`, `postgres/preview.ts`). The upgrade of a 0.3.x store is steps, with the rewriting of SQL and of
  scripts apart (`schema/`). An assembly is written, tried, previewed and approved as it was, and stores are as they were.
- Compute is written for somebody reading the code for the first time (`src/features/compute/`). Looking a value up, the functions a
  formula may call, the order formulas are worked out in and the writes a source makes are each a file (`cells/`); so are checking
  a needs file, trying its formulas and showing it in Preview (`needs/`), and the forms a cell is edited in (`page/edit/`).
  Long functions are parted by what they do, and the comments, in the SQL too, are in plain sentences. What a cell, a source, a
  credential and a need do is as it was. An app imports the same names; two types they show are renamed (`ReadableCell`, `CellRow`).
- History is written for somebody reading the code for the first time (`src/features/history/`). What undo keeps is called a change,
  and is a table of what each kind of one has; its rules, its rows, how one is kept and how one is undone are each a file
  (`undo/changes/`). What the trail keeps and what undo does are as they were, and so is what an app calls.
- People are written for somebody reading the code for the first time (`src/features/people/`). `members.ts` begins with what a
  start makes, and in what order. What it held besides is in files of its own, for each database: the first member and their
  agent (`first-member.ts`), the secret links are encrypted with (`keys.ts`), and the tables and their upgrades (`tables.ts`).
  Signing in with Google is a function for each step. The comments in the members' SQL are in plain sentences. What people may do is as
  it was, and so is what an app imports.
- The stores are written for somebody reading them for the first time (`src/store/`): what makes a part is named for it
  (`trackChanges`, `createWatchers`, `createListener`), SQLite's and PostgreSQL's halves of a thing share its name and its shape,
  the checks of an assembly's SQL are said as a list of what is barred and why, and a comment says why in plain sentences. What
  they do is as it was, and no store changes. PostgreSQL's tests also try a link that says a guest is a member or an agent.
- The runtime loop is written for somebody reading it for the first time (`src/runtime/`): what makes a part is named for it
  (`createTeller`, `createSubscriber`, `createPublisher`), names are whole words, long functions are parted by what they do,
  and a comment says why in plain sentences. What it does is as it was, and an app imports and calls what it did.
- The agent's door has the shape files have (`src/features/door/`): the route checks the link and the message, and answers over HTTP
  (`mcp.ts`); the tools do the work, with no request in sight (`tools/tools.ts`), each one's words to an agent apart from what it
  does (`tools/described.ts`); and what MCP itself asks, version by version, is on its own (`protocol.ts`). An agent is
  answered as it was, and `mcp()` is called as it was.
- The code of files is written for somebody reading it for the first time: names are whole words, a function does one thing,
  and a comment says why in plain sentences (`src/features/files/`). What it does is as it was.
- Files are parts where one file held them all (`src/features/files/`): the files themselves, asked to keep one or give one, with
  no request in sight (`kept-files.ts`); the record of them (`record.ts`); what both ask of a database, SQLite's and PostgreSQL's
  each in its own folder; and the route, which finds who asks and answers over HTTP (`files.ts`). An agent's address for a file
  is made beside the route that takes it. What an app imports is as it was.
- Files and the agent's door are drawn in UML (`docs/uml/files.md`, `docs/uml/door.md`): the parts and which asks which, an agent's
  upload in order, and its edit in order. The diagrams are Mermaid text in the doc, which GitHub draws. `tests/core/uml/` reads the
  same text, runs the code on each database, hears each part asked, and fails where a diagram says otherwise. catboat has no part of
  Mermaid in it.
- A file kept or read while the bucket or the database can't be reached is answered `503`, to be asked again, and the log says
  why. It was `500`, as if the app were wrong. Every route is so where PostgreSQL's connection is lost.
- A file of `src/` is named for what is in it, where its name said nothing until it was opened: `shows.ts`, `edits.ts` and
  `series.ts` are `cell-views.ts`, `cell-editors.ts` and `chart-sandbox.ts`; `settle.ts` is `recalculate.ts`; two of three
  `said.ts`, and both `kept.ts`, have names of their own. PostgreSQL's half of a thing has the name SQLite's has
  (`migrations.ts`, `touched.ts`, `links.ts`, `accounts.ts`, `upgrade.ts`). Files alone are renamed, 51 of them: no function is,
  nor what an app imports, so `said.ts`, `code.ts` and `frame.ts`, served to a page by those names, keep them.
- `bun run verify` said 100% where PostgreSQL's tests were skipped, as Bun's coverage leaves out a file that no test loaded: 37
  files of `src/` were in no report, and a new file with no test would have passed. A run of all the tests (`tests/run.ts`) now
  says PostgreSQL wasn't tried, fails where any other file wasn't loaded, and ends with the names of the tests that failed.
- The tests run side by side, as do the layers, each worker with a PostgreSQL database of its own, and as many workers as the
  server has connections for. `bun run test --changed` runs those a change reaches. A role a test tries a draft as has a pool
  of two connections, not ten: `postgres-trial.test.ts` alone held 101, more than PostgreSQL allows unless it is told.
- `src/` was 121 files side by side, a feature's told apart only by its name. It is five modules now, each in folders of a few
  files: `store/`, a database and what is asked of one; `runtime/`, the runtime loop of `docs/spec.md`; `features/`, what an
  app adds to it (people, files, the door, history and compute); `building/`, the building loop; and `app/`, all of it put
  together, on SQLite or PostgreSQL. An app imports by the names it did. The tests in `tests/core/` are in folders of the
  same names.
- The runtime loop and a store on SQLite are a catboat that runs by itself: `loop(sqliteDocStore(db))` serves an app's docs,
  writes to them and tells what changed (`src/runtime/loop.ts`). Who someone is it asks of an `Auth`, a dozen questions said in
  one type (`src/runtime/who/auth.ts`), and the one it has unless it is given another lets everyone through as one `who`.
  Sign-in links and a provider's sessions are two others, which `catboat()` chooses between, as it did.
- `src/` is ten layers, each standing on those before it: the core, a store kept as a snapshot, people, files, history,
  compute, the door, building, an app, and PostgreSQL (`tests/core/layers.ts`). `bun run layers` runs each layer's tests on
  a copy of the repository that holds nothing above it, and the gate runs it. `tests/core/layout.test.ts` fails where a file
  asks something of a layer above its own, and where a folder of `src/` holds more than six files or five folders.
- The tests in `tests/core/` are with the layer they try, and start no more than it: the core's with lists of their own in place
  of `examples/lists`, a feature's with that feature alone (`household.ts`, `holding`, `keeping`, `computing`, `growing`) in
  place of `app()` or blank. `catboat.test.ts`, 43 tests of everything, is parted among them. No test went. The stores of
  older versions are in `tests/before/`, and a certificate for tests in `tests/tls/`.
- A write, and why one is refused, is in a file of its own (`src/store/write.ts`), apart from what a store is.
- A test holds what an app can import: each name of each of `package.json`'s `exports`, and how it is declared, is kept in
  `tests/core/exports.txt`, and one that goes or is declared another way fails the gate. `bun run exports` writes the file
  again (`tests/core/exports.ts`). Before, renaming `isStoreGone` passed every test on SQLite and the type check.
- `catboat()` was one function of 731 lines that did every step of the runtime loop on the server. It now puts together the
  files of `src/runtime/`, each a step, given what it asks by name and tried alone in `tests/core/runtime/` (551).
- **Breaking, for an app's own code that asks `s`:** what `catboat()` is asked of its store answers a promise on every database:
  `read`, `open`, `write`, `changed`, `list`, `holds`, `called`, `hasView`, `hasAssembliesFor` and `whoOf`. Before, SQLite answered some
  of them at once, and each had an `Async` twin. The twins (`readAsync`, `openAsync`, `writeAsync`, `changedAsync`, `listAsync`,
  `holdsAsync`, `calledAsync`, `hasViewAsync`, `hasAssembliesForAsync`, `whoAsync`, `whoOfAsync`) still work for this version, and go
  in the next minor (646). `s.who(link)` is `s.whoHas(link)`, `s.current(ws)` is `s.whoIs(ws)`, and `heldPass()` is `whosePass()`:
  the old three throw and say so, as each decides who comes in, and a promise is never null. No example changed, nor
  does an app that only starts and serves. The guide lists each call (A database is brought forward). It closes 552.
- The runtime loop is plain async functions (`src/runtime/`). Each of its steps was a generator, run one way for a store that
  answered at once and another for one that didn't, and opening a doc was written twice. SQLite's part of the store is async
  functions with no `await` in them, so a write and what is kept with it are still one transaction and one moment. What
  is kept inside that transaction (undo, the trail, the record of files, an assembly as it is approved) is the one place that isn't
  async, and `src/store/in-write.ts` says why. Previews and what a page says of assemblies are async too.
- Writes from one server are kept and told one at a time, in the order they came, by `src/runtime/tell/turns.ts`. So on
  PostgreSQL each write is answered with what it told itself: before, of several made at the same moment, some were answered
  with nothing and others with their neighbour's. Twenty at the same moment take about 5 ms each there, where they took about 4.
  `tests/core/app/postgres/at-once.test.ts` holds it on both databases.
- `openPostgresDocStore()` was one function of 850 lines. It now puts together the files of `src/store/postgres/`: a transaction,
  the views, asking them, the write, who a link is, who is present, the accounts, and what is told between servers, which
  has tests that need no database (`tests/core/store/postgres/hear.test.ts`). What it asks PostgreSQL is what it asked (583, in part).
- A store kept in a bucket is in files of its own, in `src/store/snapshot/`: which process has it (`lease.ts`), a bucket
  (`objects.ts`), and Google's (`google.ts`). `src/store/snapshot/snapshot.ts` is left with the store and its commits (568). The lease is
  tried without a store (`tests/core/store/snapshot/snapshot-lease.test.ts`). `catboat/snapshot` gives the names it gave.
- A pass, by which a file, a draft's code or a trial's copy is read for a few minutes, is in a module of its own
  (`src/features/people/links/pass.ts`), beside PostgreSQL's (564). `catboat/files` gives the names it gave.
- What a trial says of a view's cost is out of the core, in `src/store/sqlite/read/view-health.ts` (556), and what a view reads, from its SQL,
  is in `src/store/sqlite/read/view-parts.ts`, tried alone.
- Compute is in files of its own, in `src/features/compute/`: what a formula reads (`cells.ts`), the formulas a write reaches
  (`settle.ts`), a credential as it is given, and running the members' sources, which was one function of 256 lines
  (`run.ts`). `catboat/compute` gives the names it gave, and `tests/core/features/compute/compute-steps.test.ts` tries the parts alone.
- A member's sources are a file for each kind, in `src/features/compute/sources/kinds/`, and `sources()`, a function of 327 lines, runs them (570).
- What of catboat's own docs and tables goes no further is said once, in `src/features/history/catboat-docs.ts` and
  `src/building/trial/catboat-tables.ts`: the trail, undo and a copy of the store each kept a list of their own (554). A test fails where `src/` makes a doc or a table that isn't said there.
- What an assembly does, in words, is in a file of its own (`src/building/page/assembly-says.ts`), and so is the page Preview draws it in,
  with the policy that shuts it in (`src/building/page/preview-page.ts`). `an-assembly` draws the same row and the same Preview.
- A cell's card is in files of its own: what a cell is and how it shows (`src/features/compute/page/card/cell-kinds.ts`, with tests of its own), its
  front (`src/features/compute/page/card/cell-card.ts`) and its look (`src/features/compute/page/card/cell-look.ts`). `catboat/the-cell` turns them over, as it did.
- The stores on SQLite are put together from files of their own, in `src/store/sqlite/`, as PostgreSQL's is: the query, the write,
  the accounts, and what else catboat asks of a store. `catboat/store` gives the names it gave.
- The move of a SQLite store to PostgreSQL is four steps, each a function: the store is read, its files are copied, all of
  it is written in one transaction, and what was moved is told. Its parts, and those of compute there, have files of their
  own, in `src/app/to-postgres/` and `src/features/compute/postgres/`.
- A test of the harbour on PostgreSQL failed about one run in thirty, on a busy machine: happy-dom's window took the timers
  of the server in the same process with it as a page was left, and that server never looked at its sources again. What
  has no wait is Bun's own timer now, in the tests' page (`tests/dom.ts`). No app was touched by it.
- Undo is in parts, in `src/features/history/undo/`: the rules a step is taken by, which ask no database and have tests of their own; the steps
  as they are kept; how one is kept with a write; and how one is taken.
- Assemblies on SQLite have files of their own for their tables as each version left them (`src/building/schema/tables.ts`), the copy
  one is tried on (`src/building/trial/copy.ts`) and what an agent is told of them (`src/building/agent-docs.ts`).
- The MCP endpoint's tools, the message it is sent and the images it shows with a doc are said in files of their own, in
  `src/features/door/`.
- A trial's copy of a PostgreSQL schema is made in steps, each a function (`src/building/postgres/copy.ts`), where it was one of
  142 lines. The door says what an agent is told in `src/features/door/instructions.ts` and makes its writes in `write.ts`; how
  another server is asked for a source is in `src/features/compute/sources/credentials/safe-fetch.ts`, and what a bag is still to keep
  in `src/features/compute/postgres/bags.ts`.
- Todo 576 is closed, as it is no longer so: a trial is given its SQL as a list. Four open todos (555, 581, 585, 587) name the
  files their code is in now.
- The tests of what PostgreSQL's servers tell each other try a store that doesn't listen too, so the gate holds every line
  where there is no PostgreSQL.
- Two faults of the tests' own, which failed now and then under load: a page left waits for its sockets to have closed, so
  none tries again in the next test (`tests/dom.ts`), and a trial's role on PostgreSQL is dropped once no trial still going
  has a copy of its own (`tests/pg.ts`).
- A test that reads what another process prints has it print text, not a boolean: Bun colours a boolean where `FORCE_COLOR` is
  set, so the test failed in a terminal and nowhere else (`tests/core/app/app.test.ts`).
- **The proposal to track which columns a doc reads is archived as withdrawn (`docs/archive/column-dependencies.md`):**
  its trigger made valid SQLite writes fail, and it showed no general gain in speed. The checks by table stay.

## [0.5.1] - 2026-12-26

- **Review 132** (`24d1806`) recorded and its findings mended (644, 645): `guardAssemblyMigrationPg()` refuses newly
  created `catboat_*` triggers at trial and approval alike, `installPgTriggers()` preserves pre-existing
  non-`catboat_touch` triggers, and the four touch-trigger suffixes and operations are defined once in `TOUCH_TRIGGERS`
  (`src/postgres-made.ts`, `src/postgres-store.ts`).
- Approving a PostgreSQL assembly that renames, drops, or disables triggers on an app table no longer fails on
  `catboat_touched_*` triggers, and `installPgTriggers()` drops stale, disabled, or replaced `catboat_touched_*` triggers
  so renamed tables keep only their own (`src/postgres-made.ts`, `src/postgres-store.ts`).
- PostgreSQL assembly trials no longer hang when a doc returns conflicting rows for a `kind` not written literally in
  `catboat_assembly_code`: `findTwicePg()` checks `writtenPg()` on the trial's own transaction `tx` instead of opening a
  second pooled connection that waited on `tx`'s view locks (`src/postgres-assembly-sql.ts`,
  `src/postgres-assembly-trial.ts`).

## [0.5.0] - 2026-12-26

### From 0.4.5

Copy the store before you update. A Blank's store this version has opened isn't for 0.4.5 again: the way back is the copy
(`docs/guide.md`, A database is brought forward). A store is brought forward as it starts, and a page left open asks to be
loaded again.

What is new:

- **PostgreSQL** (`catboat/postgres`): an app or a Blank in a PostgreSQL database that several servers share, with
  assemblies, Preview, undo, files, trail and compute as on SQLite; `bun run blank:to-postgres` moves a Blank there.
- **Compute** (`catboat/compute`; `compute: true` in `app()`, on in Blank): each member's cells, formulas, sources and
  credentials, on both stores; an assembly may say what it needs of them.
- **Assembly Markdown words and Blank's example catalog**: assemblies hold words for agents in their own `*.md` files
  (`jobs.md`), read in approval order by `read_instructions` without clobbering one another (`doc_instructions` stays for
  role-scoped words); Blank's MCP door lists every example assembly as `example/<name>` with its routes, tables, docs,
  components and needs worked out from its code.
- **Only what changed is sent**: a thing that changed is told by its changed fields.
- **Blank's start is catboat's** (`catboat/blank/start`): SQLite, PostgreSQL, Google Cloud Storage or S3, as its settings say.
- **Lists, the café, Northwind, Calendar, Japan, the headcount and the patterns** are each designed again, as one page.

What changed, and may need something of you:

- **Breaking: Lists, Northwind, Calendar and Japan start afresh.** A database 0.4.5 made for one of them stops the start with
  `table … already exists`, and is left as it was: give the app a new file. The café's opens.
- **Breaking:** `catboat/forward` is `catboat/migrations`: `const migrate = migrations(db)`, where it was
  `const step = forward(db)`. A store's record of what has run is kept as it was.
- **An app is its migrations**: `app(db, { lists: migration })` runs each once, by its name, and leaves the views and triggers
  it made as they are; a change is another migration. `postgresApp()` takes them too. SQL given as a string is run at every
  start, as before, and may hold tables. Each example is one migration, where it was two files.
- **Blank assemblies use run-once recorded SQL migrations**: every `*.sql` file in an assembly runs once on approval and is
  recorded in `catboat_forward` (tables, indexes, seed rows, views, triggers, and functions together — identical to apps in code).
  Nothing of an app's SQL is dropped or rebuilt on approval or server start. `doc_code` exposes the live schema directly
  (`a-table`, `a-view`, `a-trigger`, `a-function`). Pre-0.5.0 stores with live `*.sql` files are promoted once on startup.
- **An app may name a table or a view as it likes**: a name beginning `catboat_` was refused. `link` is still asked for its
  columns (`token`, `who`, `agent`) before a start or an approval, as nobody would get in without them.
- **Breaking:** a store (`catboat/store`) no longer has `who`, `list`, `read` and `write` of its own. `catboat(store)` answers
  all four, on any store: `whoAsync`, `listAsync`, `readAsync` and `writeAsync`. `mutate` and `watch` are as they were.
  `whoIn`, `executeWrite` and `sqliteAuth` are no longer given.
- **Breaking:** `sessions(store, …)` (`catboat/sign-in`) takes a store, `sqliteDocStore(db, …)`, and no longer a database. A
  provider of your own has no `attach`.
- **The server that has a store holds a lock on `<file>.lock`**, where it wrote `<file>.pid`. Leave the `.lock` where it is; a
  `.pid` left beside a store may be thrown away.
- **Breaking:** `trail(…)` has no `sweep` or `sweepAsync`, as the trail trims itself, and `undo(…)` no `undo`, `redo`,
  `undoAsync` or `redoAsync`: a step is a write, `s.write(me, { doc: "undo", kind: "the-undo", fields: { step: "undo" } })`.
- **Breaking:** `catboat()` answers `whoOfAsync`, `holdsAsync` and `calledAsync` alone, on any store, and not `whoOf`, `holds`
  and `called`.
- **Breaking:** `google(…)` asks Google's own addresses, and takes no `issuer`, `authorizeUrl`, `tokenUrl` or `jwksUrl`.
- **A store from before 0.3.16 is started on 0.3.16 first**, as the guide says. A Blank's is refused until it has been, and left
  as it was.
- **Breaking: an app with assemblies says so to `app()`**: `assemblies: true` in its options, where it called `assemblies()` and
  `a.serve()` itself and gave `app()` a `preview`, which `app()` no longer takes. Their routes are in `s.routes`.
- **A store whose people have accounts asks for `AUTH`, whichever version made it.** One from before 0.4.3 opened to their links
  without it.
- **A store with one link asks for its own `LINK_KEY` too.** Another was taken where the owner's link was the only one. Where the
  key is lost, take the link out (`delete from catboat_link`), and the owner has one by `ROOT_TOKEN` again.
- **An agent whose link is taken back while its write waits is refused** on a snapshot store too, as on PostgreSQL.
- **Breaking:** a client of `/live` of your own, or a test that spells out what a socket hears or `s.write()` answers, takes
  `some: 1` and the changed fields (below).
- **Undo reaches what a member's agents did**, and the last 50 steps, or 32 MiB of them, are kept for a member and their
  agents together, where 50 were kept for each.
- **A Blank with a doc of its own called `cells`, `credentials` or `needs`** starts without compute, and the log says which to
  rename.
- **`$`, `@`, `:` and `#` outside quotes are refused in an assembly's SQL.**
- **The `sqlite3` command has to be 3.47 or newer to open a database with compute**, which Blank has unless told
  `compute: false`: an older one stops with `malformed database schema`. A server isn't affected, as Bun has its own SQLite.
- **Blank reads `DATABASE_URL` and `S3_BUCKET`** where it is started by `catboat/blank/start`, as `bun run blank` is: with `BLANK`
  not said, a `DATABASE_URL` in its environment puts it on PostgreSQL.
- **`fillIn` leaves a field alone that someone has written in**, until it is saved or its form is reset.
- **`blank:pattern`, `blank:dungeon`, `blank:tasks`, `blank:aisles`, `blank:northwind` and `blank:japan` are gone.** A folder of
  `examples/assemblies/` is written in by `bun run blank:in <door> examples/assemblies/<name>`. Northwind and Japan are run as the
  apps they are (`bun run northwind`, `bun run japan`).

### Each change

- **Review 131** confirmed the four holds from reviews 129 and 130 (629, 630, 637, 638) mended on `v0.4.5` stores and on
  Linux arm64 with PostgreSQL 17. Review 112's structural refactors on `src/` remain tracked as open todos in `todo.jsonl`
  for post-0.5.0 work.
- **Reviews 129 and 130 mended (629 to 643) and specification restructured** (`src/assemblies.ts`, `src/assembly-sql.ts`,
  `src/members.ts`, `src/migrations.ts`, `src/postgres-assemblies.ts`, `src/postgres-made.ts`, `src/mcp.ts`, `src/app.ts`,
  `src/postgres.ts`, `src/assemblies.md`, `docs/spec.md`, `docs/spec.ts`, `docs/guide.md`, `.claude/skills/`,
  `tests/bench/patterns.ts`):
  - **0.4.5 assembly upgrades (629, 637, 640, 643):** promote legacy live `*.sql` in name order (`order by l.name`) on both
    SQLite and PostgreSQL, automatically when `a.sql` is passed to `members()` without `app()`; invalidate stale trial and
    Preview evidence on waiting SQL drafts and refuse stored empty `""` SQL files in `runSteps()`; unmark promoted PostgreSQL
    functions from `STARTS`.
  - **SQLite assembly SQL safety and sealing (638, 639, 641):** run assembly SQL as written so `encrypt()`/`decrypt()` stay
    intact when `LINK_KEY` is added later; refuse `create temp`/`temporary` and `temp.*` objects in `own()`; share one
    `OVERRIDABLE` view list (`link`, `doc_members`, `approvers`, `auditors`) across SQLite and PostgreSQL.
  - **MCP hints and edit schema (630, 635):** advertise `openWorldHint: true` and outbound HTTP effects on write tools when
    compute is enabled (keeping read tools closed-world); document and express `fields` xor `patch` via `oneOf` on `edit_thing`.
  - **Docs, skills and bench (631 to 634, 636, 642):** restructured `docs/spec.md` (and `docs/spec.ts` / `spec.svg`) with the
    two loops ahead of grouped Words, Compute beside the loops, and incremental-update rules; aligned `docs/guide.md`,
    `src/assemblies.md`, `query.md`, `modelling-catboat`, `starting-on-catboat`, `catboat`, and `tests/bench/patterns.ts`.
- **Blank assemblies run `*.sql` once as recorded migrations** (`src/assemblies.sql`, `src/assemblies.pg.sql`,
  `src/assemblies.rules.sql`, `src/assemblies.pg.rules.sql`, `src/assemblies.ts`, `src/assembly-sql.ts`,
  `src/assembly-trial.ts`, `src/migrations.ts`, `src/postgres-assemblies.ts`, `src/postgres-assembly-sql.ts`,
  `src/postgres-made.ts`, `src/postgres-migrate.ts`, `src/an-assembly.ts`, `examples/blank/`, `examples/assemblies/`):
  - Removed the split between `*.migration.sql` and rebuilt-on-every-start `*.sql`. Every `*.sql` file in an assembly runs once
    on approval in alphabetical order, is recorded in `catboat_forward`, and never enters `catboat_assembly_live`.
  - `doc_code` exposes live migrated `a-view`, `a-trigger` and (on PostgreSQL) `a-function` items directly from the database
    catalog alongside `a-table` (for members; hidden from guests).
  - Assembly migrations may replace overridable default views (`link`, `doc_members`, `approvers`, `auditors`), promoting
    them out of start-made objects; dropping or replacing non-overridable start-made views, triggers or functions (`asks`,
    `doc_code`, `doc_assemblies`, `catboat_*`) is refused.
  - Writing `""` for a `*.sql` file is refused; `{"revert": 1}` reverts live `.js`/`.css`/`.md`/`.needs.json` files while SQL
    migrations stay. Pre-0.5.0 stores with live `*.sql` files promote them once on startup.
  - Merged all example assemblies in `examples/assemblies/` into single `*.sql` files and moved Blank's default `approvers` view
    into a one-time migration.
- **Assembly Markdown instructions, Blank example catalog, and skills polish** (518, 579):
  - **Assemblies hold words for agents in `*.md` files** (579; `src/assemblies.tables.sql`, `src/assemblies.sql`,
    `src/assemblies.ts`, `src/assemblies.pg.tables.sql`, `src/assemblies.pg.sql`, `src/assemblies.pg.rules.sql`,
    `src/postgres-assemblies.ts`, `src/mcp.ts`, `src/postgres-migrate.ts`): each assembly keeps its own `*.md` file, exposed as
    `a-word` in `doc_code` (hidden from guests), read in approval order by `read_instructions` live and in Preview beside any
    role-scoped `doc_instructions` view, reverted automatically, and exported cleanly by `sqliteToPostgres`. Retired
    `examples/assemblies/instructions.ts`; `carry.ts` and `lists.ts` now write `*.md` directly.
  - **Blank's MCP door exposes example assemblies as `example/<name>`** (518; `examples/assemblies/catalog.ts`,
    `examples/blank/server.ts`, `examples/blank/postgres.ts`): routes, tables, altered tables, docs, components, sibling imports
    and compute needs are worked out straight from each folder's code, with shared CSS resolved, compute examples omitted when
    compute is off, and `postgres/` overrides served on PostgreSQL.
  - **Skills and `src/` hygiene**: added `.agents/skills/starting-on-catboat` symlink, documented compute and external sources
    in `starting-on-catboat`, updated `catboat` skill references, and removed an example reference from `src/page.css`.
- **Posts, cells, needs and migrations hardened** (623 to 626; reviews 124 to 128; 627 and 628 are open from review 128 findings 632 and 633):
  - **A formula reading an answer never yet had carries its source's trouble** (626; review 128, 629; `sourceTrouble`,
    `src/compute.ts`, `src/compute.sql`, `src/compute.pg.tables.sql`): a post in flight or a source that fails on its first try
    surfaces its trouble to formulas reading that path or one meeting it, and clears it when the source moves, changes kind or
    goes. On PostgreSQL, an entry with `\u0000` or a lone surrogate still edits, deletes and lets its member leave (128, 627).
  - **An in-flight post checks its credential inside the write transactions** (`src/sources.ts`): the credential stamp is
    captured when recording the post and verified when committing the answer.
  - **A source card asks its editor whether an entry round-trips** (reviews 125 and 128, 630 and 631; `src/the-cell.ts`):
    its front still shows the source and Run button, an untouched Save keeps the original JSON so an in-flight post isn't let
    go, and an entry the form would alter opens as JSON.
  - **An agent member is shown no needs, and Preview sets up only an assembly's required needs** (623, review 127;
    `src/needs.sql`, `src/needs.pg.sql`, `src/needs.ts`).
  - **Assembly migrations are guarded against replacing any start-made view, trigger or function, or adding a trigger to a
    start-made view, by catalog identity** (reviews 126 and 128, 628; `src/migrations.ts`, `src/assembly-sql.ts`,
    `src/postgres-made.ts`, `src/postgres-assembly-sql.ts`), and PostgreSQL trials preserve disabled, `always` and `replica`
    trigger modes.
  - **`numbered()` scans SQL tokens** rather than a regex when upgrading `member` to `autoincrement`, and preserves any
    migrated views (`src/members.ts`).
  - **`viewsLeft` and `tokens` handle multi-view `drop view`, `alter view ... rename to`, PostgreSQL dollar-quoted strings
    and quoted identifier casing** (625; `src/sql.ts`, `src/postgres-sql.ts`).
  - **`postgresApp()` asks its sign-in provider for its routes once** (624; `src/postgres.ts`, `src/sign-in.ts`).
- **What a migration made is left alone** (reviews 121, 123, 124 and 126; `src/migrations.ts`, `src/postgres-made.ts`). A start
  dropped every view and trigger and made them again. It drops and makes catboat's own now, and those in assemblies' `.sql`. Their
  names are one row of `catboat_forward`.
  - **An app put back to the version before a migration, and forward again, has what the migration made.** The older one dropped
    the views it didn't know, and as the migration had run, nothing made them again.
  - **An assembly reads what the app's migrations made.** Its trial dropped them, and failed with `no such table`.
  - **An assembly's `.sql` can't change what a migration made**: its trial and its approval refuse it, by name. Its own
    `*.migration.sql` can, and what that makes stays.
  - **An assembly's migration can't make or change a view that a start makes**: that goes in a `.sql`.
  - **catboat's `link`, `docs`, `trail` and docs, as `doc_members`, aren't there while a migration runs.** An app that puts a
    trigger on `doc_members` makes that view itself.
  - **Whether compute may start is told by what the migrations have left** (123, finding 4), not by every one's text. A doc called
    `cells` that a later migration renames doesn't keep it off.
  - At its first start here a store of 0.4.5's has its views and triggers dropped once more, and the app's migrations make the
    app's. 0.4.5 opens a café that this version has opened, as before, and makes its own views and triggers there. This one
    leaves those as they are, so to come forward again, start from the copy made before the update.
- **An app on PostgreSQL is its migrations** (582; reviews 112, 119 and 120; `src/postgres-made.ts`): `postgresApp()` takes them as
  `app()` does, each run once and recorded, with the functions it makes. It took one text, run at every start.
- **What a cell may be called is one rule** (573; reviews 112, 119 and 120; `CELL`, `src/sources.ts`). A cell and a formula took a
  name with a space in it, as `max wind`, and a source and a needs file refused it. They take it now, and what is refused is said
  in the same words. A test holds one list of names to the rules of both databases and to this one.
- **The sources that an assembly's needs files say are counted together** (574; review 120; `heldNeeds`, `src/needs.ts`), with those
  of the files that stay live. Two files of 11 and 10 passed their trial, and a member may run 20. Two that feed one cell are
  refused across files too.
- **How a store is opened is one thing, `app()`'s** (589, 604 to 606, 608, 610; reviews 112, 117 and 118; `src/app.ts`).
  - **`assemblies` and `agent` are options** of `app()`, `snapshotApp()` and `postgresApp()` (589). Blank called `assemblies()`,
    `app()` and `a.serve()` in an order that mattered, and wrote its writer's link into `catboat_link` itself, once for each
    database. It says `assemblies: true` and `agent: { name: "Writer", token }` now. `checkStart` isn't exported, and compute has no
    `yields`: beside assemblies it always does.
  - **An old Blank kept in a bucket starts with compute off** (608), as one in a file did. An app without assemblies that has a
    doc which compute has too is refused before anything in its store is changed (610). Both came of that order.
  - **A store from before 0.4.3 whose people have accounts doesn't open to their links** (604; `usesAccounts`, `src/sqlite.ts`): it
    has no mark, so that someone has an account says it.
  - **A wrong `LINK_KEY` is refused where the owner's link is the only one** (605; `checkKeys`, `src/members.ts`), on both
    databases. Credentials sealed with the right one couldn't be read, and the writer's link was sealed with the wrong one.
  - **A sign-in that is refused marks nothing** (606; `signedInBy`, `src/sign-in.ts`). One with no `/sign-in` had by then marked
    the store as one of accounts, and the start before it was refused from then on.
  - The skill's page about Blank shows `blankPostgres` as it is: from `catboat/blank/postgres`, and given no page.
- **Who may read, write and approve** (547, 572, 578, 614, 615; reviews 112, 119 and 120).
  - **A member's number is never given again**, on SQLite as on PostgreSQL (572; `numbered`, `src/members.ts`; review 123, findings
    10 and 11). Undo could share a cell again with a member since taken away, and whoever was invited next had their number, and
    the cell. The `member` table is `autoincrement`, so a number is new whoever adds the member, an app's migration too. A store
    from before has the table made again, once, with its indexes, its columns and what the app hangs on it, and goes on from past
    every number a link has had. `catboat_compute_left`, which kept one member's source from filling the next one's cell, is gone.
  - **A credential is written in `credentials` alone** (614; `src/compute.sql`, `src/compute.pg.rules.sql`). One written to
    `credentials/x` was taken with nothing asked of its host, and the trail kept its value.
  - **An agent whose link was just taken back finishes no write** on a store in a file (615; `src/catboat.ts`), as on the others.
  - **Only a token that `link` gives is asked to be encrypted** (547; `enforceEncrypted`, `src/members.ts`). A table that the app's
    `link` only looks at, of phones and their push tokens, was refused its writes.
    - **One that a change to its row has `link` give is asked too** (121, finding 7; 123, finding 12), whichever column that is. A
      guest's link kept as it is, and then made active, opened a page from the store as it stood.
    - **A trial and Preview refuse a link that isn't encrypted, as an approval does** (123, finding 13), and say why.
  - **An app may have a table called `member_account`** (123, finding 7; `usesAccounts`, `src/sqlite.ts`). It was taken for catboat's own
    from before 0.4.0, and the start was refused.
  - **On PostgreSQL a start with no sign-in, where people have accounts, is refused before anything is changed** (121, finding 6;
    123, finding 6; `src/postgres-members.ts`), as is one whose sign-in has no `/sign-in`. The owner's link and the migrations had been
    written by then.
  - **An agent isn't named among those who approve** (121, finding 8), nor counted as one, where the app's `approvers` has it.
  - **What an assembly needs is optional where every file that says it says so** (121, finding 9; 123, finding 15; `src/needs.sql`,
    `src/needs.pg.sql`). It was so where one did.
  - **An `approvers` with a null in it gives nobody the button** (578; `src/assemblies.sql`). Whoever wasn't among them was told
    neither yes nor no.
- **What reviews 124 to 127 found.** Most of it was in how a post was sent, and in how what a migration made was kept, and went with
  them. Of the rest:
  - **Preview sets an assembly up by its own needs** (127; `toSetUp`, `src/needs.ts`), where one that another file says too was taken
    for the other's.
  - **A member table with a generated column is brought forward** (126, finding 7), as is one with a default that says
    `autoincrement` (126, finding 2; `numbered`, `src/members.ts`).
  - **An app's SQL given as a function reads `asks` as it is called** (126, finding 8).
  - A number given and taken away before links kept their numbers (0.3.16), or put in by hand above any link's, can't be known, and
    may be given once more (126, finding 1).
- **The longest PostgreSQL test is four** (`tests/core/postgres-assemblies.test.ts`), as beside others it took longer than the five
  seconds a test has.

- **A post is sent once** (545, 592 to 603, 622; reviews 117, 118, 121, 122, 124 and 125; `posts`, `src/sources.ts`): as its
  question changes, or as it is run. Nothing is sent again by itself. One that fails says why, and its member decides. What is said
  of a post further down is as it was before this.
  - **Gone:** the minute between posts, asking a busy service again, asking again as a credential is changed, and sending again as
    the source is changed. One hundred a day for each credential stays.
  - What is kept of one is its question and why it has no answer (`catboat_post`), recorded before it is sent. So neither a restart
    nor a source changed, or taken away and added again, sends the same again. One that can't be recorded isn't sent.
  - An answer is kept where the source says what it said and its credential is what it was. Else it is let go, and the source says
    so. So what one account was answered doesn't reach a cell after another is given by its name.
  - A loop of posts stops at ten, and a restart doesn't begin it again.
  - Two headers of one name are refused (122, 626), and a cell's name with a line break in it is read by one rule (122, 627).
  - The table was `catboat_source_posts`, which no release has had: a store run from `main` since 0.4.5 asks each post's last
    question once more.
- **A write of compute's that is refused is heard of by nothing** (125; `together`, `src/compute.ts`). Its undoing was taken for a
  write, so what tried it tried again at once, for as long as it was refused.
- **The list of what isn't done is judged** (reviews 119 and 120, of the 67 todos open at 5eab989). Both would hold 0.5.0 for
  thirteen: how a post is sent (545, 592 to 595, 603, done above), how a store is opened (604, 605, 606, 608), what a cell may be
  called (573), migrations on PostgreSQL (582) and how an app is given assemblies (589). One of them would for nine more: 547,
  552, 572, 574, 578, 579, 597, 598 and 610, of which 597 and 598 are done. 552 stays as it is said there, as 120 would leave it.
  - Eight are closed as not worth doing, as both say (557, 562, 563, 565, 567, 571, 584, 586), and what they find wrong or
    overstated in others is corrected. What they found that wasn't on the list is 611 to 621.
  - 120 was stopped by its own service after its table, so its last sections aren't there.
- **What is left of review 112 is a todo for each entry** (546 to 591), as is each thing that reviews 117 and 118 found (592 to
  610), and how a post is sent is one again (545). Both reviews looked at 5eab989, and number what they found from 546 as well:
  the todos here are the ones in `todo.jsonl`. For how a post is sent, 117 answers yes and 118 no. For Blank's start, both
  answer yes. Both would hold a release for the bugs.
  - The spec's picture says how many todos a phase has where it has more than four (`docs/spec.ts`), as their numbers ran out of
    its box.
- **The words, captions and poster of a film about photographs are kept** (`catboat-photos`, in `docs/movie/`). The film itself
  isn't in the repository, as none is, and the films' page doesn't show it yet.
- **What reviews 113 to 116 found is changed**, in what review 112 had changed and beside it.
  - **A start that is refused leaves the store as it was** (114.4; 115.3; 116, finding 1; `checkStart`, `src/app.ts`), whether for
    its `LINK_KEY`, for want of a `ROOT_TOKEN`, or for want of a sign-in where its people have accounts. Blank had by then renamed
    the tables of a store from before and dropped its views, and an app with compute, a trail or undo had made their tables.
    All three are asked before anything is changed.
  - **A doc is asked again each minute whatever way its view reads the clock** (113, findings 1, 2 and 4; 114.2; 115.2; 116,
    finding 2; `clocked`, `src/touched.ts`): a function named in quotes (`"date"()`, `"current_date"()`), a time that is
    `subsec`, and `strftime` given any format and no time. The test holds it to what SQLite itself refuses in an index as reading
    the clock. A `now` that SQL puts together as it runs (`'no' || 'w'`) isn't seen, as it never was.
  - **Two tables are told apart as SQLite tells them** (114.1; 115.1; `folded` and `SPACE`, `src/sql.ts`). Only A to Z are the same
    in either case, and a space that isn't SQLite's (`U+00A0`) is a letter of a name. A view that read `"Ä"` where the store has
    `"ä"` too, or a name that begins with such a space, didn't hear of its own table's writes.
  - **A name is put in quotes by one function** (`quote`, `src/sql.ts`), so a table with a quote in its name can keep links too. A
    step's file from 0.3 is renamed at its end alone (`src/assemblies-upgrade.ts`).
  - **Two aren't changed.** A store without `until` or `unheld` (113, finding 3) is one that no release has made. A schedule that
    Bun doesn't read (114.3) is refused in words, and no release has had schedules.
  - **How a post is sent is written again** (113 and 116, the straight answer; 112, entry 40; 545; `posts`, `src/sources.ts`). Its
    last post is one value, as the store keeps it, and each step is a function: whether to send (`due`), sending (`send`) and
    keeping the answer (`answer`). It sends when it did, with three differences:
    - an answer that comes after its source was taken away is dropped, as the guide says, where a source added later by the same
      name was given it;
    - a post whose source is changed in the same commit as what it asks isn't sent to the address it had;
    - what a post's cells say of it is put right at the next commit, where a source written again as it was lost why it had
      stopped.
  - 114 and 115 answer yes. 113 and 116 answer no for how a post was sent, which waits to be reviewed as it is now, and 116 for
    Blank's start (finding 1).
- **What review 112 tried is changed (its entries 3, 4, 8, 13, 15, 24, 33 and 34).** It withdraws 17 and 19, and its others are
  still to do.
  - **Which docs a write reaches is read from their views' own SQL** (13; `reads`, `src/touched.ts`): each table a view names,
    and each that a view it names does. It was read from SQLite's plan, by names that SQLite may change; pages would then have
    stopped hearing of writes, and nothing would have failed. A name counts only where a table may stand, after a `from` or an
    `in`, and not as a column. The 65 parts of the docs in Blank and the five examples read the same tables either way.
  - **A doc that says `strftime('%Y')`, with no time given, is asked again each minute**, as one that says `date()` is. And one
    that uses `json_each`, where the store has a virtual table, is no longer asked again after every write.
  - **Seven steps for a store from before 0.3.16 are gone** (3; `src/members.ts`, `src/files.ts`, `src/assemblies.ts`). The step
    from 0.3.16 is a function of its own (`renamed`, `src/members.ts`).
  - **`asks` is written in `src/members.ts`**, with compute's line or without it (4). The line was found in `members.sql` by the
    comment at its end, and cut out.
  - **A member's fields are written once in the `members` view** (8), where they were twice, for one with an account and one
    without.
  - **A view is cut at each `union all` by the reader in `src/sql.ts`** (15), where `cut` had one of its own.
  - **A QR code has the standard's first mask** (24; `src/qr.ts`), where all eight were drawn and scored to choose one. macOS's
    own reader read all of 200 links, in either, straight on, small, turned and tilted. Tilted far it read 18 where it had read
    24, out of focus 33 where 6, and dim, noisy and tilted 156 where 165. No phone has been tried.
  - **Bun reads a source's schedule** (33; `src/sources.ts`), in UTC as before, and `src/cron.ts` is gone. `MON`, `JAN` and
    `@daily` may be said too. A step longer than its field (`*/1000`), or fields with a line's end between them, are refused. One
    that is wrong is told what a schedule looks like, and what Bun says of it.
  - **The addresses a source may not reach are a list** (34; `src/credentials.ts`), where they were arithmetic. An IPv4 address
    carried in an IPv6 one in a way since retired (`2002:808:808::1`, `::8.8.8.8`, `::ffff:0:8.8.8.8`) is refused whatever it is,
    and so is what is no address.
- **What reviews 110 and 111 found is changed (530–544).** For undo, for how an assembly is tried, previewed and approved, and
  for the example assemblies, 110 answered yes and 111 no. Both have read all three again as they are now, and answer yes
  (488, 513).
  - **A cell given one formula after another is undone to nothing, and done again.** The last step was refused, as if someone
    else had changed the cell (531; `src/undo.ts`).
  - **A trial on SQLite works out the cells before it looks at what the docs say**, as an approval does and PostgreSQL did. An
    assembly that made a doc say one thing twice, once the cells were worked out, passed and went live (532).
  - **A migration that reads what the app's last change did reads its own**, in a trial, in Preview and as it is approved. In
    Preview it read the change before (533).
  - **An app's own rule that hears an approval hears it once.** Since 533 was changed it heard each one twice, and where the
    rule kept one row for each assembly, every trial failed (543; `makeCopyLive` and `checkNext`, `src/assembly-sql.ts`).
  - **The server's log says why something failed and where, and no row of the database.** PostgreSQL's error holds the row it
    refused: of a Preview, the member's link and the Preview's pass (530; `logged`, `src/store.ts`).
  - **Poll: a vote that was moved goes back where it was by Undo**, where it left no vote. My vote is the poll's `choice`, where
    it was a choice's `mine` (536).
  - **Harbour says "We can't say" where the last answer was to sail and the wind or the formula fails**, and what that answer
    was. It still said "We sail" beside the warning (538).
  - **Lists goes into Blank with every component in its folder**, where four were named by hand (537). One whose file has a
    digit or a dot in its name is found by what imports it (544).
  - **`blank:in` brings a stylesheet's import quoted either way**, leaves in one it can't bring, and on PostgreSQL uses the
    folder's `postgres/` stylesheet (539, 540).
  - Lists, Northwind, Calendar and Japan are said to start afresh, where they were said to open (534, 535). A Northwind made by a
    commit since 0.4.5 keeps the rules it was made with: start that afresh too.
- **What reviews 108 and 109 found is changed (514–517, 519–529).** For undo 108 answers yes and 109 no; for how an assembly is
  tried, previewed and approved, both no. Undo and the migrations still had the faults above (531, 533).
  - **Undoing a formula puts back the value there was**, and Redo the formula. Where a formula had first given just what the
    cell held, Undo left what it gave by then, as a value nobody had entered. What a member entered of a cell is said once
    (`saidOf`, `src/undo.ts`).
  - **Undo's two limits count what waits to be redone.** With `max: 1`, four edits by an agent, each undone, left four.
  - **A migration reads the same in a trial, in Preview and as it is approved.** The app's version, and where its files
    stand, are changed before the migrations run (`makeLive`, `src/assembly-sql.ts`). One that kept the app's version kept the
    old one in Preview and the new one as it was approved.
  - **A Preview's pass opens nothing once its draft is written again, or another is approved**: its code, its files, or an
    agent's way in. It still gave the old draft's code.
  - **A trial says "No table has fewer rows."**, which is what it counts, where it said that no row is lost.
  - **A Preview the database fails at says "the preview couldn't be opened: try again"**, and the server's log why. The page
    was told PostgreSQL's own words.
  - On PostgreSQL a trial and Preview make an app's views as it does when it starts, where they had a copy of that in another
    order. What a page says of assemblies on its socket is written once for both databases.
  - **Northwind: a member keeps the name of the employee they were invited as.** Taking another's gave them all that one sees.
    Its map has a box for a customer's own page, and Japan's says which file is a deck's cover and what its chips mean.
  - A step undo drops is dropped before a snapshot store stops, as it was (517).
- **`examples/assemblies/` is folders someone can read whole, written in by one loader (492–495, 509, 510, 512).** Each folder is
  one change. `examples/assemblies/index.md` says what each is and what to read it for.
  - `blank:in` brings the stylesheet a folder shares (`@import "../../columns.css";`), and leaves the one the app has: adding
    Poll beside Chat replaced a `columns.css` changed since.
  - `due/` shows an app growing: a day for each of the jobs in `src/assemblies.md`, as a migration, its SQL, its component, its
    style and its words. A date typed is written once, when it is set. Aisles and Due Dates, which rewrote Lists' code by
    searching it, are gone. A test covers `due/` from its trial to a restart; Aisles is a test's own, as files.
  - Lists goes into Blank with its whole `nav` and `main`: its Share dialog was cut off, and sharing threw. It keeps the words
    other apps tell an agent. It is refused where there is a page at `/`, which it replaced.
  - Tasks imports `listsPage` from Lists' page. On another app's page its trial fails and says why, where it was approved and
    showed nothing.
  - What calls a door is `door.ts`, and what joins words for an agent `instructions.ts`. `blank:to-postgres` is
    `examples/blank/to-postgres.ts`. Northwind and Japan as assemblies are tests' (`tests/blank/`).
- **Mended in the assemblies (496–503, 508, 511):**
  - Dungeon's styles are for its own page: they laid out Leaderboard's. A hero is never given the id of a piece the dungeon
    starts with, which stopped it being begun again.
  - Two quick taps on Leaderboard's + are two points. It writes `by`, how many to add, and `points` still sets them.
  - Harbour waits for the limit of everyone aboard, and says whose. Its formula gives the whole of why. Where the wind or the
    formula fails, it says "Not up to date" with the reason, and flies no green flag.
  - A step on the wall of Tasks stands below all it waits on, in whatever order the steps were made.
  - Reminders refuses a day that doesn't exist, where 30 February was kept as 2 March.
  - Lists has its Reset where the only ticked item is inside another element, as in an aisle.
  - Each form that adds something is `adds()`. Inbox keeps who a letter is to after it is sent.
  - Clock, Desktop and Words have words for an agent, who was told nothing of them.
- **Review 106 of `examples/assemblies/` holds the release (todos 492–503).** The Lists assembly cuts off its Share
  dialog. A change to the file picker breaks both Aisles and Due Dates. The writers need to preserve the rest of the
  app as it grows. The review also records how the pages interfere with one another and where they get a wrong answer.
- **Review 107 of the library and the other examples (504–507)** says yes to the trail and the six examples, and no to undo and
  to how an assembly goes live, each for one rule still said more than once. It also found a day that Japan keeps and can't
  draw.
- **An approval is kept whole or not at all, and PostgreSQL finds undo's next step in one place (504, 505).**
  - What approving an assembly does, in order, is `approving` (`src/assembly-sql.ts`), and each database runs it in one
    transaction. On SQLite the drafts still waiting were set to be tested again after it: where that failed, the approval
    was said to be refused, and was live.
  - PostgreSQL has the view SQLite has, `catboat_undo_next`. The `undo` doc, its trigger and `src/undo.ts` read it, where
    each found the step for itself.
- **Which files are needed, claimed and due is written once (`src/files.ts`; 506)**, where each database had its own. Each
  says only how it is written to and read, and how it finds the files its docs hold.
- **Japan refuses a day that doesn't exist (507).** A deck or a card for `2027-13-01` was kept, and the page couldn't draw it;
  `2027-02-31` was drawn as 3 March. The refusal is now "a day is a real one, as YYYY-MM-DD".
- **The examples are small apps, each rule in them said once (`examples/`):**
  - Each has one migration, a `server.ts` that ends in `Bun.serve` with its routes, and a page of its own.
  - **A form that adds something is `adds(form, add)` (`catboat/thing`)**: it asks for what the form holds, empties it once it
    is written, and says a refusal in the dialog it was asked from. Each page had its own.
  - **Japan and Calendar show a week and a month by one element, `<week-and-month>` (`examples/week-and-month.ts`)**, and
    drag by one (`examples/dragging.ts`). A card of Japan's with no day of its own keeps to its deck's.
  - **A page of Calendar's agenda is one position**, `page` and `next_page`, where it was five fields. Filtering to a
    calendar that isn't shared with someone shows them nothing, where it was refused.
  - **The café says in one place why an order can't be changed**, and an order's label and status may be changed together.
- **Lists has a README (`examples/lists/README.md`)**: try it as two people, follow one tick from the page to the SQL and back,
  and where to change what.
- **Mended:**
  - **Text sort values keep SQLite's binary order (`src/store.ts`; review 105 addendum)**: characters outside the basic
    multilingual plane could put an opened doc and its later moves in a different order from SQL. Tests compare the actual
    published DOM with SQL, independently check nested delivery to two readers after 600 writes, and reject unexpected
    errors in the existing randomized invalidation test.
  - **A late answer to an add leaves a reopened dialog alone (`src/thing.ts`; review 105)**: after closing a dialog and
    starting the next entry, the earlier write's success could close it again and erase the new draft. The shared form
    helper now closes only the opening that submitted it, checked in Calendar with real clicks and keys at desk and phone sizes.
  - **A page is filled on a server with a certificate of its own (`src/catboat.ts`)**, where it answered 503: the server asks
    itself for its bundled page, and refused its own certificate.
  - **A formula that read everyone's cells at a path could be given one shared with someone else alone (`src/compute.ts`)**,
    where a cell stood below one it was shared.
  - **A cell with `__proto__` in its name wrote to the server's own objects (`src/compute.ts`).**
  - **An app whose migration makes a doc called `cells` or `credentials` is told so where it asks for compute (`src/compute.ts`)**,
    as one whose SQL is run at every start is. It stopped at SQLite's own words for a view made twice.
  - **On a phone in the dark, a thing open in Northwind had a box behind part of it; and a page of Calendar's agenda was opened
    at its foot (`examples/northwind/northwind.css`, `examples/calendar/components/the-window.ts`).**
  - **An upgrade from 0.3.x keeps every statement of a waiting file it can't split (`src/assemblies-upgrade.ts`)**, and an app
    may have a table of its own called `assembly`.
  - **Due dates keep who each instruction is told to (`examples/assemblies/due-dates.ts`).**
  - **A write is refused where the bucket refuses the app's token (`src/snapshot.ts`)**, and a file is recorded before its bytes
    are kept (`src/files.ts`), so none is kept that nothing knows of.
- **What was written twice is written once:**
  - **A doc's text is parsed as it is read (`src/open-doc.ts`)**, where each of the five that used it parsed it.
  - **A step that asks the store (`src/step.ts`)** was one for SQLite and one for PostgreSQL, and is one generator, run at once
    or awaited.
  - **An assembly's trial, approval and Preview's words** are the same code on both databases (`src/assembly-trial.ts`,
    `src/assembly-serve.ts`), and SQL is read into its tokens in one place (`src/sql.ts`).
  - **PostgreSQL's store, members, passes, trial copies and what an assembly's SQL may say** are each a file, as SQLite's are
    (`src/postgres-*.ts`). `catboat/postgres` gives what an app uses, and none of their inner parts.
  - **A move to PostgreSQL (`src/postgres-migrate.ts`)** moves each of catboat's own tables the same way.
- **What differs a little:**
  - A revert is tried on a copy as any assembly is, so one to code from 0.3.x is a draft that fails, where it was refused.
  - A file named `.step.sql` is run at every start, as any `.sql` that isn't a `.migration.sql` is, on both databases.
  - A PostgreSQL server told to stop waits for a Preview that is being made.
  - The trail's `redact` is asked of writes that were made, and no others.
  - A thing said twice with the same fields in another order is one thing.
- **What someone typed comes back where it is refused (`sent()` in `catboat/thing`)**: a field is emptied as its words are sent,
  for the next to be typed.
- **The guide, the spec, the skills and the door's words are shorter, and checked against the code**: the guide is a third of
  its length, as it says how catboat behaves and leaves how to build an app to the skill.
- **Examples and modules are reviewed whole, and a "no" holds a release (`CLAUDE.md`,
  `.claude/skills/{reviewing,releasing}-catboat/SKILL.md`; why is in `docs/archive/exemplary.md`):** a review
  reads the finished code before its diff and its history, the examples as well as the library, and says whether it is fit
  to publish as an example of how to write software. A "no" waits for the work to be written again and reviewed, where a
  todo was enough. The first is of undo (488), written once for SQLite and again for PostgreSQL.
- **An app's map is beside the app (`examples/{japan,northwind}/map.ts`, the `catboat` and `modelling-catboat` skills)**:
  the two were in `docs/`, away from the SQL they draw, and Japan's was behind it. It draws `instructions`, which members
  read too, where it drew `skill`, a doc that is retired; and a deck is deleted from `deck/<id>`, not from `decks`.
  Northwind's was still the plan it was built from: it draws the app as it is, `employees` and `instructions` with the rest.
- **Blank leads to an app's pages where it has none at the address opened (`examples/blank/page.ts`)**: an app whose only
  page is at `/harbour` left `/`, the address Blank says as it starts, empty.
- **A later migration runs on a new store as on an old one (490; `src/members.ts`, `src/assembly-sql.ts`,
  `src/postgres-assemblies.ts`)**: each is run on what those before it left. A second migration that renamed a table or a
  column, or dropped one, stopped a new store from starting. One that dropped a doc's view to change its table was refused
  on a store that had run the first, and in an assembly. And an app couldn't say its own `link` or `doc_members` later.
- **Mend review 104 (`feedback/archive/104-06be716.md`; todos 474–487):**
  - **PostgreSQL's SQL is read as PostgreSQL's (F1, F2; 482, 483; `src/sql.ts`, `src/compute.ts`)**: a `.sql` file could make
    a table behind a trigger that named a column `begin`, and an app whose SQL quoted in dollars couldn't start with compute.
  - **Of servers started at once on one store, one has it (F3, 484; `src/app.ts`)**: SQLite holds the lock, and it goes with
    its process. Two could each find the other, and neither start.
  - **What a migration keeps of `encrypt` and `decrypt` is said (F4, 485)**: they stay in it, so that a secret may be said
    later, and a program without catboat can't read a view that has them. The comments said otherwise.
  - **The café's order status is refused in words (F5, 486)**, the same on both databases.
  - **The guide and the skills match the code (F6, 487).** Calendar still draws once for all that comes of a change, where
    `changed` would have it draw three times.
  - **Blank on PostgreSQL is Blank's (D1, 474; `catboat/blank/postgres`)**, and no longer in `catboat/postgres`.
  - **There is one way to sign in to a store (D2, 475)**, and one way to sweep each hour (D4, 477).
  - **`catboat/said` makes the line a refusal is said on (D5, 478)**, as a page loads, where each page wrote `<p id="no">`. One
    that has its own keeps it.
  - **Less in the examples (D3, D6, D7; 476, 479, 480)**: Blank makes no files' tables, four `sql.d.ts` files are gone, and a
    page of Northwind's loads the components it draws. Left: `files` takes a store or its options, as examples use both;
    `examples/dragging.ts` is a file of its own; and Blank's import map is written out, as its page is a plain file.
  - **What no one imports isn't exported (D8, 481)**, but the types of options an app is given.
  - **Undo, the trail and the rules of assemblies are written once for both databases (D9, 488).** Each had them twice, and a
    rule was changed in two places. Undo is in `src/undo.ts`, the trail in `src/trail.ts`, how an assembly goes live in
    `src/assembly-sql.ts`, and a page's Preview in `src/assembly-preview.ts`. Each database still copies a store and tries
    an assembly in its own way. Compute was written once already.
  - **An assembly's files run in the same order on both databases (491)**: by the letters of their names. PostgreSQL went by
    its own order, which may put `box1` before `box-2`.
  - **Two files that held several jobs are split (D10, 489).** `src/page-routes.ts` has an app's pages, the link in and the
    way out, which were in `src/catboat.ts`. PostgreSQL's assemblies have a file for their SQL, for a trial and for a
    Preview, beside what serves them.
  - **Every route says 503 where the store can't be reached**, by one rule (`whileUp`). `/in/<link>` and the routes of an
    app's modules failed with an error where it was lost as it was asked. `orUnavailable` and `unavailableResponse` are no
    longer exported from `catboat`.
- **Mend reviews 102 and 103 (`feedback/archive/102-ee1182f.md`, `feedback/archive/103-ee1182f.md`; todos 464, 465, 469–473):**
  - **A bag and a doc source keep up with what changes many times very quickly (464; `src/compute.ts`, `src/sources.ts`)**,
    where they stopped, saying they fed themselves. One that does feed itself still stops.
  - **A post's answer is kept though its entry is changed as it comes (465; `src/sources.ts`)**, where it was lost and the
    same was posted again.
  - **A trial works out each cell as Needs sets it up (469, 470; `src/needs.ts`, `src/assembly-sql.ts`)**: the first file to
    say it, by name, and each path read as compute reads it.
  - **A large cell's tree opens at once (471; `src/shows.ts`)**: its beginning is drawn, and the rest as it is opened, a list
    a hundred at a time. 10,800 players in 4.8 MiB take 0.08 s where they took 54. A line of
    a million numbers is drawn, where it was an error.
  - **Undo keeps at most 32 MiB of steps, and always the last (473; `src/undo.ts`, `src/postgres-extras.ts`)**, where 50
    edits of a cell of 5 MiB kept 1 GiB.
  - **Left as they are:** text a formula puts together is at most 1,000,000 characters, which `src/compute.md` now says; and
    `write(fields, form)`, which review 103 would have release the form as it did, was in no version.
- **A trial works out the formulas an assembly needs (`src/needs.ts`, `src/assembly-sql.ts`)**, on SQLite and PostgreSQL,
  from its values and its sources' examples. One that can't be worked out fails the trial by its name, before anyone is
  asked to approve it. What reads a source with no example isn't tried, and whoever wrote it is told which.
- **Mend reviews 100 and 101 (`feedback/archive/100-80faebb.md`, `feedback/archive/101-80faebb.md`; todos 466–468):**
  - **What couldn't be told on PostgreSQL is told at the next tick (466; `src/catboat.ts`).** Where it failed before it
    was known which docs were behind, a page stayed as it was until the next write.
  - **A trial on PostgreSQL says where a doc reads every member (467; `src/members.pg.tables.sql`, `src/postgres.ts`)**, and
    who is asking is found by an index.
  - **A form saved again before its first save is written keeps the second's words (468; `src/thing.ts`).** A handler that
    waits for something says which submit it answers: `this.write(fields, e)`.
  - **An assembly that fails says all of why on its card (`src/an-assembly.ts`)**, where only the first line was there, and the
    script that writes the examples says what a door answered (`examples/assemblies/as-code.ts`).
  - **Left as they are**, each with nothing a person meets: what has been read is kept until the next write, 3 MB for 500
    docs; `enable_seqscan` is set for its own transaction alone; the heading over an app with no instructions of its own;
    and the `showModal()`, `modulepreload` and `caughtUp()` cases review 100 calls unreachable, harmless or rare.
- **A fetch says it is catboat (`src/credentials.ts`, `src/compute.md`):** `User-Agent: catboat`, where it was Bun's own name
  and version, which some services refuse. A post may say another in its `headers`.
- **A cell holds 5 MiB, and so does what a source brings (`src/credentials.ts`, `src/compute.sql`,
  `src/compute.pg.rules.sql`)**, where it was 1 MiB: a service's whole list, as a league's players, is often more.
- **Needs sets up the optional ones together too (`src/the-needs.ts`):** once the rest are, the same button offers them.
- **An agent is told what it had to guess (`src/compute.md`, `src/needs.md`, the `catboat` skill's `elements` and `query`):**
  an empty list is no attribute; in a formula a field that isn't there is `undefined`, and not equal to `null`; `met` is
  `true` or `false`; the doc `members` holds agents' links beside the people; what a doc brings into a cell looks like; and
  the cell a source feeds isn't listed.
- **Say in the guide that undo can give a thing a new key (`docs/guide.md`):** a removal undone, or an add redone, goes
  through the app's insert trigger with no key, so a thing whose id the database chooses can come back under a new one. The
  guide says what follows it there, and what doesn't.
- **What an agent is told is written again (`src/door.md`, `src/assemblies.md`, `src/assemblies.pg.md`, `src/compute.md`,
  `src/needs.md`, the `catboat` skill's references).** The first answer of `read_instructions` is 12 KB in Blank, where it was
  30 KB: the steps, and one small app whole, which the tests run as it is written on both stores. Compute and needs are
  references of their own, given where there is compute. What only this repository holds is left out of what the door
  serves, and an app that says nothing of itself has no empty heading for it.
- **A formula may do ten times the work, and an agent is told more of compute (`src/compute.ts`, `src/compute.md`,
  `src/needs.md`, `src/assemblies.md`, `tests/core/compute.test.ts`).** A formula does ten million steps, about a tenth of a
  second, where it did a million: a season of football results for eight teams was refused. The first page an agent reads
  says when an app wants compute, and the references say what was missing: that limit, what a function given to `filter` and
  the rest is given, that a fetched answer over 1 MiB is refused, and that the needs file goes in with the assembly.
- **The README is for people, and the rest for agents (`README.md`, `CLAUDE.md`, `docs/guide.md`, `.env.example`).** The
  README says what someone gets and starts them on Blank, and says where an agent starts. How it works, drawn, is in the
  guide, and the settings of a deployment are `.env.example`'s.
- **A skill starts an app from Blank (`.claude/skills/starting-on-catboat`)**, for an agent asked, in any folder, for
  something a group will share: what is already made, what is left to make, and how to start.
- **The Compute panel says what a cell is for (`src/the-cells.ts`)**: what it holds or brings in, that it may be shared, and
  that an agent can set it up.
- **A formula that says it is markdown is shown as markdown to its owner (`src/the-cell.ts`)**, as it was to those it is
  shared with.
- **Mend reviews 098 and 099 (`feedback/archive/098-0ed822a.md`, `feedback/archive/099-0ed822a.md`; todos 462, 463):**
  - **Preview draws the page it says it shows (462; `src/an-assembly.ts`).** Where a draft and new names for its pages came
    together, it drew the page from before.
  - **A field keeps the spaces someone typed, and a form saved after a wait lets go of its fields (463; `src/thing.ts`).**
  - **A server that takes up the members' sources waits for what is still being marked (098, finding 3;
    `src/postgres-compute.ts`)**, and a stopped store isn't taken for a fault (`src/compute.ts`).
- **Two faults in the sources are known, and open (464, 465):** a bag may stop, saying it feeds itself, where its `from` changes
  many times very quickly; and a post is sent again where its entry is changed just as its answer arrives.
- **A thing with two buttons that ask does what was asked, and only that (`src/thing.ts`, `tests/core/thing.test.ts`).** They
  share one dialog, and a yes to either did both: a Ship beside a × took the order away. A × with words of its own is tapped
  twice, whether or not its thing has a dialog.
- **PostgreSQL, before its first release (`src/postgres-extras.ts`, `src/postgres.ts`, `src/postgres-assemblies.ts`):**
  - **Undo keeps no credentials**, as on SQLite.
  - **`ROOT_TOKEN` and the secret are read from the environment** where they aren't given, as on SQLite.
  - **A change that couldn't be told, as the database was away, is told with the next (`src/catboat.ts`).**
  - **A trial says which of the app's tables a doc reads row by row (`tests/core/postgres-trial.test.ts`)**, on a small copy
    too, and leaves out the two that say who is asking.
- **A sweep of the trail that fails is logged and tried again, on SQLite as on PostgreSQL (`src/trail.ts`).**
- **Blank never prints an MCP address that has ended (`examples/blank/server.ts`).**
- **The card that waits for an approval says what matters first (`src/an-assembly.ts`, `src/assembly-sql.ts`,
  `src/touched.ts`)**: what was tried and what is lost; how its docs are asked is under Code and details.
- **Faster:** a write's SQL is compiled once and kept (`src/store.ts`, `src/undo.ts`); pages that open a doc
  together read what is the same for each of them once (`src/catboat.ts`); a trial and a start no longer read every member's cells to look for a thing said
  twice; Blank's page is nearly a quarter smaller, and asks for its modules at once (`src/browser-modules.ts`, `src/code.ts`).
- **A button named `leave` keeps its box (`src/page.css`)**: what Sign out needs of its form was given to every app's.
- **A page with no `<nav>` has its whole width (`src/page.css`)**, where its `<main>` stood in the column kept for one.
- **Someone signed out is told what to do**: to ask whoever invited them for their link.
- **catboat downloaded as an archive is under 1 MB (`.gitattributes`)**, where it was 11 MB: reviews, artwork and tests stay in
  the repository.
- **Tests of compute wait for what they wait for (`tests/until.ts`, `tests/core/{compute,postgres-compute,the-cell}.test.ts`):**
  nine moved a test's clock once, or slept a few milliseconds, before what they waited for was sure to be there, and one failed
  on a busy machine. `untilMoved` moves the clock on until it is so.
- **`bun run bench` runs again (`tests/bench/`)**, and the sample scripts say how they are used (`examples/assemblies/`).
- **Mend review 097 (`feedback/archive/097-ecc1bc5.md`; each finding by its number):**
  - **A page signed out elsewhere is told nothing more on PostgreSQL (1; `src/catboat.ts`, `tests/core/store.test.ts`).** As
    another page of the same member opened a doc, one whose session had ended was sent what had changed, before the server
    heard that it had. Who may be told is asked before anything is.
  - **A server that takes up the members' sources knows of all that was committed (2; `src/postgres-compute.ts`,
    `tests/core/postgres-compute.test.ts`).** It could run them without what it hadn't yet been told of. One that is told another
    has them stops at once, and one stopped as it takes them up begins none.
  - **A field saved some other way than by its form's own Save says what the doc does from then on (3; `src/thing.ts`,
    `tests/core/thing.test.ts`)**. A `<button>` with no `type` submits its form, by HTML,
    so it is a Save as it was; and the last submit is kept only as long as its element.
  - **An event let go and taken again at once is looked at once a frame (4; `examples/week-and-month.ts`)**, and Japan says
    where a stop with no time went without a space at the end.
  - **An empty value is refused in the app's own words, in Japan (4) and in Northwind (`japan.sql`, `northwind.sql`).** Ten fields
    answered only that it couldn't be written: a stop's kind, minutes, option and visited; freight, a discount, a price, stock
    and whether a product is discontinued.
  - **The small ones (5).** `blank:in` asks once which store it writes to. A pattern added again on PostgreSQL finds its own
    words in `instructions.sql`. A PostgreSQL trigger or column called `begin` isn't taken for SQLite's. The three ranges of
    addresses kept for documentation aren't public. A bag keeps that there is nothing there once.
  - **Preview offers each page a draft draws, where there are more than one (5; `src/an-assembly.ts`, `src/page.css`,
    `src/assemblies.md`).** It drew the first. Approve goes to the one shown.
  - PostgreSQL's note in the guide (5) stays as it is: 0.4.5 has no PostgreSQL to come from.
- **Preview again works in Chrome (`src/an-assembly.ts`, `tests/browser/smoke.ts`).** Pressed once another assembly was approved,
  Preview closed and said the draft had navigated away: a frame emptied, then filled, says twice in Chrome that it has
  loaded. Each is drawn in a frame of its own.
- **An error met as compute looks at its members' sources is logged, and doesn't end the server (`src/compute.ts`,
  `src/snapshot.ts`, `tests/core/compute.test.ts`).** It is looked at after each write, in a timer, whose error nobody could
  catch. A store closed by then, as a test closes its own, is asked no more.
- **Each test file has a temporary folder of its own (`tests/tmpdir.ts`, `bunfig.toml`)**, taken away after it. Stores named by
  the process's number were left behind, and a run given the same number again opened one, and failed.
- **A thing someone is writing in keeps the keyboard as another's write moves it (todo 447; `src/catboat-doc.ts`,
  `tests/core/sort.test.ts`, `tests/browser/smoke.ts`).** It stays in the page, and the others are moved past it.
- **`docs/` holds what is so now, and `docs/archive/` what is finished.** The history before 0.1.0, the store contract (its three
  stores are built), the benchmark of an agent at the door and the built half of the sign-in plan are archived. So are two
  notes not kept here before, a comparison with other builds of the spec and what using compute was like: what they left
  to do is deferred, Z and AA, but for todo 447, mended above. The points left about the café are kept as [cafe-points.md](docs/archive/cafe-points.md).
- **Japan's stops are dragged to another day or hour, and made longer by their foot (`japan.sql`, `japan-calendar.ts`,
  `examples/week-and-month.ts`, `tests/japan/`).** `doc_calendar` takes a planned stop's `day`, `start` and `mins`; a stop whose day
  isn't changed goes on following its deck's. A mouse takes a stop at once, and a finger once it is held; the arrow keys on
  its foot make it longer or shorter, and Esc lets go. It goes by a quarter of an hour. A stop with no time is moved to another day with none, and the week shown stays as it was.
- **Calendar and Japan drag by the same code (`examples/week-and-month.ts`; `week-and-month.css`).** In Calendar a finger held on
  an event didn't take it, the arrow keys worked once and lost the focus, and an event dragged as the page scrolled was put
  down at the wrong time. On an iPhone, Safari heeds a touch refused by the element, and not by its shadow root. The hours
  stay in sight on a phone as the days go sideways, and a month has six weeks when it needs them.
- **Japan has the bar, buttons and boxes Calendar and Northwind share (`examples/controls.css`, `examples/japan/`,
  `examples/assemblies/japan.ts`).** Its tabs are at a phone's foot. A deck and a stop are each added in a dialog that says why
  one is refused, and a deck's day is chosen as a date.
- **An iPhone doesn't zoom in on a field as it is written in (`src/panel.ts`, `src/page.css`, `examples/controls.css`).** It does
  where the letters are under 16px, as they were in compute's forms, a link's end, Japan, Calendar and Northwind. A date
  keeps to its box there, and begins where the other fields do.
- **The browser suite is a phone touched by a finger, in Chrome (`tests/browser/smoke.ts`):** in each app the bar's words are in
  the middle and no field is under 16px, and an event is held and dragged in Japan and Calendar.
- **Mend review 096 (`feedback/archive/096-6a963cc.md`; each finding by its number):**
  - **A page opened on PostgreSQL as a change is being told has the last of it (1; `src/catboat.ts`,
    `tests/core/store.test.ts`).** It could be given the new doc, then the older change, and stay so. What is told is told in
    turn, to who has it open as it is told.
  - **Save keeps what was typed, in Calendar and Japan (2; `src/thing.ts`, `the-event.ts`, `a-card.ts`,
    `elements.md`).** `fillIn` put back what the doc said as a field was left, before the click on Save reached it. It leaves a
    field that has been written in, until it is saved or its form is reset. Japan's card has Cancel.
  - **PostgreSQL's reference asks whose the list is before it writes in it (3; `postgres.md`).** Its one worked write let a
    member write in another's. A test runs the reference's own SQL.
  - **Tasks is let be on a Blank whose first page isn't lists' (4; `examples/assemblies/tasks/tasks.js`):** the desktop's
    has a `home-page` too. The desktop is said to want a Blank of its own (`examples/README.md`).
  - **Preview opens the page a draft adds (5; `src/an-assembly.ts`, `docs/guide.md`, `src/assemblies.md`).** It drew the page
    one was on. It says where the new one is (`Its page is at /chat.`), and Approve there goes to it. Its bar keeps the name and the
    buttons on one line, and says what it did beneath: Close fell to a line of its own.
  - **Blank's start is said once, in catboat (6; `examples/blank/start.ts`, `docs/create.md`, `blank.md`).** The template's
    was a copy that had fallen behind, and with `DATABASE_URL` set it began an empty SQLite file. `create.md` says the trial's
    role, Railway's reference variable, and that the move is run from a checkout of catboat.
  - **The update is said to be one way (7)**, here, in the guide, and in the release's steps. The café, which has no compute, was
    opened by 0.4.5, by this and by 0.4.5 again.
  - **Unreleased begins with what someone on 0.4.5 needs (8)**, and says nothing of what went before it was released.
  - **The README and the guide say PostgreSQL and Undo (9)**, name the harbour and the headcount, and say who reviews.
  - **A credential given before there was a `LINK_KEY` is sealed by the first start that has one (10; `src/members.ts`,
    `src/postgres.ts`)**, as links are. It stayed as it was given, and couldn't be opened.
  - **`select … into temp` is refused in a draft on PostgreSQL (11; `src/postgres.ts`)**, as `create temp table` is.
  - **PostgreSQL doesn't compile catboat's queries (12; `src/postgres.ts`).** Compiling took 13 of the 20 ms that ticking an
    item took.
  - **A notice is three lines at most, and a tap goes through it (13; `src/page.css`).** An assembly's whole description
    covered a phone's page. Under a pointer it is whole, and stays. At a desk it is 40rem wide
    at most.
  - **An agent is told that a doc with nothing in it isn't listed (14; `src/door.md`).**
  - **An empty `ROOT_TOKEN` is none (15; `src/app.ts`)**, so `.env.example` copied to `.env` starts.
  - **The guide says how long a session lasts, and `route` by its options, as they are (16, 17; `docs/guide.md`,
    `page-and-routes.md`).**
  - **A pattern can be added to Northwind or Japan in Blank (18; `examples/assemblies/as-code.ts`):** what each tells agents is
    in `instructions.sql`, which the next assembly adds to.
  - **SQLite's SQL on PostgreSQL is refused as SQLite's (19; `src/postgres.ts`)**, and says where PostgreSQL's is taught.
  - **Calendar's Today is today, and its agenda has the page to itself (20)**, as Calendar's design below says.
  - **A stop in Japan with no day comes after those with one (21; `examples/japan/japan.sql`,
    `tests/japan/order.test.ts`):** where a card stands is worked out in one view, `card_place`.
  - **The server's reference makes its tables in `POSTGRES_SCHEMA`, and reads and writes with `await` (22; `server.md`).**
  - **The docs whose names are catboat's are listed (23; `src/assemblies.md`)**, and `elements.md`'s example isn't one.
  - **A folder's words for agents go in as the store is written (24; `examples/assemblies/carry.ts`)**: `jsonb_build_object` on
    PostgreSQL.
  - **A thing and one inside it that change places are both drawn (`src/catboat-doc.ts`, `tests/core/nested.test.ts`).** The page
    stopped at an error.
  - **A fetch is refused three more addresses that aren't public (`src/credentials.ts`):** 192.0.0.0/24, 198.18.0.0/15 and
    168.63.129.16.
  - **A Preview that can't start says to try another browser**, where it isn't let reach the app.
  - **Nothing on a phone is cut off (`examples/japan/japan.css`, `examples/controls.css`, `examples/calendar/calendar.css`,
    `tests/browser/smoke.ts`).** The right of Japan's card form was, and Northwind's Sales on a screen 320 wide; the browser
    checks hold both forms to their width. At a desk, a time in Calendar's agenda that ends on another day keeps to one line.
  - **What is archived links to where things are (`docs/archive/`, `feedback/archive/`):** 309 links led nowhere. The plan for
    Bun 1.5 is finished, and there.
- **Breaking: a thing that changed is told by the fields that changed (`docs/spec.md`, runtime 9 to 11; `src/delta.ts`,
  `src/catboat.ts`, `src/catboat-doc.ts`, `src/mcp.ts`, docs, skills, tests):** it was told whole, so a page was sent a long
  description again each time a number beside it changed. Now only the fields whose values changed are sent, and only
  their attributes are set. The server keeps a hash for each field of what someone has open, in place of one for the thing.
  - **What it saves, and costs:** a word changed beside 4,000 letters is sent in 97, where it was 4,115. With 1,000 people each
    holding 100 things open, a write is up to 6% more work, or 17% where things hold things, and what is kept of them is
    32 MB, where it was 17. Opening a doc the first time is up to 38% more work: for 100 things, about 0.1 ms.
  - **What it supports:** every database 0.4 opens, with nothing to bring forward and no change to an app's SQL, web
    components, styles or approved assemblies. A page left open over the update would take some of a thing's fields for
    all, so it is closed and says to load it again; where the app signs people in with another's account, it goes to
    `/sign-in`. An agent sees no change: it is answered with the thing whole.
  - **What an app must change:** a test that spells out what `s.write()` answers, or what a socket hears, for a thing
    already there: it says `some: 1` and the changed fields. A client of an app's own on `/live` puts those beside the
    fields it has, and, where `holds: 1`, takes the children told for all of them. A web component that counted on each
    change to clear a `data-*` attribute it had set on itself clears it.
  - **The spec says what its phases do.** Phase 8, "The query, again", asks no query: it is where the triggers run, so it is
    "The triggers" (`triggers` in a todo's `phase`). The rule said that a phase takes only what the one before it gives,
    and four of them take from others: a phase takes what its row says.
- **Compute on PostgreSQL (`src/postgres-compute.ts`, `src/compute.pg.tables.sql`, `src/compute.pg.rules.sql`,
  `src/needs.pg.sql`, `src/postgres.ts`, `src/postgres-assemblies.ts`, `src/postgres-migrate.ts`, `src/compute.ts`,
  `src/sources.ts`, `src/needs.ts`, docs, skills, tests):** `catboat/postgres` has the compute SQLite has: cells, formulas
  worked out in the write that changes what they read, sources, credentials and needs. `postgresApp` takes `compute` as
  `app` does, and Blank there has it unless told `compute: false`.
  - **It is the same code.** Each server keeps a copy of compute's tables in its memory and works a write's formulas out on
    that, inside the write's transaction. One walk runs on both stores and holds them to the same answers
    (`tests/core/postgres-compute.test.ts`).
  - **Several servers share it.** A cell written on one is worked out for all. One of them runs the members' sources, and
    another takes them up where it stops. A bag misses no value another server wrote. A credential is sealed before it is
    sent, so neither it nor `LINK_KEY` reaches PostgreSQL.
  - **Assemblies there say what they need** (`.needs.json`), are tried and previewed with it, and each member sets it up in
    Needs. A trial's copy and a Preview's hold no credential's value.
  - **A store moved from SQLite brings its cells, sources, credentials and needs files**
    (`bun run blank:to-postgres`). A credential opens with the same `LINK_KEY`.
  - **A store already on PostgreSQL** gains the tables as it starts. An app there with a doc of its own called `cells`,
    `credentials` or `needs` starts without compute, as on SQLite, and the log says which to rename.
  - **The harbour and the headcount run there** (`examples/assemblies/harbour/postgres/`, `tests/blank/compute-postgres.test.ts`):
    `blank:in` writes a folder's `postgres/` SQL in place of its SQLite SQL where the door is a PostgreSQL store's.
  - **What it costs:** an assembly's trial there takes about 0.2 s, where it was 0.16 s.
- **The headcount is designed as one page (`examples/assemblies/headcount/`, its test):** everyone's together is said large;
  then who brings how many, each other member's from `cells/*`, in their colour, and mine first, with one more and one
  fewer; and the total's formula is on its card under How it's worked out. A number written with Enter is written once: it
  was written twice, and the page said `nothing changed` of one that had. The harbour's How it's worked out has a caret.
- **What is kept of a doc as it is opened is said once, for both stores (`src/catboat.ts`, `tests/core/store.test.ts`):** it was
  written twice, and PostgreSQL's was tested only where there is one.
- **Mend reviews 094 and 095 (`src/postgres-assemblies.ts`, `src/delta.ts`, `src/catboat-doc.ts`, `src/undo.ts`,
  `src/postgres-extras.ts`, `src/postgres.ts`, `src/an-assembly.ts`, docs, tests):**
  - **Preview on PostgreSQL shows the page (095, finding 1).** It opened, and stayed empty: each doc was sent a thing at
    a time, and a page waits for one sent whole. `bun run test:browser` previews and approves a draft there now, where
    `POSTGRES_URL` says one, and on GitHub: every check before it stopped at the server saying the doc was open.
  - **A thing whose fields come in another order is told whole (095, 2).** Told by the fields whose values changed, it
    was told none, and its children, or two fields that are one attribute (`Name`, `name`), stayed as they had stood.
  - **A page without a child it is told of asks for the doc again (094, 2; 095, 3)**, as it did for a thing at the doc's
    top, and takes nothing said meanwhile for the whole. A field called `__proto__` is told as gone (094, 5).
  - **Redo offers what can be redone (094, 1).** A thing an agent changed or took away since kept its member's undone
    steps waiting, and Redo refused them; so did one another member took away. An agent's write ends what could be redone
    of the thing it wrote, by the member or any agent of theirs, and of no other.
  - **A thing whose store sets a field of its own at each change (a time, a count) is undone and redone all the way.**
    Added and then changed, it was undone one step and refused the next, as if another had changed it. What the store set
    beside a write of the member's or their agents' is no one else's change; another member's still is. Found by an undo
    walk these reviews led to.
  - **Taking a thing away on PostgreSQL asks once which steps it spends (094, 7).** It asked for each step in the doc:
    with 100 members of 50 steps each, 956 ms, and 36 now.
  - **A draft's temporary table on PostgreSQL is `on commit drop`, or refused (094, 4).** One left on its connection
    failed the next write there, or hid the app's table of that name. A schema with a line's end in its name is known in
    a draft's SQL.
  - **That a draft was seen is Preview's to say (094, 3)**, not its page's. The guide says what a clean report doesn't
    prove.
  - **Left as they are, with why.** A rule, a procedure or a disabled trigger is of the draft's own store,
    `current_setting` reads what any role may, and what acts on the server (a publication, an event trigger) is refused
    to the role a trial runs as (094, 4). The link a page takes when its write replaced its own is always of whoever it
    is, and isn't told to the page: a guest's is a guest's (094, 6). A query that says one thing twice, two ways, is its
    own fault, which a trial says; a field's hash keeps 53 bits, and an agent's answer is read as the doc now is (094,
    7).
- **Calendar loaded again says nothing (`examples/calendar/calendar.sql`, its test):** the page asks for its window as it
  opens, and where the tab had one already it was told "nothing changed", in red. The window is kept as it was left, and
  noted as seen.
- **Calendar is designed as one page (`examples/calendar/`, `examples/week-and-month.css`, `examples/japan/`,
  `examples/assemblies/as-code.ts`, tests):**
  - **Its bar is Northwind's**, said once in `controls.css`: its name, the month, week and agenda, a new event, and who's in.
    Beneath it are the days looked at, what is shown, and back, Today and on. On a phone the month, week and agenda are at the
    foot. There were three rows of its own.
  - **Today is the day it is.** It was always 15 January 2027. A new store's events run from two years ago to the end of next
    year, with a few about the day it is first started.
  - **What is shown is one button**, with each calendar's colour on it, or the one chosen and the words looked for. It opens a
    panel with the search, which its × clears, each calendar by its colour and name, and the way to edit them.
  - **Every control has one height, one edge and one arrow**, and the calendars, their shares and both forms stand in the same
    columns.
  - **The six colours are clearer**, and an event's tint is as light in one as in another, in light and in dark.
  - **Its events are a week somebody might have**: stand-ups in the morning, no work at a weekend or on New Year's Day.
  - **On a phone** a month fits the page, and a week opens at the day looked at, its hours kept beside it. The agenda names a
    day once, and its pages are turned at its foot.
  - **What is so already isn't written:** pressing the view it is on, Today when it is there, or Enter on the same search said
    "nothing changed", in red.
  - Japan and Calendar each kept a copy of the look of a week and a month. It is said once. Japan's pages are as they were,
    but for the line at a month's right and foot, which was drawn twice in both.
- **Northwind is designed as one page (`examples/northwind/`, `examples/controls.css`, `examples/calendar/calendar.css`,
  `examples/blank/blank.css`, `examples/assemblies/northwind.ts`, docs, skills, tests):**
  - **An order is taken by the customer's name**, chosen as it is typed, where it asked for their code. A new order, customer,
    product or supplier is asked for in a dialog, which says why where it is refused, and opens what it made.
  - **Each list has a search**: by name, place, number, or who took it, with an accent or without.
  - **How an order stands is said in words and a colour**: "2 days late", "Ship by 13 Jan", "Shipped 16 Dec". Those to ship, and
    those late, are each counted, and shown alone at a press. A product says when it is low, or out.
  - **Sales are a chart**, a bar for each month, this month's outlined as it isn't over. A month pressed, or reached by the
    keyboard, says who sold what in it. The figures are under it, as they were.
  - **Whoever has people below them looks as each of them does.** The orders' title says whose they are, and opens the tree of
    those people. One chosen, the lists show the orders that person sees, and a bar says so until it is put back. Whose
    orders each sees is the store's to say, in a doc of its own (`employees`), and a test holds it to what they are sent.
  - **The orders are the last two years'**, the newest a week or so ago: they were taken from 1996 to 1998. A new store's are
    moved so, and once an older store's (`dates.sql`, a step): its orders as they came, and none taken since.
  - **A customer's own page fits a phone.**
  - **Calendar and Northwind have the same bar, title, buttons, boxes and dialogs**, said once in `controls.css`, and so has
    the question a thing asks before what can't be undone.
  - **A refusal is said in the dialog it was asked in**, and in Calendar's new event too: it was at the page's foot, dimmed
    behind the dialog ("an event can't end before it starts").
  - **A box shows what was just chosen in it.** Who ships an order, and whom someone reports to, were saved as they were
    chosen, but the box said the first of its choices until it was left.
  - **A page grown in Blank can keep a bar of its own in sight**, beneath the strip that says an assembly waits:
    `top: var(--strip, 0px)`.
- **A database made by 0.4.0, 0.4.1 or 0.4.2 opens (`src/members.ts`, `tests/core/forward-0.4.test.ts`, its store):** from
  0.4.3 to 0.4.5 it was refused at the start, `"catboat_auth" uses the reserved catboat_ prefix`: the table that says how a
  store signs people in was made for it with two of its four columns. A step adds the others, to one that was refused
  too. Nothing it held was lost.
- **Lists is designed as one page (`examples/lists/`, `examples/columns.css`, `examples/assemblies/lists.ts`, `aisles/`,
  `tasks/`, tests):**
  - **It has a title, rows a thumb can tap, and one button in blue**, and says what to do where there is no list yet. Undo
    and who's in are at the end of the title's line, and inviting is in who's in.
  - **A list is shared by a button on it**, which opens a box with a button for each member it isn't shared with yet. Their
    name had to be typed. Those it is shared with are under its name.
  - **An item is ticked by the whole of its row**, a ring that fills. On a phone a list's name has its own line, and the field
    for an item is at the foot of the screen.
  - **In Blank it has the same look**, and so have aisles and tasks beside it. Its assembly has `columns.css` as a file of
    its own.
- **The café is designed as one page (`examples/cafe/`, `examples/columns.css`, tests):**
  - **Orders, the order that is open, the kitchen and the menu each have a place**, and each role sees its own. An order
    says whose it is, what it comes to, how it stands in words, and how many dishes are on it. What the kitchen has put up is
    in green.
  - **While an order takes dishes, the menu is tiles**, and a tap anywhere on one puts it on. When it doesn't, each dish is a
    row, with its price and how many are left changed where they stand.
  - **A ticket is a card**, with its dishes under it. What is done next, to an order or a ticket, is one button, at the foot of
    the screen on a phone.
  - **The customer's page says how their order stands, large**: Preparing, Ready, Served.
  - **Someone is invited in who's in**, with what they do there, and an agent's link is made there too.
  - Its SQL, its docs and its store are as they were.
- **The patterns share one look (`examples/columns.css`, `examples/assemblies/patterns.ts`, each pattern's folder, their tests):**
  chat, the inbox, polls, the leaderboard, bookings, reminders and search each had a look of its own, or none. Each has a
  title, its words in one line down the page, rows a thumb can tap, and one button in blue; on a phone what is written
  is at the foot of the screen. `patterns.ts` puts the one stylesheet in each one's assembly. The leaderboard's points
  have one pair of buttons, where the browser added its own.
- **Tasks is let be on a page that isn't lists' (`examples/assemblies/tasks/`):** beside chat, or any page at a path of its
  own, it said an error at the foot of the page, and put lists' heading in that page's column.
- **The desktop has a look (`examples/assemblies/desktop/desktop.css`):** it had none.
- **A web component's address says when its version was approved (`src/code.ts`, `src/assemblies.ts`, `src/assemblies.sql`,
  `src/postgres-assemblies.ts`, `src/assemblies.pg.sql`, tests):** a browser keeps each for a year by its address, which
  was the app's version alone. So a store emptied and begun again, or another app's at the same address, was given the
  first one's scripts where the numbers were the same. The `code` doc's plan says `approved` beside `version`.
- **The README shows six examples (`README.md`, `examples/README.md`, `docs/guide.md`, its test):** Lists, the café,
  Northwind, Blank, the harbour and the dungeon, each with what it alone shows. The harbour, which computes, was missing
  from it. The rest are in `examples/README.md`, whose commands are held to the scripts as the README's are.
- **The favicon is a sailboat (`docs/artwork/favicon.svg`, the examples' pages, `docs/movie/index.html`):** the cat in its
  boat has too much in it to be read at the 16 pixels of a tab. It stays the icon mark (`catboat-icon.svg`).
- **Every todo is closed (todos 164, 255, 321, 426–435, fixed; `docs/archive/todo-closed.jsonl` says how each was):**
  - **Undo keeps 50 steps for a member and their agents together (426, 429, 430; `src/undo.ts`, `src/undo.rules.sql`,
    `src/postgres-extras.ts`).** Each kept 50 of its own, and as an agent's steps went to its member the store kept more
    than `max`. A cell whose formula made its value is undone and redone by its formula alone: a redo wrote the old value
    beside it. Whose step is next is worked out once for each member (`catboat_undo_next`), so reading `undo` takes no
    longer as members join.
  - **A post to a busy service waits as long as it is told, across a restart (428, 431–433; `src/sources.ts`,
    `src/compute.ts`, `src/credentials.ts`).** `Retry-After` may be a date as well as seconds. A start forgot the wait and
    how often a post had been tried, and asked again at once. A post isn't asked again because its headers were written in
    another order, has no wait where it has nothing to ask, and a credential that never posted has no count of posts. A
    store tried before 0.5.0 keeps its last day's counts.
  - **A cell's card on a phone (427, 430, 433; `src/the-cell.ts`, `src/panel.ts`, `src/page.css`).** Its type is under its
    name, its buttons keep to a row, a cell that names a page's source is added as one, and Run now on a post asks first.
    What an approver is told of SQL that reads `catboat_undo` says it is every doc's. Undo and Redo with nothing to do are
    pale, not see-through, so words scrolled under them don't show.
  - **A Preview on PostgreSQL is any server's (434; `src/postgres-assemblies.ts`, `src/assemblies.pg.tables.sql`).** Where
    two servers share a store, its code, its files and an agent that joins it were found only on the server its page was
    on. An open Preview is kept in `catboat_preview`, and goes with its page.
  - **A draft's SQL on PostgreSQL is read name by name (435; `src/postgres.ts`).** A name before a dot is held to the
    schemas this database has, wherever it stands: a column's type, a `cast`, after a subquery in a `from` list. What is
    PostgreSQL's own (`pg_roles`, `pg_sleep`) is refused without its schema's name too, and so is a function that makes a
    view, a trigger or a rule as it runs.
  - **Measured, and left as they are (164, 255, 321).** OpenStreetMap's tiles come to Japan's shared deck in WebKit and
    Chrome. SQLite on Linux doesn't say which tables a view reads but by its bytecode. A compiled Blank and a compressed
    snapshot are deferred, with their numbers (`docs/deferred.md`, Y).
- **Undo and Redo go all the way, over more than one thing (`src/undo.ts`, `src/postgres-extras.ts`,
  `tests/core/postgres-undo.test.ts`):** two things added and undone were redone one short, "nothing to redo", and two
  taken away and brought back were undone one short: a step was thrown away where its thing was only gone until the next
  step brought it back. It is kept now. And where the store gave a thing brought back the id another one had, that one's
  steps were taken for its, and refused. On both stores.
- **A `<catboat-doc hidden>` is hidden (`src/page.css`):** the stylesheet's `display` won over the attribute.
- **A link within the page no longer closes Preview in Safari (`src/an-assembly.ts`, `src/frame.ts`,
  `tests/browser/smoke.ts`):** WebKit fires a frame's `load` again for a move within its page (`#/list/1`), which Preview
  took for the draft leaving. It goes by what says so now: the policy that stopped an address, or the page itself as it is
  left.
- **A previewed draft can't carry what it reads to another server by navigating (`src/an-assembly.ts`, `docs/spec.md`, `docs/guide.md`, `docs/deferred.md` P):**
  A draft in Preview could set its frame's `location` to another server's address, with what it had read from the copy in
  it. Preview closed on the frame's second `load`, after the request had gone. Where a frame may navigate is said by the
  policy of the page holding it, so Preview's frame is now inside a document of catboat's own with `frame-src 'none'`,
  which passes messages between the frame and the app's page. A script, a link or a refresh that would leave is stopped
  before anything is sent, and Preview closes and says so, as before. The app's own page gets no new header, so it may
  still hold other sites' frames. `bun run test:browser` tries all three ways (WebKit on a Mac, Chrome on Linux). A
  `preconnect` and WebRTC can still reach another server, which no policy stops (deferred, P).
- **Tests wait for the thing itself where a fixed wait, or another's word for it, stood in (`tests/dom.ts`,
  `tests/until.ts`, `tests/blank/`, `tests/core/`):** Approve was clicked once the door said an assembly had been
  tried, which may be before the page has heard and offers it; the click then did nothing, and the test failed on GitHub.
  Others, of compute, cells, the door, presence and Preview, leaned on a few milliseconds being enough. They were found
  by running every test with its fixed waits cut to nothing, and with what a page hears 80 ms late.
- **A draft's SQL can't write a file, or end its transaction, behind a parameter (`src/sql.ts`,
  `tests/core/assemblies-trials.test.ts`):** SQLite reads a quote in a parameter's brackets (`$a(')`) as a letter, and
  catboat read it as the start of a string, so the statements after it weren't seen: a trial, which runs before anyone
  approves, could `vacuum into` or `attach` a file. A `$`, `@`, `:` or `#` outside quotes is refused now, as nothing gives
  an assembly's SQL a parameter; a name may hold a `$`, as SQLite lets it.
- **What review 092 left open on PostgreSQL is mended (todos 436–446, fixed; `src/postgres.ts`,
  `src/postgres-assemblies.ts`, `src/postgres-extras.ts`, `src/postgres-migrate.ts`, `src/assembly-sql.ts`,
  `src/catboat.ts`, `src/files.ts`, `src/members.pg.rules.sql`, `examples/blank/main.ts`,
  `examples/assemblies/write.ts`, docs, tests):**
  - **A trial's role has no rights but its own (436).** `POSTGRES_TRIAL_URL` is refused where its role may make a role or
    a database, is in another role, or has a right on the live schema or another's. One that worked before may be refused
    now: `blank.md` says how it is made.
  - **A trial and a Preview leave nothing behind, and end (437, 442).** A copy whose page has gone is taken away, one that
    can't be dropped doesn't keep the others, what a draft reads has a time limit in Preview and as it is approved, and its
    scripts are read in a process of their own.
  - **What PostgreSQL says for itself isn't told (439, 440).** A mistake in a function, or a check with no name of its own,
    is "that couldn't be written"; Preview and approval keep a row's value out of an error, as a trial does.
  - **A draft that says `link`, `auditors` or `trail` without a column catboat asks for fails its trial (443)**, as on
    SQLite. It passed.
  - **What a member keeps at once is counted, on every server (438)**, and a file that couldn't be written leaves no row
    (444). Files need a pool of two connections or more, and one of one is refused in words (441).
  - **An undo stopped by a deadlock or a lost connection can be taken again (444).** Its step was spent.
  - **A doc that can't be read is told so at its page, on both stores (443).** The page waited for it. Where the database
    was lost as it asked, the page is closed and comes back.
  - **A file that can't be deleted doesn't keep a sweep from the rest, on both stores (444).**
  - **A move from SQLite keeps what it can and says what it can't (445).** Whole numbers past 2^53 keep their digits, `'0'`
    and `'false'` in a boolean column are false, and SQLite's own JSON is read as JSON. A NUL character is taken out, and
    said; a value its column can't hold stops the move, which leaves nothing. `bun run blank:to-postgres` takes the
    database's address from `DATABASE_URL`, not as an argument, which any program on the machine could read.
  - **Who may do what among members is one test on both stores (446, `tests/core/both-stores.test.ts`)**, and
    `{ replace: true }` is taken on PostgreSQL as it is on SQLite.
- **An assembly's trial on PostgreSQL no longer runs out of its time on a small server (review 093, finding 7;
  `src/postgres-assemblies.ts`, `src/postgres-extras.ts`):** PostgreSQL compiles a query it takes for a long one, and one
  over every doc of a store just copied looks long: it spent a second compiling what then ran in under a millisecond.
  A trial, and the question which kept files a doc still holds, are asked with compiling off (`jit`).
- **A page that replaces its own link on PostgreSQL stays in (`src/catboat.ts`, `src/postgres.ts`):** where another
  server's news came between that write and its own page being told, the page's old link opened nothing and it was signed
  out: 10 people of 25, each with news coming in as they did it. The write now keeps the page's new link until then.
- **Tests wait for what they are waiting for (`tests/until.ts`):** many waited a set time, or gave up after half a second,
  which a slow machine is slower than. They ask until it is so, by one helper in place of the copies in each file, and
  one that never comes is said by name. Every test has 30 s, said once in `package.json`. Three things no test held now have
  one: things put in order by number and by word, a trail kept where `TRAIL=1` on PostgreSQL, and a trial's compiling off.
- **What is finished is in the archive (`CLAUDE.md`, `docs/deferred.md`, `feedback/archive/`, `docs/archive/`):** reviews 044
  to 092, the changelog of 0.4, and todo 304. `docs/deferred.md` says how it is kept, and holds only what is so now: what was
  since built or decided against is in `docs/archive/deferred-closed.md` (14, 24, 44, 83, 87, 131, C, H, Q, and what of
  162 and 196 is built).
- **An upgrade for cafés already on Nibrun (`.claude/skills/releasing-catboat/SKILL.md`):** a café there keeps the
  source it was created with, so a release doesn't reach it. The skill says how the café is built as one file for its
  owner to run in Bun's place, how that is walked, what the owner does, and the way back.

- **Mend review 093 (`src/postgres-extras.ts`, `src/undo.ts`, `src/undo.pg.sql`, `src/undo.pg.rules.sql`,
  `src/postgres.ts`, `src/postgres-assemblies.ts`, `src/assembly-sql.ts`, `src/assemblies.ts`, `src/assemblies.rules.sql`,
  `src/public-modules.ts`, `src/app.ts`, `examples/blank/server.ts`, docs, tests):**
  - **Undo on PostgreSQL is SQLite's (finding 3).** It had a member's own steps alone, so where an agent had changed a
    thing since, its member's Undo was refused and the step lost; it took the newest step, whichever the page showed; and
    an agent's steps went with its link. A member takes back what their agents did, told whose it is; a step asked for by
    its id is that one or is refused; and a link taken away gives its steps to its member. A field a doc sets for itself
    no longer refuses a redo there, and another member's step on a row of their own by the same key is kept.
    `tests/core/postgres-undo.test.ts` walks both stores and holds them to the same answers. A store gains the column
    (`by`) as it starts.
  - **A thing taken away by an agent and brought back is followed by the steps before it, on both stores.** Where a remove
    of the member's was undone and waiting to be redone, those steps kept the id the thing had, and were refused, unless
    SQLite gave the id again.
  - **A start on PostgreSQL without `LINK_KEY` stops where only the owner's link is encrypted (finding 2)**, as on
    SQLite. It started, kept that link as it is written, and signed the owner out.
  - **Where an app has no compute, an agent is told so and what needs it is refused (findings 4 and 5):** on SQLite a
    `.needs.json` was taken though no one could set it up, and on either store a web component could import
    `catboat/the-cell`. `app`'s `mcp` may be a function told whether there is compute, and Blank gives it
    `assemblies.told`. What was live before compute was turned off stays, and refuses nothing written after.
  - **A draft with SQL and no trial connection is refused before the store is copied for it (finding 5)**, and the timer
    that waits for another server's trial keeps no process alive.
  - **A compute test waits for the refusal it asks of (finding 1)**, which is said a commit later: it failed about one run in
    forty on Linux. The calendar page's waits for its grid to be drawn, as it failed on a busy machine.
  - Finding 6's fixed todo (304) is moved as a version is made.
- **Compute and PostgreSQL, together (`src/app.ts`, `src/compute.ts`, `src/catboat.ts`, `src/assemblies.ts`,
  `src/postgres-assemblies.ts`, `src/postgres-migrate.ts`, `src/assemblies.pg.rules.sql`, `src/assemblies.pg.md`,
  `examples/blank/`, docs, tests)**: each was made apart from the other.
  - **Blank without compute has nothing of it at its page.** Compute, Credentials and Needs would have opened there on
    docs that aren't. `s.page` takes `without`, a selector for what the app hasn't, and leaves it out as it serves. A
    `.needs.json` is refused in words that say why, and an agent is told before it writes one.
  - **Blank starts an app with a doc of its own called `cells`, `credentials` or `needs`**, as one grown before compute
    may have, without compute, and logs which to rename (`compute: { yields: true }`). It was refused, so an upgrade would
    have stopped it. `app(…, { compute: true })` still refuses.
  - **Preview opens where compute has been turned off since.** It asked the store for compute's tables, which stay, and
    not whether compute is on, so it answered `no such table: doc_needs`.
- **An app without compute has nothing of it in its store (`src/members.ts`, `src/members.sql`,
  `src/members.tables.sql`)**: a member's compute was one who asks (`compute/<id>`, in `asks`) in every app, with an index
  for it (`catboat_member_compute`) made only in a store new to this version. So a store from 0.4.5, a public café's as it
  might be, read every member each time a doc was asked for one; and a store first made without compute was refused by
  0.4.5. Both are now only where the store holds compute's cells, and the index is made there whenever compute is first
  turned on. `tests/core/before-compute.test.ts` starts a café's store as 0.4.5 left it.
- **What a need says of who shares its cell is a list on Linux too (`src/needs.sql`)**: SQLite 3.54.1 gives JSON made by a
  query inside a query as text, where macOS's 3.54.0 keeps it JSON, so the needs doc said `shared` as text there. A test
  holds the SQL of `src/` and `examples/` to saying `json(…)` round one.
- **Mend review 091 (`src/compute.ts`, `src/compute.sql`, `src/sources.ts`, `src/sql.ts`, `src/members.ts`, docs, tests):**
  - **A member invited with the id of one just taken away has nothing of theirs (finding 1)**: how often an id's member
    was taken away is kept (`catboat_compute_left`), and what the last one's sources have still to write, or to ask, is
    refused in the transaction that would write it.
  - **A post run again while it is out keeps saying its answer is to what was asked before (finding 2)**, where `from`
    changed since: the answer is kept first, and why the next waits is said after.
  - **A post the store can't keep, so never sent, isn't counted in its credential's day (finding 3).**
  - **The check for a doc compute has too finds a quoted name with no space round it (finding 4)**, as
    `create view[doc_cells]as`; and a temp trigger's body is read as one statement.
  - Made todos: 431 (finding 5), 432 (finding 6), 433 (finding 7).
- **Mend review 090 (`src/sources.ts`, `src/compute.ts`, `src/compute.sql`, `src/members.ts`, `src/an-assembly.ts`,
  `src/the-cell.ts`, `src/undo.ts`, docs, tests):**
  - **An answer that can't be kept says why (finding 1)**, where its source was started again while its post was out: it
    was an error nothing caught, which stops the server.
  - **A member's only source, taken away and added again while its post is out, waits for that answer (finding 2)**: a
    member's sources are kept track of until the member is gone.
  - **A post changed to another `url` or other `headers` while it is out asks anew (finding 3)**: what the old address
    answers is let go, and isn't taken as the new one's answer.
  - **The hundred posts a day are counted by credential (finding 4)**, in `catboat_credential_posts`, in place of each
    source's own count: a source taken away, renamed or given another credential takes none of them with it, and sources
    due at once don't pass it together.
  - **The check for a doc compute has too reads SQL as SQLite does (finding 5)**: one named with its schema, or with a
    comment among its words, is found, and one only spoken of in a comment or a string isn't.
  - **Two sources past the twentieth that feed one cell say so once (finding 6)**, and a source stopped as a commit is
    told posts nothing more (finding 7).
  - **Why a post waits goes at once when there is nothing to ask (finding 8)**, not when its minute or its day is up.
  - **The approver is told of SQL that reads `catboat_undo` (finding 9)**, which holds what cells were.
  - **A cell removed as it is changed is added again shared with whom it was (finding 10)**, and the dialog that asked
    whether to remove it closes. An undo whose `id` is null is one with none (finding 11).
- **Mend review 089 (`src/sources.ts`, `src/compute.ts`, `src/compute.sql`, `src/undo.ts`, `src/undo.rules.sql`,
  `src/the-undo.ts`, `src/an-assembly.ts`, `src/sql.ts`, `src/browser-modules.ts`, `src/the-cell.ts`, `src/members.ts`,
  docs, tests):**
  - **A post is never sent beside one that is out (finding 1):** a source changed, asked to run, or started again by a
    changed credential while its post is out waits for that answer, keeps it, and counts what was answered as sent.
  - **A post's cell says it is late only while it is (finding 2):** `from` back as it was answered, or gone, before the
    minute is up takes the `trouble` away; a source started again takes away what it said on the cell it feeds too.
  - **Undo asks for the step it shows (finding 3):** `doc_undo` gives `lastId` and `nextId`, and `<the-undo>` sends
    the step's `id` in place of whose it was, so another written since, by the same name or one's own other tab, isn't
    taken in its place.
  - **A member's posts with one credential come to 100 a day (finding 4)**, however many sources there are; the docs say
    a post may go to any address on its credential's host.
  - **The approver is told what SQL reaches past quotes (finding 5):** comments are taken out as SQLite reads them, so a
    `'--'` hides nothing, and `catboat_link` is named with credentials and sign-in links.
  - **Why another's shared cell couldn't be worked out isn't said (finding 6)**: `cells/<id>` and `cells/*` say only
    that it couldn't, as `time()`'s words say what it read.
  - **A cell removed while its back is turned keeps what is written (finding 7)**, as a new cell's, and says so; what is
    written stays as the type is made a source and back.
  - **A member or an agent's link taken away by SQL takes or gives their steps (finding 8)**, by triggers on the tables,
    and a member taken away takes what their sources posted.
  - **A value made a formula keeps no time (finding 10)**, and the docs say what finding 11 found them missing.
  - Made todos: 426 (finding 9), 427, 428 and 429 (finding 10), 430 (finding 12).
- **An app with a doc compute has too is refused before its store is changed (`src/compute.ts`, `src/app.ts`,
  `docs/guide.md`, `tests/core/compute.test.ts`):** a blank app from 0.4.5 with a doc of its own called `cells`,
  `credentials` or `needs` stopped as it started ("view doc_needs already exists"), after compute had made its tables,
  so 0.4.5 couldn't open it either. It now says which doc to rename, and the store opens on 0.4.5 as it did.
- **A post is answered by Claude's own API (`src/credentials.ts`, `src/compute.ts`, `src/shows.ts`, `docs/guide.md`,
  `src/door.md`, `tests/core/credentials.test.ts`, `tests/core/compute.test.ts`, `tests/core/shows.test.ts`,
  `todo.jsonl` 424, fixed):** a question in a cell was posted with a member's own key and answered in 3 s, well within
  the two minutes a post waits; its words reached the cell worked out from the answer. The API wasn't busy when asked,
  so what is said of a busy one is still held to a test's answers alone. What trying it showed is mended:
  - Try it asked the host's front page, which isn't there, and said "answered 404 Not Found" in red, as a wrong key
    would be. It now says that a 404 doesn't say whether the credential is right, and that a 401 or a 403 is the
    credential refused.
  - A source its service had refused stayed so after its credential was changed, until it was run by hand or what it
    asks changed. It is asked again as the credential is changed; a post that may have been charged for is not.
  - A long string in a value shown as a tree is folded, its beginning and length said: the signature in Claude's answer
    filled the panel before its words.
- **Compute's todos are in the one list (`todo.jsonl`, `docs/archive/todo-closed.jsonl`, `docs/deferred.md`,
  `docs/spec.svg`; todo 409, fixed):** they were numbered apart, in a file of their own, while compute was built. Each
  is now 322 more than it was, open ones in `todo.jsonl` and closed ones in the archive, and a number two todos had is
  one's again. Reviews 083 to 088 name them by the numbers they had.
- **A member takes back what their agents did (`src/undo.ts`, `src/undo.sql`, `src/undo.rules.sql`, `src/the-undo.ts`,
  `src/members.ts`, `src/page.css`, `docs/guide.md`, `docs/spec.md`, `src/door.md`, the `catboat` skill,
  `tests/core/undo.test.ts`, `todo.jsonl` 425, fixed):** an agent's changes were kept apart from its member's, so where
  an agent set a cell its member had made, the member's Undo was refused and the value it had was gone.
  - Undo steps back through a member's own changes and those of the agents whose links they made, the newest first; an
    agent, through its own alone. The button says whose is next (`Undo Tide's`), and what it says is what is undone: a
    change written since isn't taken in its place.
  - What an agent did is kept, under its name, once its link is gone: it was thrown away with the link.
  - A cell added, changed and changed back is undone: the time it was set was taken for a change to it.
- **A cell is a card any page places, and a source has a card of its own (`src/the-cell.ts`, `src/the-cells.ts`,
  `src/the-needs.ts`, `src/edits.ts`, `src/source-says.ts`, `src/compute.ts`, `src/compute.sql`, `src/sources.ts`,
  `src/needs.ts`, `src/needs.sql`, `src/assemblies.ts`, `src/browser-modules.ts`, `src/public-modules.ts`,
  `src/page.css`, `package.json`, `examples/blank/index.html`, `examples/assemblies/headcount/`, `examples/assemblies/harbour/`,
  `docs/guide.md`, `docs/spec.md`, `src/door.md`, `src/assemblies.md`, `.claude/skills/catboat/reference/server.md`,
  `tests/browser/smoke.ts`, `todo.jsonl` 419–423, fixed):** the rest of what review 088 found in using compute,
  but for a post to Claude itself (424, below).
  - `<the-cell name="guests">` (`catboat/the-cell`) is one cell's card, with Compute's front and back, and with
    `of="2"` another member's, to read (419). The headcount's total is one, in place of a form of its own.
  - A source's card says what it does, when the cell it feeds was last set and why it can't run; its back has a field for
    each part of it, where it was JSON to write by hand. Run now, or `{ "run": true }` at the door, runs it at once (420).
  - What an app taken away left, cells and sources nothing needs now, is listed in Needs and taken away together when
    asked: its sources ran on for no one (421).
  - Preview sets up on its copy what the assembly needs, and shows the `example` a needs file gives of what a source
    brings, marked as one, so a page fed by a source is seen working before it is approved (422).
  - Compute lists what other members share, with whose each is and how a formula names it, from a new doc,
    `cells/*` (423).
  - A card being changed stays put while an agent writes. A card above it drawn again took it out of the page and put it
    back, which took the keys from the field and moved Save from under the pointer. A cell changed meanwhile was saved
    over unsaid: Save now says what it is, and replaces it only when pressed again.
  - A `catboat-doc` a page hides takes no room (`src/page.css`), and a source's wait keeps no process going whose server
    has stopped.
- **Compute says how far a value is to be trusted, and a credential what it may do (`src/credentials.ts`,
  `src/sources.ts`, `src/compute.ts`, `src/compute.sql`, `src/trail.ts`, `src/needs.ts`, `src/needs.sql`,
  `src/assemblies.ts`, `src/source-says.ts`, `src/the-cells.ts`, `src/the-credentials.ts`, `src/the-needs.ts`,
  `src/an-assembly.ts`, `examples/assemblies/harbour/`, `README.md`, `docs/guide.md`, `docs/spec.md`,
  `docs/deferred.md` U, `src/door.md`, `src/assemblies.md`, `todo.jsonl` 410–418, fixed):** what
  review 088 found in compute's design.
  - A credential posts only where its member ticks that it may, at their own page (410): an agent could spend a
    member's money with nobody asked. Needs and the approval say what each source does, where it reaches and with
    whose credential.
  - A post waits two minutes, not 10 s. One the service was too busy for is asked again within the same bounds; one
    sent and not answered says it may have been charged for, and isn't sent again, nor by a server started again (411).
  - A cell worked out from a source or a formula that failed keeps its last value and says so (`trouble`), with the
    cell where that began, as does an answer still waiting for its question; its card shows both (412).
  - The trail keeps that a cell was written, never what it holds (413). The approval says of an assembly's SQL where it
    can read every member's cells or open their credentials (414).
  - A name two apps need to be different things fails the second's trial, and a cell an app needs shared is offered to
    be (415). A 21st source is refused, where it stopped another (416).
  - A card saved as it was keeps its type, and says by name who it is shared with (417); a list in markdown has its
    bullets. What a formula may call is
    listed for agents, and `json()` gives a value's JSON text, for a question to hold (418).
- **What review 087 found in compute is mended (`src/credentials.ts`, `src/sources.ts`, `src/compute.ts`,
  `src/compute.sql`, `src/members.ts`, `src/needs.ts`, `src/series.ts`, `src/sha256.ts`, `src/shows.ts`,
  `src/edits.ts`, `src/the-cells.ts`, `src/the-credentials.ts`, `src/an-assembly.ts`, `src/browser-modules.ts`,
  `examples/blank/`, `tests/dom.ts`, `docs/guide.md`, `docs/spec.md`, `src/door.md`, `todo.jsonl` 398–408,
  fixed):**
  - Posts and fetches: a credential's header is sent once whatever case a post's own is written in, and none is kept
    for a header the server says itself, as `Host` (finding 1). A post fed by what it answers stops at the tenth
    instead of running on to its 100 a day (2). Its minute and its day are kept in the store
    (`catboat_source_posts`), so neither a restart nor an edit begins them again, and the day's why goes with the day
    (6). Another of a host's addresses is tried only where one couldn't be connected to, so a post isn't sent again
    after a redirect or a failed certificate (7). A source's address carries no name or password, and one an assembly
    needs is on its credential's own host, over https (10).
  - Code cells: the runner is hashed without `crypto.subtle`, so Compute loads on a plain-http address (3). A list
    with holes, a why that isn't words and a value that isn't code are each refused, saying so; a run stops when its
    card is drawn again or the panel closes; and the runner is named in Preview's policy (5).
  - Credentials, asked for one from Needs before the member's are in, says what is kept once they are, and a save
    waits for them, so it changes the one kept instead of being refused (4).
  - Blank loads what says a notice before the code that may say one, and a panel that can't be loaded says so (8). Its
    `showModal` part is no fault: a dialog already open modally is left as it is.
  - `time()` refuses a day the calendar hasn't, as 31 February (10), and a test's page refuses an element made with
    children or attributes, as a browser does (9).
  - Gone: the page's own modules from blank's import map, and `review-request.md`. `bun run shinko` works from a folder
    with a space in its path.
- **A source that posts, so compute can ask a service, Claude among them (`src/sources.ts`, `src/credentials.ts`,
  `src/compute.ts`, `src/needs.ts`, `src/door.md`, `docs/guide.md`, `docs/spec.md`, `tests/core/sources.test.ts`,
  `tests/core/credentials.test.ts`, `tests/core/needs.test.ts`, `todo.jsonl` 351):** a credential could hold an
  Anthropic key, but a source only fetched. `{ kind: "post", url, from, into, credential, headers? }` posts `from`'s
  value as JSON to an https address with the member's credential each time it changes, and keeps what is answered: a
  formula makes the request, and another reads the answer's words. What it costs is bounded, at most a post a minute
  (the latest change sent when the minute is up) and 100 a day; a server started again sends nothing until `from`
  changes. Its headers are its own words, never those the server says of what it sends, and the credential's header
  is the credential's.
- **Each type is written in an editor of its own, and a code cell draws what it yields (`src/edits.ts`,
  `src/series.ts`, `src/the-cells.ts`, `src/browser-modules.ts`, `src/door.md`, `docs/guide.md`, `docs/spec.md`,
  `tests/core/the-cells.test.ts`, `tests/browser/smoke.ts`, `todo.jsonl` 350, 353):** a cell's back had one
  textarea for every type, and its reading of what was written lived in the panel. Each type now has an `edit-<type>`,
  as each way has a `show-<way>`: a number on one line with the keypad for numbers, JSON written out over lines,
  formulas and code in a fixed width, each reading what is written as its type or saying why. Each makes its field
  apart and puts it in as it joins the page, since a browser refuses an element made with children (happy-dom doesn't),
  and the real-browser smoke run opens each type's editor. A new type, code
  (`text/javascript`), holds a generator's body; the panel runs it only to draw the numbers it yields, in a worker in a
  sandboxed frame whose policy lets it reach nothing, ended after a second, and draws what comes back only if it is a
  list of numbers. The server never runs it, so code a member writes changes no app.
- **Shinko's formula language is brought forward by a script, and held by its own tests here (`tests/shinko/`,
  `package.json`, `bunfig.toml`, `src/shinko/formula.ts`, `docs/guide.md`, `CLAUDE.md`, `todo.jsonl` 347):**
  the copy was kept by hand, outside coverage, its tests run only in shinko, and 13 lint rules relaxed for it.
  `bun run shinko <checkout>` brings `formula.ts` and the three tests of shinko's that hold it alone, from the commit
  it names, and refuses a checkout with changes not committed there. The gate runs them, and covers the copy whole:
  `tests/shinko/untaken.test.ts` takes the sides of a choice that shinko's tests leave untaken. Lint relaxes 7 rules
  there, each said why, and 4 for shinko's tests.
- **The panels in a real browser (`tests/browser/smoke.ts`, `todo.jsonl` 349):** Compute, Credentials and
  Needs were tried in happy-dom alone, which can't show what a browser draws. The smoke run on blank now holds that the
  page has one of each module (the import map's), that no panel is loaded before it is opened, and that each opens
  within the page at desk and phone widths, its close button in sight, a cell shown as a line drawn with height.
- **Blank's page holds one of each module, and loads a panel when first opened (`examples/blank/page.ts`,
  `examples/blank/index.html`, `src/public-modules.ts`, `src/browser-modules.ts`, `src/thing.ts`, `docs/guide.md`,
  the harbour's and the headcount's pages, `tests/dom.ts`, `tests/blank/import-map.test.ts`,
  `tests/blank/credentials.test.ts`, `todo.jsonl` 345–346):** blank's page was bundled with its own copies of
  catboat's modules, while an app's code loaded `/_catboat/`'s by the import map: two in one window. The page now
  imports none by name and loads each from `/_catboat/`, where the import map sends an app's, and the modules it alone
  is made of (`code`, `an-assembly`, `a-write`) are served there too, not an assembly's to import. Compute,
  Credentials and Needs load the first time they are opened; an app that opens one imports it. A test's page loads
  them from its server, and an app's code there follows the import map, as a browser does.
- **A formula reads a time (`src/compute.ts`, `src/door.md`, `docs/guide.md`, `tests/core/compute.test.ts`,
  `todo.jsonl` 355):** a cron writes ISO text, and a formula had no way to read it, so a deadline or an age
  couldn't be worked out. Compute gives formulas `time(at)`, a host function, as shinko's language lets a host: an ISO
  time that says its zone, or a day alone, as milliseconds. A time with no zone would be the server's own, so it is
  refused, and a formula still reaches no clock.
- **A source removed, and one used from the crew, said as they are (`src/the-cells.ts`,
  `examples/assemblies/harbour/harbour-page.js`, their tests, `todo.jsonl` 396–397):** Compute's remove dialog
  said a formula naming the cell would say why, but no formula names a source: for one under `sources/` it now says the
  cell it sets keeps what it was last set to, and is set no more. The harbour's workings listed a source used from
  another member's among those the server runs for the member; it is now the cell it fed, under From the crew, its
  formula reading theirs and whose it is.
- **A doc opened afresh waits for its whole (`src/catboat-doc.ts`, `src/assemblies.ts`, `docs/guide.md`,
  `tests/dom.ts`, `tests/core/doc.test.ts`, `tests/core/frame.test.ts` and the tests that hear a trial):** a page that
  drew itself again opened its docs anew, and a change said to the doc of that name it had before could come first and
  stand in the new one alone. For that moment the harbour counted one need of three, and said all its cells were unset.
  A doc that asked for its doc holding nothing now takes no change until the whole comes, which says it too. A trial
  tells a frame's doc whole, in one, as the server tells a page, where it told it a thing at a time.
- **Review 086's other findings mended (`src/assembly-sql.ts`, `src/compute.ts`, `src/the-credentials.ts`,
  `src/needs.sql`, `src/needs.ts`, `src/sources.ts`, `src/credentials.ts`, `docs/guide.md`, `tests/core/tls/`, the
  tests of each, `todo.jsonl` 389–394, fixed, and 396–397 recorded):** a trial leaves out the `needs` doc, which
  is blank's own. A formula the app's own SQL makes unreadable says why on its cell, and the writes after it go on; a
  set still to be written as compute stops isn't, and its wait ends. A credential given for a need, of a name kept for
  another host, changes the one kept, its value asked again. A need `differs` only from a formula reading another's
  exactly, one shared with no one offers others' cells, and no cell of a needs file is named under `credentials/`. A
  source keeps one wait however often it runs; a fetch tries each of its host's addresses in turn, and a test reaches
  a server of its own over https, its certificate checked against the host's name. A check is asked of a credential
  by its name, and one kept keeps its name.
- **A panel's list keeps to the panel's width (`src/panel.ts`):** its one column was as wide as its widest card, so on a
  phone a long cell name, as `sources/harbour-weather`, pushed Compute's cards past the panel's edge, Edit cut off and
  the list scrolling sideways. The column is now the panel's width, and a long name wraps inside its card.
- **A formula keeps no time, and a page says when from what it reads (`examples/assemblies/harbour/harbour-page.js`,
  `docs/guide.md`, `src/door.md`, `tests/blank/harbour.test.ts`, `todo.jsonl` 395, fixed):** a cell's `at` is
  when a value was last written, and a formula's is null, as the guide and the door now say. The harbour, its weather
  read from another member's, opens their `cells/<member>` and says when it was heard for them.
- **Review 086's four serious findings mended, and the rest made todos (`feedback/086-bdb5b2d.md`, `src/needs.ts`,
  `src/sources.ts`, `src/compute.ts`, `src/touched.ts`, `src/undo.ts`, `src/needs.sql`,
  `examples/assemblies/harbour/harbour-page.js`, `docs/guide.md`, `tests/core/{needs,sources,compute,undo,the-needs}.test.ts`,
  `tests/blank/harbour.test.ts`, `todo.jsonl` 385–388 fixed, 389–395 open):** a needs file's formula may read the
  member's own cells (`{~/…}`), checked as compute checks a member's; a source in one is `sources/<id>`, and a schedule
  that never comes, a doc source of `cells` and a fetch of no http(s) address are said as the source is read, for a
  member's own source too. A doc source's view reads a table made since the server started, or made again where another
  was, as itself: compute's own `touched()` notes the store's tables again as its shape changes. Undo keeps a cell's
  value with its formula, so a value made a formula is undone to what it was, and skips `needs`. Using another member's
  cell for a need makes the one a member keeps read theirs, the way it shows kept, where it was refused; the harbour's
  workings show a source so used as the cell it feeds.
- **A formula is taught as a function, who approves in development is said, and app cells are deferred
  (`docs/guide.md`, `src/door.md`, `src/assemblies.md`, `src/the-cells.ts`, `CLAUDE.md`, `docs/deferred.md` T,
  `tests/core/compute.test.ts`, `tests/core/the-cells.test.ts`, `todo.jsonl` 352, 359 and 360, fixed):** a formula
  is written as a function of what it reads, called with them, as `((cost, rate) => cost * rate)({~/cost}, {~/rate})`,
  so each is named once; the Compute panel offers it as its example, and the short form still works. CLAUDE.md says an
  agent at the door never approves, and one developing catboat with Peter in his own session may, on a development
  store. Cells of the app's own, beside each member's, wait for an app that needs one (deferred T).
- **Compute is on main as it is (`todo.jsonl` 358, fixed):** its work is written after review 080 and deferred
  S, and takes no number of theirs: its reviews are 081–085, and its deferred letters stop at R.
- **A fetch started again waits on its own last set, not anyone's (`src/compute.ts`, `src/compute.sql`,
  `src/sources.ts`, `src/members.ts`, `docs/guide.md`, `src/door.md`, `tests/core/compute.test.ts`,
  `tests/core/sources.test.ts`, `todo.jsonl` 374, fixed; review 083):** a server started again waited out a
  fetch's `every` from when its `into` was last set, by anyone, so a cell just set by hand waited for its next fetch.
  When each source last set its cell is kept (`catboat_source_set`), forgotten as its entry changes or goes, and a
  fetch waits only where the cell still holds that set. A store that had fetches before this keeps no such time, so
  each fetches once, at once, as it starts again.
- **A wildcard reads each member's path as one member's is read (`src/compute.ts`, `docs/guide.md`, `src/door.md`,
  `tests/core/compute.test.ts`, `todo.jsonl` 373, fixed; review 083):** `{/*/cart}` gave nothing for a member
  who keeps their cart as cells below it, and `{/*/cart/eggs}` nothing for one who keeps it as one cell, where
  `{/2/cart}` and `{/2/cart/eggs}` read them. Both now read a member's cells near the path, the one there, those below
  and those above, the same way: one member's by their key, everyone's once a write, read again where the write puts
  one it reads.
- **A wildcard formula reads everyone's cells once a write (`src/compute.ts`, `src/compute.sql`, `docs/guide.md`,
  `tests/core/compute.test.ts`, `todo.jsonl` 375, fixed; review 083):** each `{/*/…}` read every cell in the
  store, by no index, and parsed each one's sharing, for every formula that read it. Now everyone's cells at a path are
  read once a write, their values and sharing parsed, and those shared with everyone given as they are to each reader,
  with what is shared with that reader alone added; one the write puts is read again. A cell's type, error or time
  changed alone marks nothing to work out again. Every member's headcount total over `{/*/guests}`, written once: 0.33
  ms at 8 members, 9 ms at 256, 25 ms at 512 and 82 ms at 1,024, from 0.35, 23, 84 and 319; what is left is each
  formula going through every member's value, as it asks.
- **A member's cells are undone and redone as they were (`src/undo.ts`, `src/compute.sql`, `src/assemblies.ts`,
  `docs/guide.md`, `src/door.md`, `tests/core/compute.test.ts`, `tests/core/compute-preview.test.ts`,
  `tests/core/undo.test.ts`, `todo.jsonl` 368, fixed; review 083, review 084 finding 6):** a remove spends only
  the steps whose row their member reads no more, so another member's cell of the same name keeps its undo. An edit's
  patches hold the fields the write named (a patch's paths and `from`s, or all for the whole), so a cell's `at`,
  stamped again on undo, no longer refuses the redo; a write whose named fields stay as they were, as a need set up,
  keeps no step. The `cells` doc says each cell's `name`, and an add with a `formula` lets its `json`, the result, be,
  so a removed cell, value or formula, is added again as it was. Preview's copy attaches compute before undo, as the
  app does, so a formula added there is undone.
- **The harbour and the headcount are set up from their needs files, and a changed need is offered again
  (`src/needs.sql`, `src/the-needs.ts`, `examples/assemblies/harbour/`, `examples/assemblies/headcount/`, `src/door.md`,
  `src/assemblies.md`, `docs/guide.md`, the `catboat` skill, `tests/core/the-needs.test.ts`,
  `tests/blank/harbour.test.ts`, `tests/blank/headcount.test.ts`, `todo.jsonl` 384, fixed):** their pages write
  none of their cells: `harbour.needs.json` and `headcount.needs.json` say them, each member sets them up in Needs, and
  each page says what isn't set up yet and opens Needs. A need says whether it `differs`: a formula, or a source's
  entry, the member has otherwise than the need now says it, as after a later assembly changes it; `{ "use": "mine" }`
  makes it what the need says, and changes nothing else, and Needs offers it as Take the app's. Set up the rest sets up,
  in order, each still to set up that isn't optional or a credential, and stops at a refusal. Cells come before
  sources, so a bag feeds a cell made with its way; a source is met by its own cell, not by the cell it feeds unless
  that reads another member's; and a cell the need shares with everyone, as each sailor's limit, offers no one else's.
- **Each member sets up what the app needs of their compute (`src/needs.sql`, `src/the-needs.ts`, `src/compute.ts`,
  `src/the-credentials.ts`, `src/members.ts`, `src/thing.ts`, `src/page.css`, `examples/blank/`, `src/door.md`,
  `src/assemblies.md`, `docs/guide.md`, the `catboat` skill, `tests/core/the-needs.test.ts`, `todo.jsonl`
  384):** each member's `needs` doc says what the live needs files ask, once each, whether it is met, and who shares
  the cell it is with them. Writing `{ "use": "mine" }` on one adds it as the file says it; `{ "use": 2 }` adds the
  cell reading member 2's, so one fetch feeds everyone who uses it. Each goes through `cells` and is held to its
  rules, and a credential is refused there, as it is the member's to give. Blank's avatar panel opens Needs beside
  Compute and Credentials: Set it up, Use Ben's, or Give it, which opens Credentials with all but the value filled
  in (`give()`), and focus goes on to the next need still to set up. The avatar panel's buttons are as wide as their
  words, so a third fits. Moving a later assembly's changed formulas to those who set them up, and the harbour onto
  its needs file, is todo 384.
- **An assembly says what it needs of each member's compute (`src/needs.ts`, `src/assemblies.ts`,
  `src/assemblies.tables.sql`, `src/an-assembly.ts`, `src/sources.ts`, `src/credentials.ts`,
  `examples/assemblies/carry.ts`, `tests/core/needs.test.ts`, `docs/spec.md`, `docs/guide.md`, `src/assemblies.md`,
  `todo.jsonl` 384):** a `*.needs.json` file names the cells, sources among them, and credentials it needs, any
  of them optional, and never a credential's value. Its trial holds each to what a member's own write of it is held
  to, by the same checks (a source's entry is `sourceOf`, a credential's place is `placed`), before anything runs, and
  fails on the first that can't be, by its name; a source that fetches with a credential the file doesn't name fails
  too. The row waiting for approval says them by name, beside what it adds; approved, the file is live as the rest
  is, and no page is given it. The code table's names let it in, and a store from before is brought forward by a step
  that makes the table again, its rows kept. The carrier takes it from a folder. Nothing sets the needs up for a
  member yet: todo 384, now of the phase that tells each member what is live.
- **The harbour, mended by review 085 (`examples/assemblies/harbour/`, `tests/blank/harbour.test.ts`,
  `feedback/085-e014d4a.md`):** its formulas say what they give before the first fetch, in whole knots, within the
  limit at it, from the hour after this one, and wait for the crew's limits rather than taking 99; the verdict's `go` is
  null while either isn't known. The sail furls on the boom to stay ashore; the boat leans a little about her bow, made
  fast to one mooring; waves and clouds go downwind; the wind is a card over the picture in the page's sizes; the crew
  are drawn and listed in their members' colours (`doc_crew` gives `colour`, and sorts by joining). The page says where
  the wind is heard from and when, groups the workings by kind with a way into Compute, stacks them on a phone, gives
  its numbers and the bag's cell their ways, and dims its controls while the socket is lost. A member is given the
  harbour's fifteen cells once, the server saying whether they have `harbour/max_wind`, and one they took away stays
  away. Findings 1–8 and 10–21 are mended, 6 in part; finding 9 is todo 384.
- **The harbour: an assembly that shows what compute is for (`examples/assemblies/harbour/`,
  `tests/blank/harbour.test.ts`, `examples/blank/server.ts`, the `catboat` skill's blank reference,
  `todo.jsonl` 384 open):** "Do we sail?" for a boat's crew. A fetch source brings the wind at Cowes from
  Open-Meteo every ten minutes, a bag keeps the last 48 heard, a doc source brings the new `crew` doc (who is aboard,
  each saying it for themself), and each member shares the most wind they will sail in; formulas work out the wind,
  the next 24 hours, who aboard is most cautious, whether to sail and why, and when it is fair again. The page works
  out nothing: it gives a member their fourteen cells the first time they open it, as headcount gives its two, and
  draws what they say: the harbour by day or night, its sea and clouds moving with the wind, the catboat heeling away
  from it, the crew aboard her or on the quay, and the quay's flag green or red; the wind heard and forecast against
  the crew's limit; and each cell's formula and value. `blank()` takes `compute` (its clock and net), so a test runs
  the harbour's sources on its own. An assembly says no cells, sources or credentials it needs, and a page that gives
  them can't mend a formula it gave before: todo 384.
- **Compute's open todos mended (`src/compute.ts`, `src/compute.sql`, `src/credentials.ts`, `src/sources.ts`, `src/the-cells.ts`, `docs/guide.md`, `docs/deferred.md`, `src/door.md`, the `catboat` skill's server and tests references, `todo.jsonl` 325, 340, 343, 344, 369–372, 382 and 383 fixed; 342 fixed as said; 368, 373–375 open):**
  a fetch looked its host up to find it public and then let fetch look it up again, so a name that answered a
  private address the second time was reached; now it reaches the address it checked, its name sent as the `Host`
  and checked against the certificate. What sources set in one turn of the clock was a commit each, an upload each
  on the snapshot store; now it is one, each set in a savepoint so one refused is refused alone. A bag read `from`
  only when commits were heard, together, so writes in a row left it the last; it now sees each commit as it is made,
  and started again as it was goes on from what it kept. A doc source read its doc at every commit; now again only
  when a commit writes a table its view reads, and a write of it that was refused is tried at the next. Which
  sources run is worked out afresh as they change, so the 20 that may are the 20 that do. A credential changed while
  its check was out was told the old one's answer; the answer is now kept only on the credential as it was asked. A
  cell changed by the app's own `store.mutate` is worked out once that commit is heard. The panel draws again only
  the cards whose cells changed. `cells` and `credentials` promise name order. A credential is kept as given when no
  `LINK_KEY` is said, as a link is, and the guide now says so.
- **Compute mended where reviews 083 and 084 found it wrong (`src/compute.ts`, `src/compute.sql`, `src/sources.ts`, `src/trail.ts`, `src/undo.ts`, `src/assemblies.ts`, `src/assembly-sql.ts`, `src/credentials.ts`, `src/the-cells.ts`, `src/the-credentials.ts`, `docs/guide.md`, `src/door.md`, `todo.jsonl` 361–367, 376–381; 332 and 338 mended again; 340 reopened; 368–375, 382 and 383 open):**
  a credential's value was said again: a patch passed every check a credential's write is held to, so an agent could
  point one at another host and have its check send the value there; `catboat/undo` kept the value given, in words,
  after Forget; `catboat/trail` kept it and told it to every auditor; and a copy of the store carried each one. Now a
  patch on `credentials` is refused, the doc's triggers hold an agent and a new host to the same rules, credentials
  are never undone, the trail keeps their writes without the value, and a copy keeps none. The formulas a write
  reaches were worked out until none changed, counted by visits, so a long chain stopped at the wrong answer, and a
  cycle changed values fifty times before it was caught; now they are put in the order they read each other and each
  worked out once, and a cycle keeps its values and says so. What reads a cell is found by the `ref_path` index, a
  path and those above it exactly and those below as a range, so a name outside ASCII is read below and into as it is
  written. A source's set is checked, in the transaction that keeps it, against its entry as it began, so an
  answer that comes after its source or its member is taken away sets nothing. A source fed by what it sets stops at
  the tenth set heard from the last, and says so; a doc source reads no `cells`, a bag not its own `into`, `into` is
  named as a cell is, and a cell holds at most 1 MiB (5 MiB since, above). A fenced store stops compute as it next writes or fetches, and
  a check the store can't keep is let go. An assembly's migrations have their cells worked out as they go live, and a
  cell moved is heard where it was. A formula with no value can be changed, and a change that says each field as it
  is writes nothing. Add with a name taken is refused in the panels, not a replacement. A source keeps the way its
  cell shows; `shared` holds member ids or `"*"`; `100::/64` isn't public; a trial leaves `doc_cells` and
  `doc_credentials` out of its report; a member's first source after a start fetches at once. A store that holds the
  first trial's cells is refused at start, in words that say what to do, instead of losing them.
- **Compute is rebuilt inside catboat: a member's cells are rows, read and written as docs, and worked out in the write (`src/compute.ts`, `src/compute.sql`, `src/sources.ts`, `src/credentials.ts`, `src/app.ts`, `src/assemblies.ts`, `src/members.ts`, `src/mcp.ts`, `src/the-cells.ts`, `src/the-credentials.ts`, `examples/assemblies/headcount/`, `docs/guide.md`, `src/door.md`, `src/assemblies.md`, `docs/spec.md`, the `catboat` skill, `todo.jsonl` 326, 330, 333–337, 339, 340, 348, 354, 356, 357):**
  compute ran beside the doc loop, as a copy of shinko with its own socket messages, watches, MCP tool and kept
  snapshots, so a page, an agent and a test each learned a second way to read and write. Now a cell is a row of
  `catboat_cell` (its member, its name, a value or a formula, its type, who it is shared with, when it was set), and a
  member's are the `cells` doc, another member's shared ones `cells/<id>`, and their credentials the `credentials`
  doc, each with INSTEAD OF triggers that refuse in compute's own words. A page opens them as any doc, and an agent
  reads and writes them with the door's own tools. Each cell a write changes is marked, and before the write is done every
  formula that reads it is worked out again (each formula's references kept as it is written,
  `catboat_cell_input`), so a cell and all that reads it, another member's included, change in one delta; formulas
  that read each other stop and say so, and a write that would work out more than 10,000 is refused. Preview's copy
  works its formulas out as the app does, and runs no source. A source is a cell under `sources/`, and says why it
  can't run in its own cell's `error`; an entry unchanged runs on when another changes, a fetch started again waits
  out `every` from when it last set its cell, and each source writes the type of what it holds. A credential is
  given, changed and forgotten through its doc; written with `check`, the server asks that address and says how it
  answered in `checked`, so an agent can check one too, by its name alone. A member taken away takes their cells
  and credentials, and their id from everyone's shared. Compute stops when a snapshot store's lease is held by another
  instance. A forward step drops the old `catboat_compute_snapshot` and `catboat_compute_change`. Of shinko, only
  `src/shinko/formula.ts` stays.
- **Compute mended where reviews 081 and 082 found it wrong (`src/members.sql`, `src/members.tables.sql`, `src/members.ts`, `src/compute.ts`, `src/credentials.ts`, `src/sources.ts`, `src/files.ts`, `src/mcp.ts`, `src/the-cells.ts`, `todo.jsonl` 323, 324, 327, 328, 329, 331, 332, 338, 341; 325 open):** a doc source read its doc as its member, so a cell held what only the member may see, and an agent at the door read every sign-in link through one; it now reads as `compute/<id>`, a row of `asks` that is an agent of the member, indexed so a doc read for one who is still a lookup. A fetch's address check took an IPv4 address written inside an IPv6 one (`::ffff:a9fe:a9fe`, as `new URL()` writes it, or NAT64's `64:ff9b::`) for a public one; the address is now read whole and the IPv4 one it carries judged as IPv4. A name of spaces saved `~/`, writing over all of a member's cells; the panel takes a name, and compute refuses `set`, `def` and `rm` of `~/`. On the snapshot store credentials kept the database the store started with, which a commit closes, and doc sources read before a commit was uploaded and so stayed a write behind; credentials read the store's database each time, and doc sources hear the store's own notice after a commit. Compute stops with the app. A schedule more than about 25 days off ran at once, as `setTimeout` takes no longer wait; it is waited in steps. A fetch answered after its source changed or went wrote over what replaced it; it sets nothing. A fetch's answer was read whole before it was measured, in characters; it is read as it comes, counted in bytes, and stopped past 1 MB (5 MiB since, above). What both reviews found is in `todo.jsonl`, with what was asked for compute and not yet built.
- **Compute is written down where each reader looks (`docs/guide.md`, `docs/spec.md`, `src/door.md`, `src/mcp.ts`, `README.md`, the `catboat` and `modelling-catboat` skills):** the guide says how compute works: cells, a cell's media type and its way, sources, credentials, the panels, the door and Preview. The spec's Words have a cell's type, its way and its card. The door teaches `set` and `def` with a type, as `application/json; shows=money; currency=EUR`, so an agent says how a cell shows rather than leaving it to be guessed, and its tool says so. The `catboat` skill's references say how the server serves compute, that a page reads cells as `src/assemblies.md` shows, what an agent may do with credentials, that blank serves it, and how a test drives it; modelling asks of each value whether it is a doc or a cell. The README says compute exists.
- **A held-back Approve says what it needs, and opens Preview (`src/an-assembly.ts`, `docs/guide.md`, `tests/core/assemblies-page.test.ts`):** an assembly approved only once it is previewed on the app as it is (the app moved on since it was written, or it was edited) had its Approve in the row disabled, faded, with its reason in the words below it, and a tap on it did nothing. It now reads "Preview to approve", in place of the Preview button beside it, and a tap opens Preview, where it is approved; it is disabled only while its trial on a copy runs or after it failed, as the row says.
- **Compute, as it was first (`src/sources.ts`, `src/credentials.ts`, `src/cron.ts`, `src/shows.ts`, `src/the-cells.ts`,
  `src/the-credentials.ts`, `src/panel.ts`, `src/public-modules.ts`, `examples/assemblies/headcount/`, deferred J, 131):**
  formulas in shinko's language, sources (a clock, a schedule, a bag, a fetch, a doc), credentials sent to their own host
  alone, and the Compute and Credentials panels, where each cell is a card with a type and a way of showing. Its messages
  on the page's socket were of its own, and were replaced before any version by the rows and docs above.
  - The `catboat/*` modules a page may import are one list (`src/public-modules.ts`), which Preview's frame and Blank's page
    build their import maps from, and a test holds them to it.
- **Mend what review 092 found in `catboat/postgres` (`src/postgres*.ts`, `src/assemblies.pg.rules.sql`,
  `src/undo.pg.rules.sql`, `src/seal.ts`, `src/members.ts`, `tests/core/postgres-mended.test.ts`):**
  - A draft given SQL just as its trial or Preview began could run it on the app's own connection where there was no
    `POSTGRES_TRIAL_URL`. Whether it holds SQL is now asked of the copy, which is what is run (finding 1). `ownPg()`
    refuses the ten ways past it the review reproduced (finding 2).
  - A draft edited while it was tried stayed untried. An edit frees it, and one left by a server that stopped is tried
    once its time is up (finding 17).
  - A doc that reads through a function wasn't told of changes. It is asked again after any write, unless the function
    says it is `immutable`; a clock read in a function or a filter counts too, and what was read of a view as it changed
    isn't kept (findings 5, 14).
  - Table names of 46 letters and more stopped the start, capitals and quotes stopped a trial, and a write to so many
    tables that their names pass 8,000 bytes failed (findings 8, 16).
  - `blank:to-postgres` could give an agent a removed one's `who`, stopped on capitals and on ids of 0 and less, made
    integer columns too narrow for a time in ms, dropped how long sessions last, and copied files before it looked
    whether the schema was empty. It says what it leaves behind. A start with a first `LINK_KEY` seals the links it
    finds, and one with a missing or another `LINK_KEY` stops, as on SQLite (findings 9, 10, 20).
  - Two servers could sweep a file at once, or lose one kept again as it was swept: one sweeps at a time, and an upload
    looks again once it is said (finding 6). An undo that doesn't say its step does nothing (finding 7).
  - Made todos: 435–446. Todo 323 is 434 now.

- **PostgreSQL store adapter, Blank on PostgreSQL, S3/R2 file wiring, and SQLite-to-PostgreSQL migrator (`src/postgres*.ts`, `src/*.pg*.sql`, `examples/blank/`, `examples/assemblies/write.ts`, `.claude/skills/`, `.github/workflows/verify.yml`, `docs/{spec,store-contract,create}.md`, todos 304, 434):**
  Added `catboat/postgres` on Bun's built-in `Bun.SQL` with zero runtime dependencies, lifting `catboat()`, `sign-in()`,
  and `mcp()` onto the async `DocStore` seam while keeping SQLite rungs 1 and 2 unchanged. Writes and DDL serialize per
  schema under a bounded advisory lock (`lock_timeout`), authorize on the active transaction without nested pool
  checkouts, guard views without `INSTEAD OF` triggers, seal and unseal `LINK_KEY` tokens strictly in-process, and fan
  changes across Bun replicas over session-mode `LISTEN`/`NOTIFY` with multi-replica `catboat_pass` tickets and
  database-clock presence heartbeats. Blank on PostgreSQL runs background trials and Preview in isolated `trial_*`
  schemas (requiring a separate non-superuser `POSTGRES_TRIAL_URL` role with no live-schema privileges for draft SQL,
  alongside static `ownPg()` checks, per-trial advisory-lock cleanup, and orphan sweeping), transactional DDL approval
  with unique version numbers, versioned `/code/*` modules, files (with `Bun.s3` / R2 via `S3_BUCKET`), `AUTH`,
  `TRAIL=1`, and undo/redo — alongside `bun run blank:to-postgres` for migrating an existing SQLite Blank store,
  PostgreSQL builder/MCP reference guidance, and a Postgres 17 CI gate.

- **Remove `docs/Cafe-release-check.md` and inline the preset check (`CLAUDE.md`, `.claude/skills/{releasing,reviewing}-catboat/SKILL.md`):**
  Removed the standalone `docs/Cafe-release-check.md` doc, kept the short `catboat-cafe` preset check inline in
  `releasing-catboat` step 4, and removed dangling links from `CLAUDE.md` and `reviewing-catboat`.

- **Document `catboat-cafe` as a public Nibrun preset (`CLAUDE.md`, `README.md`, `.claude/skills/{releasing,reviewing}-catboat/SKILL.md`, `docs/Cafe-release-check.md`):**
  Updated the repo rules, release checklist (adding step 4 for checking the Nibrun `catboat-cafe` preset when `src/` or
  `examples/cafe/` changes), review guide (restart/SQLite upgrade compatibility for `examples/cafe/`), and README
  Examples table to link to the published preset and `docs/Cafe-release-check.md`.

- **Close `todo 322` (`todo.jsonl`, `docs/archive/todo-closed.jsonl`, `docs/spec.svg`):**
  Verified the live Nibrun and Railway deploy forms in Chromium (`v0.4.5` archive and path pre-filled, `ROOT_TOKEN` empty
  on Nibrun, 6 pre-configured vars and `/data` volume on Railway), confirmed `npx --yes bun@1.5.0 run start` succeeds
  without global `bun` on `PATH` (`/_ready` 200), confirmed wildcard bind on macOS (`*:3495`), and swept `todo 322`.
