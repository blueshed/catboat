# Changelog

What each version of catboat changes, newest first; how a line is written is [CLAUDE.md](CLAUDE.md)'s. Earlier versions:
[0.5](docs/archive/changelog-0.5.md), [0.4](docs/archive/changelog-0.4.md), [0.1 to 0.3](docs/archive/changelog-0.1-0.3.md), and before 0.1.0, day by day,
[docs/archive/history.md](docs/archive/history.md).

## [Unreleased]

- **What is open is one short list, `docs/open.md`**, in plain words: 34 faults, and 27 things that could be simpler, by the numbers they had in
  `todo.jsonl`. The spec's picture is drawn from it. Each is still told at length in `docs/archive/todo-open-0.6.jsonl`. The reviews, all
  settled, are in `docs/archive/reviews/`.
- **The code is laid out by feature.** Each feature is one folder of `src/` with a plain name and no folder inside (`undo/`, `trail/`,
  `files/`, `members/`, `sources/`…), with its page elements, its SQL and its PostgreSQL half (`undo.pg.ts`) in it, round a core that is read by
  itself (`core/`). Its tests are in `tests/core/` under the same name. Only where files are has changed: an app imports the same names,
  and stores are as they were.
- **Each feature says what it adds in one file, `feature.ts`**, and an app starts from a list of them (`src/app/features.ts`, and
  `features.pg.ts`). The core makes the list (`makeFeatures`) and names no feature.
- A finished step is reviewed by two passes, in place of the `reviewing-catboat` skill's five lenses: the `red-pass` skill finds what is
  wrong, and `green-pass` what can be taken away. Each runs once for a step, and mends have one look (`CLAUDE.md`, A finished step is
  reviewed). What isn't mended is a todo.
- Files of `src/` that were only read together are one file: 249 files are now 189, with those that say what a feature adds.
- **What is new in a doc is worked out in one way.** The server keeps what a page was last told of each doc, as the text its view
  answered, and compares that with what the view says now: flat or with things inside things, told or answered to a write, by the same
  code (`src/core/compare.ts`). Before, it kept hashes, and had four ways. A write to a doc of 100 things held by another takes less than
  half the time to tell (4 ms to 50 people, where it took 13 ms); other docs take about as long as they did. An open doc of 100 short
  things takes about a third of the memory once nothing is being written. One that only its own person sees takes about as much as its
  text is long, which is more than before where that is long: 200 KB for 100 texts of 2 KB, where it was 35 KB. While such docs are
  written they take more again, as each is held as it was and as it is, for about two seconds: 272 MB at its most for 200 people with
  200 KB each, where it was 58 MB. A `rev` isn't as it was in 0.6.0, so a page open as the server is upgraded is sent its docs whole
  once.
- Two parts of a view that swap what they say of one thing are told (todo 687), and a new thing goes to its own place where two parts
  give one thing and places are tied (todo 686). Where one part gives a thing twice, what is new in the last of the two is told, as that
  one is drawn; that the two have swapped isn't (todo 692).
- On PostgreSQL a page is closed at the next change once a clock that the app puts on its members' own links has ended its link, as every
  open page's link is looked up at each telling (todo 664).
- A page's first HTML isn't filled with what was written as its person was shut out: who asks is asked again once it is filled (todo 663).
- On SQLite, pages go on hearing of changes after `s.store.mutate` in a transaction of the app's own that is rolled back (todo 688), and
  what code writes in `mutate`, or a sign-in, no longer fails where another connection writes in the middle: that one waits (todo 677).
- On PostgreSQL a doc is told of what only a deferred trigger wrote to it (half of todo 678; the answer to the write is still from before).
- Things that a view's `sort` puts in one place go by their kind and key. PostgreSQL may give them in another order after any write, which
  no page was told of, and a new thing could then be put in a wrong place until the page was loaded again. **Things in one place may show in
  another order than they did.** An app that wants its own gives each a place of its own.
- In a view with things inside things, where a parent is given twice and only the first of the two holds a child, the child goes from the
  page, as it isn't in the doc read anew. A thing with an empty list is no longer told as changed when another begins to hold things.
- On PostgreSQL, where the SQL of an app's own provider fails for one page, that page alone is closed, and the others are told.
- On PostgreSQL an app's own provider is now asked whose each open page is at each telling, though its `mayHaveEnded` says that no session
  has ended: another server's write may be read before it is heard of. One that makes a query for each page takes longer to tell, 37 ms for 200
  pages where it took 9. `whoAsync` is to ask on the `tx` it is given: on a small pool, another connection may never come free.
- Pages are told what an app's `around` hook wrote round a write that itself changes nothing, on SQLite in this process and on PostgreSQL. In a
  bucket that isn't kept, as before (todo 681).
- On PostgreSQL a view that was made again in work that wasn't kept is no longer read as it was there (todo 683), and an account that
  another program's SQL is taking away makes no session (todo 670).
- An agent whose doc can't be read before its write is told so in plain words, and the log has the database's own (todo 684).
- **A page is sent only what its link opened as that was read.** The open docs are read, and the pages asked after, at one moment of the
  store, and all are told with no wait after it. A page whose session or link ends as the docs are read is closed, and no longer hears one
  change more (todo 668). Before, the pages were checked before the docs were read and again after, and on PostgreSQL each reading was
  compared with the numbers of the writes heard of; all of that is gone. On SQLite, when a write shuts somebody out, that they left is told
  as a change of its own, just after the write's, as it is on PostgreSQL; the two came as one before. An app's own `auth` that answers
  with a promise can't be asked on SQLite as pages are told, as it couldn't in a write: such a page is closed, to come back.

## [0.6.0] - 2026-12-28

- **To upgrade from 0.5: put `await` before `s.read`, `s.write`, `s.open` and `s.list` wherever an app's own code calls them, in its
  tests and scripts too.** The guide lists every call that changed (A database is brought forward). The type check misses a
  forgotten `await` on a write: the code goes on before the write is kept, and a refusal isn't thrown where it is caught: nothing
  handles it, which ends the process. So run Bun's type-aware lint (`typeAware = true` under `[lint]` in `bunfig.toml`), whose `no-floating-promises` finds it,
  and the app's tests. An app that only starts and serves changes nothing.
- **Writes that come at the same moment are told together.** Each server makes all writes one at a time: a page's in its place as it is
  heard, code's as it is asked for, and an agent's once its doc is read. A page's write waits for what the page said before it, such as a
  doc to open, and others may be made before it then, on SQLite too, where it went first in 0.5.1. Those that wait together are told once, so the open docs
  are asked once for all of them, and each is answered only after that. (With more than 32 docs open on SQLite, the rest are told
  just after, as before.) Over real websockets, with 58 pages open on a doc of 100 things and 40 of them writing at once, all are
  done on PostgreSQL in about 0.12 s, where 0.5.1 took about 0.9 s; 40 at once by code take about 0.25 s there, where it took about
  0.9 s. On SQLite, 40 at once by code take a third to a half of the time with 16 to 33 docs open; with more open it's about the same, or
  up to about twice as long where they are for many different people. In a bucket both are about as they were. One write alone by code
  takes about 0.2 ms more on SQLite and in a bucket, as the doc is read before and after it.
- **An app that hears a page's write first (`s.hear`) may wait for any other write**, and only that write waits for the app: it takes
  its place once it has been heard. A write that the app waits for goes before it, by whatever part of the app it is made.
- **`s.write` answers what the write itself changed** in the doc it was written to, where whoever wrote has it open: the doc is read
  before and after, as part of the write. It answered what was told next, which on PostgreSQL could be another server's
  change, or one change told in two steps. What code wrote straight to SQLite just before, and hasn't said (`s.changed()`), is told to the
  pages with the write, and is no longer in its answer. On PostgreSQL what a deferred trigger does comes after, as the write is kept, and is no
  longer in it: the pages are told of it, and an agent or code reads the doc again where that matters (678). Where the doc can't be read just
  then, `s.write` answers nothing of it, as before, and an agent is told that its write is kept and needn't be made again. What it answers of other docs is still what they were told, which may be of a write told
  with it too. An agent is answered with every field as its write left it, and no longer with what a later write made of the others.
- **A view that fails keeps nobody from being told of the others**, though a table that it reads has gone. On SQLite and in a bucket no
  page was told of any write from then on, while one of them had such a doc open. Where it fails for one person alone, the others who
  have the doc are told. One that fails is asked again only once something that it reads is written, and not at every write, unless what failed
  may pass, such as a limit on time. Then all who have the doc wait for the next write, though it was slow for one of them alone, so that a view
  that is always too slow holds each write up by its limit once, as in 0.5.1, and not once for each of them. Where a view that failed
  is then dropped, the pages that have the doc open are emptied, as they are of any other that is dropped (679).
- **A thing that moves from one table to another stays on the pages that are open**, where the view is a `union all` that gives it the same
  key in either. A page could be told that it had gone, or go on showing what the table it left said of it, until the doc was opened again.
  It happened on PostgreSQL in 0.5.1 too. A change to a thing that two parts of a sorted view give is told once, not twice (675).
- **A thing that a view gives twice is one element on the page**, as the last of them says it: a task shared with somebody by name and through a
  team, say. It was drawn twice as the doc was opened. It goes from the page as the last of the two is taken away.
- **Pages go on hearing of what is written after a first write by code that fails**, on SQLite. Where the app's tables were made once the store
  was open, and the first `s.store.mutate` failed, what was written to them later could go untold. In 0.5.1 too.
- **A page that is shut out is sent nothing written after it was.** The pages are checked again once the docs are read, before anything
  is sent, and a page that opens a doc is too. One could be sent a last change, its own replaced link among it.
- **A server that stops tells every open doc first**, those that a write left for a moment later too, and waits for the agents' calls it
  has begun. A write asked for once the app's own `onStop` is done is refused, and says that nothing was written. Code that writes until
  it is told to stop doesn't hold the stop up, and what an `onStop` writes is told too, as is what a page writes meanwhile. An app that never
  answers a message it hears (`s.hear`) holds it up for 5 s once the writes asked for by then are made, and its page comes back to the next
  server. Nothing else has a limit: a write that was heard is waited for, however slow the store is. `s.drain()` called twice at once is
  one stop, and an `onStop` that waits for it doesn't wait for itself.
- A member's row shows their link as a QR code, in a dialog, for a phone that the link can't be pasted to: a button beside
  their name, where their link is shown and they are a person (`catboat/a-member`). A code that is shown is always of their link as
  it is: replaced, the new one is shown, and it is closed once they have no link, or the connection is lost, though it was closed and shown again just before. A Preview offers none,
  as its links open nothing. `catboat/thing` gives its icon, `QR_CODE`, as it does the others (`tests/core/exports.txt`).
- A link copied or shown as a QR code can carry a host name other than the page's own: `LINK_HOST`, or `catboat()`'s `linkHost`. A
  page opened at `localhost` gave links that no other machine could open, and one opened by the machine's name on plain http has
  no clipboard to copy with. The server says the name on the page's `<html>` (`data-link-host`), and `address(path)`, new in
  `catboat/thing`, makes the link: a thing's `copy()`, a member's QR code, and the café's and Japan's use it. More than a name
  stops the start, before the store is changed. `CatboatOptions` gains `linkHost` (`tests/core/exports.txt`). The command that
  Blank shows for giving an agent its link has that name too.
- An invitation past its end was still given to whoever made it, to copy, though it opened nothing. The doc `members` says `ended` in
  place of its `path` (which is null in JSON), and the row offers another. 0.5.1 had that fault too (reviews 140 and 141).
- Review 133 read everything since 0.5.1. What it found is mended:
  - A server that stops makes every write it was already asked for, before it closes its store. Since the loop became async, those
    waiting behind another were refused, on PostgreSQL and on a store kept in a bucket (651).
  - A store straight from 0.3 that keeps files starts where a view of its own reads `link` (652).
  - A `relay` given to `catboat()` is waited for, so it can't wait for a write of the same app: the guide says so (653).
- What a second review of the same commit found, and what a look for more of its kind did, is mended too:
  - A write on SQLite is answered with what it changed, though code wrote just before it (`s.store.mutate`) and that wasn't told yet.
    Since the loop became async the answer was empty, which an agent reads as nothing changed (654).
  - The migrations on an app's SQL, where that is a function with `migrations` on it, are run whichever features the app has. Files
    lost them since the features were joined by one contract, and the trail, undo, compute and assemblies had before. They are run on
    PostgreSQL too, which ran none: `PgAppSql` can have them, as `SQL` can. One that was left out until now is run at the first start, so an
    app whose own SQL has since done its work is tried on a copy first: the migration may be refused, and the start stops. What `trail`, `undo` and `assemblies` answer as `sql` says that
    it has them (655).
  - A Preview that is still being made as another assembly is approved isn't opened, as the app it shows is no longer (656).
- **What may come between two steps of the core is looked at where it waits, on all three kinds of store.** The list is in
  [the contracts](docs/contracts.md) (5), each place with why it is right. Tests make another write, a telling, a page that comes or
  goes, a stop or a lost connection happen at six of the questions that the core asks its store, those of reading, opening and writing docs (`tests/core/app/postgres/overlaps.test.ts` and
  `answered.test.ts`). It began with review 134. Mended, and new since 0.5.1:
  - On a store in a bucket, somebody who replaced their own link as another page opened was shut out, and a write just after a
    `store.mutate` was answered with nothing. What a write changed is now read in the write itself, and its page's new link goes with it,
    whichever telling comes first, on every kind of store (134, finding 1).
  - A Preview could still open on the app as it was, where another assembly was approved as it was made (134, finding 5). A page could
    be told a change to a doc of its Preview before the doc.
  - A doc that was opened just as an approval made its view again, on SQLite or in a bucket, could be refused or lack a part.
  - An app whose SQL is a function that reads a table its own migration makes didn't start on SQLite with compute on (134, finding 4).
- Mended with those, most of it in 0.5.1 too:
  - On PostgreSQL, writes that several pages send at once are made in the order they came (657), and a write is answered with what it
    changed though another telling told it first, as it is on a server that is stopping (658). What a write is answered with where
    it can't be told at all is 659.
  - Where the connection to PostgreSQL is lost for a moment, nobody who signed in with an account is sent to sign in again: a page is
    answered `503` or its socket closes, and it comes back. An agent's door answers `503` too, and not PostgreSQL's own words (134,
    finding 2). An agent whose write is kept, and whose doc then can't be read, is answered with what is known of it.
  - A start that fails stops what it had begun: compute's sources, what it listens on and its hourly work (134, finding 3).
  - A page that went as a doc was being opened for it left the doc open until the server stopped.
  - On PostgreSQL a member who has signed in with an account can be removed. The database refused, and whoever tried was told
    "that couldn't be written". A member taken away in the middle of signing in has no session.
  - The pass a page reads the app's code by ends as its holder is removed, on SQLite too, and not as their socket closes. On
    SQLite no trial begins on a server that is stopping.
  - What a page wrote just before it went, or before the server stopped, is made on PostgreSQL and in a bucket as on SQLite. Somebody
    who wrote and closed the tab at once lost it.
  - A Preview that ends while an agent uses it, or a file or a script of it is asked for, says that it has ended, and not what
    PostgreSQL says of a copy that has gone. A copy that is still being read as it is dropped is dropped at a second try.
  - One part of a stop that fails keeps none of the others from stopping, nor a bucket's lease from being given up.
- Reviews 135 to 137 of the same work found these, mended too:
  - On PostgreSQL, somebody whose link is in a table of the app's own, such as a customer, was shut out as they changed it
    themselves. 0.5.1 let them go on, and so it is again.
  - On PostgreSQL, a page whose session had ended by its time alone, with nothing written, was still sent what others changed, and so
    was a customer's whose link the app's view `link` ends by the clock. Each is shut before the next change now, as on SQLite. 0.5.1
    had that fault too. For catboat's own sign-in this costs a write nothing: the server knows when the first session ends, and asks again
    then, or once one is written. Where the view `link` reads the clock, each telling asks for all the pages that are open together: one query
    for links, or two where guest links are turned off (and three for guests' where members sign in with accounts), and again before it is sent if something was written meanwhile.
    One page alone, as when it writes, is asked for as it was, which PostgreSQL answers sooner than a list of one.
    A `provider` of an app's own is asked for each page (`whoAsync`), and spares its writes that by the new `mayHaveEnded`.
    `store.auth.findSession` answers when a session was `made` and last `used` too, which a stand-in for it in a test gives as well.
  - A Preview that settled as its draft was written again could count as one of the newer draft, which could then be approved unseen. A page
    says which draft it shows now, and an older one is told to preview it again. A page from before this version can't say, so once
    its Preview has run it is told to load again. 0.5.1 had that fault too.
  - On PostgreSQL, a member who was signing in as they were removed could make the removal fail, or their sign-in answer 500. The two wait
    for each other now, and the sign-in is answered 403. A row deleted from `member` by the app's own SQL, after their links, failed too, if the member had
    an account: their account and sessions go first now, and nothing refuses it, as on SQLite. SQL of
    another program, which takes no turn with the app's writes, may take them away as they sign in as well.
- On PostgreSQL, a page that signed in with an account left its session, as its cookie has it, in the database while it read the app's
  code or had a Preview open, unless `LINK_KEY` was set. So a copy of the database could let somebody in, though the guide said that it
  opens nothing. 0.5.1 had that fault. A hash of the session is there now (`catboat_pass`, `catboat_preview`), and of each pass. No table
  changes. A pass from before the upgrade opens nothing: a page that was open comes back, asks for another and loads again by itself, where it needs
  that code again. A row that 0.5.1 left has the session still, and goes when its time is up and another pass is given, or, for a Preview's,
  another Preview is made: the guide says how to be rid of it at once (Signing in with an account). A provider of an app's own gives the hash by `hashed`; one that
  doesn't may have sessions of any form, `session:…` too, and so may a guest's link.
- A page whose link an app gave to somebody else stayed open, and was told of its first person's docs, their new link among them. It is
  shut now, as one that came by a session was. 0.5.1 had that fault too.
- Somebody who was invited again (`{ "rebind": 1 }`), to sign in with another account, could still be let in by the old one, if they were
  signing in with it at that moment. Of 120 made to meet within a few milliseconds on PostgreSQL, 74 were. 0.5.1 had that fault too.
  A session is made only while the account is still that member's. `AuthStore`'s `createSession` takes the account as a last argument.
- `s.open` takes a third argument, `onOpened`, which has the doc's things before any change to them is told; `SnapshotStore`'s `commit`
  takes a second, called as a commit that altered something is kept; and `waiting` is exported beside `migrations`. An app needs none of them.
- Todos 660 and 661 are what else review 134 found: a bucket handed over as an upload fails, and compute's sources on PostgreSQL as they
  stop or move. Todo 662 is a deadlock, on PostgreSQL, of the sweep of files with SQL that makes views again: it was so in 0.5.1.
  Todos 663, 664, 666, 668 and 669 are what else review 144 found of a page whose link or session goes as something else is under way.
  Todos 670, 672, 676 and 677 are what reviews 148 to 153 found that is rare, or was so in 0.5.1.
  Todos 680 to 684 are what reviews 156 to 158 did, and 685 to 688 what 159 and 160 did.
- On PostgreSQL, what a store's `around` hook wrote after the write it goes round wasn't told, and a page whose link it replaced went on
  (665). 0.5.1 had that fault too.
- The browser suite (`bun run test:browser`) uses every example and every assembly. Each example is started by its own `main.ts` on a
  new store, and a change made on one page is seen on a second. Each folder of `examples/assemblies/` is written in through
  Blank's door, seen in Preview, approved there and used, on SQLite; and on PostgreSQL, those with no SQL that is SQLite's alone
  (clock, desktop, harbour, headcount and words). An error on a page, or a word in a server's log, fails it, and so does a folder that
  its table leaves out. It takes about 50 seconds more on GitHub.
- Every feature joins an app by one contract, and one file has them in one order for both databases (`src/app/features.ts`): given the
  SQL so far, a feature answers it with its own around it, and what to do as the app is served. They were joined by name, in a file
  for each database. Files' tables are made inside the start's transaction on SQLite too, so a start whose SQL fails leaves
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
  why. It was `500`, as if the app were wrong. Each of catboat's routes is so where PostgreSQL's connection is lost. But an agent's write
  that fails is answered in words, as it may have been kept, and signing out goes on.
- A file of `src/` is named for what is in it, where its name said nothing until it was opened: `shows.ts`, `edits.ts` and
  `series.ts` are `cell-views.ts`, `cell-editors.ts` and `chart-sandbox.ts`; `settle.ts` is `recalculate.ts`; two of three
  `said.ts`, and both `kept.ts`, have names of their own. PostgreSQL's half of a thing has the name SQLite's has
  (`migrations.ts`, `touched.ts`, `links.ts`, `accounts.ts`, `upgrade.ts`). Files alone are renamed, 51 of them: no function is,
  nor what an app imports, so `said.ts`, `code.ts` and `frame.ts`, served to a page by those names, keep them.
- `bun run verify` said 100% where PostgreSQL's tests were skipped, as Bun's coverage leaves out a file that no test loaded: 37
  files of `src/` were in no report, and a new file with no test would have passed. A run of all the tests (`tests/run.ts`) now
  says PostgreSQL wasn't tried, fails where any other file wasn't loaded, and ends with the names of the tests that failed.
- Three tests hold on a slow machine too: one takes either right order where two writes made together may be told apart, a link's
  time in another is 2 s and not 0.4, and a third, of hundreds of writes on PostgreSQL, is given two minutes.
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
  has tests that need no database (`tests/core/store/postgres/listen.test.ts`). What it asks PostgreSQL is what it asked (583, in part).
- A store kept in a bucket is in files of its own, in `src/store/snapshot/`: which process has it (`lease.ts`), a bucket
  (`objects.ts`), and Google's (`google.ts`). `src/store/snapshot/snapshot.ts` is left with the store and its commits (568). The lease is
  tried without a store (`tests/core/store/snapshot/snapshot-lease.test.ts`). `catboat/snapshot` gives the names it gave.
- A pass, by which a file, a draft's code or a trial's copy is read for a few minutes, is in a module of its own
  (`src/features/people/links/pass.ts`), beside PostgreSQL's (564). `catboat/files` gives the names it gave.
- What a trial says of a view's cost is out of the core, in `src/store/sqlite/read/view-health.ts` (556), and what a view reads, from its SQL,
  is in `src/store/sqlite/read/view-parts.ts`, tried alone.
- Compute is in files of its own, in `src/features/compute/`: what a formula reads (`cells.ts`), the formulas a write reaches
  (`recalculate.ts`), a credential as it is given, and running the members' sources, which was one function of 256 lines
  (`run.ts`). `catboat/compute` gives the names it gave, and `tests/core/features/compute/compute-steps.test.ts` tries the parts alone.
- A member's sources are a file for each kind, in `src/features/compute/sources/kinds/`, and `sources()`, a function of 327 lines, runs them (570).
- What of catboat's own docs and tables goes no further is said once, in `src/features/history/catboat-docs.ts` and
  `src/building/schema/catboat-tables.ts`: the trail, undo and a copy of the store each kept a list of their own (554). A test fails where `src/` makes a doc or a table that isn't said there.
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
