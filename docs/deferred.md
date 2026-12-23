# Deferred

What catboat deliberately doesn't do: a limit kept, or an idea not built until an app needs it. None of it is a todo.

Each entry has a letter, and the number of the todo it was, where it was one. Neither is used again; the next letter is AB.
Each ends with **When**, what would make it worth doing. When that happens, it becomes a todo. Built, no longer so, or
decided against, it moves to [the archive](archive/deferred-closed.md) in the same commit, so what is here is so now.

## A. A write's cost that doesn't grow with what's open

- **Which docs a changed row reaches, not which parts its table does (12).** A write asks again each part of a doc's
  view that reads a table it changed (`src/touched.ts`), and asking a view once for many open docs (`joined` and
  `"by who"` batched queries, chosen dynamically against per-doc asking by `costs`, todo 122) is built in
  `src/catboat.ts` — answered in 1 to 2 ms with 1,000 people each holding a list open (0.3.1). What isn't built is
  asking only the docs the changed row is in; asking only the changed thing for 1,000 people was measured at 1.6 ms
  (`docs/12/fable-view.md`, in git at `v0.3.14`).

**When:** an app with more than a few hundred pages open at once, or a doc that many share.

## B. May I, asked beforehand

A refusal is a trigger's, in words, so a page learns it by trying, and an agent by guessing. The
apps answer it one field at a time (`mine`, `yours`), which the stylesheet reads.

1. **Go on saying it in the body.** A field for each thing a page would hide.
   - **Pro:** nothing new; it is already how × is offered only to who may.
   - **Con:** said twice, once in the SQL view and once in the trigger, and they can part.
2. **Try it, and take it back.** A write made inside a savepoint that is rolled back answers
   whether it would be refused, and why (the direction recorded in todos 2, 10, and 50).
   - **Pro:** said once: the trigger is the answer, holding `docs/spec.md`'s rule.
   - **Con:** extra work for each button; and "would this be refused" depends on what's written.

Ruled out by `docs/spec.md`'s rule: a `may` column on the SQL view repeating trigger rules.

**When:** an agent spends real turns on refusals, or a page shows buttons that only refuse.

## D. Something to start from

A new app starts on blank, outside this repo, with `bun create blueshed/blank` or Railway's template
(`docs/create.md`), and takes catboat from GitHub by its tag. It isn't on npm: `package.json` says `private`.
Whoever chooses between this and PocketBase weighs that against a single binary and a dashboard.

1. **Publish it** (`bun add catboat`): the exports are already said in `package.json`.

Not weighed: an admin screen, or a REST API for each table. Those would make it a smaller
PocketBase. The store is one file, and SQLite's own tools read it (its links apart, when sealed).

**When:** somebody other than its author is to build on it.

## E. The socket and the browser

- **`bun --hot` loses what's open (3).** What's open is `heard`, a temp table on the store's connection. A hot
  reload makes a new connection while sockets stay, so their writes land and nobody is told. The examples run
  with `--watch`, where sockets drop and pages open again.
- **A socket's `Origin` is held to its host, not to http or https (17).** A page on http of the same host may
  open a socket to the https site; a browser that counts them as two sites doesn't send the cookie, so it is
  refused as nobody. Comparing them needs the proxy to say what the request was (`x-forwarded-proto`), and one
  that doesn't would lock every page out.
- **"Not connected" is words from the stylesheet (19).** `#no` is given them by `::before` while a doc is lost,
  to keep the page's words in one place without script. A screen reader may not say them.
- **Signing out by link leaves the browser's other tabs in (20).** Under plain links, `/out` forgets the browser's
  cookie while another tab keeps its socket until it loads again or loses it (with a sign-in provider such as
  `catboat/sign-in`, `POST /out` closes every open page holding that session in `src/catboat.ts`).

**When:** a reader on a screen reader (19), a proxy that says the scheme (17), or someone signing out by link on a
shared machine (20).

## F. Files and links at rest

- **A file is read whole to be kept, and given whole (34).** It is held in memory to be named by its content, so
  it is only so big (`max`); and no part of it can be asked for (a `Range`), so a film can't be moved about in.
- **The key links are sealed with can't be changed (36).** A start with another key says so and stops. Lost or
  replaced, its links are taken out by hand and everyone is sent a new one; keeping them needs both keys at once.
  A key is only for whoever says one.
- **A link's end is told at the next write to who's in, not at its moment (39).** Past its end a link opens
  nothing at once, but the page that shows it struck through hears so only when something is next written to a
  table the members' view reads (review 021).
- **A dropped connection to the bucket isn't tried again (40).** Railway's bucket dropped S3 connections under
  load on 27 Oct 2026, seen on another app; lists, live on one, gave forty 200s of forty. A dropped read is an
  error to whoever asked; a dropped `exists` writes the file again, harmlessly.
- **A file's name is a key to it, for whoever once saw it (41).** A file is let out through any doc that holds its
  name in any field, so whoever saw a name (on a list since unshared) can write it into a thing of their own and
  go on reading it: unsharing doesn't take a file back. Where a doc says its things' files to `anyone`, writing it
  into one of those makes it public. Fair among people who trust each other. (The pass the
  door gives now ends with its agent's link.)
- **Each agent's link has a limit of its own (135, from 115).** What a keeper has kept that no doc holds is counted
  by who kept it, and an agent's who is its link's (`agent/<id>`), so a member with three agents may keep four
  times as much. Counted by member instead, catboat would read members' `asks`, which it doesn't ask of an app
  (it asks for `link (token, who, label)` alone), and it would fence agents where nothing has gone wrong.
- **`doc_code` has rows for `anyone`, where an app's `link` view says a link is `anyone`'s (191).** They are the web
  components and styles a guest's page is drawn with. Nothing reaches them: such a link opens nothing, and the one way
  in as `anyone`, a file's address, gives only a file a field names whole (review 032).
- **Whoever asks for a file has a view asked, with a link or none (193).** `GET /file/…?doc=…` asks the doc it names
  whether it says the file to `anyone`, on an app with nothing public too: which views say any is in their SQL alone.
  Northwind's slowest, `orders`, takes 0.2 ms for 830 orders (review 032).
- **A PDF is taken down, not shown (195).** The policy a file is served with (`sandbox; default-src 'none'`) isn't what
  stops it: Chrome shows a PDF served with it, and saves it from there, as it does one with none (tried 15 Dec 2026;
  Safari and Firefox weren't). It is taken down because whoever is sent one is sent it to keep, and has it by its name.
  Shown, it would be so for every app at once, or need a word for an app to ask by. Nothing but `SHOWN`
  (`src/files.ts`) decides it.

**When:** films or files too big to be held in memory (34), a key that has got out (36), a page where an end must show
at its moment (39), a dropped read seen in production (40), a file that must be taken back from someone (41), a store
filled by agents' files no doc holds (135), a way for `anyone` to read more than files (191), strangers' asking seen to
slow an app (193), people who would read a PDF and not keep it (195).

## G. Assemblies and the code a store keeps

- **What is run and then taken away stays until a reload (46), and a web component changed loads every open
  page again (52).** A browser can't take back a custom element it defined; so what's typed in a field is lost
  when one changes.
- **A holder with no `<slot>` shows none of what it holds, and nothing says so (60).** A trial doesn't run an
  assembly's scripts, so it can't see. `src/assemblies.md` says it.
- **Whether a draft runs on the copy says one bit of any row (105).** A step that fails only where a row says
  something tells its writer so, one bit a draft (todo 88 took out the values). Better: a trial on a copy that
  holds only what the writer's member may read, where the app can say which. Accepted among people who trust
  each other.
- **A trial checks every doc for a thing said twice (106).** Blank with Northwind: 64 ms of a trial's 71, after
  the write is answered (todo 77). Better: only the docs of the views the assembly makes or changes, and those
  that read them.

**When:** people who don't trust each other write assemblies (105), long forms on a page that changes (52),
or a trial that runs out of its time over the docs it has to check (106).

## I. The examples

- **Lists' leftovers from review 004 (21):** a page test signed in as an invited member, and `on delete cascade` in
  lists' SQL, which an existing store takes only by a migration.

**When:** the example is shown to someone for what it lacks.

## J. Functions on the server

What a doc works out is its query's: a total or a count is SQL in its view, and after a write each open doc whose view
reads a changed table is asked again (runtime 8–9), so it stays right with nothing more. limakilo built `src/through.ts` to find which records a
change reaches; catboat gets that from the delta. One way past plain SQL is left:

- **A function in TypeScript, called from SQL (130).** Bun's `db.function()` gives SQL a function of the server's;
  the library has its own already (`src/seal.ts`). An app's own would be code on the server, which
  the spec's rule doesn't ask of an app and an assembly doesn't carry (X). It must
  be deterministic: a doc is asked again only after a write, so one that reads the clock is stale until the next
  write, and nobody is told when it changes. Time is the page's: the store keeps a date, and a web component
  compares it with now.

**When:** a computed field SQL can't say readably.

## K. What a page could do

- **Point at a thing to change the app (160).** An element on the page is
  in a `<catboat-doc>`, whose doc names its view; the page already holds the `code` doc (`src/code.ts`), each
  `a-migration`, `a-component` and `a-style` the store's rules let in. So a click can say, with no new server
  work, the migration that makes the element's view, the component that draws its kind, and its style, and give
  them with a person's words to their agent; the frame tries what the agent makes, and a person approves it. What
  isn't there: a way for a page to reach an agent. Agents come in at the door, and nothing carries a page's ask
  to one, so the first step is words copied for the person to give.
- **A component changed in place, without a reload (161, with 52 in G).** A custom element is defined once. Its
  display is made in its constructor (`Thing`'s template, and its parts' listeners), which a new class put under
  an element already made doesn't run; and `observedAttributes` is read once, at its definition, so a new
  version that draws a new field never hears it change. Changing one in place needs a way for an element to be
  taken down and made again that keeps what is typed in it. Beside it, View Transitions
  (`document.startViewTransition`): a thing that moves glides there. Only for the page's own writes and its
  routes, with `prefers-reduced-motion` kept: a transition draws the page from pictures of itself while it runs,
  so others' writes arriving every second would keep it moving while someone types (to be seen in a browser
  first).
- **Where in a doc each person is (162).** Whether a member has a page open is known (`present`, on `members`). Which
  doc they are in, and where in it, isn't. Known (`present (who, doc, at)`), two people in one doc would see which thing
  the other is in, and an agent's work while it is at the door.
- **A write shown before the store answers it, and a doc kept for when there's no network (163).** A page that
  shows what it wrote at once guesses what the trigger makes of it (trimmed, or refused); taken back on a
  refusal, put right by the delta on a trim, but for a moment it shows what the store never said, where the spec's
  page shows what the store says. A doc kept in the browser (IndexedDB, by its `rev`) is shown with no network,
  and is still on the device after its link is taken away.

**When:** an agent a person would point at the page for (160); long forms on a page that changes, or 160 built
(161); two people in one doc at once who want to see each other, or an agent's work that should be seen (162); a
page used where the network is slow or gone, which changes what the page promises and what a device keeps, so it is
decided first (163).

## L. Signing in (196)

A sign-in link is who someone is, and whoever has it is in. An app whose people don't trust each other asks them to
[sign in with another's account](guide.md#a-link-is-who-you-are), as `catboat/google` does. What an organisation needs
beyond that is planned and not built: accounts and sessions in a file an assembly's SQL can't reach, a sign-in asked
again before a sensitive action, agents' keys that can be taken back, Microsoft's accounts and an independent review.
The [sign-in plan](sign-in.md#for-an-organisation-or-council) says each.

**When:** an app is to keep something about a person who could be harmed by it, or an organisation is to run one.

## M. Named app instructions at the door (239)

`read_instructions` takes a `name` for references the server gives (`door(s, { said, named })`), which blank uses for
`modelling`, `query`, `writes`, `elements`, `page` and `patterns` while keeping `src/assemblies.md` in its first
answer. An app's own `instructions` doc stays inline, every row of it, as before: Northwind's is the largest at 6 KB,
leaving more than 20 KB of headroom in a 40 KB budget.

When an app grown across many assemblies has words of its own that no longer fit in one `read_instructions` answer, each
`a-word` row in `doc_instructions` already has a key (`lists`, `tasks`, …) that could be listed by a short summary and
fetched on demand through `read_instructions`, read as the caller on each call so per-who SQL rules hold.

**When:** an app's own words in `doc_instructions` no longer fit in one `read_instructions()` answer beside `src/door.md` and
`src/assemblies.md`.

## N. SQLite's words, and Bun's, for an error (256)

Two things are known only by the words of an error. A write to a doc whose view has no trigger for it is answered
as nothing changed, by SQLite's "cannot modify doc\_… because it is a view" (`src/catboat.ts`, where a write is
run); and a store closed with docs still open is passed by, by Bun's "Database has closed" (`stored`). SQLite gives
the first the code it gives a table that isn't there (`SQLITE_ERROR`), and Bun gives the second none (review 044,
finding 9), so the words are all that tells them apart. The gate runs both lines on the SQLite and the Bun it is
given, so a wording changed fails it before a release.

**When:** SQLite or Bun gives either a code of its own, or a write is found that says the view's words for another
reason.

## O. A doc read from every view that says it (268)

Each assembly that adds words to an app's `instructions` currently edits `instructions.sql` (`doc_instructions`), and
the trial checks whether any previously present `instructions` keys disappeared (`instructions no longer says: …`).
An alternative is letting multiple assemblies each define their own `doc_instructions_<feature>` view and having
catboat union every view that says `doc = 'instructions'` into `docs`, so features never touch a shared
`instructions.sql` file.

**When:** apps routinely compose many independent assemblies that each contribute instructions and editing one shared
`instructions.sql` causes frequent merge friction despite the trial's lost-instructions notice.

## P. A connection a policy doesn't stop

Preview runs an unapproved draft in a sandboxed frame. Its policy stops requests, sockets and forms, and the document
holding it (`confined` in `src/an-assembly.ts`) stops it navigating to another address. Two ways out remain, tried in
Chrome 159 and WebKit on 22 Dec 2026, and neither sends an HTTP request:

- **`<link rel="preconnect">`** opens a connection to the server it names. What a draft reads could be put in that
  server's name, which the name lookup carries.
- **`RTCPeerConnection`** sends a packet to the STUN server it is given. CSP's `webrtc 'block'` stopped it in neither.

Taking `RTCPeerConnection` away from the frame's window wouldn't hold, as a draft can make a frame within its own and
take that window's.

**When:** browsers stop both by a policy or a `sandbox` flag, or drafts are previewed from people an app's members don't
trust (`docs/guide.md`: what assemblies are for).

## R. A doc drawn in an agent's chat, a passkey, and a page kept on a phone

1. **A doc drawn where its agent talks (MCP Apps).** MCP's first official extension, `io.modelcontextprotocol/ui`,
   lets a tool name a page of its own (`_meta.ui.resourceUri`, a `ui://` resource served as
   `text/html;profile=mcp-app`). A client that takes the extension draws that page in a sandboxed frame beside the
   chat. The page talks to the client by `postMessage` in MCP's JSON-RPC: it may call the server's tools, and the
   client hands it each tool result as it comes. The MCP endpoint declares tools alone (`capabilities: { tools: {} }`,
   `src/mcp.ts`) and keeps no session, so it serves no resource. What such a page would show is already the
   library's: a doc filled on the server and drawn by its web components, in a frame of no origin of its own, as the
   preview frame is (`src/frame.ts`). So `read_doc` could answer with the doc as the agent's link may see it, and what is
   written from it would go through `add_thing`, `edit_thing` and `remove_thing` under the same triggers. Not known:
   whether the frame may hold a websocket to the server (`_meta.ui.csp` names the origins it may reach) or must be
   told each change by the client, and which clients draw it (Claude on the web and on the desktop did at its launch,
   26 Jan 2026). The extension: [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview).
2. **A passkey for each member.** A sign-in link is who someone is, and the identity providers built are accounts
   elsewhere (L). A passkey would be an identity provider the library gives, as it gives `catboat/google`: kept on the
   member's own device and bound to them when their invitation is opened, with no account at another service. The
   browser gives a new passkey's public key ready for WebCrypto (`getPublicKey()`), and Bun's WebCrypto checks each
   signature, so nothing is added to run it. `docs/sign-in.md` weighs passkeys first if local accounts are added.
3. **A page kept on a phone, and told when it is someone's turn.** No page has a web app manifest or a service
   worker, so none is installed on a phone's home screen, and nothing reaches a person whose page is closed. Web Push
   would: the browser gives a subscription, the store keeps it for its member, and the server signs (VAPID, RFC 8292)
   and encrypts (RFC 8291) each message with WebCrypto alone, for the browser's push service to carry. Sending one is
   a call out over the network, so it is the outbox's (X): a write records that
   someone is to be told, and a worker sends it. On an iPhone, a page is sent pushes only once it is on the home
   screen.

**When:** 1 is to be the next of the three made a todo. 2, when an app's people have no Google or Microsoft account,
or a link alone is too little for them (L). 3, when people wait on each other from their phones (the task wall, the
dungeon), or the outbox (X) is built.

## S. JavaScript called from SQL

A single SQLite function, `js(source,input)`, would let an assembly's SQL call a reviewed JavaScript function on one
JSON value, in a fresh QuickJS context. It was tried over 100 successive changes to a sailing club and a radio station.
The sailing club, given a JSON record for each job and a worked example from its own domain, used it in 72 of 100
checks. Two radio stations, built independently and free to choose their schema, first reached for it at change 65,
for Unicode case conversion: SQLite's `upper()` and `lower()` convert ASCII only. Review 080 found costs in
correctness (a snapshot write can't find the function, and its answer depends on load), portability (a store that
calls it fails on a host without it), performance (77 µs a call, once per row in a view) and a runtime dependency. A
Unicode-aware function registered with `db.function`, as `seal.ts` registers its own, would meet the radio stations'
need without an interpreter.

**When:** a real app, free to choose its own schema, meets rules that are demonstrably easier to write, understand
and change correctly in JavaScript than in SQL.

## T. Cells of the app's own (360)

Every cell is a member's (`catboat_cell.member`): one shared with everyone (`shared: ["*"]`) is still under their name,
and only they change it. An app-wide total or rate is kept so by a member, and an app's needs (`<app>.needs.json`) let
each other member set theirs up to read it, by using that member's (`a-need`, `use`). Cells with no
owner would need their own rule for who may write them, and their own place in undo and in the door's `cells` doc.

**When:** an app's total or rate must outlive, or be beyond, every member who could keep it.

## U. A code cell that reads other cells

A `text/javascript` cell yields numbers its card draws, from nothing but itself: it reads no cell, and no formula reads
its numbers (one that names it reads its code). Reading cells, it would be handed their values as it is run, and drawn
again as they change.

**When:** someone wants to draw what a formula can't work out.

## W. A doc asked for with words of its own (26)

A `doc_` view has to say every name its docs have. It can say every `order/12` there is, and not every search, range of
dates or page of results someone might ask for. Three ways to give those:

1. **Read them beside catboat.** A route of the app's (`GET /search?q=…`, for whoever `s.who(…)` says is asking) runs a
   query and gives JSON or HTML. Nothing is added to `src/`, and a search costs a write nothing; but it isn't live, and an
   agent at the door doesn't have it.
2. **Keep what each person asked for in the store.** A row for each person, or each of their tabs, is written like any
   other thing, and the view reads it. It is live, and nothing is added to `src/`; but every write asks an open search
   again. Calendar does this (`window/<tab>`).
3. **Give a doc parameters**: `open(me, "orders", { status: "open", since })`. That breaks the spec's rule that a doc is a
   view and nothing is declared beside it, and each different asking is one more doc for a write to ask again (A).

An app needs nothing new for the first two. Beside them, the list open on Lists' page is named after `#`, which a browser
never sends, so the server can't fill it in: named by the page's own path, it could (26).

**When:** a real app can't live with the second.

## X. Work outside the store, done for an app (25)

A write is local: a trigger never calls out over the network, and an assembly carries nothing that runs on the server.
A member's own [sources](guide.md#compute) do reach out, for that member alone: a fetch brings in what an address answers,
and a post sends what a cell holds to a service and keeps its answer.

What an app does for everyone (a payment, an email, an agent woken when it is its turn) goes by an **outbox**: the write
records what is to be done as a row, whoever does it (a route or a worker of the app's, or an agent at the door) calls out
and tries again when it fails, and what came of it is written back as any write is. That needs nothing of catboat's. What
isn't built is a way for catboat to wake them when a doc changes, so that they needn't keep asking.

**When:** an app needs work tried again with nobody there, done at a set time for everyone, or an agent woken by a write.

## Y. A smaller snapshot, and a compiled server (321)

Both were measured on 22 Dec 2026 for Blank on Cloud Run, with Bun 1.5.0.

- **A snapshot is sent as it is.** Each write to a store kept in a bucket (`src/snapshot.ts`) sends the whole store.
  Gzip at its fastest makes one of lists and dates 38% of its size, in 0.4 ms for 0.6 MB and 4 ms for 6 MB. At 50 MB
  a second that saves a write 7 ms and 69 ms. As it is, what is in the bucket is a SQLite file anyone's tools open.
- **Blank runs from its source.** Its first page comes 86 ms after `bun main.ts` is started, 71 ms after a program made
  by `bun build --compile`, and 59 ms after one made by `bun compile`, which Bun calls experimental; memory is 69, 51
  and 47 MB.

**When:** a store of more than a few megabytes is kept in a bucket, or `bun compile` is no longer experimental.

## Z. Four ideas from other builds of the spec

Two builds were made from [the spec](spec.md) alone. What they do that catboat doesn't, each weighed in
[the comparison](archive/clean-room-builds.md):

- **SQLite saying what a statement reads and writes** (`setAuthorizer`), where `src/touched.ts` keeps triggers and
  `src/assembly-sql.ts` reads the words. `node:sqlite` has it in Bun, and `bun:sqlite` doesn't.
- **A draft's modules linked by the engine** (`node:vm`'s `SourceTextModule`), where a trial bundles them.
- **Blank's controls in a corner of the page,** and an assembly offered to start with, for whoever has no agent yet.
- **One walk through both loops in a browser:** two people and an agent, from a draft to a restart.

**When:** `bun:sqlite` has an authorizer (the first), a trial's bundle fails where the engine wouldn't (the second), people
come to Blank with no agent (the third), or a fault passes the suites that such a walk would have met (the fourth).

## AA. A guess said to be one

Claude, building with compute, puts in numbers nobody gave it, and the page shows them as if they had been given. A need
could say what it asks, its value marked a guess until its member answers. It was tried on the harbour in a scratch copy:
catboat can hold a guess and carry it to each formula that reads it. A guess written inside a formula isn't found, and
whether the marks help anyone isn't known ([what was found](archive/usage-compute.md)).

**When:** someone has watched Claude build a thing they want, and what it got wrong about them can be set beside what the
page said.

## BB. A thing kept as it goes from one holder to another

A thing whose place changes in what holds it stays in the page, with whoever is writing in it. One that goes from one
holder to another (a card to another list) is taken away from the first and made in the second, since a thing may stand in
several at once: what was being typed in it, and not yet saved, goes with the first. Each holder is told by itself, and the
last thing told of a write carries the doc's `rev`, so what is taken away could be kept until then, and moved.

**When:** an app moves cards between lists while others write in them.
