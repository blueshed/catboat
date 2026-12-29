# Deferred

What catboat deliberately doesn't do: a limit kept, or an idea not built until an app needs it. None of it is a todo.

Each entry has a letter, and the number of the todo it was, where it was one. Neither is used again; the next letter is CC.
Each ends with **When**, what would make it worth doing. When that happens, it becomes a todo. Built, no longer so, or
decided against, it moves to [the archive](archive/deferred-closed.md) in the same commit, so what is here is so now.

## A. A write's cost that doesn't grow with what's open

- **Which docs a changed row reaches (12).** After a write, catboat asks again each open doc whose view reads a table that
  changed, for every person who has it open, many of them in one query. With 1,000 people each holding a list open that takes 1
  to 2 ms. Not built: asking only the docs that the changed row is in.
- **Agents' writes that arrive together, told together.** Those that pages send are (`docs/contracts.md`, 5). A write by an
  agent, or by code (`s.write`), is told alone, so that it is answered with what it changed itself. On PostgreSQL that is one
  asking of the open docs for each, and reading the written doc before and after it. With 40 at once and 58 pages open each takes
  about 21 ms there, where 0.5.1 took 18: it made one while it told another, and could answer it with the other's change. Not built: telling several at once, which would have to say which of them each change is
  the answer to.

**When:** an app with more than a few hundred pages open at once, a doc that many share, or many agents that write in the same moment.

## B. May I, asked beforehand

A refusal is a trigger's, so a page learns of it by trying, and an agent by guessing. The apps say it beforehand in a field
(`mine`, `yours`), which the stylesheet reads. That says a rule twice, in the view and in the trigger, and the two can part.

Instead, a write could be tried inside a savepoint and rolled back, to answer whether it would be refused and why. The rule
would then be said once. It costs a try for each button, and the answer depends on what is written.

Ruled out by [the spec's rule](spec.md): a `may` column in the view that repeats what the trigger says.

**When:** an agent spends real turns on refusals, or a page shows buttons that only refuse.

## D. Something to start from

A new app starts from [the template](create.md), which takes catboat from GitHub by its tag. catboat isn't on npm:
`package.json` says `private`. Its `exports` are ready for it (`bun add catboat`).

Not weighed: an admin screen, or a REST API for each table.

**When:** somebody other than its author is to build on it.

## E. The socket and the browser

- **`bun --hot` loses what's open (3).** Which docs are open is kept in the server's memory. A hot reload starts it empty while
  the sockets stay, so writes land and nobody is told. The examples run with `--watch`, where sockets drop and pages open again.
- **A socket's `Origin` is held to its host, not to http or https (17).** A page on http of the same host may open a socket to
  the https site. A browser that counts them as two sites doesn't send the cookie, so it is refused as nobody. Comparing them
  needs the proxy to say what the request was (`x-forwarded-proto`), and one that doesn't would lock every page out.
- **"Not connected" is words from the stylesheet (19).** `#no` is given them by `::before` while a doc is lost. A screen reader
  may not say them.
- **Signing out by link leaves the browser's other tabs in (20).** Where people sign in by link, `/out` forgets the browser's
  cookie, and another tab keeps its socket until it loads again or loses it. With accounts, `POST /out` closes every page of
  that session.

**When:** a reader on a screen reader (19), a proxy that says the scheme (17), or someone signing out by link on a shared
machine (20).

## F. Files and links at rest

- **A file is read whole to be kept, and given whole (34).** It is held in memory to be named by its content, so it is only so
  big (`max`). No part of it can be asked for (a `Range`), so nobody can move about in a film.
- **`LINK_KEY` can't be changed (36).** A start with another says so and stops. Where it is lost or replaced, its links are taken
  out by hand and everyone is sent a new one. Keeping them would need both keys at once.
- **A read from the bucket that fails isn't tried again (40).** It is an error to whoever asked. A failed `exists` writes the file
  again, harmlessly.
- **A file's name is a key to it, for whoever once saw it (41).** A file is let out through any doc that holds its name in any
  field. So whoever saw a name, on a list since unshared, can write it into a thing of their own and go on reading it. Unsharing
  doesn't take a file back. Where a doc says its things' files to `anyone`, writing it into one of those makes it public. That is
  fair among people who trust each other.
- **Each agent's link has a limit of its own (135).** Files that no doc holds are counted by who kept them, and an agent's who is
  its link's (`agent/<id>`). So a member with three agents may keep four times as much. Counting by member would mean reading
  `asks`, where the files ask an app for `link (token, who, agent)` alone.
- **`doc_code` has rows for `anyone`, where an app's `link` view says a link is `anyone`'s (191).** Nothing reaches them: such a link
  opens nothing, and the one way in as `anyone`, a file's address, gives only a file.
- **Whoever asks for a file has a view asked, with a link or none (193).** `GET /file/…?doc=…` asks the doc it names whether it says
  the file to `anyone`, on an app with nothing public too. Northwind's slowest takes 0.2 ms, for 830 orders.
- **A PDF is downloaded, not shown (195).** Whoever is sent one keeps it, and has it by its name. To show it would be for every app
  at once, or need an option. `SHOWN` in `src/features/files/files.ts` decides it.

**When:** films or files too big to be held in memory (34), a key that has got out (36), a failed read seen in production (40), a
file that must be taken back from someone (41), a store filled by agents' files that no doc holds (135), a way for `anyone` to
read more than files (191), strangers' asking seen to slow an app (193), people who would read a PDF and not keep it (195).

## G. Assemblies and the code a store keeps

- **What is run and then taken away stays until a reload (46), and a web component changed loads every open page again (52).** A
  browser can't take back a custom element it has defined. So what is typed in a field is lost when one changes.
- **A holder with no `<slot>` shows none of what it holds, and nothing says so (60).** A trial doesn't run an assembly's scripts, so
  it can't see it. The `elements` reference tells an agent to give one.
- **Whether a draft runs on the copy says one bit of any row (105).** A migration that fails only where a row says something tells
  its writer so, one bit for each draft. A trial could run on a copy that holds only what its writer may read. Accepted among
  people who trust each other.
- **A trial checks every doc for a thing said twice (106).** For Blank with Northwind that is 64 ms of a trial's 71, after the write
  is answered. It could check only the docs that the assembly changes, and those that read them.

**When:** people who don't trust each other write assemblies (105), long forms on a page that changes (52), or a trial that runs
out of its time (106).

## I. The examples

- **Lists lacks two things (21):** a page test signed in as an invited member, and `on delete cascade` in its SQL, which a store
  that exists takes only by a migration.

**When:** the example is shown to someone for what it lacks.

## J. Functions on the server

- **A function in TypeScript, called from SQL (130).** A total or a count is SQL in a doc's view. For what SQL can't work out, Bun's
  `db.function()` gives it a function of the server's, as `src/store/sqlite/who/seal.ts` does. An app's own would be code on the server, which an
  assembly doesn't carry. It would have to be deterministic: catboat asks a doc again after a write, or each minute where its SQL
  reads the clock, and can't see that a function does.

**When:** a computed field that SQL can't say readably.

## K. What a page could do

- **Point at a thing to change the app (160).** A thing on the page is in a doc, whose view, web component and style are all in the
  doc `code`. So a click could give those, with a person's words, to their agent. What isn't there is a way for a page to reach
  an agent, so the first step is words for the person to copy.
- **A component changed in place, without a reload (161, with 52 in G).** A custom element is defined once, and a thing's display is
  made in its constructor, which a new class doesn't run for an element already made. It needs a way to take an element down and
  make it again that keeps what is typed in it. Beside it, a view transition (`document.startViewTransition`) would let a thing
  that moves glide there: for the page's own writes alone, as others' would keep the page moving while someone types.
- **Where in a doc each person is (162).** Whether a member has a page open is known (`present`, in `members`). Which doc they are in,
  and where in it, isn't. Known, two people in one doc would see which thing the other is in, and what an agent is at.
- **A write shown before the store answers, and a doc kept for when there's no network (163).** A page that shows what it wrote at once
  guesses what the trigger makes of it, so for a moment it may show what the store never said. A doc kept in the browser is shown
  with no network, and is still on the device after its link is taken away.

**When:** an agent that a person would point at the page for (160); long forms on a page that changes, or 160 built (161); two
people in one doc who want to see each other, or an agent's work that should be seen (162); a page used where the network is slow
or gone (163). That last changes what the page promises and what a device keeps, so it is decided first.

## L. Signing in (196)

A sign-in link is who someone is, and whoever has it is in. An app whose people don't trust each other asks them to
[sign in with an account](guide.md#signing-in-with-an-account). What an organisation needs beyond that is
[planned](sign-in.md#for-an-organisation-or-council) and not built.

**When:** an app is to keep something about a person who could be harmed by it, or an organisation is to run one.

## M. Named app instructions at the door (239)

`read_instructions` takes a `name` for the references that the server gives (`mcp`'s `named`). An app's own doc `instructions` is
always in the first answer, every row of it. Each row has a key, so a long one could be listed there by a short summary, and
fetched by its name, read as the agent that asks.

**When:** an app's own `instructions` are too long for one answer beside catboat's.

## N. SQLite's words, and Bun's, for an error (256)

Two things are known only by the words of an error. A write to a doc whose view has no trigger for it is answered as "nothing
changed", by SQLite's "cannot modify doc\_… because it is a view". A store closed with docs still open is passed by, by Bun's
"Database has closed". Neither has a code of its own. The tests run both, so a changed wording fails the gate before a release.

**When:** SQLite or Bun gives either a code of its own, or a write is found that says the view's words for another reason.

## O. A doc read from every view that says it (268)

Each assembly that adds to an app's `instructions` edits one file, `instructions.sql`, and the trial says which words are gone.
Instead, each could have a view of its own (`doc_instructions_<feature>`), and catboat would put together every view that says the
doc.

**When:** many independent assemblies each add instructions, and editing one file is trouble despite what the trial says.

## P. A connection a policy doesn't stop

Preview runs an unapproved draft in a sandboxed frame. Its policy stops requests, sockets and forms, and the document
holding it (`confine` in `src/building/page/preview-page.ts`) stops it navigating to another address. Two ways out remain, tried in
Chrome 159 and WebKit on 22 Dec 2026, and neither sends an HTTP request:

- **`<link rel="preconnect">`** opens a connection to the server it names. What a draft reads could be put in that
  server's name, which the name lookup carries.
- **`RTCPeerConnection`** sends a packet to the STUN server it is given. CSP's `webrtc 'block'` stopped it in neither.

Taking `RTCPeerConnection` away from the frame's window wouldn't hold, as a draft can make a frame within its own and
take that window's.

**When:** browsers stop both by a policy or a `sandbox` flag, or drafts are previewed from people an app's members don't
trust.

## R. A doc drawn in an agent's chat, a passkey, and a page kept on a phone

1. **A doc drawn where its agent talks.** With [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview), a tool names a
   page that the client draws in a sandboxed frame beside the chat, and that page may call the server's tools. `read_doc` could
   answer with the doc drawn by its web components, and its writes would go through the same triggers. The MCP endpoint gives tools
   alone now, and no resource. Not known: whether the frame may hold a websocket to the server, and which clients draw it.
2. **A passkey for each member.** An identity provider that the library gives, as it gives `catboat/google`: kept on the member's own
   device, and bound to them when their invitation is opened, with no account elsewhere. WebCrypto checks each signature, so nothing
   is added to run it. [The sign-in plan](sign-in.md) weighs passkeys first if local accounts are added.
3. **A page kept on a phone, and told when it is someone's turn.** No page has a web app manifest or a service worker, so nothing
   reaches a person whose page is closed. Web Push would: the store keeps a member's subscription, and the server signs and encrypts
   each message with WebCrypto alone. Sending one is a call over the network, so it goes by the outbox (X). An iPhone is sent pushes
   only for a page on its home screen.

**When:** 1 is to be the next of the three made a todo. 2, when an app's people have no Google or Microsoft account, or a link
alone is too little for them (L). 3, when people wait on each other from their phones, or the outbox (X) is built.

## S. JavaScript called from SQL

A SQLite function `js(source, input)` would let an assembly's SQL call a reviewed JavaScript function on a JSON value, in a fresh
QuickJS context. It was tried on three apps, over 100 successive changes. One, given a worked example from its own domain, used
it in 72 of 100 checks. The two that were free to choose their own tables first wanted it at change 65, for upper and lower case
beyond ASCII, which a function of the library's own would give (J). It costs correctness (a snapshot's write can't find the
function), portability (a store that calls it fails on a host without it), 77 µs a call, and a runtime dependency.

**When:** a real app, free to choose its own tables, meets rules that are plainly easier to write, understand and change correctly
in JavaScript than in SQL.

## T. Cells of the app's own (360)

Every cell is a member's: one shared with everyone (`shared: ["*"]`) is still under their name, and only they change it. So an
app-wide total or rate is kept by a member, and an app's needs let each other member set theirs up to read it. Cells with no owner
would need a rule of their own for who may write them, and a place of their own in undo and in the doc `cells`.

**When:** an app's total or rate must outlive, or be beyond, every member who could keep it.

## U. A code cell that reads other cells

A `text/javascript` cell yields the numbers that its card draws, from nothing but itself. It reads no cell, and a formula that names
it reads its code. Reading cells, it would be handed their values as it is run, and drawn again as they change.

**When:** someone wants to draw what a formula can't work out.

## W. A doc asked for with words of its own (26)

A `doc_` view has to say every name its docs have. It can say every `order/12` there is, and not every search, range of dates or
page of results someone might ask for. Three ways to give those:

1. **Read them beside catboat.** A route of the app's (`GET /search?q=…`, for whoever `s.whoOf(req)` says is asking) runs a query. A search
   then costs a write nothing. But it isn't live, and an agent at the door doesn't have it.
2. **Keep what each person asked for in the store**, a row for each person or each of their tabs, which the view reads. It is live,
   but every write asks an open search again. Calendar does this (`window/<tab>`).
3. **Give a doc parameters**: `open(me, "orders", { status: "open", since })`. That breaks the spec's rule that a doc is a view and
   nothing is declared beside it.

An app needs nothing new for the first two. Beside them, the list open on Lists' page is named after `#`, which a browser never
sends, so the server can't fill it in. Named by the page's own path, it could.

**When:** a real app can't live with the second.

## X. Work outside the store, done for an app (25)

A trigger never calls out over the network, and an assembly carries nothing that runs on the server. A member's own
[sources](guide.md#compute) do reach out, for that member alone.

What an app does for everyone (a payment, an email, an agent woken when it is its turn) goes by an **outbox**: the write records what
is to be done as a row; whoever does it (a route or a worker of the app's, or an agent at the door) calls out, and tries again when
it fails; and what came of it is written back as any write is. That needs nothing of catboat's. What isn't built is a way for
catboat to wake them when a doc changes, so that they needn't keep asking.

**When:** an app needs work tried again with nobody there, done at a set time for everyone, or an agent woken by a write.

## Y. A smaller snapshot, and a compiled server (321)

Measured on 22 Dec 2026 for Blank on Cloud Run, with Bun 1.5.0.

- **A snapshot is sent as it is.** Each write to a store kept in a bucket (`src/store/snapshot/snapshot.ts`) sends the whole store. Gzip makes one of
  lists and dates 38% of its size, in 0.4 ms for 0.6 MB and 4 ms for 6 MB. At 50 MB a second that saves a write 7 ms and 69 ms. As
  it is, what is in the bucket is a SQLite file that anyone's tools open.
- **Blank runs from its source.** Its first page comes 86 ms after `bun main.ts` is started, 71 ms after a program made by
  `bun build --compile`, and 59 ms after one made by `bun compile`, which Bun calls experimental.

**When:** a store of more than a few megabytes is kept in a bucket, or `bun compile` is no longer experimental.

## Z. Four ideas from other builds of the spec

Two builds were made from [the spec](spec.md) alone. What they do that catboat doesn't, each weighed in
[the comparison](archive/clean-room-builds.md):

- **SQLite saying what a statement reads and writes** (`setAuthorizer`), where `src/store/sqlite/write/touched.ts` keeps triggers and
  `src/building/sql.ts` reads the words. `node:sqlite` has it in Bun, and `bun:sqlite` doesn't.
- **A draft's modules linked by the engine** (`node:vm`'s `SourceTextModule`), where a trial bundles them.
- **Blank's controls in a corner of the page,** and an assembly offered to start with, for whoever has no agent yet.
- **One walk through both loops in a browser:** two people and an agent, from a draft to a restart.

**When:** `bun:sqlite` has an authorizer (the first), a trial's bundle fails where the engine wouldn't (the second), people
come to Blank with no agent (the third), or a fault passes the suites that such a walk would have met (the fourth).

## AA. A guess said to be one

Claude, building with compute, puts in numbers nobody gave it, and the page shows them as if they had been given. A need could say
what it asks, its value marked a guess until its member answers. Tried on the harbour in a scratch copy, catboat could hold a
guess and carry it to each formula that reads it. A guess written inside a formula isn't found, and whether the marks help anyone
isn't known ([what was found](archive/usage-compute.md)).

**When:** someone has watched Claude build a thing they want, and what it got wrong about them can be set beside what the
page said.

## BB. A thing kept as it goes from one holder to another

A thing whose place changes in what holds it stays in the page, with whoever is writing in it. One that goes from one holder to
another (a card to another list) is taken away from the first and made in the second, since a thing may stand in several at once.
So what was being typed in it, and not yet saved, is lost. The last thing told of a write carries the doc's `rev`, so what is taken
away could be kept until then, and moved.

**When:** an app moves cards between lists while others write in them.
