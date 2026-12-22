# Changelog

What each version of catboat changes, newest first; how a line is written is [CLAUDE.md](CLAUDE.md)'s. Versions `0.1.0`–`0.3.16`
are in [docs/archive/changelog-0.1-0.3.md](docs/archive/changelog-0.1-0.3.md); before 0.1.0, each change was kept day by
day in [docs/history.md](docs/history.md).

## [Unreleased]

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
  `examples/blank/`, docs, tests)**: each was made apart from the other, and compute runs on SQLite alone.
  - **Blank on PostgreSQL has nothing of compute at its page.** Compute, Credentials and Needs would have opened there on
    docs that aren't. `s.page` takes `without`, a selector for what the app hasn't, and leaves it out as it serves. A
    `.needs.json` is refused in words that say why, an agent is told before it writes one, and a move from SQLite says
    which cells, credentials and needs files it leaves behind, and exports none. What compute there would take is
    `docs/deferred.md`, V.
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
  named as a cell is, and a cell holds at most 1 MiB. A fenced store stops compute as it next writes or fetches, and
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
  reads and writes them with the door's own tools, so the `compute` tool, `catboat/the-compute` and the
  `{ compute }` socket message are gone. Each cell a write changes is marked, and before the write is done every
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
- **Compute mended where reviews 081 and 082 found it wrong (`src/members.sql`, `src/members.tables.sql`, `src/members.ts`, `src/compute.ts`, `src/credentials.ts`, `src/sources.ts`, `src/files.ts`, `src/mcp.ts`, `src/the-cells.ts`, `todo.jsonl` 323, 324, 327, 328, 329, 331, 332, 338, 341; 325 open):** a doc source read its doc as its member, so a cell held what only the member may see, and an agent at the door read every sign-in link through one; it now reads as `compute/<id>`, a row of `asks` that is an agent of the member, indexed so a doc read for one who is still a lookup. A fetch's address check took an IPv4 address written inside an IPv6 one (`::ffff:a9fe:a9fe`, as `new URL()` writes it, or NAT64's `64:ff9b::`) for a public one; the address is now read whole and the IPv4 one it carries judged as IPv4. A name of spaces saved `~/`, writing over all of a member's cells; the panel takes a name, and compute refuses `set`, `def` and `rm` of `~/`. On the snapshot store credentials kept the database the store started with, which a commit closes, and doc sources read before a commit was uploaded and so stayed a write behind; credentials read the store's database each time, and doc sources hear the store's own notice after a commit. Compute stops with the app. A schedule more than about 25 days off ran at once, as `setTimeout` takes no longer wait; it is waited in steps. A fetch answered after its source changed or went wrote over what replaced it; it sets nothing. A fetch's answer was read whole before it was measured, in characters; it is read as it comes, counted in bytes, and stopped past 1 MB. What both reviews found is in `todo.jsonl`, with what was asked for compute and not yet built.
- **Compute is written down where each reader looks (`docs/guide.md`, `docs/spec.md`, `src/door.md`, `src/mcp.ts`, `README.md`, the `catboat` and `modelling-catboat` skills):** the guide says how compute works: cells, a cell's media type and its way, sources, credentials, the socket, `catboat/the-compute`, the panels, the door and Preview. The spec's Words have a cell's type, its way and its card. The door teaches `set` and `def` with a type, as `application/json; shows=money; currency=EUR`, so an agent says how a cell shows rather than leaving it to be guessed, and its tool says so. The `catboat` skill's references say how the server serves compute, that a page reads cells as `src/assemblies.md` shows, what an agent may do with credentials, that blank serves it, and how a test drives it; modelling asks of each value whether it is a doc or a cell. The README says compute exists.
- **A held-back Approve says what it needs, and opens Preview (`src/an-assembly.ts`, `docs/guide.md`, `tests/core/assemblies-page.test.ts`):** an assembly approved only once it is previewed on the app as it is (the app moved on since it was written, or it was edited) had its Approve in the row disabled, faded, with its reason in the words below it, and a tap on it did nothing. It now reads "Preview to approve", and a tap opens Preview, where it is approved; it is disabled only while its trial on a copy runs or after it failed, as the row says.
- **Compute's sources, credentials, and compute at the door (`src/sources.ts`, `src/cron.ts`, `src/credentials.ts`, `src/compute.ts`, `src/the-compute.ts`, `src/mcp.ts`, `src/app.ts`, `src/members.ts`, `src/shows.ts`, `src/browser-modules.ts`, `tests/core/shows.test.ts`, `src/door.md`, `docs/spec.md`, `docs/deferred.md`, `src/the-credentials.ts`, `src/the-cells.ts`, `src/panel.ts`, `src/thing.ts`, `src/public-modules.ts`, `src/browser-modules.ts`, `src/page.css`, `examples/blank/`, `tests/core/sources.test.ts`, `tests/core/cron.test.ts`, `tests/core/credentials.test.ts`, `tests/core/compute.test.ts`, `tests/core/the-compute.test.ts`, `tests/core/the-credentials.test.ts`, `tests/core/the-cells.test.ts`, `tests/blank/credentials.test.ts`, todo 322):**
  one place in a member's compute is a cell: a value, or a formula over other cells. A formula reaches no clock,
  network or host, so what it can't reach comes in by a source, an entry under the member's `~/sources` that the
  server runs as them, into a cell of their own. `{ kind: "cron", every, into }` sets the time every so many
  milliseconds (1000 to a day), not kept; `{ kind: "cron", at, into }` at each minute a five-field cron schedule
  says, in UTC, kept; `{ kind: "bag", from, into, keep }` keeps a cell's last values (1 to 500), not kept;
  `{ kind: "fetch", url, every or at, into, credential? }` sets what an address answers (JSON, or its text), every so
  often or at a schedule, and keeps it, saying when it fetched beside it (`~/sources/<id>/fetched`): a server started
  again reads what it kept and fetches once `every` has passed since, not at once, and an entry changed (not another
  beside it) fetches at once; one that fails keeps what it had and says why until it works again; `{ kind: "doc", doc, into }`
  sets a doc's things as the member reads them through its view, again after each write that changes how it reads,
  not kept. `into` is one's own and not under `~/sources`, one source feeds a cell, a member has at most 20, and each
  that can't run says why at its `error`. Every member with compute kept is opened when the server starts, so their
  sources run with no page open; a change to `~/sources` runs them all again. A credential (an API key, a token) is
  given at the member's own page (`credential`, `credentials`, `forget`, from `catboat/the-compute`), kept encrypted in
  `catboat_compute_credential` as sign-in tokens are, and told only by its name, host and where it goes (a header or
  a query parameter): never in a cell, to a page or through the door. A fetch that names one sends it to that host
  alone, over https. A fetch reaches only a public address, follows no redirect, waits 10 s, takes at most 1 MB, and
  says what went wrong by its host alone; a name looked up again by the fetch itself is todo 325.
  `catboat/the-credentials` is one element for them that a page places and opens (`show()`), a panel over the page
  giving and forgetting in dialogs of its own; blank opens it from the avatar's panel, a button among the page's own
  links (`slot="mine"`, drawn as they are). Beside it, `catboat/the-cells` composes the member's compute, each cell a card kept up
  as it changes: its front shows its name, its type and way, its formula, and what it is now, drawn the way it shows, or
  why it is nothing; Edit, or Add a cell, turns the card to its back, where it is changed. There its type is chosen
  before it is written (text, number, markdown, JSON, or a formula over other cells) and what is written is read as that
  type alone, never guessed at: a postcode kept as text stays text, a number is refused unless it is written as one, and
  markdown is kept with its media type, so no value changes kind as it is saved. The way it shows is chosen from those
  its type offers and kept with it, in its media type (`application/json; shows=money; currency=EUR`), so the door and
  every page show it alike; a way no reader is defined for shows as a tree. The readers are elements of their own
  (`src/shows.ts`, served as `/shows.ts`): text, a number, money in a currency, markdown (escaped, links to https alone),
  a tree of a value, and a line of a list of numbers. A card turned over keeps what is written on it as the cards
  around it change, and turns back if its cell is removed elsewhere; the list is asked for again once the changes told
  within a moment are in, so a page keeps within the hundred requests a second compute takes. On its back a cell is
  shared with everyone or not, and removed once a dialog asks; blank opens it as Compute. The panel's own links stand side by side at its head, sharing its width, one more
  beside them as it comes (`the-members::part(mine)`, `src/the-members.ts`, `src/page.css`). Each
  opens by an icon of its own (`CREDENTIAL`, `FORMULA` in `catboat/thing`), and the panels share one look
  (`src/panel.ts`): no taller than the window, their heading at the top and Add and Close in one row at the foot, the list
  alone scrolling between, however long it grows. A kept credential is changed in its dialog, filled in with its name,
  host and where it goes, its value left empty to keep the one given; changed to another host, its value is asked for
  again, so it goes only where it was given for (`keep` and `check` take it so, `src/credentials.ts`).
  At the door, an app that serves compute lists a `compute` tool: a verb (`get set def rm ls share unshare
credentials`; watch goes on telling, and the door answers once) and its args, asked as the member the agent's link
  works for, and taken by no Preview trial; `read_instructions` says how. The spec's Words gain compute, cell, formula,
  source and credential, and deferred's addendum on side effects says what now comes in by fetch, and that what goes
  out still goes by the outbox.
  A credential is tried before a source runs on it: `check [credential, url]` fetches an address on its host with it,
  through the same fences as a fetch, and says the status alone ("finnhub.io answered 401 Unauthorized"), never what
  came back; answered otherwise than 2xx, it is said as a refusal is. A page tries one kept, by its name, or one only given, which is kept nowhere; the door tries one by its
  name alone. The credentials panel has Try it in its dialog before Save, which asks for an empty field as Save
  does, and beside each one kept.

- **Compute from a page (`src/the-compute.ts`, `src/catboat-doc.ts`, `src/compute.ts`, `src/browser-modules.ts`, `src/shinko/`, `examples/blank/server.ts`, `examples/assemblies/headcount/`, `tests/core/the-compute*.test.ts`, `tests/blank/headcount.test.ts`):**
  `catboat/the-compute`'s `await compute()` gives a web component the member as a shinko person, over the page's own
  socket: it says `{ compute: "hello" }`, and the server answers who the page is (`{ compute: { hello } }`). One
  person for the page, whichever socket it has: the socket lost fails what waits and each ask until it is back, and
  tells each watch why; `compute()` asked meanwhile gives the same member once it is. Then it says hello on the new
  socket, and each watch is set up again and told what it is now, so what showed it shows it again; one refused as it
  is (more than compute takes in a second) is let go of, and says why. Shut out, `compute()` says so. The member is the window's, however many copies of `catboat/the-compute` it loads (a page bundled with its own, and `/_catboat/the-compute.js` an app's code imports), as `catboat/thing` shares its state, and a hello heard while it speaks is another's and changes nothing: before, a panel's copy saying hello made the other set its watches up again on the same socket, where their numbers were taken ("watch 2 is already in use"). `<catboat-doc>` hands `{ compute }` to the page as a `compute` event, and says each
  change of how it stands (in, lost, out) as a `stands` event. Assemblies may import it; its shinko files are in
  the browser bundle, the copy's imports given `.ts` so it bundles. A draft tried in Preview has a compute of its own,
  on its trial's copy of the store (`computeIn`, made from the same state as the live app's, which opens each member
  kept as it starts where the copy opens only who is asked for): the member's cells as they were, their sources
  running there, a watch told as the copy changes, and what the page sets there gone with the copy, which ends its
  sources; it never reaches the live member's (`src/assemblies.ts`, `tests/core/compute-preview.test.ts`). An agent
  growing an app from blank is told how a page uses it (`src/assemblies.md`): `catboat/the-compute` in a web
  component, what goes in a doc and what in a cell, and that Preview tries it on the copy. Blank serves compute, and `examples/assemblies/headcount` is a
  page of it: what each member brings, shared with everyone, and a total each member writes as a formula; it
  starts again once its socket is back, however many tries that found no server came first. The `catboat/*`
  modules a page may import are one list (`src/public-modules.ts`): Preview's frame builds its import map from
  it, where it was a copy that would have left a draft importing a new module unable to start, and a test holds
  blank's `index.html` map, a static copy, to it.

- **Compute: members' shared values and formulas on the page's socket (`src/compute.ts`, `src/shinko/`, `src/app.ts`, `src/members.ts`, `bunfig.toml`, `tests/core/compute.test.ts`, deferred J, 131):**
  `app(db, sql, { compute: true })`, or `compute(s)`, hears `{ compute: { id, verb, args } }` on `/live` and answers
  `{ compute: { id, ok | error } }`, a watch `{ compute: { watch, value } }`. The verbs are shinko's
  (`get set def rm ls watch share unshare`), each member a shinko person named by their member id (`/2/headcount`), and a formula
  shinko's language, which reads only the values it names. `src/shinko/` is a copy of blueshed/shinko's engine at
  915f4fd, kept as shinko wrote it (its lint and coverage are shinko's). A member's peer is opened from the store
  when their page or a message asks for it, so a member with no page open is shared with; each is kept in
  `catboat_compute_snapshot` and `catboat_compute_change`, a change refused unless it follows the last saved. A
  guest, an agent or a visitor who isn't a member is answered that compute is a member's. A message to a member
  waits only for them to be opened from the store, not resumed, and starts their resume: resuming sends to those
  they share with, so two members who share with each other, opened again after a restart, each waited on the
  other, and neither answered.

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
  - Still open: todos 435–446. Todo 323 is 434 now.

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
  PostgreSQL builder/MCP reference guidance, and a Postgres 17 CI gate. Interactive Preview remains process-local and
  requires sticky routing across replicas (todo 434).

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

## [0.4.5] - 2026-12-21

- **Review 081 mends and todo sweep (`feedback/081-3b4c65a.md`, `docs/create.md`, `README.md`, `.claude/skills/releasing-catboat/SKILL.md`, `blueshed/blank` `README.md`/`railway.md`, todos 247 and 322):**
  Aligned `docs/create.md`'s Railway URL with `blueshed/blank`'s preconfigured form link, updated `README.md` to name
  Google Cloud and Nibrun alongside Railway, corrected `releasing-catboat`'s _"three files"_ to _"four files"_,
  clarified `TRAIL` as optional / outside the Railway template form (and dropped _"all six"_), swept `todo 247`
  (`packageManager` and `engines.bun` already present in `blueshed/blank`), and opened `todo 322` for live verification
  of the Nibrun/Railway forms, `npx` startup without global `bun`, and Nibrun bind host.

- **Exclude rendered MP4 movies and keep `docs/movie/` assets (`.gitignore`, `docs/movie/`):**
  Widened `docs/movie/*.mp4` to `docs/movie/**/*.mp4` so `docs/movie/short/catboat-short.mp4` is ignored alongside
  top-level renders, formatted `docs/movie/index.html`, and kept subtitles, captions, posters, index page, and `short/`
  source assets in git.

- **Blank deployment guides and release checklist (`README.md`, `docs/create.md`, `.claude/skills/catboat/SKILL.md`, `.claude/skills/releasing-catboat/SKILL.md`, `CHANGELOG.md`):**
  Linked Quick Start to blank's Nibrun button, linked the catboat skill to blank's Sunday supper walkthrough, documented
  the temporary Railway VM alongside the account-based template, and extended the template release checklist to update
  the Nibrun archive tag/path and the VM's Bun version in lockstep.

- **JavaScript called from SQL is deferred (`feedback/080-cf4c260.md`, `docs/deferred.md` S):**
  Review 080 read a proposed `js(source,input)` SQLite function against `cf4c260`. On snapshot Blank, a write through
  it can't find the function, its time limit makes its answer depend on load, and a store that calls it fails on a host
  without it. It also adds a runtime dependency. The proposal isn't built, so its findings stay with deferred S, and
  the review's proposed todos 371–379 apply only if it is taken up.

## [0.4.4] - 2026-12-19

- **Google Cloud Run + GCS Blank support and cooperative lease handoff (`src/{snapshot,app}.ts`, `examples/blank/{server,main}.ts`, `.env.example`, `docs/{create,store-contract}.md`, `tests/{core,blank}/snapshot.test.ts`, todo 321):**
  Added revision-aware cooperative lease handoff (`revision` / Cloud Run `K_REVISION`, `handoffTimeoutMs`, `handoffPollMs`) to `openSnapshotStore()` so rolling Cloud Run deploys drain the warm predecessor and hand over `store.lease` without deadlocking while same-revision instances stay fenced. Added keyless GCS credential discovery (`STORAGE_EMULATOR_HOST`, `GOOGLE_APPLICATION_CREDENTIALS` / gcloud ADC `authorized_user` and `service_account` JWT, and Cloud Run metadata server) and `gcsFileStore()` for `catboat/files` over the same GCS JSON API and IAM role. Exported `blankSnapshot()` from `catboat/blank` (keeping local/Railway `blank()` synchronous and untouched) and wired `GCS_BUCKET` / `GCS_PREFIX` into `examples/blank/main.ts`.

- **Deterministic test gate and async test waits (`package.json`, `tests/dom.ts`, `tests/core/{undo,assemblies-order,snapshot-wired,snapshot,sign-in,files,nested}.test.ts`):**
  Switched `test` and `verify` from `--parallel` to `--isolate` to eliminate multi-worker CPU contention on constrained
  CI runners while keeping per-file global isolation. Added missing `!undoBtn.disabled`/`!redoBtn.disabled` waits in
  `undo.test.ts`, raised the child-process trial timeout in `assemblies-order.test.ts` from 120 ms to 600 ms (and its
  non-blocking startup bound from 80 ms to 300 ms), replaced bare `Bun.sleep(...)` guesses in `snapshot-wired.test.ts`,
  `snapshot.test.ts`, `sign-in.test.ts`, and `files.test.ts` with condition/handler waits, and raised short poll caps
  (`until()` to 5 s, helper poll loops to 2 s).

## [0.4.3] - 2026-12-19

- **Door-instruction audit fixes and closed-todo sweep (`.claude/skills/catboat/reference/{query,elements,page-and-routes}.md`, `src/assemblies.md`, `todo.jsonl`, `docs/archive/todo-closed.jsonl`):**
  Synced `query.md` (`catboat_auth`, `catboat_undo`, `doc_undo`, and `data-<field>` attribute mapping), replaced repo
  filenames in `elements.md` with served reference names (`patterns`, `page`), noted `<the-undo>` (`#undo`) in
  `page-and-routes.md`, listed `catboat/patch` in `src/assemblies.md`, and swept the 27 fixed todos (`208`–`210`,
  `212`–`213`, `250`, `257`, `271`, `280`, `282`–`285`, `293`–`294`, `297`–`300`, `303`, `306`–`307`, `312`, `315`,
  `317`, `319`–`320`) into `docs/archive/todo-closed.jsonl`.

- **The gate on Linux before a push (`CLAUDE.md`, the releasing skill):** how to run `bun run verify` in Bun's Docker
  image on a copy of what a push carries, on the machine's own chip, so Linux's SQLite is checked before CI is.

- **Review 079 mends (`feedback/079-c53163b.md`) & CI calendar fix:**
  Raised `tops()` node budget to `max(rows * 32, 32_768)`, tracked subtree `heights` so `MAX_DEPTH = 32` holds
  regardless of row order, logged warnings when either limit cuts expansion, and added `hasRef()` so docs with a plain
  `"kind"` field or trail strings stay off the nested path (`src/{delta,catboat,store}.ts`, findings 1, 6, and 16).
  Made `move` zero-clone with running `rootBytes` copy tracking, unified `MAX_VALUE_DEPTH = 32` across `fields` writes
  and `add`/`replace`/deepening `move`/`copy` (leaving `test` uncapped), clarified patch refusal messages and schema,
  moved `edit_thing` shape checks before `s.open()`, and split `Thing.patch()` onto a dedicated `patch` event
  (`src/{patch,store,mcp,thing,catboat-doc}.ts`, findings 4, 5, 12, 13, and 14). Replaced regex `canReverse()` with
  SQLite savepoint probes, added `spendRemoved()` for replayed removes and cascades, swept gone steps in one press,
  distinguished `SpentError` from transient app refusals, refused zero-row reverse inserts, and spent store errors
  (`src/undo.ts`, findings 2, 3, 7, 8, 9, and 10). Updated `findTwice()` to confirm differing rows by parsed value and
  match `"fields":{` / `"fields":null` only (`src/assembly-sql.ts`, finding 15). Reserved top padding for `#undo` and
  shifted `#no` below it on narrow screens (`examples/lists/lists.css`, finding 11), fixed the six doc lines
  (`docs/{spec,guide}.md`, `src/assemblies.md`, `.claude/skills/catboat/reference/`, finding 17), and expanded
  `nested.test.ts` and `tests/browser/smoke.ts` (finding 18). Coalesced `CalendarGrid` observer to `{ attributes: true }`
  on `<catboat-doc>` so `tests/calendar/page.test.ts` runs ~10× faster and stops timing out on Linux CI.

- **Review 078 mends (`feedback/078-7100802.md`):**
  Hardened `edit_thing` to reject non-object `fields` and non-array `patch` (`src/mcp.ts`, finding 1) and added
  `patch.items` schema (finding 12). Bounded `tops()` expansion with `MAX_DEPTH = 32`, a per-call node budget charged
  on cache hits, and uniform dropping of unmatched/cyclic refs across single and array fields (`src/delta.ts`, findings
  2 and 10); kept docs with potential refs in nested tracking from opening (`src/catboat.ts`, finding 7); collapsed
  `findTwice()` into one grouped scan (`src/assembly-sql.ts`, finding 8). Capped patch ops (256), value depth (32), and
  cumulative `copy` size (`src/patch.ts`, findings 3 and 13b). Updated `catboat/undo` to skip un-reversible writes via
  `canReverse()`, spend refused steps (`"that can't be undone any more"` / `"that can't be redone any more"`), replay
  through `applyWithHooks()` while skipping wrapper `undo` rows in `trail`, spend other members' entries on `remove`,
  clear removed member/agent-link ledgers, deduplicate `checkMax()`, narrow `isEditable`, drop dead `hidden` /
  `the-undo[hidden]`, and mount `<the-undo>` in `examples/lists` (`src/{store,trail,undo,the-undo}.ts`, `src/page.css`,
  `examples/lists/`, findings 5, 6, 9, and 11). Updated `docs/spec.md`, `docs/guide.md`, `src/door.md`, and skill
  references (findings 4, 10, and 12), expanded the `::part()` structural pseudo-class check in
  `tests/core/quality.test.ts` (finding 14), and added an addendum explaining deliberate pushbacks (findings 2, 13a,
  14, and 11's `at`).

- **Review 077 mends (`feedback/077-7100802.md`):**
  Hid empty `whose` via `hidden` in `<a-step>` (`examples/assemblies/tasks/a-step.js`) and removed the invalid
  `a-step::part(whose):empty` rule from `tasks.css` (proposed todo 337); added `-webkit-user-select` before
  `user-select` in `examples/blank/blank.css` (`#start-add`) and `examples/japan/japan.css` (`japan-map::part(tile)`)
  for Safari/WebKit (proposed todo 338); added a static CSS regression check in `tests/core/quality.test.ts`.

- **Three ideas from outside catboat deferred (`docs/deferred.md`, R):**
  Recorded, unbuilt, with when to revisit each: a doc drawn in an agent's chat by MCP's Apps extension (the MCP
  endpoint declares tools alone, so it serves no resource), a passkey as an identity provider the library gives, and a
  page installed on a phone and sent Web Push through the outbox (todo 25).

- **Per-member undo/redo ledger (`docs/spec.md`, `src/{undo,the-undo,app,assemblies,an-assembly,frame,catboat-doc,browser-modules,assembly-sql,members}.ts`, `src/undo.{sql,rules.sql}`, `src/page.css`, `examples/{blank,lists}/`, `package.json`, `tests/core/undo.test.ts` — todo 300):**
  Added `catboat/undo` (`undo()`, `attachUndo()`) recording reversible `add`/`edit`/`remove` writes in `catboat_undo`
  (edits stored as precondition-guarded RFC 6902 patches via `guardedPatch()`), replaying them through the app's own
  doc triggers in the same transaction on `doc: "undo"` writes (`{"step": "undo" | "redo"}`), and omitting `undo` from
  `list_docs` while empty. Added `<the-undo>` (`catboat/the-undo`) and `<catboat-doc>.undo()` / `.redo()` with
  Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z / Ctrl+Y shortcuts outside editable inputs. Wired `undo?: boolean | UndoOptions` on
  `app()` / `snapshotApp()`, cleared `catboat_undo` on Preview copies while attaching independent undo inside them,
  and enabled undo in `examples/lists` and `examples/blank`.

- **RFC 6902 JSON Patch writes (`docs/spec.md`, `src/{patch,store,catboat,catboat-doc,thing,mcp,trail,assemblies,browser-modules}.ts`, `src/door.md`, `package.json`, `tests/core/patch.test.ts` — todo 294):**
  Added zero-dependency `catboat/patch` (`validatePatch`, `applyPatch`, `diffPatch`, `guardedPatch`, `PatchError`,
  `parsePointer`, `escapePointer`, `deepEqual`) and wired `patch: PatchOp[]` alongside backwards-compatible `fields`
  merge-patch writes across `DocStore`, `catboat`, WebSocket `/live`, `<catboat-doc>.patch()`, `Thing.patch()`, MCP
  `edit_thing`, `trail` (recording `op = "edit"`, redacting `/code`, and truncating oversized patch arrays), and
  `assemblies` (refusing `/approve` and root replacements via `patch`).

- **Holder `{ kind, key }` references (`docs/spec.md`, `src/{attrs,delta,assembly-sql}.ts`, `examples/`, `src/assemblies.md`, `.claude/skills/catboat/reference/`, `tests/core/nested.test.ts` — todo 250):**
  Allowed parent things to nest children by `{ kind, key }` reference only, resolved in runtime phase 3 (`tops()`) from
  the doc's own rows (with cycle protection and full backwards compatibility for legacy inline `{ kind, key, fields }`
  holders). Updated `findTwice()` to detect duplicate differing rows in SQL and run JS `twice()` only on `(who, doc)`
  pairs carrying inline `"fields":` objects. Updated `northwind`, `dungeon`, `aisles`, `assemblies.md`, and skill
  references so each child thing is declared once.

- **Review 076 mends (`feedback/076-0d5f215.md`):**
  Checked queued snapshot WS writes by credential (`current(by) === me`) rather than socket membership so closing a
  socket or shutting down (`stop()`) keeps queued writes; skipped post-commit `provider.touch` while draining. Added a
  1-minute touch grain (capped at half the idle window) in `touchSession()` so page loads and writes rarely upload the
  whole snapshot. Stored `max_age` and `idle` on `catboat_auth`, backfilled 7-day `until` expiry on pre-existing
  unbound non-Root person links when moving to accounts and on startup links, cleared member 1's `catboat_account` on
  `ROOT_TOKEN` rotation, filtered expired rows out of `a-session` in `members`, and replaced a browser's earlier
  session atomically on sign-in. Validated `GOOGLE_REDIRECT_URI` path `/auth/google/callback` at startup, forwarded
  `session` options through `app()` and `snapshotApp()` (defaulting `{ days }` without a 30-minute idle cap), kept
  `GUEST_LINKS=0` reading through the app's `link` view, and checked `here()` on dev `POST /sign-in`. Added
  `s.onStop()` / `s.drain()` awaited by `snapshotApp().stop()`, made file sweeps transactional locally with in-commit
  `neededIn()` checks (eliminating closed-DB stderr on shutdown), logged presence/trail-sweep/`recordSeen` failures,
  offered Preview `again` after `"Preview is taking a while…"`, preserved `~~~` fences and stripped `![alt](url)`
  in `served()`, deduplicated café's `brochure` table while letting staff read `doc_brochure`, removed redundant
  `catboat_heard` in favor of `s.heard()`, unified `sqliteAuth()` onto `run()`, and synced `docs/sign-in.md`,
  `docs/plan-1.5.md`, `README.md`, and `patterns.md`.

- **Review 075 mends (`feedback/075-0d5f215.md`):**
  Hardened `guestWhose()` against non-canonical numeric strings (`"01"`, `"+1"`, `" 1 "`, `"1.0"`) and restricted
  link-mode lookups to `member_links` when `GUEST_LINKS=0`. Removed the outer `staging.transaction()` wrapper in
  `src/snapshot.ts` so `PRAGMA foreign_keys = OFF` works in table-rebuild migrations and `forward()` steps (rejecting
  dangling open transactions before `serialize()`). Re-verified WS/MCP authorization inside snapshot staging commits
  via `RevokedError` so writes revoked mid-queue never commit. Returned `503` (`unavailableResponse()` shared across
  `catboat`, `files`, `mcp`, and `assemblies`) and closed sockets with `1001` on mid-flight `FencedError` across
  `whose()`, `lapsed()`, `tell()`, `providerRoutes`, `/out` (without clearing cookies on fence), `page()`, `/file/:name`,
  and `/mcp/:token`; handled `Provider.touch` errors after committed writes without aborting publish or faking refusals.
  Checked `catboat_auth` lock-in before `members()` mutates links/sessions, extended `snapshotApp()`'s lease-release
  `try/catch` over `catboat()` and `wire()`, flipped `ready = true` before `wire()` so startup sweeps run, guarded
  `trail.sweep()` on async stores, exported `sqliteAuth()` so `sessions(db, ...)` never attaches a second `touched(db)`,
  re-checked `findAccount` inside `bindInvite`, guarded `catboat_rebind_member` to account mode non-agents, refreshed
  7-day `until` on `catboat_replace_member_link` in account mode, stopped auto-creating links for bound members at
  startup, and hardened `catboat/google` (`Object.hasOwn(ALGS, ...)` and `azp` check alongside string `aud`).
  Fixed `served()` multi-line repository paragraph stripping, blank-line `## Contents`, and inline code inside link
  labels; moved Northwind's guest page width selector to `body:has(> main > #here[guest])`; pinned `Trying.version`
  for deferred `recordSeen()`; guarded late `booted: 1` after `#gone()`; dispatched `<catboat-doc>` `changed` on
  `4401`/doc clears; added café duplicate-brochure `raise(abort, ...)` plus MCP docs; and synced `docs/guide.md`,
  `docs/plan-1.5.md`, `docs/store-contract.md`, `docs/sign-in.md`, `README.md`, and skill references.

- **Wired `catboat/snapshot` and Cloud Run readiness gate (`src/{touched,store,sign-in,catboat,mcp,files,trail,assemblies,app}.ts`, `tests/core/{store,snapshot-wired}.test.ts` — todos 297, 303):**
  Added `snapshotApp()` in `src/app.ts` to run `prepare()` / `forward()` / `fileTables()` / `trail()` / `members()`
  in one durable commit before readiness flips on, serve `503` (`Retry-After: 1`) on `/_ready` and all HTTP/WS/MCP/file/code
  routes before auth checks when unavailable or fenced, close open WebSockets with `1001` (never `4401`) on `onFence`
  and shutdown, and drain + close sockets before `release()` on `stop()` / `SIGTERM`. Updated `touched()`, `store.ts`,
  `sign-in.ts`, `catboat.ts`, `mcp.ts`, `files.ts`, `trail.ts`, and `assemblies.ts` to read `s.db` freshly per
  operation, enforce link encryption on snapshot staging copies, track `Open.n` refcounts in memory, run async
  commit-before-publish writes for docs, auth sessions/bindings, presence, file metadata/sweeps, trail rows/trims, and
  assembly trials/`seen`/approvals while keeping local SQLite synchronous underneath. Also cleared `catboat_auth`,
  `catboat_account`, and `catboat_session` from assembly Preview copies so AUTH-mode apps can preview without hitting
  the link-mode store lock.

- **Guest links beside a provider, deployment controls, and `catboat/google` (`src/{catboat,files,app,google}.ts`, `package.json`, `.env.example`, `tests/core/{sign-in,google}.test.ts` — todos 209, 210):**
  Allowed guest `?link=` pages, sockets, and files alongside a session `Provider` while rejecting numeric member ids,
  `agent/*`, `catboat_link` tokens, `asks` identities, and `anyone` even if `link` or `asks` is replaced; added
  `guestLinks`/`GUEST_LINKS` and `publicFiles`/`PUBLIC_FILES` deployment controls on `catboat()`, `app()`, and
  `files()` (`todo 209`). Added zero-dependency `catboat/google` (`AUTH=catboat/google`) with authorization code + PKCE
  (`S256`), HMAC-signed `state`/`nonce`/verifier cookie, RS256/ES256 JWKS verification with single refresh on unknown
  `kid`, claim checks including optional `GOOGLE_HD`, and offline tests against a local mock OIDC server (`todo 210`).

- **Auth store lock-in, expiring/rebindable invites, session limits, self-service revocation, and `DocStore.auth` (`src/{store,sign-in,catboat,members}.ts`, `src/members*.sql`, `tests/core/{sign-in,store,forward-0.4-harness}.*` — todos 208, 212, 213, 312):**
  Added `AuthStore` (`DocStore.auth`) via a shared `sqliteAuth()` helper used by `sqliteDocStore()` and
  `snapshotDocStore()`, and moved all SQL out of `src/sign-in.ts` (`sessions()` now accepts `Database | DocStore`,
  `todo 312`). Added `catboat_auth` to lock account-mode stores against accidental link-mode starts, 7-day expiry on
  new person invitations in account mode, hidden `path` plus `account` shown only to self/inviter on bound members
  (preserving exact link-mode `a-member` JSON keys), and `{ rebind: 1 }` to clear account/sessions and rotate the
  invitation link (`todo 208`). Added `catboat_session.used` and `sid`, defaulting to 8-hour overall and 30-minute
  idle limits refreshed only on authenticated page loads and kept WebSocket writes via `Provider.touch` (`todo 212`).
  Exposed a member's own `a-session` rows in `members` (account mode only), added `GET /session` returning `{ sid }`,
  added `catboat_drop_session`, and wired `Provider.attach` so sign-in and sign-out notify open `members` docs
  (`todo 213`).

- **`<catboat-doc>` `changed` event, dynamic `instr` triggers, example consistency, public named downloads, and dev `AUTH` plugin (`src/catboat-doc.ts`, `examples/`, `.claude/skills/catboat/reference/writes-and-rules.md`, `README.md`, `tests/` — todos 282, 283, 284, 285):**
  Dispatched non-bubbling `changed` on `<catboat-doc>` after whole fills, patches, and deletions, replacing page-level
  `MutationObserver`s in `northwind`, `blank`, and `calendar`, and moved Northwind product lookup by name or ID into
  `add_line` with `FormData`/`text()`/`sent()` form handling (`todo 282`). Replaced all 21 hand-counted
  `substr(new|old.doc, N)` calls across `lists`, `northwind`, `cafe`, `calendar`, and `writes-and-rules.md` with
  `substr(..., instr(..., '/') + 1)` (`todo 283`). Removed dead `data-for` form attributes, moved café kitchen
  ordering to `doc_kitchen`'s 6th `sort` column, replaced `<body class>` with `data-route` selectors in `northwind`,
  `cafe`, and `japan`, moved café `money()` and japan `dayLabel()` onto `Intl`, and switched Japan's date/time/number
  inputs to native types (`todo 284`). Added `brochure` (`who = 'anyone'`) named public downloads to `examples/cafe/`,
  added runnable local `AUTH` plugin `examples/auth/dev.ts`, tested both end-to-end, and documented them in `README.md`
  (`todo 285`).

- **Single-binary blank, deferred preview `seen`, early boot signal, and fail-loud `served()` (`src/{browser-modules,frame,assemblies,an-assembly}.ts`, `examples/blank/server.ts`, `docs/{spec,plan-1.5}.md`, `tests/` — todos 257, 293, 319, 320):**
  Replaced `readFileSync` in `src/browser-modules.ts` with static `with { type: "bytes" }` imports and added
  `defaultDir()` (`process.cwd()` fallback under `/$bunfs`) in `examples/blank/server.ts`, verified with a 134 MB
  `bun build --compile` binary serving `/_catboat/*` and settling a `CATBOAT_TRIAL=1` trial (`todo 293`). Updated
  `docs/spec.md` phase 4 and deferred `catboat_assembly_seen` until the frame settles with `ran: []` (`{ try, seen: 1 }`
  guarded by active draft and live `try` pass, `todo 319`). Added `{ booted: 1 }` from `src/frame.ts` so `AnAssembly`
  shows `"Preview is taking a while…"` without tearing down a slow booted frame, and aligned `tried`/`Try it` copy to
  `previewed`/`Preview it` (`todo 320`). Exported `served(reference, name)` in `src/assemblies.ts` to preserve code
  blocks/spans, strip `## Contents` and its list of links, preserve `~~~` fences, strip `![alt](url)` to `alt`, handle
  balanced parens in URLs, and throw on unclosed frontmatter or leftover chrome/links (`todo 257`).

- **Bump to Bun `1.5.0` (`package.json`, `bun.lock`, `tests/browser/smoke.ts`, `tests/`):**
  Moved `packageManager` to `bun@1.5.0` and `@types/bun` to `^1.5` (refreshing `bun.lock`), so CI runs Bun `1.5.0` for
  `bun lint --max-warnings=0`. Dropped the hand-written `BunWebView` / `WebViewCtor` declarations in
  `tests/browser/smoke.ts` in favour of `bun-types` `1.5.0`'s `Bun.WebView`, and removed all 53
  `eslint-disable-next-line @typescript-eslint/await-thenable` comments on `await expect(...).rejects` now that
  `@types/bun@^1.5` types `rejects` properly.

- **Type-aware `bun lint` enabled in `verify` (`bunfig.toml`, `package.json`, `CLAUDE.md`, `src/`, `examples/`, `tests/`):**
  Added `[lint]` with `typeAware = true` to `bunfig.toml` (all 117 rules on for `src/` and `examples/`, with a
  `tests/**` override relaxing only untyped JSON/mock/`require-await` rules) and wired `bun lint --max-warnings=0`
  into `bun run verify`. Fixed all lint errors and warnings across `src/` (typed JSON/message/event casts, `{ cause: e }`
  on rethrown errors in `app.ts`, `catboat.ts`, and `mcp.ts`, `void` / block-body handlers on floating and misused
  promises, `swept()` returning `void` in `files.ts`, explicit `.join(",")` formatting, removed dead `fileHasIssue`
  assignments in `assembly-sql.ts`, `new Error(...)` rejections, `process.exit.bind(process)` and non-destructured
  `watchers()`, normal statements instead of comma expressions, comments in empty `catch` blocks, and removed
  redundant assertions; tight `require-await` disables only on `sqliteDocStore`/`snapshotDocStore` `who`/`list`/`read`),
  `examples/` (typed `carry.ts` `read()`/`places()`, `Server<unknown>`, shared `text(from, name)` helper in
  `src/thing.ts` used across `src/the-members.ts`, `calendar`, `japan`, `lists`, `northwind`, and `tasks` — review 074,
  finding 4 & A2 — and `void` handlers), and `tests/` (awaited `server.stop(true)`, `void` on unawaited calls,
  `tests/core/files.test.ts` waiting on `catboat_file` and `catboat_sweeping` so sweep assertions do not race under
  `--parallel` — review 074, A1 — and removed dead imports/vars/assertions).

- **Spec loop diagram and Bun 1.5 plan (`docs/spec.ts`, `docs/spec.svg`, `docs/plan-1.5.md`):**
  Redrew `docs/spec.svg` with browser/server swimlanes, concrete data transforms, isolated trial/preview copy
  boundaries, and the person-only approval gate, and added `docs/plan-1.5.md` covering the planned Bun 1.5 upgrade.

- **Review 073 mends (`src/{page.css,code.ts,members.ts}`, `examples/{cafe/cafe,assemblies/tasks/tasks,japan/japan,northwind/northwind,calendar/calendar}.css`, `examples/assemblies/`, `tests/browser/smoke.ts`, `tests/core/{quality,assemblies-page,forward-0.4-sealed}.test.ts`):**
  Mended findings 1–3 of review 073: replaced all nested `:has()` selectors (which WebKit and Chrome drop) in
  `src/page.css`, `examples/cafe/cafe.css`, and `examples/assemblies/tasks/tasks.css` with flat
  `:has(main catboat-doc[doc]:not([doc=""]))` selectors, guarded by a new nested-`:has()` scan in
  `tests/core/quality.test.ts` and phone-width open-doc assertions for Lists and Café in `tests/browser/smoke.ts`;
  renamed the page wrapper marker from `data-page` to `data-catboat-page` (distinct from `<html data-page="/">`),
  stamping it on both newly created and pre-existing `<*-page>` elements in `src/code.ts` and in `connectedCallback()`
  across `as-code.ts`, the 9 pattern pages, `desktop/home-page.js`, and `smoke.ts` (plus matching `calendar.css`);
  and restored `checkSealed()`'s live-link reach (skipping `member_session` in the fallback, checking only non-ended
  links where `until` exists, and restricting app tables to tokens exposed by `link` when `link` exists).

- **Review 072 mends (`src/members.ts`, `src/an-assembly.ts`, `src/code.ts`, `src/page.css`, `examples/{japan/japan,northwind/northwind}.css`, `tests/core/{doc,assemblies-page,forward-0.4,forward-0.4-sealed}.test.ts`, `tests/blank/order.test.ts`; todos 319, 320 open):**
  Mended findings 1, 4, and 5 and the prompt-gating nit from finding 3 of review 072: validated existing `sealed.*`
  tokens in `checkSealed()` before `members()` renames `v0.3.16` tables, remakes views, or encrypts plaintext rows
  (updating `forward-0.4` and `forward-0.4-sealed` refusal checks to assert `member_link` remains untouched); gated
  `"Edited — preview before approving."` in `AnAssembly.#version()` on `tested != null && !fails`; replaced the
  `[style*="display: contents"]` substring selectors across `src/page.css`, `japan.css`, and `northwind.css` with a
  `data-page` attribute set by `src/code.ts` (`body > [data-page] { display: contents }`); combined the coupled
  backoff/recovery fake-timer tests in `tests/core/doc.test.ts`; and computed `1000 - ticked` in
  `tests/blank/order.test.ts`. Recorded finding 2 (deferring `catboat_assembly_seen` until `ran: []`, which changes
  building phases 4–5 in `docs/spec.md`) as todo 319 and the remaining finding 3 items (early frame boot signal and
  pre-0.4 `"tried"`/`"Try it"` copy) as todo 320.

- **Self-rendered page elements, CSS detail-pane state, and phone navigation (`src/page.css`, `src/code.ts`, `src/assemblies.md`, `examples/`, `tests/browser/smoke.ts`, `.claude/skills/catboat/reference/`; todos 271, 280, 306):**
  Page components inserted markup before themselves with `this.drawn` / `insertAdjacentHTML("beforebegin", ...)`,
  six pages toggled `main.hidden` in script, and phone rules hid `<nav>` on Japan and Calendar where `<main>` always
  holds a doc. Updated `src/page.css` to match children inside `display: contents` wrappers and use
  `main:has(catboat-doc[doc]:not([doc=""]))` (hiding empty detail `<main>`s while keeping doc-less `<main>`s like
  `clock-page` visible); simplified the 9 pattern pages, `as-code.ts`, `tasks.js`, and `smoke.ts` to render inside
  themselves; removed `main.hidden` toggling across Lists, Café, Tasks, Chat, Bookings, and Poll (removing empty `doc`
  attrs in `tasks.js`); fixed phone `<nav>` visibility in `japan.css` and `calendar.css`; and expanded
  `tests/browser/smoke.ts` to check Japan and Calendar (`month`/`week`/`agenda`, `#/event/1`, `#/calendars`) at desk
  and phone widths.

- **Authentic `v0.3.16` sealed and multi-file upgrade fixtures (`tests/core/before/`, `tests/core/forward-0.4.test.ts`, `tests/core/forward-0.4-sealed.test.ts`; todos 298, 307):**
  Added real `v0.3.16` sealed SQL dumps (`store`, `cafe`, `japan`, `northwind` using a synthetic secret) and a
  synthetic multi-file `multi-0.3.16.sql` fixture combining positional calls, non-`this` attribute reads, ambiguous
  CSS, `skill.sql`, `.sql` DML, a carried sibling, `.step.sql`, un-carriable historical code, and a mixed waiting
  draft. Pinned upgrade, `fileTables()` before `app()`, wrong-secret refusal (ciphertext intact), decrypted links,
  persisted `default (seal(...))` inserts, set-aside drafts, `revertIssues()`, and idempotent restarts.

- **Preview startup gating and edited-draft preview requirement (`src/an-assembly.ts`, `src/assemblies.rules.sql`, `docs/spec.md`, `docs/guide.md`, `tests/core/assemblies*.test.ts`, `tests/core/forward-0.4-code.test.ts`; todos 315, 299):**
  Framed Approve was enabled before the preview frame spoke and stayed live after expiry or a dead frame, and an
  edited draft (`draft > 1`) could be approved without previewing when the app's version had not moved. Held framed
  Approve disabled until the frame reports `ran: []`, added a 10s startup timeout (`"Preview did not start."`,
  revealing Preview again), cleared `#shown` on `#expired()` so late messages cannot re-enable Approve, updated
  `docs/spec.md` (building phase 5) and `docs/guide.md`, added a `draft > 1` preview check after `tested`/`fails` in
  `catboat_approve_assembly`, and updated `AnAssembly.#needsPreview()`.

- **Last four `setTimeout` spies replaced with Bun fake timers (`tests/core/{thing,said,doc}.test.ts`, `tests/blank/order.test.ts`, `tests/lists/page.test.ts`; todo 317):**
  Replaced the four pre-review-071 `spyOn(globalThis, "setTimeout")` spies with `jest.useFakeTimers()` and removed
  unused `waits`/`waiting` declarations in `tests/lists/page.test.ts`.

- **Archive pre-0.4.0 reviews, changelog, and closed todos (`feedback/archive/`, `docs/archive/changelog-0.1-0.3.md`, `docs/archive/todo-closed.jsonl`, `todo.jsonl`, `CLAUDE.md`, `README.md`, `tests/bench/presence.md`, `.claude/skills/{reviewing,releasing}-catboat/SKILL.md`; todo 316):**
  Moved reviews `001`–`043` (committed `<= v0.3.16`) into flat `feedback/archive/` and updated the link in
  `tests/bench/presence.md`, moved `0.1.0`–`0.3.16` out of `CHANGELOG.md` into `docs/archive/changelog-0.1-0.3.md`,
  swept `fixed` todos `253`, `313`, and `316` into `docs/archive/todo-closed.jsonl`, and trimmed superseded history
  from open todos' `note` fields. Documented the continuous numbering rule across `feedback/` and `feedback/archive/`
  once in `CLAUDE.md`, linked it from `reviewing-catboat` and `releasing-catboat` (with a closed-todo sweep step),
  and updated `README.md`'s changelog pointer.

- **Parallel test gate, `Bun.WebView` browser smoke suite, and test coverage gaps (`package.json`, `.github/workflows/verify.yml`, `CLAUDE.md`, `tests/core/`, `tests/blank/`, `tests/calendar/page.test.ts`, `tests/lists/page.test.ts`, `tests/browser/smoke.ts`; todo 317, review 071, findings 1–3 mended):**
  `bun run verify` ran 56 test files serially under `--isolate` (~30s), left real-browser behaviour (Preview CSP,
  Top Layer popovers, `:state()`, `dialog::backdrop`) unchecked in CI, left six Blank pattern UIs unexecuted, and
  left `tests/core` and `tests/lists` short of 100% standalone coverage. Switched `test` and `verify` to
  `--parallel` (preserving isolation and 100% merged coverage, bringing `verify` to ~4.7s), replaced real wall-clock
  waits in `clock.test.ts`, `doc.test.ts`, `failed-view.test.ts`, and `calendar/page.test.ts` with
  `jest.useFakeTimers()` held over the steps that need them, split `assemblies.test.ts` and `forward-0.4.test.ts`
  for parallel runs, replaced fixed `5ms` sweep sleeps in `files.test.ts` with polls, and awaited `settled(db)`
  before closing databases in `assemblies-trials`, `assemblies-order`, and `forward-0.4` (leaving `src/` unchanged).
  Added `bun run test:browser` (`tests/browser/smoke.ts`, plus a parallel `browser` job in
  `.github/workflows/verify.yml`) on Bun's built-in `Bun.WebView` with no added dependency (verified on macOS
  WKWebView and Chrome), exercising Blank Preview (CSP, SHA-256 import map, Blob Worker `connect-src 'none'`,
  double-Escape popover disarm, approval) and all six example apps at desk and phone widths. Added
  `tests/core/quality.test.ts` (`Bun.build` on all nine example HTML entrypoints, fallback-free CSS `var(--*)`
  resolution, a `Bun.Transpiler`-backed `confirm`/`alert`/`prompt` scan across `src/` and `examples/`, and
  `write.ts` CLI argument checks), ISO/IEC 18004 round-trip decoding and Reed-Solomon syndrome checks in
  `tests/core/qr.test.ts`, Happy-DOM UI tests for the remaining six Blank patterns (`tests/blank/patterns-pages.test.ts`),
  and tests restoring 100% standalone coverage for `tests/core` and `tests/lists`. Mended all three findings of
  review 071 (fake timers replacing the six added spies, `src/assemblies.ts` reverted in favour of awaiting trials
  in the tests, `quality.test.ts` scanner trimmed with `Bun.Transpiler`, `test:browser` noted in `CLAUDE.md`, and
  this entry); the four pre-existing timer spies (`doc.test.ts:47`, `thing.test.ts:205`, `said.test.ts:53`,
  `blank/order.test.ts:111`) are tracked as todo 317.

- **Guide, spec, and skill terminology aligned with 0.4 (`docs/spec.md`, `docs/guide.md`, `src/assemblies.md`, `README.md`, `.claude/skills/catboat/`, `.claude/skills/modelling-catboat/`; todo 253, review 070):**
  Stage 9 prose still used pre-0.4 terms (`store`, `the door`, `draw`, `step`, `Try`/`tried`, `sealed`, `turn`,
  `everyone's`, `taken back`, `who's in`, `first member`, `holder`, `skill` doc) alongside a few stale references.
  Updated `docs/spec.md`'s Words table and body, `src/assemblies.md`, `docs/guide.md`, `SKILL.md`, all nine `catboat`
  skill references (keeping served references under 10 KB, `elements` at 9,611 bytes), and `modelling-catboat/SKILL.md`
  to the settled vocabulary (`database`, `MCP endpoint`, `render`, `migration`, `Preview`/`tested`, `encrypted`,
  `version`/`draft`, `live`, `reverted`, `members`, `owner`, `parent`/`children`, `instructions` doc), fixed the broken
  `#the-door-and-files` TOC anchor in `server.md`, removed the dead `bun run blank:forward` line in `blank.md`, and
  replaced `catboat.route` with `catboat/route` in `docs/guide.md`. Mended all 4 findings of review 070: updated
  `docs/spec.md` and `src/assemblies.md`, cleared remaining leftovers in `blank.md` (`#starting-it-and-its-mcp-endpoint`,
  `<url>`) and `docs/guide.md` (`## A database is brought forward`, `## Backing up a database` + `README.md` link,
  `blob store`, `blank:in <url>`, `a folder copied by blank:out`), and clarified that the stored kind `a-migration`
  holds an assembly's whole SQL (both views/triggers and run-once migrations). Left `src/door.md` as-is (pinned by
  `tests/core/catboat.test.ts` and flagged as a separate reader).

- **MCP `2026-07-28` and `2025-11-25` on the door (`src/mcp.ts`, `docs/guide.md`, `tests/core/catboat.test.ts`; todo 313, reviews 067 and 069):**
  Clients speaking MCP `2026-07-28` were refused with HTTP `400`. Added `2026-07-28` and `2025-11-25` to the door
  (`initialize` and `ping` stay for `<= 2025-11-25` and answer `404`/`-32601` under `2026-07-28`), added
  `server/discover` with private caching hints (`CACHE_TTL_MS`), and moved version/header checks after parsing so
  `-32022` and `-32020` carry the request `id` (and notifications carrying an unsupported version still return `400`
  `-32022`). Mended all 6 findings of review 069: required `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` (on
  `tools/call`) and `_meta` version on `2026-07-28`; `404` on unknown/retired methods under `2026-07-28`; simplified
  `instructions` and renamed `DISCOVER_TTL_MS` to `CACHE_TTL_MS`; preserved notification version refusal; updated
  `docs/guide.md` and this entry.

- **Pre-release todo archive and doc sync (`todo.jsonl`, `docs/archive/todo-closed.jsonl`, `README.md`, `.claude/skills/catboat/reference/elements.md`; todos 284, 285, 303):**
  Archived the 10 `fixed` todos (`211`, `279`, `301`, `302`, `305`, `308–311`, `314`) from `todo.jsonl` to
  `docs/archive/todo-closed.jsonl`, leaving the 30 open todos. Synced stale notes on todo `303` (`309–311` are fixed)
  and todo `285` (Calendar uses the 6th `sort` column). Updated `README.md`'s example `doc_lists` view to join `asks`
  instead of `member` (matching `query.md`), documented `desktop` + `words` hot-append and `TRAIL=1`, and added the
  custom-element `kind` naming rule (`src/attrs.ts` `element()`) to the `catboat` skill's elements reference.

- **Shared stylesheet for the static examples and Calendar event panel (`examples/examples.css`, `examples/{lists,cafe,northwind,japan,calendar}/*.css`, `examples/assemblies/`, `examples/calendar/{index.html,page.ts}`, `docs/guide.md`, `README.md`, `.claude/skills/catboat/reference/blank.md`, `tests/calendar/page.test.ts`; review 068):**
  Added `examples/examples.css` over `catboat/page.css` so the five static examples share `--surface`, `--wash`,
  `--hover`, zero-specificity control defaults, uniform `:focus-visible` outlines (2px offset across light-DOM controls
  and nav links), `@media (hover: hover)` nav tints, `aria-current="page"` highlights using `--open-row` (replacing
  Japan's grey `--wash` and Northwind's 14% `--blue` tints), and `lost`/`out` form hiding (`form:is([id], *)` so
  ID-scoped flex forms hide when signed out). Mended all 10 findings of review 068: assembly writers inline
  `examples.css` via `exampleCss()` in `examples/assemblies/as-code.ts` so Blank assemblies keep those styles; removed
  invalid `:where(dialog::backdrop)` and unused `--danger`/`--radius`/`--radius-lg`/`.primary`/`.brand` rules from
  `examples.css` (keeping `dialog`, `dialog::backdrop`, and `.primary` in `calendar.css`); restored
  `min-block-size: var(--target)` on Calendar's mode buttons and `border: 1px solid transparent` on
  `the-event::part(action)`; deleted Northwind's conflicting `out` flex rule; restored `gap: 1px` grid lines and
  non-faded out-of-month borders in Calendar; noted the shared stylesheet in `docs/guide.md`, `README.md`, and
  `blank.md`. Calendar's event editor now opens as a sticky side panel beside the live grid on desktop and a bottom
  sheet with backdrop and `Escape` close on mobile (also loading the tab's window when opening `#/event/<id>`
  directly).

- **An assembly's × is tapped twice, and Escape answers it alone (`src/an-assembly.ts`, `src/thing.ts`, `src/page.css`, `tests/core/assemblies.test.ts`, `tests/core/thing.test.ts`; review 067, findings 4 and 7):**
  × on an assembly's row took it away at one click, with nothing asked, where a list's item and a link ask first. It
  is now `drop("Remove this assembly", "Remove?")`, `Thing`'s own twice, in the words an item's × has (it said "Take
  this assembly away"): the first click says "Remove?" and writes nothing, the second takes it away, and Escape, a
  click elsewhere or three seconds put it back. Escape on any × tapped once (`twice`) is now that ×'s alone
  (`preventDefault`): the panel or dialog it is in stays open, and the next Escape closes it; before, one Escape did
  both. What may be done to an assembly keeps to its row's end (`justify-content: flex-end`), so "Remove?", wider than
  ×, leaves the buttons beside it where they were, and on a narrow row stands on a line of its own beneath.

- **The trial ID for an agent is a panel of Preview's bar, and a click copies it (`src/an-assembly.ts`, `src/thing.ts`, `src/page.css`, `src/assemblies.md`, the `catboat` skill's elements reference, `tests/core/assemblies.test.ts`; review 067, findings 1, 2, 3 and 6):**
  Agent, in Preview's bar, was a `<details>` that opened in the bar's own line and pushed its buttons about, where the
  page's other ways in (who's in, Assemblies, the Trail) each open a panel over the page. It is now a button and a
  `popover` panel by it, placed and drawn as who's in is; on a phone the panel is as wide as the screen leaves, beneath
  its button. Agent is offered only while there is a trial ID to give: before one is said, and once its copy has ended
  or another assembly is approved, the button is hidden, its panel shut, and the ID and what was said of copying it
  cleared. The browser closes the panel at a click on its button, a click elsewhere on the page, and Escape, which
  leaves Preview open; a click in the frame is the frame's own and closes no panel of the page, so the element closes
  it when the page's window loses the keys to the frame (`blur`, with the frame the one that has them), and leaves it
  open when they go to another window, where the ID is pasted. In the panel the ID is words that select whole at a
  click, and at their end a button of two sheets named "Copy the trial ID" (`COPY`, Lucide's `copy`, beside `CLIP` in
  `catboat/thing`): a click on either copies it, and the panel says so beneath, since a notice at the page's top is
  behind Preview; where the browser has no clipboard or refuses, it says to select it. The bar's words keep 10rem, so
  on a phone its buttons go to a line beneath them.

- **A web component's worker runs in Preview (`src/an-assembly.ts`, `tests/core/assemblies.test.ts`, `docs/spec.md`, `docs/guide.md`, `src/assemblies.md`, the `catboat` skill's elements reference, todos 314, 315; review 067, finding 5):**
  Preview's frame is of an origin of its own under `default-src 'none'`, so a worker was refused there both ways: from
  an address, since the frame's origin is `null`, and from a Blob, since no `worker-src` let one. The frame's policy now
  has `worker-src blob:`, and nothing else of it changes: a worker's `fetch`, `XMLHttpRequest` and `WebSocket` are
  refused as the page's are (`connect-src 'none'`). The elements reference says the one way a web component has a
  worker (a function in its own file, started from a Blob of its text as a classic worker, ended when the element is
  taken off the page), and what it leaves to its writer: a module worker from a Blob doesn't start in Preview, the
  live page refuses a worker nothing its page may reach, a page has few WebGL contexts, an `AudioContext` waits for a
  tap, and an `AudioWorklet` isn't an assembly's to use. Found on the way and not mended: where a browser refuses the
  frame its own scripts, Preview says "Running it…" for ever, with Approve offered (todo 315).

- **Calendar example (`examples/calendar/`, `tests/calendar/`, `package.json`, `.env.example`, `README.md`, `CLAUDE.md`, `docs/deferred.md`, todo 306; review 066):**
  Added a standalone Calendar example (`bun run calendar`, port 3480, `CALENDAR`) built on `doc_` SQL views with no
  changes to `src/`, to exercise per-tab date windows, live cross-boundary moves, multi-day interval overlap, and keyset
  cursor paging (`(starts, id) > (?, ?)`) over 3,659 seeded events (2025–2028). Review 066's 12 findings are mended:
  month queries cover neighbouring-month grid cells, touch drags require a long-press so scrolling works and `Escape`
  cancels, `CHECK` constraints reject impossible dates and forms use `datetime-local`, collaborators cannot silently
  move an owner's event out of reach, agenda metadata uses one subquery driven from the member's visible calendars,
  stale `tab_window` rows are pruned after 30 days, share lookup refuses ambiguous names, resize buttons sit beside
  links instead of inside them, the mode toggle uses `aria-pressed`, the Week multi-day strip exposes day targets,
  `the-event` refreshes its calendar list when `calendars` updates, default day constants live in one place, and tests
  check real `doc_window` query plans and edge cases without timing asserts. `docs/deferred.md` (§4) records the
  measured 1× and 10× timings, including write cost with open windows. Todo 306 stays open for a desk and phone visual
  check.

- **Todos 164, 211, 279, 280, 293, 301, 302, 308–311 (review 065):**
  - Async work forced past `mutate()`'s type on local SQLite can no longer write to the database after `mutate()` exits, including via statements, `.as()`, or transaction mode helpers (todo 309; review 065, finding 4).
  - Writes to unwatched or virtual tables re-ask only open doc parts that read them (plus any regular tables written alongside them) instead of every open doc part (todo 310).
  - `writeSync` is no longer on the public `LocalDocStore` interface, and `catboat()` refuses a `LocalDocStore` not created by `sqliteDocStore()` in plain words (todo 311; review 065, finding 5).
  - Under a sign-in provider with `/sign-in`, unauthenticated pages redirect to `/sign-in`, closed sockets say `"Sign in to come in."`, and open pages navigate to `/sign-in` on a `4401` close; `docs/sign-in.md` matches (todo 211; review 065, finding 3).
  - `trail()` stores its row cap in the database instead of replacing text in SQL (todo 279; review 065, finding 6), and the café and japan examples share one QR `<dialog>` helper from `catboat/qr` (todo 279).
  - When a Preview pass expires, the server closes the copy, stays expired until Preview is closed or restarted, sends the expiry time, and the dialog explains the preview ended and offers `Preview again` (todo 301; review 065, findings 2 and 6).
  - Colliding historical `*.step.sql` files are skipped by both startup SQL and revert, and reverting refuses historical assemblies holding retired 0.3.x SQL, non-view DDL, unclosed comments, retired `typed()` imports, or incompatible client selectors using one shared `catboat_revert_restoring` view (todo 308; review 065, findings 1 and 6).
  - Map tiles in `examples/japan` send `referrerPolicy="origin"` so carried guest pages satisfy OpenStreetMap's tile policy without sending the link (todo 164, still to be tried on a phone).
  - Replaced undefined `--bg` with `Canvas` in the café and japan stylesheets, documented `src/page.css`'s custom properties and phone layout rules in the page reference (todo 280 stays open for `main:not([hidden])`), and noted `[data-*]` host-attribute matching in the elements reference (todo 302).
  - Recorded on todo 293 why `.ts` `with { type: "text" }` and `with { type: "file" }` fail in `bun build --compile` on Bun 1.4.5 when the same file is also imported normally; ignored `*.bun-build` artefacts (review 065, finding 7).

- **Async `DocStore` boundary (`src/store.ts`, `src/catboat.ts`, `src/touched.ts`, `src/snapshot.ts`, `src/trail.ts`, `src/assemblies.ts`, `package.json`, `docs/guide.md`, `docs/spec.md`, `docs/store-contract.md`, `.claude/skills/catboat/reference/writes-and-rules.md`; review 064, todos 303, 309–312):**
  Added `catboat/store` (`DocStore`, `SqliteDocStore`, `LocalDocStore`, `sqliteDocStore`, `snapshotDocStore`) so local
  SQLite and fenced snapshots (`catboat/snapshot`) share one async durability seam (`who`, `list`, `read`, `write`,
  `watch`, with `mutate`, `around`, and `recorded` on SQLite-backed stores). Named `DocStore` to stay distinct from
  `catboat/files`'s blob `Store`. `catboat()` now accepts `Database | LocalDocStore`, sharing one `touched(db)` tracker,
  `around`/`recorded` hooks, `writeSync`, and `watch` notifications instead of keeping a separate write path. Split
  `partQueries()` out of `src/touched.ts` (reused by `readDoc()`), added `take()` so direct `db.run` writes in `prior`
  are not dropped, and removed unused `real()`. `src/snapshot.ts` skips object-store uploads when serialized bytes are
  unchanged (preserving `pragma user_version` and similar header writes). `Recorded` and `Around` now receive the active
  transaction `db`, and `src/trail.ts` (caching prepared queries per handle) and `src/assemblies.ts` use it so staging
  commits never write to a stale outer handle; updated `writes-and-rules.md` to show `s.around((me, write, run, db) => …)`.
  `sqliteDocStore` runs idle `write()`/`mutate()` synchronously to preserve order with `catboat`'s `write()`, refuses
  `PromiseLike` returns from `mutate()` at compile time and runtime (with `"mutate() must be synchronous"`), rejects
  non-app errors from `DocStore.write()` instead of returning `{ no }`, and opens a `db.transaction()` only when
  recorders are present so `raise(rollback)` preserves trigger words. Follow-ups recorded in todos `309` (local async
  callback resuming past the type guard), `310` (virtual-table `["*"]` re-asking all open doc parts), `311`
  (`LocalDocStore.writeSync` on the exported type), and `312` (session lookup through `DocStore`).

- **Archived docs, benchmark, and due-dates example (`docs/archive/`, `docs/benchmark.md`, `examples/assemblies/due-dates.ts`, `tests/blank/due-dates.test.ts`):**
  Committed archived planning notes (`delta-plan.md`, `fresh-context.md`, `live-document.md`), the CB-03 benchmark
  draft (follow-ups in todos 299–302, 305), and the `due-dates` Lists assembly example with its Blank test (reusing
  `callTool` from `examples/assemblies/as-code.ts`).

- **Review 063 (`src/assembly-sql.ts`, `src/assemblies.ts`, `examples/blank/server.ts`, `.claude/skills/releasing-catboat/SKILL.md`, todos 307, 308):**
  - **Start stores with un-carriable `0.3.x` assemblies instead of deadlocking (review 063, finding 1):** live `0.3.x`
    code that cannot be carried automatically (`edits()`, `route()`, `names()`/`named()`, `doc_skill`, non-`this` field
    reads, ambiguous CSS selectors, or `.sql` DML) is now removed from `catboat_assembly_live` and placed in one
    waiting draft (`fails = 1`), applying proven carries to clean sibling files, omitting `*.step.sql` files that
    already ran (so approval never re-runs them), and recording the reasons in both `says` and `tested` so they
    survive edits. Un-carriable waiting drafts stay waiting with clean sibling files carried, `draft` bumped,
    `catboat_assembly_seen` cleared, and reasons appended to `says` and `tested` (`fails = 1`). Guarded the owner
    lookup when `member` is absent.
  - **Pre-flight structural checks before mutating (review 063, findings 2 & 4):** added read-only
    `preflightRetainedUpgrade(db)`, called at the start of `assemblies()` and before `fileTables()` in
    `examples/blank/server.ts`, so fatal `.html`/`.md` leftovers and live/waiting `skill.sql`/`instructions.sql`
    collisions leave `brought_forward`, `kept_file`, and `assembly` untouched. A multi-file `0.3.16` fixture is
    tracked in todo 307.
  - **Leave replaced (`historical`) assembly code intact (review 063, finding 3):** historical rows apply proven-safe
    carries/splits when clean and otherwise stay untouched as text (except pre-0.2.0 `.html`/`.md` leftovers, which
    the `catboat_assembly_code` `CHECK` constraint forbids); colliding historical `*.step.sql`/`skill.sql` renames are
    skipped. Guarding reverts to un-carriable historical assemblies is tracked in todo 308.
  - **Releasing skill (review 063, finding 5):** noted in `## Before` that Railway services tracking
    `blueshed/blank` `main` without a pinned commit deploy on push, so stores with assemblies should be copied before
    pushing a store-changing version.

- **Artwork (`docs/artwork/catboat-artwork-v2/`):** Added mascot pose sheets, app icon, banner, and theme artwork.

- **MCP door guidance for optional `name`, `code`, and incremental drafts (`src/mcp.ts`, `src/assemblies.md`, `tests/core/catboat.test.ts`, todo 305):**
  Small tool-calling models sent `null`, `""`, or guessed names for `read_instructions`'s optional `name`, missed the
  root instructions explaining `assemblies`, and tried adding migrations directly to `code`. `read_instructions` now
  says in its schema to leave `name` out for the first answer, treats `null` and `""` as omitted (still refusing
  non-string values), and tells unknown-name callers that omitting `name` says how the app works; `add_thing` on `code`
  redirects to `assemblies` for callers who see it; and `src/assemblies.md` notes that a large change can be written a
  file at a time with `edit_thing`.

- **Store contract and CB-03 follow-ups (`docs/store-contract.md`, `docs/deferred.md`, `todo.jsonl`, `docs/spec.svg`):**
  Recorded the proposed async `Store` contract and three-rung backend progression (fenced snapshot, local SQLite,
  Postgres `Bun.SQL` with `LISTEN/NOTIFY`) in `docs/store-contract.md`, noting `docs/spec.md`'s current SQLite-only
  `store` definition and separating implemented `src/snapshot.ts` invariants from open wiring work. Linked from
  `docs/deferred.md` Addendum Q and `todo 297`. Added todos `299`–`302` from the CB-03 run (same-turn draft preview
  requirement, undo/redo ledger, expired Preview pass UI flow, and CSS `[data-*]` reflection check) and todos
  `303`–`304` (async `Store` commit-before-publish boundary and Postgres `Bun.SQL` adapter). Updated `docs/spec.svg`
  for the new open todos.

- **Docs and todo spring clean (`todo.jsonl`, `docs/archive/`, `docs/guide.md`, `docs/deferred.md`, `CLAUDE.md`, `.claude/skills/catboat/reference/elements.md`):**
  Moved the 233 closed todos out of `todo.jsonl` into `docs/archive/todo-closed.jsonl` (leaving the 23 open items in
  `todo.jsonl`, with `CLAUDE.md` updated so new todo numbers continue past the highest in either file). Archived
  `docs/blank-spec.md` to `docs/archive/blank-spec.md` (and updated the link in `docs/guide.md`). Recorded four
  transform patterns worth weighing under `todo 294` in `docs/deferred.md` (Addendum Q) and added brief semantic
  element guidance to `.claude/skills/catboat/reference/elements.md`.

## [0.4.2] - 2026-12-18

- Reviews 061 and 062 (`feedback/061-d9331f2.md`, `diff` lens on a sealed 0.3.16 store brought to 0.4.1, with its
  addendum; `feedback/062-5fd87c4.md`, `diff` lens on passing `secret` to `database()`):
  - **A store sealed under 0.3.x starts (061 finding 1, 062 finding 1; `src/seal.ts`, `src/forward.ts`):** a store
    sealed from its first start keeps `seal(` and `unseal(` in its `members` view and five triggers (a store sealed
    under 0.4 keeps `encrypt(` and `decrypt(` instead). `fileTables`'s rename of `kept_file` read them before `app()`
    had given SQL the functions, and stopped every start on `no such function: unseal`. `forward(db)` now gives SQL
    the four names (`untold`) until the store is told its secret: a rename finds them, whoever opened the store, and
    a step that asks one for an answer is refused. `database()`, `app()` and `members()` signatures are unchanged.
  - **The sealed upgrade tests start from a sealed store (061 finding 3, 062 finding 2;
    `tests/core/forward-0.4.test.ts`):** `restore()` writes the 0.3.16 dump as a store sealed from the first kept it,
    and names the six views and triggers that say `seal(` and the two that say `unseal(`; the three replacements are
    the whole difference between the schemas of two Blank stores 0.3.16 made, with and without `LINK_KEY`. A new
    test holds a sealed store opened by `new Database` and brought forward by `fileTables`, a name asked before the
    secret is said, a first 0.4 start told the wrong secret and then the right one, and a store as a failed 0.4.1
    start left it. Real sealed 0.3.16 dumps (including cafe, japan and northwind) are tracked in todo 298.
  - **A store 0.4 has opened doesn't go back (061 finding 2, 062 finding 3; `docs/guide.md`):** the guide says so
    beside its advice to keep a copy: 0.3.16 runs its steps again, may stop on one, and leaves both step tables
    either way. `history()` is left as it is.

- **Fenced remote snapshot persistence (`src/snapshot.ts`, `package.json`):** Added standalone `openSnapshotStore()`
  and `gcsObjectStore()` (`catboat/snapshot`) using Bun built-ins only (`bun:sqlite` `serialize`/`deserialize` and
  `fetch`). Acquires an exclusive `store.lease` with a hard renewal deadline timer, lands a takeover barrier `PUT` on
  `store.sqlite` so delayed writes from an old owner fail with 412, runs synchronous mutations on deserialized staging
  copies before swapping `db`, handles ambiguous `PUT` outcomes with backoff retry and abort barriers (never claiming
  rollback when unsettled), caches metadata-server OAuth tokens, and uses GCS JSON API `uploadType=multipart` with
  `ifGenerationMatch` and `metadata.opId`. Added `tests/core/snapshot.test.ts`; wiring into `write`, `sign-in`,
  `files`, and assembly approval is tracked in todo 297.

- **Shared Preview + MCP trial ID (`src/catboat.ts`, `src/assemblies.ts`, `src/mcp.ts`, `src/an-assembly.ts`, `src/app.ts`, `src/page.css`, `examples/blank/server.ts`):**
  Added an optional `relay` callback on `catboat()` (replacing `server.publish`) and exposed `s.current(ws)`. Active
  Preview copies now carry a UUID `trial` ID shown in a collapsible `Agent` disclosure in the preview bar (stripped
  before posting to the sandboxed iframe and cleared when closed). Passing `preview: a.preview` to `app()`/`mcp()` adds
  an optional `trial` argument on document tools so a member's still-authorised agent can read and edit that exact
  private copy with live relay back to the preview frame. Consolidated trial doc-refusal rules (`trialRoot` /
  `trialRefuses`) in `src/assemblies.ts` so both Preview and MCP block `assemblies`, `assemblies/*`, and writes to
  `members`/`members/*`, while excluding file passes and live `store` image blocks. Closing the frame, closing the
  socket, revoking the agent link, changing the draft, or approving another assembly ends access. Updated
  `docs/spec.md`, `docs/live-document.md`, `src/assemblies.md`, and added `tests/blank/shared-trial.test.ts` (CB-02).

## [0.4.1] - 2026-12-18

- **Load browser modules without macros (`src/browser-modules.ts`):** Removed the `with { type: "macro" }` import
  (and `src/browser-sources.ts`), reading the browser `.ts` sources from disk beside `src/browser-modules.ts` at
  startup instead. Bun forbids executing macros inside `node_modules`, which stopped consumers such as
  `blueshed/blank` from starting on `v0.4.0`. Added a regression test checking every `src/` and `examples/` file
  with `macro: false`, and reopened todo 293 for single-binary browser-module embedding without macros.

## [0.4.0] - 2026-12-18

### From 0.3.16 (breaking changes)

- **Imports & server setup:** `catboat/door` → `catboat/mcp` (`door()` → `mcp()`, `{ said, named }` →
  `{ instructions, named }`); `app(db, sql, { root, guest, owner, ... })`, `route({ places, home, beside, opened })`,
  and `Thing.edits({ field, name, read, shown })` take options objects; `carried` → `guest`, `said` → `owner`.
- **Web components & CSS:** `Thing` field attributes moved to `data-*` (update CSS `[field]` selectors to
  `[data-field]`); `Thing.names()`/`named()` → `setName()`/`nameOf()`; `typed` removed (use native `<form>` + `sent()`);
  stored assembly scripts are served as native browser ES modules via import maps (`/_catboat/*`, `/code/v/*`).
- **SQLite tables, links & files:** Internal tables are prefixed `catboat_*` (`catboat_forward`, `catboat_link`,
  `catboat_file`, `catboat_sweeping`, `catboat_assembly*`, `catboat_trail`, `catboat_present`); `link` views expose
  `(token, who, agent)`; file fields and routes use `file:<sha256>.<ext>`; tables and seeds belong in run-once
  migrations while `members()`/`app()` SQL holds views and triggers only (`remade()`). Existing 0.3.16 stores are
  brought forward automatically on startup.

- **SQLite <3.50 standalone CLI compatibility (`src/assemblies.rules.sql`, `src/assemblies.ts`):** Replaced the
  dynamic expression inside `raise(abort, …)` in `catboat_approve_assembly` with literal `raise(abort, '…')` clauses
  (enriching the approver names in `assemblies.serve()`) so unencrypted stores open cleanly in standalone `sqlite3`
  CLIs prior to SQLite 3.50 (such as Ubuntu 24.04's SQLite 3.45).
- Review 060 (`feedback/060-397a18d.md`, pre-release `diff` review): all code & doc findings mended:
  - **Disable JS macro execution (`src/assembly-sql.ts`, `src/assemblies.ts`):** Configured `jsValidator` with Bun's
    native `new Bun.Transpiler({ loader: "js", macro: false })` so `scan()` and `transformSync()` reject every macro
    form (`with { type: "macro" }`, `assert { type: "macro" }`, `macro:` specifiers, and escaped forms) without
    evaluating them on draft or upgraded JS, moved `faults()` into the isolated trial subprocess, and ran the trial
    worker from `tmpdir()` with `--no-env-file` and `env: { CATBOAT_TRIAL: "1" }`.
  - **Instruction merge column parser (`examples/assemblies/as-code.ts`):** Replaced regex key matching with a top-level
    comma-splitting `SELECT` projection parser (`staticInstructionKey()`) handling inline comments, commas inside
    earlier columns (`coalesce(...)`), `distinct`/`all`, aliases (including single-quoted aliases), parenthesized
    literals, `collate`, `cast(... as text)`, and SQLite double-quoted literals so restricted same-name branches are
    refused instead of widened.
  - **Preview iframe navigation guard & deferred note (`src/an-assembly.ts`, `docs/deferred.md`):** Clarified CSP scope,
    tore down the preview frame on any `load` after its initial `srcdoc` load, and documented browser self-navigation in
    `docs/deferred.md` (Addendum P).
  - **MCP 2025-06-18 headers (`src/mcp.ts`, `docs/guide.md`):** Added `400` on unsupported `MCP-Protocol-Version` and
    `403` on cross-origin browser `Origin` headers.
  - **Upgrade checklist & todos (`CHANGELOG.md`, `todo.jsonl`):** Added the `From 0.3.16` checklist above and refreshed
    stale summaries on open todos `247` and `285`.
- Review 059 (`feedback/059-5f0ffe8.md`, `size` lens comparing `v0.3.16` to `5f0ffe8`): `src/` grew 7,025 → 8,737 lines
  (+24.4%, +16.7% excluding the 540-line 0.3.16→0.4.0 upgrade block), `examples/` shrank 14,584 → 13,995 lines (−66 lines
  across continuing examples), and `tests/` grew proportionately (15,776 → 19,786 lines, ratio 2.25 → 2.26). No
  pre-release trims or new todos recommended.
- Review 058 (`feedback/058-f569ac8.md`, `delete` lens on 0.4.0): all 6 findings mended:
  - **Stale doc and comment references (`CLAUDE.md`, `docs/guide.md`, `docs/deferred.md`, `.claude/skills/catboat/reference/`,
    `src/files.ts`, `examples/assemblies/as-code.ts`):** Updated remaining references from `read_skill`, `catboat/door`,
    `src/door.ts`, `door(s, ...)`, `{ said, named }`, and `catboat/script` to `read_instructions`, `catboat/mcp`,
    `src/mcp.ts`, `mcp(s, ...)`, and `{ instructions, named }`.
  - **Browser module registry & build cleanup (`src/browser-modules.ts`, `src/assemblies.ts`):** Replaced duplicate
    `IMPORT_MAP_ENTRIES` URLs and unused `sources` override with a single `PUBLIC_MODULES` list and local `BuiltModule`
    type.
  - **Shared helpers (`examples/assemblies/`, `examples/japan/`):** Reused `past()` from `src/sql.ts` inside
    `examples/assemblies/as-code.ts`, shared `callTool()` across all five assembly writers (`lists`, `japan`, `northwind`,
    `aisles`, `tasks`), and shared `wireDeckView()` in `examples/japan/components/japan-map.ts` across `page.ts` and
    `deck.ts`.
- Review 057 (`feedback/057-52672b5.md`, `diff` lens on stage 9): all 9 findings mended:
  - **Instruction merge safety (`examples/assemblies/as-code.ts`):** Forward quote- and comment-aware SQL scanning prevents
    internal comments from swallowing `where` clauses; `mergeInstructions()` only replaces exact unconditional generated
    branches for the incoming key, keeps computed keys intact, and refuses to overwrite custom/restricted same-name
    branches.
  - **MCP image bounds, error isolation, schemas & annotations (`src/mcp.ts`, `src/files.ts`):** `read_doc` shares `.sweeping`
    lookup via `openKept()`, streams image reads with immediate reader cancellation on overflow (`1 MiB` per image, `2 MiB`
    aggregate, `8` object attempts max), isolates per-image read failures without leaking backend errors, allows
    `fields: null` in write-tool `outputSchema` for removals and vanishing edits, and omits `destructiveHint: false` on
    unconstrained `add_thing`/`edit_thing` writes.
  - **Northwind cycles, Bookings wall-clock validation, and public file revalidation (`examples/northwind/northwind.sql`,
    `examples/assemblies/bookings/`, `src/files.ts`):** Added `employee_no_insert_cycle` `after insert` trigger to refuse
    multi-row insert cycles alongside updates; normalized Bookings checks with `'+0 minutes'` and null-safe `is` so `24:00`,
    `24:30`, invalid months, and missing/null timestamps are refused on both views and new tables (existing tables are
    protected on subsequent writes via view triggers); implemented quote-aware RFC 9110 weak `If-None-Match` (`*`, `W/`,
    lists), `HEAD`, and filename-sensitive ETags for public files.
- Stage 9 of 0.4.0 (todos 154, 276, 277, 278, 290, 291, 292 fixed):
  - **MCP spec alignment (`src/mcp.ts`, `src/app.ts`, todo 277):** Added MCP tool `annotations` (`readOnlyHint`,
    `destructiveHint`, `openWorldHint: false`), `outputSchema` and `structuredContent` alongside `content` text blocks,
    HTTP `404` on unknown/revoked `/mcp/:token` paths, and bounded `image` content blocks (up to 1 MiB each) in `read_doc`
    when a doc holds image files.
  - **Public file revalidation & automatic `#no` (`src/files.ts`, `src/said.ts`, todos 276, 278):** Files served to
    `anyone` now answer `cache-control: no-cache` with an `ETag`, `HEAD`, and `304 Not Modified` on `If-None-Match` (revoked
    public files still stop serving immediately). `say()` now creates `<p id="no" role="status">` when absent.
  - **Example correctness & instruction safety (`examples/assemblies/`, `examples/northwind/`, todos 154, 290, 291,
    292):** `mergeInstructions()` preserves existing `doc_instructions` branch conditions (`where`/`join`) verbatim
    when patterns, Tasks, or Aisles add their words (refusing unsupported or conflicting restricted SQL instead of widening
    restricted branches); Aisles updates agent instructions for grouping and ungrouping; Bookings validates real calendar
    dates and wall times (`strftime(..., '+0 minutes')`) on insert and update; Northwind's `below` CTE uses `union` and
    table triggers refuse direct update and multi-row insert reporting cycles.
- Review 056 (`feedback/056-864a057.md`, `diff` lens on stage 8): all 12 findings mended:
  - **Immutable versioned snapshots (`src/assemblies.ts`):** `/code/v/:version/:name` rejects nonexistent future
    versions (`version > maxVersion` → 404) and resolves absent/tombstoned names to the exact first approved non-empty
    assembly after `version` (`firstAfter`, `private, max-age=31536000, immutable`), preserving immutability across
    hot-append, delete-then-restore, and concurrent replacement races.
  - **Coherent guest reconnects & failed-prefix reloads (`src/code.ts`, `src/assemblies.ts`):** Pins guest `codePass`
    on first module load and triggers a coherent single reload if a reconnected socket rotates `codePass` or if a plan
    appends onto a failed module prefix; renews expired socket `codePass` tokens cleanly.
  - **Explicit pass scopes (`src/files.ts`, `src/assemblies.ts`):** Every pass carries `scope: "file" | "code" | "try"`
    so door file passes are rejected on `/code/p/` & `/code/try/`, live code passes are rejected on `/file/` &
    `/code/try/`, and try passes remain copy-bound.
  - **Per-draw Preview channel & pure-JS SHA-256 (`src/an-assembly.ts`, `src/relay.ts`, `src/frame.ts`):** Binds both
    directions of the Preview iframe relay to a fresh per-draw `data-draw` nonce, computes the CSP import-map SHA-256
    synchronously in pure JS so plain-HTTP LAN origins work without `crypto.subtle`, disables list-row Approve while
    pending or failed, labels Preview order accurately as plan load order, installs frame monitoring before dynamic
    bootstrap imports, rechecks `pendingOpens()` and `planGeneration()` at idle for slow docs opened during module
    evaluation, and catches missing `<*-page>` elements regardless of script filename.
  - **Trial library export checks & chunk-safe `/_catboat/` caching (`src/assemblies.ts`, `src/browser-modules.ts`):**
    `faults()` links against the embedded `catboat/*` sources so missing or retired library imports (e.g. `typed`) fail
    on the copy; `/_catboat/*` serves hashed chunks as immutable and stable entrypoints with `public, no-cache` +
    `ETag`/`304`, clearing cached build promises on transient failure.
  - **Scoped & validated retained JS/CSS upgrade (`src/assembly-sql.ts`):** Scopes doc field names per assembly,
    rewrites only custom-element/host CSS selectors (supporting spaced operators) and `this.getAttribute`/`hasAttribute`
    reads without touching native HTML attributes, refuses ambiguous selectors/non-`this` reads, strips comments before
    scanning, preserves aliased `typed as <name>` and existing `catboat` bindings, handles any-order options `route()`,
    and syntax-validates carried modules before committing.
- Stage 8 of 0.4.0 (todos 243, 248, 258, 272, 288, 289, 293 fixed; preview check part of 271):
  - **Native browser ES modules & versioned snapshot routes:** Deleted the regex module parser (`src/script.ts`),
    `new Function()` script runner, and global `catboat`. Stored web components now run as native browser ES modules
    served from immutable version-snapshot URLs (`/code/v/<version>/<name>` with live hot-append fallback when a new
    script joins an open page, `/code/p/<pass>/v/<version>/<name>` for `?link=` guest pages via socket `codePass`, and
    `/code/try/<pass>/<name>` with CORS + `no-store` for Preview). Library modules and `frame.js` are bundled once in
    memory (`src/browser-modules.ts` + build-time `src/browser-sources.ts` macro) and served at `/_catboat/:name` via
    an import map, working identically in dev and `bun build --compile` single binaries with zero disk access (verified
    end-to-end with a compiled `blank` binary). Trial static checks use `Bun.Transpiler().scan()`, cycle detection, and
    in-memory `Bun.build()`, supporting default imports/exports, namespace imports, re-exports, and `import` inside
    template strings.
  - **Hardened Preview frame & pending-trial progress:** Preview (`src/an-assembly.ts`) renders in an opaque-origin
    `<iframe sandbox="allow-scripts allow-forms">` with a strict CSP (`default-src 'none'`, hashed import map,
    `script-src` restricted to `/_catboat/` and `/code/`, host stylesheets loaded by `<link>`, images/media restricted
    to `/file/` and `data:`, `connect-src 'none'`, `form-action 'none'`). Opening Preview while a draft's store trial
    is pending shows progress and disables Approve until settled; `src/frame.ts` installs `Relay` before dynamically
    importing `catboat-doc`, awaits both `opened` and module settlement, and reports undefined `<*-page>` elements.
    Verified in headless Google Chrome across hot-append (`desktop` + `words` without reload), `/dungeon`, script
    replacement reload, relative ES imports in Preview, and CSP blocking external `fetch()`.
  - **Retained 0.3.16 JS/CSS upgrade carry (`todo 288`, review 055 finding 1):** `upgradeRetained()` in
    `src/assembly-sql.ts` pre-flight refuses un-carriable pre-0.4 JS/CSS (`lightsail`, `Thing.names()/named()`,
    positional `route()`, positional `edits()`) before mutating, and automatically carries retained 0.3.16 `typed`
    imports (local shim), global `catboat`, bare `getAttribute`/`hasAttribute` doc field reads, and CSS `[field]`
    selectors to `data-*` — verified live against `store-0.3.16.sql` on `blank()`.
- Review 055 (`feedback/055-1599270.md`, `diff` lens on stage 7): findings 2–8 mended (finding 1's retained JS/CSS
  upgrade handling remains tracked on open todo 288 for stage 8):
  - Socket writes now require explicit `fields` and reject unknown top-level keys (`id`, `body`, etc.) before dispatch
    so a legacy/malformed edit can never become an empty insert (`src/catboat.ts`).
  - `examples/assemblies/lists.ts` strips multi-line `<input\n id="new-link">` invitation forms from Blank's Lists
    assembly and tests assert neither `new-member` nor `new-link` survives.
  - Updated MCP-served skill references (`.claude/skills/catboat/reference/{elements,page-and-routes,patterns,server,members-and-links}.md`),
    `docs/guide.md`, and `README.md` to match Stage 7's `data-*`, shared observer, `<form>`, `route()`, `app()`,
    `guest`, and `catboat/mcp` APIs.
  - `src/thing.ts` isolates `changed()` and `render()` exceptions per component (logging and dispatching `ErrorEvent`
    so Try preview frames still capture faults while sibling updates proceed) and drains pending `MutationObserver`
    records before flushing so connect + synchronous attribute writes coalesce into a single render.
  - `src/files.ts` uses `guest ?? s.guest()` so an explicit `guest: false` opts out even after a guest page registers.
  - `src/attrs.ts` deduplicates case-colliding field names last-wins so server HTML and live DOM updates match.
  - `tests/dom.ts` checks HTML implicit-submission rules (`canImplicitSubmit`) before dispatching `submit` on Enter, and
    `tests/bench/observer.ts` provides a reproducible Chrome benchmark with render counts (`tests/bench/results.md`).
- Stage 7 of 0.4.0 (todos 249, 251, 252, 254, 260, 267, 274, 281 fixed; non-stored JS/TS APIs part of 253 and forms
  part of 284):
  - **DOM `data-*` fields & single shared `MutationObserver`:** Every server field now maps to `data-<field>` (`key`
    stays `key`, removing the `on*`/`key` exclusions in `src/attrs.ts` and the `drawn` WeakMap in
    `src/catboat-doc.ts` — stale `data-*` attributes are removed while non-`data-*` attributes stay untouched). `Thing`
    watches every connected instance with one shared `MutationObserver` per `Window`, flushing all dirty elements once
    per microtask batch with a `changed(name, was, now)` hook and no `observedAttributes` on any `Thing` subclass.
    Benchmarked in headless Chrome before building (`tests/bench/results.md`: 1,000 things 29.9 ms vs 30.5 ms = 0.98×;
    5,000 things 29.6 ms vs 30.0 ms = 0.99×).
  - **Native `<form>` submissions & shadow `[hidden]`:** Removed `typed()` from `catboat/thing`; replaced all call sites
    in `src/` and `examples/` with `<form>` + `submit` + `required` + `FormData` + `sent()`. Added
    `<style>[hidden]{display:none!important}</style>` to `Thing`'s shadow root and removed all six per-element copies.
  - **Unified library TS APIs:** Renamed `catboat/door` (`src/door.ts`) to `catboat/mcp` (`src/mcp.ts`, export
    `mcp(s, instructions, file)` at `/mcp/:token`), `carried` to `guest` (`<catboat-doc guest>`, `s.page(..., { guest: true })`,
    automatically inherited by `files()` — fixing Japan's guest-photo 401), `members` option `said` to `owner`,
    `Thing.names`/`named` to `setName`/`nameOf`, and switched `app()`, `route()`, `Thing.edits()`, and `blank()` to
    options objects (`app(db, sql, { root, secret, owner, signIn, trail, files, mcp })` auto-wires trail, files, and
    MCP into `s.routes`). Added `doc.add(kind, fields, by?)`.
  - **Removed legacy shims & fixed README SSR phrasing:** Deleted `renamed()` / `lightsail` rewrites, the old
    `"id" in m || "body" in m` socket shim, `a-leftover` (pre-0.4 `.html`/`.md` leftovers are now refused on upgrade),
    and `blank:forward`; updated `README.md` to describe pre-filled `<catboat-doc>` elements rendered once in the
    browser by Web Components.
- Review 054 (`feedback/054-567a749.md`, `diff` lens on stage 6): all 8 findings mended:
  - Waiting DDL-only `.sql` files whose name is currently live keep `name = ''` in `catboat_assembly_code` alongside
    `<stem>.migration.sql` so approving removes old live views/triggers and reverting restores them.
  - Pre-0.4.0 stores containing any existing `*.migration.sql` file (live, waiting, or historical) are refused upfront
    before mutating because `*.migration.sql` becomes run-once in 0.4.0.
  - Rewritten waiting drafts (split DDL or renamed `*.step.sql` / `skill.sql`) advance `draft` and clear
    `catboat_assembly_seen` so stale `{ draft, version }` approvals and Try previews are refused.
  - Lost-instructions reporting parses static literal keys directly from `doc_instructions`'s 4th (`key`) projection,
    preventing unrelated CSS/SQL comments from disclosing dynamic row keys.
  - Retired 0.3.x SQL detection in `upgradeRetained()` uses SQL tokenization so quoted identifiers (`"doc_skill"`,
    `"link" ("token", "who", "label")`) and aliased joins (`from "member_links" m`) are caught.
  - `past()` in `src/sql.ts` refuses unclosed `'`, `"`, `` ` ``, `[`, and `/*` tokens so a file cannot consume the next
    file when concatenated; `remadeHead()` refuses non-`main` schema qualifiers (`temp.v`, `"temp".v`, `[temp].tr`) on
    views and triggers.
  - Stripped approved tables record `assembly <id>: <name> (tables)` in `catboat_forward`, and `blank:out` checks those
    records so upgraded step-free stores with stripped DDL are refused for file export.
- Stage 6 of 0.4.0 (todos 265, 268, 269, 270, 273, 287 fixed; stored names part of 253, retained SQL part of 288, and
  single-binary trial worker part of 293):
  - Assemblies now use `draft`, `version`, `tested`, `fails` (`null` pending, `0` passed, `1` failed), `seen`,
    `*.migration.sql`, `instructions.sql`, `{ approve: { draft, version } }` (rejecting omitted, `null`, non-object,
    stale, behind, pending, failed, or edit-combined writes), and `{ revert: 1 }` (rejecting non-1 or combined code).
  - `doc_assemblies` returns `code` and `replaces` as real JSON objects and `a-plan` returns `scripts` as a real JSON
    array, giving read-write symmetry (`{ code: read.fields.code }` is unchanged, single-file edits merge, `null` drops
    a file from the draft, `""` removes a live file on approval).
  - Renamed MCP tool `read_skill` to `read_instructions` and doc `skill` (`doc_skill`) to `instructions`
    (`doc_instructions`) across core, examples, tests, docs, and skills.
  - Removed the transitional `retained` bypass in `src/sql.ts` and enforced per-file `remade()` validation on every
    live assembly `*.sql` file in both trials and approvals (review 053, finding 6); split all example assembly tables
    and indexes into `*.migration.sql` files.
  - Extracted shared trial, guard, and upgrade logic into `src/assembly-sql.ts` (`src/try.ts` is now a 5-line
    entrypoint), replaced manual timeout kills with native `Bun.spawn` `timeout` + `SIGKILL`, added single-binary
    `CATBOAT_TRIAL=1` trial worker support (`/$bunfs/`), scoped `health()` in trials to app doc views and modified
    built-ins (omitting unmodified built-in noise), and added safe lost-instructions reporting (`instructions no longer
says: ...`, redacting non-literal keys).
  - Added atomic `upgradeRetained()` migration for 0.3.16 stores: pre-flight scans every live, waiting, and
    historical/revert-reachable assembly before mutating, refusing filename collisions, retired 0.3.x SQL (`member_link`,
    `link (..., label)`, `member_links.label`, `doc_skill`, etc.), and unclassified DDL with an actionable report, while
    splitting proven `create [unique] table/index if not exists` statements and renaming `*.step.sql` / `skill.sql`.
  - Recorded the multi-view `doc_instructions` alternative in `docs/deferred.md` (O).
- Review 053 (`feedback/053-e0133f1.md`, `diff` lens on stage 5): findings 1–5 and 7 mended (finding 6's per-file
  assembly boundary tracked on open todo 265 for stage 6). Japan and Northwind now distinguish an existing store
  (including an empty one whose starter rows were deleted) from a new store before creating tables, atomically
  recording the seed step on upgrade while keeping a failed fresh seed retryable; `members()`, `app()`, `trail()` and
  `remake.parts()` enforce `remade()` on public SQL callbacks as well as strings (leaving only an internal transitional
  marker for retained assembly SQL until stage 6); `remade()` accepts only persistent views and triggers so temporary
  objects cannot survive a remake; schema equivalence compares `pragma_table_xinfo`, all index origins/columns/sort
  direction/collation/partial predicates, grouped foreign keys, triggers and behavioural constraint writes (plus a
  negative check that detects a lost rule); static-app tests exercise 0.3.16 upgrades, empty-store upgrades, seed
  rollback/retry, and persisted `default` token generation across plain, encrypted and legacy `seal(...)` stores; and
  `docs/guide.md` documents that `blank:out` refuses stores with steps.
- Stage 5 of 0.4.0 (todo 265, library and static-app half): added `remade()` in `src/sql.ts` to validate that
  every-start SQL contains only top-level persistent `create`/`drop` statements for views and triggers (properly
  skipping trigger bodies including `case ... end`), and enforced it on library modules and static apps. Split library
  tables and indexes (`members`, `assemblies`, `trail`, `files`) and static app tables and seeds (`lists`, `cafe`,
  `northwind`, `japan`) into run-once `forward()` migrations; updated `examples/assemblies/{lists,northwind,japan}.ts`
  to import `<app>.tables.sql` directly without regex extraction; and added fresh-vs-upgraded 0.3.16 schema metadata
  and constraint-behaviour equivalence plus static-app upgrade and restart/no-reseed tests in
  `tests/core/forward-0.4.test.ts`.
- Review 052 (`feedback/052-03b69b5.md`, `diff` lens on stage 4): findings 2–10 mended (finding 1 tracked on open todo
  288 for stage 6). `present` migration now requires both the exact 0.3.x shape (`who not null primary key without
rowid`) and an existing pre-0.4 member store (refusing ambiguous bare tables and leaving app `present (who)` tables
  untouched); `checkNames()` validates `catboat_*` case-insensitively with object kind and owned-table columns, checks
  `members`/`approvers`/`auditors`/`trail`, runs inside trial workers (`src/try.ts`), and bare `catboat()` checks
  `link (token, who, agent)`; `linkTables()` explicitly excludes `catboat_session`; `plain()` handles case-insensitive
  and spaced calls and runs on unencrypted assembly steps; `copy()` clears both `catboat_trail` and historical
  `trail_entry` (todo 295 fixed); the café withholds customer links from front-of-house agents (todo 296 fixed);
  `src/door.ts`'s `file_path` description advertises the full `file:<sha256>.<ext>` name; and the upgrade harness runs
  in Blank's production startup order alongside Lists upgrade recovery tests.
- Stage 4 of 0.4.0 (todos 245, 259, 261, 262, 263, 264, 266, 275 fixed; SQL `encrypt`/`decrypt` part of 253):
  internal catboat tables, views, triggers, indexes and temp tables are now prefixed `catboat_*` (with migration steps
  from 0.3.16), while `member` and shared views (`asks`, `member_links`, `link`, `members`, `approvers`, `auditors`)
  stay unprefixed and are validated at startup alongside rejecting unknown `catboat_*` app objects. `catboat_link`
  uses `autoincrement` and column `member`; `member_links` and `link` use `(token, who, agent)` with `link` created
  last (`create view if not exists link`) so apps need no `drop view if exists link`; rotating a link writes
  `{ replace: 1 }` in place (`path` is read-only) so `agent/<id>` stays stable. Encryption adds SQL `encrypt()` and
  `decrypt()` (keeping `seal`/`unseal` aliases) and enforces encrypted writes via temp triggers on every table behind
  `link` (excluding `catboat_session`), keeping unencrypted databases plain SQLite (verified with standalone `sqlite3`
  on an upgraded 0.3.16 store). File names use one `file:<sha256>.<ext>` form across `catboat_file`, `/file/<name>`,
  `doc.href()` and the door while keeping `<sha256>.<ext>` behind physical storage, `PUT` answers `201` with
  `Location: /file/file:<sha256>.<ext>`, and `fileTables(db)` lets `examples/lists` enforce
  `item.file references catboat_file (name)`.
- Review 051 (`feedback/051-6848607.md`, `diff` lens on stage 3): both findings mended. `docs/guide.md` now shows a
  guarded `forward()` step and notes the pre-0.4 fresh-store guard obligation (todo 265), and
  `tests/core/forward-0.4.test.ts` covers rollback and recovery when bootstrap copying fails mid-transaction (todo 286).
- Stage 3 of 0.4.0 (todo 286 fixed; runner half of todo 265): `forward()` bootstraps a single `catboat_forward`
  history table atomically from `brought_forward` (preserving step names and timestamps, refusing a store with both
  tables), exports `record()` so assembly steps and trials write to the same history, and runs every guarded step once
  on every store including fresh ones. `docs/guide.md` and the server reference document `catboat_forward` and the
  0.3.16 upgrade boundary; `tests/core/forward-0.4.test.ts` covers all five starting states, failed-step rollback and
  recovery, assembly step recording, and sign-in with an existing 0.3.16 session.
- The 0.4.0 upgrade's harness (review 046, findings 3 and 14, and its minimum migration acceptance tests):
  `tests/core/before/store-0.3.16.sql` is a store as 0.3.16 left it (members, an agent member, agents' links and
  one past its end, an account and a session, approved, replaced, taken-away and waiting assemblies with a step, a
  file a note holds, and the trail), and `tests/core/forward-0.4.test.ts` starts it, fresh stores, the same with its
  links sealed, and without the trail and files and then with them, each twice, as strict as Linux: whole, no row
  pointing nowhere, every view read, no step run or recorded twice, each caller reading, writing and refused as
  before, and the file a note holds let out after each start. A take-back reaches 1's code past 3, and old.css past
  2 on the store as 2 left it. Sign-in by an account and a step that fails are still todos 286 and 288's. The stages
  of 0.4.0 that change the store add to it.
- Todo 206 fixed: a delayed turn checks the open pages once, before its views, and marks what changed if anyone left,
  where it checked them once for each view. `bun run bench presence --file` has the provider read a file at each
  check: a server write seen through ten views by 256 pages made 2,560 checks after its answer, and now 768 (the pages
  once for each of three 10 ms turns), 2,816 to 1,024 in all, and its last change arrived at 35.00 ms where it was
  54.82. The bench says the fewest and most checks later where runs take different numbers of turns.
- Todo 244 fixed: a write the store has kept is answered done, never refused, whatever telling it meets. A view whose
  query fails is logged by name and its docs are left behind, not stamped as asked, while other views' docs are told;
  the next write asks it again, and a delayed turn at the same write doesn't. What the turns after a write and
  the tick ask logs what fails and goes on, where an error there ended the process.
- Todo 246 fixed: a server told to stop by SIGTERM (a deploy, `bun --watch`) or SIGINT takes its stores' `.pid` away,
  as one that exits does.
- Review 050 (`feedback/050-7581167.md`, `diff` lens on stage 2): all seven findings mended. Finding 1: a view that
  fails is left out of a delayed turn only at the gen it failed at, so a write that mends it while a turn waits is
  told by that turn. Finding 2: docs asked and not kept by the store's transaction, or not all published, are put back
  behind as they were, and the next tick asks again. Finding 3: a pass that fails is owed to the next tick, a second
  later, not given up or spun on; a page whose link can't be checked is closed to come back (1011), and the other pages
  are told. Finding 4: the upgrade harness keeps every trail entry, so it neither ages out nor leaves an hourly sweep
  running. Finding 5: the harness takes no AUTH from the process, walks each caller's permitted and refused writes,
  fetches the file after every start, sealed too, compares both assemblies' code, and takes 2 back to reach old.css,
  then starts again; the line above says only what it holds. Finding 6: a signal takes away only this process's own
  `.pid`s, then leaves what follows to an app that listens for it, or, with none, gives the signal again so the
  process ends as the signal ends it, not with exit 0. Finding 7: the test of one check a turn sets the clock, and
  counts the checks of one turn and of three.
- Todo 247 (open): the CHANGELOG's first line says catboat; the blank template's `packageManager` and `engines.bun`
  wait for the release.
- Review 049 (`feedback/049-70d3bac.md`, `spec` lens) answers review 046 of the 0.4.0 plan. It measures three of
  046's findings (an approval that names neither number can't be told from one that does; `member` as a view refuses
  an app's foreign key and its trigger; the plan's census of fields doesn't run), and adds: approved code need not be
  translated by reading it as text where its stores are few and known (288); `member` stays a table an app points at
  (259); two of the plan's new names say something else (260); a database brought forward is still read by SQLite
  alone (263); and blank compiled as one program serves its page but not its preview's script (todo 293, open).
- Todo 294 (open): a write is to be a JSON Patch (RFC 6902), from a page and at the MCP endpoint alike, where it is a
  message of catboat's own whose edit is a merge (RFC 7396, by SQLite's `json_patch`, which stays as how the library
  may apply one). It changes what runtime 6 to 8 give and take, so the spec says it first, with what is still to
  settle named on the todo. Todo 287's approval is then the patch's `test` of the draft and version shown; its shape
  `{ approve: { draft, version } }` stands until 294 is built.

- Review 048 of the example assemblies opens todos 290–292. Adding a pattern can widen the audience of
  existing instructions, Bookings accepts impossible dates, and Aisles leaves agents with the old item description.

- Review 047 (`feedback/047-de4b685.md`, `diff` lens on spec's retirement): both findings mended. Finding 1: the
  agent member's badge, tested only by spec's page, is tested again in core's member test: an agent invited is drawn
  with the label `Agent` and a drawing apart from a person's, and its name copies its whole `/mcp/` link and says so.
  Finding 2: todo 282 notes that eight observers remain in `examples/` and the joins left are Northwind's; todo 285
  says it is the runnable references to `examples/spec` that went, not the historical ones.
- `examples/spec` is retired (review 046, finding 19): it repeated lists' shape, and its tests, `bun run spec` and
  `SPEC` go with it. Coverage of `src/` stays whole without them. Deferred 24 no longer applies, and 83 keeps only
  Northwind's datalist. The dungeon is promoted: `bun run blank:dungeon <door>` writes it into blank, and the README's
  examples are split into apps built in code and apps grown in blank. The guide, `CLAUDE.md` and `.env.example` name
  japan (`JAPAN`). Todo 285 stays open for the rest; todo 288 notes the inventory of the local blank store (no code)
  and of `examples/assemblies`.
- Review 046 (`feedback/046-b40ad77.md`, `spec` lens on the 0.4.0 plan): todos 286 to 289 open. `docs/spec.md`
  adds the breaking-release rule; 0.4.0 targets upgrades from 0.3.16 databases, keeps `member` as a real shared table,
  uses `file:<sha>.<ext>` publicly with existing physical storage keys behind the adapter, adopts
  `{ approve: { draft, version } }`, and retires `examples/spec` first.
- Todo 285 open: align the examples portfolio with current capabilities (`sort`, public `anyone` and named file downloads, `catboat/trail`, `AUTH` sign-in, presence, `blank` assemblies showcase, and `japan` in `docs/guide.md`) and resolve `spec`'s overlap with `lists`.
- The guide and the door's modelling and patterns references show how a command can join an open desktop.
  A story test counts words in an unfinished note across approval and checks the command again on a fresh page.
- Review 045 records a preview reporting failure while the revised draft is still being tried (todo 258 open).

- Review 044, of each layer against the platform's own way (`approach`): todos 248 to 254 open. A script kept in the
  store is read by a reader of catboat's own where the browser has modules (248, deferred 82 brought back); a field
  named as one of HTML's own attributes acts as it, and nothing says so (249); a holder says again what it holds
  (250); a field left out of `observedAttributes` never draws its thing again, and nothing says so (251);
  `typed()` beside a form's submit (252); catboat's own words in a builder's references (253); and the README's
  "server-side rendered" (254). Each todo says its direction: a field as a `data-` attribute, a thing drawn again
  when any of them changes, and a form in place of `typed()`, as one change (249, 251, 252); a script kept in the
  store as a module the browser reads (248); a holder naming what it holds by kind and key (250); one word for one
  thing in the guide and the skill (253); and the README saying what arrives (254). Read after for the same fault
  elsewhere: the tables a view's part reads are worked out from SQLite's bytecode where `tables_used()` says them
  (255, open); what is known only by an error's words is a limit kept (`docs/deferred.md`, N, 256); and the skill's
  references are trimmed by pattern before the door says them (257, open).
- Review 044, part two: the same question asked of who's in, the building loop, files, the trail, the door, the
  server's own interface, the five apps and the builder's references. Todos 259 to 284 open. Names with no fence:
  an app's names share its store with about fifty of catboat's own, to be `catboat_…` where they are catboat's
  alone and listed where an app speaks to them (259), and one name stands for several things in the library's own
  interface (260). Said twice: a table and its step (265), a file's two names (275), an assembly as written and as
  read (269), what joins the trail, files and the door to an app (267), the approval's code and the trial's (273).
  Failing without a word: a link's `label` deciding whose it is (261), the table read for the view (262), a link
  kept unsealed (263), another's words lost from `skill.sql` (268), a page whose names disagree (271), a page with
  no line for a refusal (276), a control `hidden` doesn't hide (281). And the rest: a link replaced by any write to
  `path` (264), a default view replaced two ways (266), a trial's failure said only in a sentence (270), Try's
  frame made from text (272), what a store from before held handled at every read (274), the door beside MCP's own
  (277), a public file sent whole each time (278), the trail's limit and the QR dialog (279), what the shared
  stylesheet asks unsaid (280), two docs joined in script (282), a trigger counting letters and saying each field
  twice (283), and the examples doing one thing several ways (284).
- The words of review 044's finding 6 are settled, on todo 253: where a newcomer arrives with a word, the documents
  and the code use it (database, MCP endpoint, render, migration as a change run once, sign-in link and token, test
  and preview, revert, live, encrypted, the app's version and an assembly's draft, sort order, members, nested with
  parent and child, owner, instructions, guest page); a refusal stays, said once as a validation error; doc, who,
  thing, kind, key and fields stay, each said once with its nearest common word. Nothing is renamed yet: the spec's
  Words, its body and the code change together, in the version that changes what a store keeps.
