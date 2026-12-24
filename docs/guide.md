# The catboat guide

How catboat works, for an agent building an app on it in code. What it gives people, and how they start, is
the [README](../README.md); what each phase of its two loops, runtime and building, takes and gives is the
[specification](spec.md); working on the library is [CLAUDE.md](../CLAUDE.md).

![A browser page and an AI agent send the same JSON messages to CatBoat, which selects, inserts, updates and deletes through a doc's SQLite view, over the app's tables and triggers](artwork/how-it-works.svg)

## A doc's query is a view

An app says what is said, and to whom, as a view for each doc, named `doc_` and the first word of the doc's name
(`lists` is `doc_lists`; `list/1`, `list/2`… are `doc_list`):

```sql
create view doc_lists (who, doc, kind, key, fields) as …
```

Each row is a thing in a doc, as one person sees it: its `key`, and its `fields` as JSON. catboat joins them all
into one view, `docs`, made again at every start. Then:

- **Read** is `select` where `who` is me.
- **Write, add, delete** are `update`, `insert`, `delete` on the doc's own view. Its `instead of`
  triggers say what each means beneath, hear no other doc's writes, and refuse in words
  (`raise(abort, '…')`). A rule a row must keep is on its table, once, named in the words its refusal says:
  `constraint "a list needs a name" check (…).`
- **Who can** is `select who`.
- **Who hears** is the view's delta across a write, for what each person has open.

A doc is asked for one person at a time (`where who = ? and doc = ?`), and someone with three or more
open is asked for them all at once, so the view is worked out once for them. How to write a view that stays
quick is the `catboat` skill's (`reference/query.md`, Speed).

## One message, both ways

```json
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": { "text": "bread", "done": 1 } }
```

From a page: no `key` adds, no `fields` deletes, some of its fields change it. To a page, the same: a thing new to
the doc with all its fields, one that changed with those whose values changed (`"some": 1`; one with no value now is
`null`), and one that has gone with `"fields": null`. Which fields a kind has is its view's to say, so only an assembly
changes that. Where what a thing holds changed, every field of its that holds things is told, each thing in it whole
(`"holds": 1`): on the page they are its element's children, and don't say which field each is in. `s.write()` answers
what was told so. An agent has no page to put some of a thing's fields on, so the MCP endpoint answers it the thing whole.

A page told some of a thing it hasn't (it is out of step), at the doc's top or inside another, asks for the doc again, whole. A thing whose
fields come in another order than they did is told whole too, as its children stand by that order. A page left open from a release
that told a thing whole each time would take some of its fields for all: it is known by its `rev`, which didn't begin
with `~`, and is closed (4401) and says to load it again. A message from a page loaded before the library said `key` and
`fields` (one with `id` or `body`) is refused, and the page told to load again: by those words an edit would
be an add. A write that is refused, or changes nothing, is
answered to its writer alone: `{ "doc": "list/1", "no": "only its maker names a list" }`. A page's write
carries a `mark` (a number of its own), and is answered with it: `{ "doc", "done": 7 }` once what it changed is
published to the writer's own open docs (and others', where 32 or fewer are behind; more are told after it, a
view at a time for 10 ms a turn, the pages checked once a turn, and `s.behind()` says how many are still to be
told), or `{ "doc", "no", "mark": 7 }`. A write the database has stored is answered done whatever telling it meets: a
doc whose view's query fails then (the app's: words read as JSON that aren't) is logged, by its view's name, and
left behind, and the next write asks it again, even in a turn already waiting, while the other docs are told. What
the database doesn't store, or a publish that throws, leaves its docs behind as they were, and what a timer asks (the
turns after a write, the tick) logs what fails and goes on: the next tick, a second later, asks again. A page whose
link can't be checked then is closed to come back (1011), and the other pages are told. So `doc.write()` and a thing's `this.write()` answer `""` when it's
done, or why not, and the refusal is a `no` event on the thing that asked. A page that imports `catboat/said` says it
in its one line of words, `<p id="no">`, until something is written; a thing's notice (`said`) it says at its top,
in `#said`, for a few seconds, and then it fades and goes.
A page opens a doc with `{ "open": "list/1" }` and is told its top whole, in one message: `{ "doc", "rev",
"things": […] }`. A page that holds the doc already (it arrived filled, or its socket came back) opens it with its
`rev`, and is told nothing if it still holds; if not, it is told the same whole top, which it puts right by key where
it stands. After that, each change is told a thing at a time, and the last message of every change carries the
doc's `rev`. A doc that opened holding nothing takes no change until its whole comes: a change told before it was
meant for a doc of that name the page had open before (a page drawn again), and the whole says it too.

After a write, a doc someone has open is asked again only where its view reads a table the write changed
(`src/touched.ts`). A view is cut at its top-level `union all` into parts (not where it starts with `with`, says
plain `union`, `intersect` or `except`, or ends with `order by` or `limit`), and SQLite's own plan of each part
(`explain`) says which tables it reads; a temp trigger on each table notes the write. Each part that reads one is
asked as one text a doc (`json_group_array`), for every open doc of the view together (joined to the temp table
`asking`, or so and by who first) or each alone, whichever has been seen to cost a doc least for those parts. A part whose text hashes as it did is passed
over unread; in one that doesn't, each thing whose hash isn't as it was is told, by its fields whose hashes aren't. What is kept of an open doc is a
hash for each thing and one for each of its fields, in the process; its `rev` is
the things' hashes added, modulo 2^64, after a `~`. A doc where a thing holds another is
kept by its fields' hashes, each thing at any depth, for each person, and beside them which are at its top (`src/delta.ts`). The app says nothing of it. When the database's shape changes, or another connection
has written to it (`pragma data_version`, also looked at each second while a doc is open), every part is asked; a
part whose plan calls a date function or `current_time` and the like is asked again each minute while open.

A view may give a sixth column, `sort`, each thing's place: the doc is opened and filled in that order, whichever
part says a thing, and a thing whose place changed is told with the thing it now comes `after`, and moved there.
Without it, a doc is in the order its parts give, and promises no other. Which docs a changed row can reach, not
only its table, is deferred (`docs/deferred.md`, A, 12).

### Things in things

A parent row names each child it holds by `{ kind, key }` reference (matching the child row's key type), and the child
is declared once as a row of the doc in its own right so writes stay flat by `(doc, kind, key)`. Phase 3 (`tops()`)
resolves references from the doc's rows (with depth 32 and `max(rows × 32, 32,768)` node caps; unmatched or cyclic
references are dropped, while rows cut by either limit stand at the top level and log a warning), and the filled children
render inside the parent's `<slot>`. Legacy inline
`{ kind, key, fields }` children remain accepted and must match their row. Moving a child between a
parent and the doc's top level moves the existing DOM element in place, and editing a nested child sends
only what changed of it (`held: 1`), and nothing of its parent. A new top-level thing says what it comes `after`
there (`null`: first), as the doc's JSON orders them, unless it is last. Keep non-thing JSON objects
and arrays small (read-only lookup lists or metadata): they are serialized whole into a single HTML
attribute and re-parsed on render, whereas a list that grows or is written one item at a time belongs
as nested child things.

```mermaid
flowchart LR
  subgraph SQL["Doc SQL view (flat rows + references)"]
    R1["Row: an-item 1 (milk)"]
    R2["Row: an-item 2 (matches)"]
    R3["Row: an-aisle 1 (dairy)\nfields.items = [ {kind:'an-item', key:1} ]"]
  end

  subgraph Diff["Server diff"]
    Tops["Resolve refs & exclude held things\n-> [an-aisle 1, an-item 2]"]
    Flat["Diff each thing once\nby (kind, key) at any depth"]
  end

  subgraph DOM["Browser DOM"]
    TopDOM["catboat-doc"]
    Aisle["an-aisle key=1 (slot)"]
    Milk["an-item key=1 (child)"]
    Matches["an-item key=2 (top)"]
  end

  SQL --> Tops --> Flat --> TopDOM
  TopDOM --> Aisle --> Milk
  TopDOM --> Matches
  Milk -. "write event bubbles by own (kind, key)" .-> SQL
```

## A link is who you are

An app says whose each sign-in link is, as a table or a view: `link (token, who, agent)`, where `agent` is `0`
for a person's or guest's link and `1` for one made for an agent. By default catboat asks only `link`:
`/in/<token>` signs a browser in by a person's link, `/mcp/<token>` is the MCP endpoint an agent's opens,
and a page opened with `?link=<token>` in its address comes in by that link, and by the browser's
cookie when its address has none (with `referrer-policy: no-referrer`, never setting the cookie).
`/out` signs the browser out: it forgets its link, which still opens what it did. It is a thing
done (a POST) by one of this site's own pages, so a link to it, or another site, signs nobody out.
A link is asked at every message and after every write: one replaced, or its member removed, opens
nothing from then on. Its page is closed (4401) before it can be told anything more, emptied, and
says so. One page is spared: the one whose own write replaced its own link. It stays in by the new
one and hears it, so it can send its browser there. (So a person has one link of their own. And
another page of theirs, though in the same browser, is closed with the rest: it is loaded again.)

**Signing in with another's account.** Where `AUTH` names a sign-in (an identity provider), someone signs in with an
account they have elsewhere (Google's, as it might be), and catboat stores their session in the database.
The two halves are apart. A sign-in proves whose account someone has, and may wait on another's
service to; catboat stores the session, and every check on it, whichever sign-in proved it (`catboat/sign-in`).

- **A sign-in** is `{ routes(signedIn) }`: routes where someone signs in, `/sign-in` first. The last ends with
  `signedIn(req, account)`, where an account is `{ issuer, subject }`: who says so, and its own name for them (Google's
  `sub`), never an email address. What `signedIn` answers, the route answers.
- **An invitation** is a member's own sign-in link, as it is today. Opened (`/in/<token>`), it sends the browser to
  `/sign-in`, and the account it signs in with is that member's from then on (`catboat_account`). It opens once: a
  member with an account is invited by it no more, and an agent's link is no invitation. The owner's is
  `ROOT_TOKEN`. An account no member has is refused, though its service knows it.
- **A session** is one browser signed in: a phone and a desk are two. Its cookie, `session`, holds a random value,
  and the database stores a row with the value's hash, never the value (`catboat_session`), so a copy of the database
  opens nothing. Asked at every message and before each publish, a session is one read of its row, and never waits.
- **Ending one** takes its row away, and its cookie opens nothing from then on, wherever a copy of it is. `/out`,
  posted by a page of the site, ends this browser's session and closes its pages; another browser's stays. Replacing
  a member's own link ends all their sessions, which signs them out everywhere, and closes their pages at that
  write; the owner's is replaced by a new `ROOT_TOKEN`, at the start. A member removed takes their account and sessions, so whoever has their id next isn't signed in by them.
  A session opens nothing once it is 8 hours old, or 30 minutes after it was last used, and its row goes at a later
  sign-in; an app says otherwise with `app`'s `session` (`hours` or `days`, and `idleMinutes`).

**Installing one** is a setting, with no code of the app's changed: `bun add` the package, or put a file in the app,
and say it in `.env`, with whatever settings it reads for itself:

```
AUTH=./auth.ts
```

`AUTH` names a module whose default export is a function of the settings (`process.env`) that makes a sign-in, at
once. Unset, or `links`, a person's link signs them in. A name that can't be loaded, or makes no sign-in, stops the
start, and nothing falls back to links. It is code the server runs at its start, as trusted as the app. `app()`
chooses it, so every app started by `app()` (`blank` too) takes it; `app(db, sql, { signIn })` says one directly.

```ts
// ./auth.ts
import type { SignIn } from "catboat/sign-in";

export default (settings: Record<string, string | undefined>): SignIn => ({
  routes: (signedIn) => ({
    "/sign-in": async (req) => {
      /* send the browser to the other service, or take its answer back and wait on the account */
      return signedIn(req, { issuer: "https://accounts.google.com", subject: "…" });
    },
  }),
});
```

**Beneath it, a provider says who is using a browser.** `catboat(db, secret, provider)` asks a provider in place
of looking up a person's link; `catboat/sign-in`'s `sessions(db, signIn)`, on a database `members()` has set up, makes the one above, and a test
can give its own. A provider is `{ cookie, who, out?, routes? }`. `who(session)` answers at once, from what is kept
here, with a `Who` or `null`, for the filled page, the socket and files. Its `routes` are added to `s.routes`; one
may answer `/in/:link`, which opens nothing without it, and none replaces `/out` or `/live`. An app spreads
`s.routes` after its own, so a provider's `/` is taken in place of the app's page: a provider is as trusted as the
app. A session is read from the provider's own `cookie` alone, never from an address (`?link=…`). `/out` forgets
the cookie. If the session is someone's, or a page holds it, it waits for `out(session)`, if there is one, and then
closes that session's pages with nobody writing, one opened while it waited too; a session that is nobody's ends
nothing.

**Beneath `catboat()`, `catboat/store` defines `DocStore`.** It is the async commit-before-publish seam
(`who`, `list`, `read`, `write`, `watch`) implemented by `sqliteDocStore(db, { secret })` (a `LocalDocStore`
sharing `touched`) and `snapshotDocStore(snapshot, { secret })` (over `catboat/snapshot`). `DocStore`
is distinct from `catboat/files`'s blob `Store`. `catboat()` accepts either a `Database` or a `LocalDocStore` made by
`sqliteDocStore()` and shares its single `touched(db)` tracker, `around`/`recorded` hooks, and `watch` notifications. SQLite-backed
stores also add synchronous `mutate(work)` for non-doc writes on the same serialization queue; `Recorded` and
`Around` receive the active transaction `db` as their last argument so hooks on a snapshot write to the staging
copy rather than a stale outer handle. On `sqliteDocStore`, idle `write()` and `mutate()` calls execute synchronously
so order is preserved with `catboat`'s `write()`; `DocStore.write()` rejects non-app errors instead of turning them
into refusals, and `onResubscribe` on `watch()` is kept for reconnect-based backends.

An open page keeps the same `Who`, including its type. If `who` changes its answer from
`2` to `"2"`, names someone else or refuses the session, catboat closes the page. If it throws,
catboat logs the failure without the provider's words and treats the session as refused. A write already kept
still reaches the other pages allowed to hear it. Catboat never retries a refusal against `link`.
The MCP endpoint still looks up agents there.

**A link may be kept encrypted.** Among people who trust each other a link is kept as it is, and
`catboat(db)` asks for nothing. Say a secret, `catboat(db, secret)`, and `token` is the link as it's
kept, never as it opens: a copy of the database file, without the secret, gives no link. The same link
is always encrypted the same way, so one is found by its ciphertext; and with the secret it is opened again,
to say a link to whoever may be told it. Both are SQL's either way: a trigger that makes a link keeps
`encrypt(lower(hex(randomblob(16))))`, and the view says `'/in/' || decrypt(token)`; with no secret they say
what they're given (and without a secret, `plain()` strips them so the SQLite file stays plain SQLite). A secret is long, unguessable, and kept where the database isn't (the examples read
`LINK_KEY`). Said for the first time, it encrypts each link the `link` view says where it stands, a
table's `token`, and temp triggers guard every table behind `link` against unencrypted writes. After that it is needed, and
isn't changed: a database's links are opened only by the secret that encrypted them, and a start without it,
or with another, says so.

A page's socket (`/live`) is always let in, and one with no link, or a link that opens nothing, is
closed at once with 4401 and the words for why: a browser can't tell a page why a socket was
refused, so the page would only guess, and go on trying. Every `<catboat-doc>` exposes CSS Custom
States (`:state(in)`, `:state(lost)`, `:state(out)`) so stylesheets drive connection feedback with
no extra script:

```mermaid
stateDiagram-v2
  [*] --> Connecting: initial mount
  Connecting --> In: ws.onopen -> :state(in)
  Connecting --> Out: close 4401 -> :state(out), inert, empty docs
  Connecting --> Lost: close/error -> :state(lost), inert, backoff 1s..30s
  In --> Lost: socket drops -> :state(lost), inert
  In --> Out: link revoked (4401) -> :state(out), inert, empty docs
  Lost --> In: reconnect succeeds -> re-open docs, :state(in)
  Lost --> Out: reconnect refused (4401) -> :state(out)
```

## The trust network

It is a doc like any other: `members` holds members and the sign-in links you may see; inviting is an
add to it, removing is a delete, and the rules are its triggers. It is written once, for an app to
take (`catboat/members`). An app starts in one order, which `catboat/app` keeps:

```ts
const db = database(file); // the SQLite database, opened as catboat keeps one
const step = forward(db);
step("lists tables", () => db.run(tables)); // tables, indexes and changes run once (`catboat/forward`)
const { s } = app(db, sql); // views and triggers remade at every start, inside members, then catboat
```

`app` reads ROOT_TOKEN (the owner's sign-in token: `foo` on your own machine) and LINK_KEY (only if links are to be
kept encrypted) unless it is told them, as a test tells it; `dev` says whether it runs on your own machine.
`database` lets one server at a time have a database: it says which process has it, and on which machine, in `<file>.pid`
beside it, and refuses a second while that process lives. A process that ends takes its own away, and one told to
stop by SIGTERM (a deploy, `bun --watch`) or SIGINT does too, as it is told, leaving one another has written over.
An app listening for the signal itself says what follows; with none, the process ends as the signal ends it. One left by a process that has gone
(killed outright), or by another machine (a container before this one), is taken over; an in-memory database has none. In a database it opens, a rename checks every view, on a Mac as on Linux.

Members are the doc `members` (`doc_members`, made by catboat from the view `members`; an app may define
its own `doc_members` reading `members` to add fields, as the café's roles): an `a-member` for each, its `name`,
`by` (who invited them), `me` (1 on your own row), `yours` (1 if you may remove them), `colour`, `agent`, `present`
(1 while they have a live page open), and `path`
(their link, returned to them and to whoever invited them). The app asks for whom a who asks with
`asks (who, member, agent)`. The rules:

- you invite as yourself, and the invitation is a link, made in SQL;
- you name only yourself;
- you remove only those you invited (the owner, anyone); those they invited, and what
  they made, move up to whoever invited them;
- a member's link is on the member (`path`, read-only), seen by whose it is and by whoever invited them; writing
  `{ replace: 1 }` replaces it in place; replaced by its own member, their page goes in by the new one;
- a member makes links of their own for agents (`a-link`, also replaced in place with `{ replace: 1 }`, keeping
  `agent/<id>` stable, and its `id` is never reused once deleted). An agent has a who of its own, which
  stands for its member: it sees and does what they may, but for links and members. It is given no
  link (not its member's own, not one they gave, not another agent's) and deals in none; it invites,
  names and removes nobody, its member and itself included (`yours` is none of them);
- such a link may have an end (`until`, a moment: `2027-01-31T00:00:00Z`). Past it, it opens
  nothing and says so (`ended`); given a later end, or none, it opens again;
- an invitation that says `agent` is an agent's: a member itself, who comes in through the MCP endpoint.

The owner (`member.id = 1`, `Root` until renamed) comes in by `ROOT_TOKEN`: set at each start, never
stored.

What an app adds to it, on its own tables (what goes with a member removed, what an invitation said, links of its
own, a rule it would rather not have), is the `catboat` skill's (`reference/members-and-links.md`).

`catboat/a-link` is the row such a link is rendered as: an app's page imports it. `catboat/a-member` is a
member's row, for any app (what an app's rows include of their own, it puts on its members' doc: the
`catboat` skill's `reference/members-and-links.md`), and `catboat/the-members` renders members as one
element a page places with no script: `<the-members as="avatar">` (the default), `as="strip"` or
`as="list"`, with `no-agents` and `agent-invite`. It holds the members' doc in its light DOM and adds
where to invite.
What the page puts in it as `slot="mine"` heads its panel: the page's own links (Northwind's "My page"),
still the page's for its stylesheet and script, and one taken closes the panel.

## A database is brought forward

The views and triggers are dropped and made anew at each start; every-start SQL passed to `app()` / `members()`
(whether a string or a callback) may contain only top-level persistent `create`/`drop` statements for views and
triggers (tables, indexes, temporary views or triggers, `alter table` and DML such as `insert`/`update`/`delete` are
refused at startup). Tables, indexes, schema changes and initial data seeds live in run-once migrations (`catboat/forward`):

```ts
const step = forward(db); // asked before anything is made
step("an item may hold a file", () => {
  if (has(db, "item") && !has(db, "item", "file")) db.run(`alter table item add column file`);
});
step("lists tables", () => {
  db.run(tables);
});
```

A migration is named, and run once on every database, a new one too: in one transaction with its record, so a database
says how far it has come (`catboat_forward`), and a migration that fails leaves the database and its record as they
stood. Guard legacy migrations written before 0.4.0 with `has()` so they are safe no-ops on fresh databases where the
tables migration creates the current shape; put data seeds in a migration after `app()` (so `member` 1 and `encrypt()`
are ready). Before `app()` has told the database its secret, SQL has `encrypt`, `decrypt`, `seal` and `unseal` by name
and no answer from them: a rename reads every view and trigger, an encrypted database's reference them, and a migration
that asks one for an answer is refused. While a migration runs, a row may point at one that isn't there yet, so a table
can be made again (another made, and named as the first was); once it is done none may. `members`, `assemblies`,
`trail`, and `files` each create and migrate their own tables in run-once migrations, and an app whose members were once
its own has a migration before it: the café's databases from then keep their members, links and all they held.

0.4.0 brings forward databases that start cleanly on 0.3.16: at first start, `forward()` bootstraps `catboat_forward`
atomically from `brought_forward` (preserving every recorded migration name and timestamp, and refusing to start if both
tables exist). Back up a live database, or test the upgrade on a copy, before replacing it. A database 0.4 has opened
once isn't for 0.3.16 again, whether or not 0.4 started on it: its record of migrations has moved, so 0.3.16 runs its
own again (and may stop on one), and leaves both tables, which 0.4 then refuses. If a 0.4 start stops, the way on is a
later version or the copy, not the version before.

A database with compute, as Blank's is unless told `compute: false`, isn't for 0.4.5 again once a later version has opened
it, whether or not anyone has a cell: compute's tables are in it, and 0.4.5 stops at them (`"catboat_cell" uses the
reserved catboat_ prefix`). So copy it before the update, as below; the way back is the copy. One without compute has
nothing of it, and opens on either.

## Backing up a database

`database` keeps a SQLite database in write-ahead mode: a write is kept in `<file>-wal` beside it until SQLite moves
it into the file. So the file alone, copied while its server runs, can be without the last writes, and it opens as if
nothing were missing. A copy is whole taken one of two ways:

- **with the server stopped**: copy the file, and its `-wal` if one was left beside it;
- **while it runs**: from a connection of your own, `vacuum into` a new file, which reads the database at one moment:

```sh
bun -e 'new (require("bun:sqlite").Database)(process.argv[1]).run("vacuum into ?", [process.argv[2]])' store.sqlite copy.sqlite
```

What the database doesn't hold goes beside it: files are in their folder (`FILES`) or bucket, and a database whose links
are encrypted opens them only with the `LINK_KEY` they were encrypted with. To restore one, stop the server, put the
copy where the database was and the files where they were, and start it with the same `LINK_KEY`.

## PostgreSQL

An app's database is one SQLite file, or a schema in PostgreSQL 16 or later (`catboat/postgres`, on Bun's own client),
which several servers may share: what is written at one is told to the pages open at the others. The docs, members, links,
files, trail, undo, compute, assemblies and Preview are the same there. What differs is the SQL, an app's and an
assembly's: its views, functions and triggers are written as PostgreSQL has them.

- An app in code starts with `postgresApp()`, and reads and writes with `await`:
  [the server](../.claude/skills/catboat/reference/server.md#postgresql).
- Blank starts there where `POSTGRES_URL` or `DATABASE_URL` is set, and tries a draft's SQL as a role that can reach
  nothing of the app's: [Blank on PostgreSQL](../.claude/skills/catboat/reference/blank.md#blank-on-postgresql).
- How SQLite's SQL is said in PostgreSQL's, which an agent at Blank's door there is told too:
  [PostgreSQL in CatBoat](../.claude/skills/catboat/reference/postgres.md).
- A Blank already on SQLite is moved, with its members, links, files and cells, by `bun run blank:to-postgres`, and its
  views and triggers are then written again in PostgreSQL's SQL:
  [Growing onto Railway PostgreSQL](create.md#growing-onto-railway-postgresql-and-s3--r2).

## Files

A thing holds a file by its name, `file:<sha256>.<ext>`: one of its fields like any other, so who
may give a thing a file, or take it off, is the app's triggers' to say. And a file is let out through
a doc that holds it, to whoever that doc is said to: who reads a file is the view's to
say, as who reads anything is.

```ts
routes: { ...s.routes, ...files(s, store) } // catboat/files
```

- `PUT /file/<its name>` keeps what's sent and answers `file:<sha256>.<ext>`: its name is what's in
  it, so the same file is kept once. From this site's own pages alone, by a link, and only so big
  (`{ max }`, 8 MiB unless said; an app that starts `blank()` says it last: `blank(…, { max })`). One bigger than
  `unheld`, below, is refused too, whatever `max` is; and a file is held in memory while it is kept.
- `GET /file/<sha256>.<ext>?doc=<a doc's name>` gives it, if a thing in that doc, as the asker
  sees it, holds that name. Not there, and not yours, are the one answer. It is never this site's own
  page: it runs nothing, it is what its name says, and what isn't a picture or a sound is taken down,
  not shown.
- A file said to `anyone` is given to whoever asks, through the doc that says it: with no link, or one that opens
  nothing, as with one that does. The app says so in SQL, and nowhere else:

  ```sql
  create view doc_public (who, doc, kind, key, fields, sort) as
  select 'anyone', 'public', 'a-resource', id, json_object('file', file), id from resource where file is not null;
  ```

  Its address is `/file/file:<sha256>.<ext>?doc=public` (the same `file:<sha256>.<ext>` name kept in `catboat_file`
  and in the doc's fields; `PUT` answers `201` with `Location: /file/file:<sha256>.<ext>`, while physical storage holds
  `<sha256>.<ext>`). `anyone` reads files and nothing else: it is no member's who,
  and a link an app says is `anyone`'s opens nothing. A file not said to it is answered 401 to whoever has no link,
  there or not, so a stranger is told of none. A file said to whoever asks is kept by their browser for a year;
  one given only because it is said to `anyone` is `no-store`: no cache keeps it, the browser's own included, so
  it is sent whole each time it is opened, and once the view stops saying it, its address gives it to nobody (a copy
  already taken down stays where it is).

- A file is called what its doc says, the `name` in the same fields as the file:
  `json_object('file', file, 'name', name)`. It is sent in `content-disposition`, so a PDF is saved as
  `Autumn term.pdf`, and a picture, shown still, is saved so too.
  - It ends as the file does, whatever the name says. A control character, a character that turns words round, a
    quote or a slash is a space in it, it is cut at 120 characters, and one that isn't ASCII goes whole in `filename*`
    (RFC 6266).
  - Whoever is given the file is told the name their own doc says; whoever is given it because it is said to `anyone`,
    the one said to `anyone`.
  - A doc that holds the file twice, under two names, calls it by the first of them in order (as SQLite sorts words:
    capitals first), so it is the same each time. One that says no name is passed by.
  - A doc that says no name has its file saved by its hash, `<sha256>.pdf`. The name a file was kept with isn't kept.
  - A member's browser keeps the file for a year, and what it was called with it: a name changed since is seen by
    whoever hasn't opened it yet.

- Each file stored is recorded in the database once it is stored (`catboat_file`: who uploaded it first, how big, when; apps that
  reference `catboat_file (name)` call `fileTables(db)` before `app(db, sql)`). One
  that no doc holds counts against its keeper, so far and no further (`{ unheld }`, 64 MiB unless said). It is kept
  for good, unless `SWEEP_FILES` says a number of days (or `{ after }`, in ms): once no doc has held it for that
  long (kept again, from then) it is swept away, at a start and every hour after. A file being swept is copied
  first beside it in the blob store (`<name>.sweeping`), and its name noted (`catboat_sweeping`): one a doc holds again
  meanwhile is put back from the copy, which is let out in its place until it is, and a sweep that stops partway
  is finished by the next. Since when none has held it is
  found either way, so `SWEEP_FILES` can be said later. Whether a doc
  holds it is read of every doc, as anyone sees it, and only when all the keeper has kept, held or not, would be
  past the limit (todo 115). A file kept before the record was is never
  swept.
- `store` is anything that gives a file by its name, and takes one away: `folder(path)`, or S3 by Bun's own client
  (`Bun.s3`, which reads `S3_BUCKET` and the rest, or an `S3Client` of your own).

On the page, a thing asks its doc: `this.doc.keep(file)` answers the name to write, and
`this.doc.href(name)` is where it's read from.

## Compute

Each member's cells, beside the app's docs, as docs of their own: `app(db, sql, { compute: true })` wires it
(`src/compute.ts`, its docs and rules `src/compute.sql`). An app whose SQL says a doc compute says too (`cells`,
`credentials`, or `needs` where the store holds assemblies; read as SQLite reads it, so not one only spoken of), as one
made before compute may, is refused before compute
makes its tables, so the store still opens on the catboat it ran on, where the doc is renamed. Asked with
`{ yields: true }`, as `blank()` asks unless told otherwise, compute is left off such an app instead: it starts as it
did, the log says which doc to rename, and its page is served without what is compute's (`s.page`'s `without`).
`compute: false` turns it off, and what each member kept stays in the store. Either way an agent is told there is none
(`assemblies.told`), a needs file is refused as it is written, and an assembly fails its trial where a web component of its
imports a module that shows compute (`COMPUTE_MODULES` in `src/public-modules.ts`); what was live before stays. It is the same on PostgreSQL, but for how it is kept (below). A cell is a row (`catboat_cell`): its member, its name (a
path of words, as `price` or `cart/total`), a value (JSON) or a formula over other cells, a media type, who else may
read it, and, for a value, when it was last written (a formula keeps no time: what it reads keeps it, and a page that
says when shows the time of the cell it reads, as the harbour does for the weather it reads from another's). `cells`
is a member's own, each an `a-cell` keyed by its name, its fields `name`, `json` (its value as JSON text, at most 5
MiB), `formula`, `type`, `error` (why its formula couldn't be worked out, or its source can't run: its value is the last
it had), `trouble` (why its value isn't up to date, below), `shared` (member ids, as numbers, or `"*"` for everyone),
`with` (those members' names) and `at`; a change that says each field as it is writes nothing. A cell is added by the same fields, so one
removed is added again as it was: with a `formula`, its `json` is its result, and is let be.
`cells/<id>` is member `<id>`'s cells shared with whoever reads it, their values alone, never their formulas (nor why
one couldn't be worked out, which may say what a cell it reads holds: its `error` says only that it couldn't), and
`cells/*` every other member's so shared, each keyed as a formula names it (`/2/guests`), with its `name`, its `member`
and `by`, their name. Each is in name order (its `sort`), `cells/*` by its member's name first. A page opens them, and writes them, as it does any doc; so does an agent at the door,
with the door's own tools. A cell is written by its member and their agents alone; a member who is an agent keeps
none.

A formula is shinko's language (`src/shinko/formula.ts`, brought from a checkout of blueshed/shinko with the tests
that hold it there, `tests/shinko/`, by `bun run shinko <checkout>`, and changed only there): it reads only the cells it
names, in braces, and reaches no clock, network or host, so a member writes one with no approval. `{~/guests}` is one's
own cell, `{/2/guests}` member 2's where they share it, `{/*/guests}` everyone's who does, as `{ "2": 3, … }`, and
`{./b}` or `{../b}` beside it. A path with no cell reads the cells below it as an object, or into what a cell above it
holds; `{/*/…}` reads each member's path so, as `{/2/…}` would, and leaves out those who give it nothing. A formula is
written as a function of what it reads, called with them, so each is named once and its result is what it gives:
`((cost, rate) => cost * rate)({~/cost}, {~/rate})`, its cell's type saying what that result is; a short one may say
the cells in place, as `{~/guests} * 2`. The whole language is listed for an agent in `src/compute.md`, and a test holds that
list to the evaluator's. Beside it, compute gives a formula two functions of its own (`FUNCTIONS` in `src/compute.ts`):
`json(value)` is a value as JSON text, so what a post asks can hold a cell; and `time(at)` reads a time a cron wrote as milliseconds, where it says its zone or is a
day alone (a day in UTC), so a deadline or an age is worked out; a time with no zone would be the server's own, and is
refused, as is a day the calendar hasn't (31 February). A formula that can't be read is refused, with the write; one that fails as it runs keeps its last value and
says why (`error`).

**Worked out in the write.** Each cell a write changes, however it is changed, is marked (`catboat_cell_dirty`) where
what a formula reads of it changes (its value, who may read it, or whether it is up to date), its own formula, or where
it is; its type or time alone marks nothing. Before the write is done, compute works out again every formula that reads what changed (each
formula's references are kept as it is written, `catboat_cell_input`): those reached, once each, in the order they read
each other. Everyone's cells a path reads are read once a write, for every formula reading `{/*/…}`, and each reader
is given what is shared with them (no formula changes what it reads); where the write puts one, they are read again. So a cell and all
that reads it, another member's included, change together, and a page hears them as one delta. Formulas that read each
other round about aren't worked out: they keep their values, and say so. A write that would work out more than 10,000
is refused. What an assembly's migrations change of the cells is worked out in the transaction that makes it live, and
a cell moved is heard where it was too. Preview's copy of the store works its formulas out as the app does
(`attachCompute`), and runs no source. As it is made, what the assembly previewed needs of the member is set up on it,
as they would in Needs, but for what is optional or a credential; and where a source it needs gives an `example` of what
it brings, that is put in the cell it feeds, where that cell holds nothing (`examples` in `src/needs.ts`), its `trouble` saying it is
an example, as does all that is worked out from it. So a page fed by a source is seen working before it is approved. A
trial, on either store, works every formula an assembly needs out from those examples (`workedOut` in `src/needs.ts`), in a store
of its own in memory, and one that can't be worked out fails it by its name, unless it was live already. What reads a
source with no example, or a cell nothing says the value of, isn't said to fail: whoever wrote it is told what that is.

**Trouble travels with the value.** A source that fails, and a formula that can't be worked out, keep the last value they
had, so what is worked out from it would look as good as new. Each such cell says so: the cell a failing source feeds,
every formula that reads it, and every formula that reads those carry a `trouble`, the cell where it began and why
(`sources/weather: api.example.com answered 500`), until it works again; the formula that fails itself says its `error`.
It is worked out as values are, in the same write. Of another member's cell, only that it isn't up to date is said, as
where it began may be a cell they share with no one. A value the member writes over it is up to date. A card shows the
last value and, under it, why it is the last.

A cell's media type says what its value is and how it shows: `text/plain`, `text/markdown`, `application/json` or
`text/javascript`, with `shows=` the way it is drawn and the way's own parameters, as
`application/json; shows=money; currency=EUR`. It goes with the cell wherever it is shared, so every page shows it
alike. On its card (`src/the-cell.ts`) each type is drawn by a `show-<way>` (`src/shows.ts`) and written in an
`edit-<type>` (`src/edits.ts`): a number on one line, JSON written out over lines, formulas and code in a fixed width.

A `text/javascript` cell is code, kept as words: a generator's body, whose numbers its card draws. It is run for that
and nothing else (`src/series.ts`): in a worker started in a frame of its own (`sandbox="allow-scripts"`, an origin of
its own, so no cookie, page or store of the member's) whose policy, `default-src 'none'`, the worker inherits, so it
reaches no network; the frame is taken away when it answers, after a second, or as its card is drawn again or the panel
closes, and what comes back is drawn only if it is a list of numbers. The policy names the frame's one script by its
hash (`RUNS`), worked out without `crypto.subtle` (`src/sha256.ts`), which a browser gives no page on a plain-http
address other than its own machine's; Preview's policy, which a frame inside it takes too, names it as well. The server never runs it, and a formula naming the cell reads its code, so code a member writes
changes no app: an app's code still comes by an assembly.

**Sources.** What a formula can't reach comes in by a source: a cell under `sources/` (`sources/<id>`) whose value says
it, run by the server for its member from when it starts, page or none (`src/sources.ts`), into a cell of their own
(`into`, named as a cell is, not under `sources/`, fed by one source), with the type of what it holds (a way the
member chose for that cell kept, where the type is the same):

- `{ kind: "cron", every }` the time, as ISO text, at once and every so many milliseconds (a second to a day);
  `{ kind: "cron", at: "0 9 * * 1" }` at each minute a schedule says, in UTC (`src/cron.ts`).
- `{ kind: "bag", from, keep }` `from`'s last `keep` values (1 to 500), the latest last: its value at each commit,
  seen as the commit is made, though commits are heard together; started again with its entry as it was, it goes on
  from what it kept. `from` isn't its own `into`, nor above or below it.
- `{ kind: "fetch", url, every or at, credential? }` what `url` answers, JSON or its text: a server started again
  fetches once `every` has passed since it last set `into`, not at once, where no one has set `into` since and its
  entry is as it was (`catboat_source_set`); a member's first, said later, fetches at once.
  One that fails keeps what it had. The address reached is the one its name was looked up as and found public, its
  name sent as the `Host` and checked against its certificate, so a name that answers otherwise when asked again
  isn't asked.
- `{ kind: "doc", doc }` the doc's things as an agent of the member reads them (`compute/<id>`, in `asks`), so no link,
  again after each commit that writes a table its view reads (one that reads the clock, after each); a doc of the
  app's, not `cells`, which a formula reads. One whose write is refused writes it again at the next commit.
- `{ kind: "post", url, from, credential, headers? }` `from`'s value, as JSON, posted to an https `url` with the
  member's credential each time it changes, and what is answered, JSON or its text: a service asked, as Claude's
  Messages API is (`headers: { "anthropic-version": "2026-10-21" }`, a credential for `api.anthropic.com` by
  `x-api-key`), a formula making what is sent and another reading the answer. What it costs is bounded: a post at most
  once a minute, the latest change sent when the minute is up (`POST_GAP`), and the member's sources 100 a day with each
  credential (`POSTS_A_DAY`), however many there are and those since taken away among them, after which each says why
  until the day is up. It may post to any address on the credential's host. Its last post and what it last sent (a hash)
  are kept in the store (`catboat_source_posts`), and each credential's day and count (`catboat_credential_posts`), so
  neither a server started again nor a change to the source begins its bounds again, and one started again with its
  entry as it was doesn't send the same again. It waits two minutes for its answer
  (`POST_WAIT`). One the service did none of (it answered 429, 503 or 529, or was never connected to) is asked again, a
  minute later and then twice as long each time, to an hour, or once the service's `Retry-After` (in seconds, or a date)
  has passed if that is longer; each counts in the day's. That wait is kept too, so one started again with its entry as it
  was waits out what is left of it, and longer from there. Changed, taken away and added again, or asked to run, while its post is out, it sends nothing beside it: it
  waits for the answer, keeps it, and what was answered counts as sent, with whichever credential, unless its `url` or its `headers`
  (their names and words, in any order) changed: then that answer is let go, and it asks anew. A member taken away takes theirs with them: one invited since with the same id
  gets neither the answer nor the count (`catboat_compute_left`). One sent and not answered may have been charged for: it says so, and is sent again
  only once `from` changes. Until its answer comes, `into` says in its `trouble` that what it holds answers what was
  asked before. Its headers are its own words, never those the server says of what it sends (`Host`,
  `Content-Type`…), and the credential's header is the credential's, whatever the case either is written in.

Each runs from when it is said until it is changed or taken away, the others running on as they were. What it sets is
set only while its entry says what it said as it began, checked in the transaction that sets it, so an answer that
comes after its source is changed or taken away sets nothing. What sources set and say in one turn of the clock is one
commit (one upload, on a snapshot store), each in a savepoint, so one refused is refused alone. One that can't run says
why on its own cell (its `error`) and on the one it feeds (its `trouble`), the rest run: at most 20, one more refused as it
is added (one more would stop the last by name, not itself), each `into` fed by the first that names it, worked out
again as they change. A server started again says what a source last said until it works. A source fed by what it sets, as each set is heard and leads to the next,
is stopped at the tenth, and says so until it is changed; a post, before it posts past it. A cell changed by the app's own SQL (`store.mutate`), which
no write works out, is worked out in a commit of its own once it is heard. A fenced snapshot store stops compute as it
next writes or fetches.

**Credentials.** A fetch or a post names a credential, kept for the member by its name (`src/credentials.ts`,
`catboat_compute_credential`): the host it goes to, and a header (not one the server says itself, as `Host`) or a query
parameter, its value sealed as sign-in
tokens are: encrypted with `LINK_KEY`, and with none said, kept as it was given. The `credentials` doc lists them by
name, never a value. One is given (`value`) at the member's own page, never by an agent, and never said again, to a
page, a cell or an agent, nor kept anywhere else: `catboat/undo` never undoes a credential, `catboat/trail` keeps its
write without its value (as it keeps a cell's without what it holds), and a copy of the store (Preview, a trial) keeps none. It is written by its fields, never a
patch, and the doc's triggers hold an agent and a new host to the same rules. It is posted with only where its member said
it may be, as they gave it or since (`posts`, a tick in Credentials): an agent may add a post source, and what it sends
and what it costs are the member's, so a post by one not ticked sends and counts nothing, says so, and goes once it is.
It goes to its own host alone, over
https, and an address of a source's carries no name or password of its own. A fetch or a post reaches only a public
address, follows no redirect, waits 10 s (a post, two minutes) and takes at most 5 MiB; another of the host's addresses is tried only where
one couldn't be connected to, so nothing sent is sent twice. Written with
`check` (an address on its host), as it is given or later, by its member or their agent, the server asks that address
and says how it answered, by its status alone, as `checked` (`{ said, fails }`), so a mistake is found before a source
runs on it; the answer is kept on the credential as it was asked, so one changed while its check is out is asked
again. A 401 or a 403 is said as the credential refused; any other answer but yes, as saying nothing of it (an address
that isn't there). A source whose service refused its credential is asked to run as the credential is changed, a post
within its bounds; one that may have been done (a post never answered) isn't. One kept is changed with its value left out, which keeps the one given, for the same host.

**On PostgreSQL** (`src/postgres-compute.ts`) the store holds the same tables, and the same code works them out. A formula
reads one cell and then another, so each server keeps a copy of those tables in its memory, in SQLite, and works on
that. A write that changes a cell brings the copy up to date, works its formulas out there, and writes what changed back
in its own transaction, so a cell and all that reads it still change as one, whichever server wrote. Writes to a schema
take turns, as they did, so two servers never work the same cells out at once. Each change is numbered
(`catboat_compute_log`), and a server asks for those after the last it has. One server runs every member's sources
(`catboat_compute_lead`): it says so every 20 seconds, and gives them up as it stops; where it has said nothing for a
minute, another takes them up, and what it had still to set is refused. What a bag keeps is written beside each change
of its `from` (`catboat_bag_due`), so it misses none that another server wrote, nor one written while no server ran the
sources. A credential is sealed by the server before it is sent: neither its value nor `LINK_KEY` reaches PostgreSQL.

**The cards.** `catboat/the-cell` is one cell's card, placed by any page: `<the-cell name="guests">` is the member's own,
read and written through their `cells`, and one that isn't there yet is added from it; with `of="2"` it is member 2's, as
they share it, to read alone. The headcount's total is one. `catboat/the-cells`, the Compute panel, shows all of the member's `cells`
as cards, and after them what other members share with them (`cells/*`), each to read alone, with whose it is and how a
formula names it. A card's front is its name, its type and way,
its formula, and its value drawn by a reader of its way (`src/shows.ts`: `show-text`, `show-number`, `show-money`,
`show-markdown`, `show-tree`, `show-line`); a way no reader is defined for is drawn as a tree, a long string in it folded, and of a large value only the beginning open: the rest is drawn as it is opened, a long list a hundred at a time. Edit, or Add a cell,
turns a card to its back, where its type is chosen before its value is written (text, number, markdown, JSON, a
formula, code or a source), and what is written is read as that type alone, never guessed at: a postcode written as text stays text,
and a number is refused unless it is written as one. The ways offered are its type's; the one chosen is kept in its
media type, beside what the back doesn't show of it: a card saved as it was keeps its type whole. A card says who its cell
is shared with, everyone or each by name. A card turned over keeps what is written on it as the list changes, stays where it is in sight with the keys where
they were, and a card is drawn again only when its cell changes. Where another (an agent, another page) changed the cell
meanwhile, Save says what it is now, and saves over it only when pressed again; where it was removed meanwhile, what is
written stays, as a new cell's by that name, and the back says so: Save adds it again, shared with whom it was. A source's card says in words what it does (`src/source-says.ts`), when the cell it feeds was last
set, and why it can't run; a fetch and a post have Run now, which writes `{ "run": true }` on the source (a post's, once a dialog has asked, as it may be charged for again): it runs at once, whatever its
schedule, a post within its bounds, asking what it last asked again. Its back has a field for each part of its kind
(`edit-source`), its cells named as they are called.

**The panels.** `catboat/the-credentials` gives,
changes, tries and forgets the member's credentials through the `credentials` doc, and `give()` opens its dialog
alone, a credential's name, host and place filled in, for its value. `catboat/the-needs` lists what the live
assemblies need of the member (the `needs` doc, below), each set up or with its ways to be: Set it up, Use Ben's,
or, a credential, Give it, which asks the page by a `credential` event and is answered in Credentials; one that differs
offers Take the app's, and one the app needs shared that isn't, Share it with everyone. A source says what it does, as
the row in `assemblies` does of each (`src/source-says.ts`): where it reaches, with which credential, and when. Set up
the rest sets up, in order, each still to set up that isn't optional or a credential,
and stops at a refusal, saying it. Set up from there, focus goes on to the next need still to set up. What an app
since taken away left, the cells and sources nothing live needs, is listed last, and Take away what's left takes it all
away, once a dialog has named it. Each opens its
doc inside itself, they share `src/panel.ts`, and blank opens them from the avatar's panel, as Compute, Credentials and
Needs.

## Assemblies: the building loop

An app can be grown from blank while it runs, an assembly at a time, written as its things are: by a member, or by
their agent at the MCP endpoint. What an assembly is, and each phase of this loop, is the [specification](spec.md)'s (the
building loop); what it may hold, by name, is what an agent is told (`src/assemblies.md`). An app enables it
(`catboat/assemblies`), and starts with only members; the rest is written, live, while it is used.

```ts
const a = assemblies(db, sql); // around the app's own SQL, as the members are
// the MCP endpoint tells an agent of them, of what has been written, and whether there is compute
const { s, remake } = app(db, a.sql, { mcp: assemblies.told });
const tries = a.serve(s, remake); // an assembly written is tested; one approved is run; Bun.serve's routes: ...tries
```

Two docs hold them: `code`, the app as it stands (`doc_code`), and `assemblies`, every assembly waiting
(`doc_assemblies`).

- Each is held by its name, which says what it is (`src/assemblies.md`). In `code`, each is a thing of its kind:
  `a-migration` (an assembly's SQL: its views and triggers, remade at every start after the app's own SQL, and its run-once migration, run when approved),
  `a-component` (run once, with `catboat` in reach: all of `catboat/thing`), `a-style`; and the database's tables,
  as SQLite keeps them (`a-table`), for whoever writes the next assembly; and, for a day after, the last assembly
  approved (`a-change`), whose `says` a page shows as a notice, once in a browser (which stores what it was shown in its storage).
- **An assembly says what it needs of each member's compute** in a file of its own (`harbour.needs.json`,
  `src/needs.ts`): the cells, sources among them, and credentials, each by its name, any `optional`. Its trial holds
  each to what the member's own write of it is held to (a cell's name and value or formula, the formula read as shinko
  reads it, a source's entry as `src/sources.ts` reads one, its address on the host of the credential it names, a
  credential's host and header or query, never its value) before anything runs, and fails on the first that isn't, by
  its name; or on a formula, a source or a credential's place that another live file needs by the same name to be
  something else (`clash`), as a member's cells are named once for every app. The row in `assemblies` says them under what
  it adds, each source with what it does and each credential with its host and whether it is to post; and it says of the
  assembly's SQL where that can read every member's cells (it names `catboat_cell` or `doc_cells`), what members changed in
  every doc (`catboat_undo`), or what is sealed (`decrypt`, `catboat_compute_credential`, `catboat_link`), which is the
  approver's to weigh. Approved, the file is live by its name as the rest is, and in no `a-` thing of `code`, as a page needs
  none of it. A store from before is brought forward by a step that makes its code table again, to let the name in.
  What is live is each member's `needs` doc (`src/needs.sql`, made where the store has both compute and assemblies):
  an `a-need` for each, by its name (a cell's, `sources/<name>`, `credentials/<name>`: no cell is named under
  `credentials/`, so the two never meet), once however many files say it
  (the first by name is the one listed), cells before sources and credentials last, with `what` it is, the `need` as
  said, whether it is `optional`, whether it is `met` (the member has the cell or the source, or the cell a source
  feeds reads another member's; or a credential by that name for that host, that may post where one is needed to), whether
  it is `unshared` (an app needs it shared with everyone, and theirs isn't), whether it `differs` (a formula, or a
  source's entry, the member has otherwise than the need says it: a later assembly changed it, or they did; a value is
  theirs, and never differs), and `shared`, the members who share that cell with them. A cell the need itself shares,
  as everyone's limit is, is each member's own, and offers no one else's; one it shares with no one (`[]`) is as one it
  says nothing of. Writing `{ "use": "mine" }` on one adds it to
  the member's cells as said, or, on one that differs, makes its formula or entry what the need says and changes
  nothing else; `{ "use": "everyone" }`, on one that is `unshared`, shares it; `{ "use": 2 }` makes the cell a formula reading member 2's, `{/2/harbour/weather}`, so one fetch
  feeds everyone who uses it: one the member keeps already reads theirs, the way it shows kept, and one they don't is
  added. A cell or a source the member still has as a file once live said it (its formula, its entry, or a value by its
  name), and nothing live needs now, is in `needs` too, as `left`: its source would run on for no one. `{ "use": "none" }` takes it
  away, a source with the cell it fed, unless that is a formula or needed still. Each is written through `cells`, and held to its rules; a credential is refused there, as it is the member's
  to give. Nothing is set up, or changed, unasked. A page reads `needs` to say what isn't set up
  yet and to open Needs, as the harbour's and the headcount's do; it writes none of its cells itself.
- **Each style and web component has a sort order** (`catboat_assembly_live.since`), then its name, emitted as
  `doc_code`'s `sort`, so a doc asked for many pages at once is in that order too, and a sort order change updates the
  doc's `rev`. A style's sheet is rendered inside its `a-style`, so the sheets stand in the doc's order however its
  things are moved (a page back after a while receives the whole doc, and moves them). One view sets where each name an
  assembly holds would stand (`catboat_assembly_place`), and approving it and a Preview's copy both put them there:
  replaced, a name keeps its place (an upsert keeps `since`); new, it comes after every live name, by name within the
  assembly, or in the order the assembly gives (`places`, a list of its names, as a folder copied by `blank:out` gives it); removed
  and written again, it comes in anew. Approval stores where each of its names stood before it
  (`catboat_assembly_code.since`), and a revert carries those places, so a name it restores stands where it stood. A new
  name is always the newest, so an open page, which puts a new style after the others, has it where a page opened fresh
  does. Migrations stay by name, as they run. A database from before puts every name at 0, by name, as a fresh page
  rendered them, and a name it removed is put back there.
- **A page runs its web components by the plan** (`a-plan` in `code`, todo 223): each script's name, in its place,
  with the assembly its code is from (each `a-component` says it too), and the app's version. A doc's changes come a
  thing at a time, so `catboat/code` runs nothing until the plan and every script it names, with that code, have
  come; then it runs them as modules run (`docs/archive/blank-spec.md`, section 3): each in its place, after what it
  imports, in the order it imports them, and each once. One that doesn't read as a script, imports one that isn't
  there, is in a circle of imports, or imports one that failed, doesn't run, and says why under its name. Sent a
  new plan, an open page runs only what follows what it ran, if what it ran is how the plan begins, unchanged;
  any other (a script replaced, removed, or imported in another order) reloads the page once, and runs none of it first
  (todo 224).
- **Adding a command to an open desktop.** In a fresh blank, use `bun run blank:in <url> examples/assemblies/desktop`
  and approve it. Start typing a note. With the page still open, bring in `examples/assemblies/words` the same way
  and approve it. Count words now works on the unfinished note. The new script imports the desktop's
  `register` function and adds a button to the existing bar. The desktop knows nothing about word counting.
  Editing the desktop script to import each new command would reload the page and lose the note.
  A fresh page gets both commands and layout from the approved scripts, with an empty note. See
  [the story test](../tests/blank/desktop.test.ts) and the desktop example in the MCP endpoint's `patterns` reference.
- **A page is a web component.** The page at `/` places `<home-page>`, and the page at `/customer`
  `<customer-page>` (opened by a guest link in its address, leaving the browser's own alone), before the doc that holds
  the code, taking no place of its own (`display: contents`); the web component that defines it (`home-page.js`)
  renders what the page holds just before itself, as the body's own, where `page.css` lays it out, so
  its docs are found by their ids and styled by the app's stylesheet. One assembly can put its own beside
  another's page by a script that imports it (`import "./home-page.js"`), as blank's tasks do beside lists.
- **What an agent is told is the migration's**: a doc, `instructions` (`doc_instructions`), each thing's `text`, as
  the one who asks reads it, read through `/mcp/:token` after its own words. Pre-0.2.0 `.html` and `.md` leftovers
  are no longer supported in 0.4.0 and are refused on upgrade.
- **An assembly is written whole**, with one `says`, in one call: aisles is a column, what is said of it and how
  an item shows it. It is written, tested, approved and reverted as one, never half. Written again, it is the
  same assembly, a draft on; only whoever wrote it writes it again or removes it.
- **An assembly written is tested on a copy of the database** (in memory, with no link that opens anything, in a
  child process off the server's thread so a query that never ends is killed after a few seconds and never blocks the
  server or a restart: `src/try.ts`, todo 242; Preview refuses any assembly still being tested or that failed): as
  approving it would, and a start after it. It is tested once its write is answered (the server's next turn, never
  inside the write), and again only when its code changes or another is approved; until then it can't be. What it did
  is recorded beside it (`tested`), in two lines. The first is for whoever approves it: that it runs, or how it fails; any rows
  lost; the tables it makes. The second is for whoever wrote it, and the page keeps it under Code and details: that neither
  the page nor what each member may write was tried, and how each doc view it changes is asked (`health` in `src/touched.ts`): its parts, `sort`, the clock, each table a part reads row by row for one
  doc (by SQLite's plan, its tables' sizes forgotten), and what a write to each table costs, timed on the copy: one
  of its rows written as it is and undone, and each part that reads it asked for one doc. One that fails isn't approved
  until it is written again. A draft's SQL runs over every member's rows there, so the copy encrypts by a throwaway
  secret, and the words say only what the SQL says: a `raise` or a quoted value it built from a row is `'…'`, or
  "a rule refused it, in words its SQL doesn't say". Its SQL is read before it is run, tested or approved (`src/sql.ts`):
  a statement that begins `attach`, `vacuum` or `pragma` is refused, as the first two reach a file beside the database
  (the live database is one, and a draft is run before anyone approves it) and a pragma may set the server's SQLite for
  every database it holds; and one that begins `begin`, `commit`, `end`, `rollback`, `savepoint` or `release`, as it
  ends the transaction it is run in, or opens one inside it, and what was written before would be kept though the rest
  is refused. The `end` a trigger closes with is its own. A comment `/*` left open is refused, as it would take in what
  is run after it; and a parameter (`$`, `@`, `:` or `#` outside quotes), as nothing gives an assembly's SQL one, and
  SQLite reads a quote in its brackets as a letter, so what stands after it isn't the string it looks to be.
- **It is on nobody's page until it is approved.** Preview opens the page as it would be with it, in a frame of no
  origin of its own (`sandbox="allow-scripts allow-forms"`: its scripts run and its forms and dialogs answer), over the
  page: what the assembly runs there can't reach the page, its link or its socket. The frame's socket is the page holding
  it (`src/frame.ts`): what it sends goes on the page's socket marked as the assembly's, and the server answers from a
  copy of the database of that page's own, with the assembly applied, made again when it is written again and let go
  when the frame closes or the page goes. The page drawn is the one it is opened from; or, where the assembly draws
  pages (`chat-page.js` draws `/chat`) and that isn't one, the first of those, which approving it there goes to. What is written in the frame is stored only in the copy; members are read
  there, as the page will have them, and not written; the assemblies are not in it. It reads a file by a pass of its
  own, through the copy's docs, and keeps none. Any member may preview any assembly (a guest by an app's own link may
  not), and the frame reports whether the page runs, or what failed, and the order its scripts ran in (`order` in
  `catboat/code`), which Preview shows.
- **Approved, it is live**: in one transaction, its migrations run (each recorded as `forward`'s are, and its views,
  triggers and rules made again), and every open page has it. Approve names the draft it was shown, and the app's
  version it was shown on (`seen`, a name the row doesn't have, as an update's fields are patched over the row's: a page
  from before sends none, and is asked to load again). One written since, or shown before another was approved, is
  refused. Each assembly keeps the version it was last written against (`against`), and its number is never given again
  (`autoincrement`), so a frame open on one removed approves nothing. Once the app has moved past it, or once it has been
  edited (`draft > 1`), it is approved by a person the database has seen preview that draft on the app as it is:
  `catboat_assembly_seen`, recorded once the preview frame settles cleanly (`ran: []`, todo 319). The draft's scripts share a page with what
  reports them, so a clean report finds a mistake and proves nothing of a draft meant to deceive: the person reading it is the gate. Until then its row's Approve says "Preview to approve", in place of its Preview button, and a tap on it opens Preview, where it is approved; it is disabled only while its trial on a copy runs, or after it failed, as the row says. Its row lists what it adds, replaces (`replaces`) and removes, what has changed since (`changed`), and
  whether whoever reads it has previewed it (`yours`). An open frame is let go on approval and answered no until it is
  shut; the page explains why and offers Preview again. Written again while it is open, it is shut and rendered again;
  a frame not rendered by the time another is approved, or closed, isn't rendered at all; and a doc the frame is refused
  is reported as a failure, not as a page that runs. Approving is a person's, never an agent's; which person is the app's
  to say, by a view of its own, `approvers (member)` (blank's: the owner; with none, any person). The assemblies doc
  sets `approves` for each reader, so Approve is offered to nobody it would refuse.
- **Reverted**: the last assembly approved, by an assembly that puts back what was live before it, each
  name where it stood, approved as any is. What its migrations made of the tables stays.
- Every assembly is stored, with who wrote it, the agent it was written by, who approved it, and in what version
  (`catboat_assembly`, `catboat_assembly_code`); what is live is `catboat_assembly_live`.
- On the page, `<catboat-doc doc="code">` holds the live code (`catboat/code` places the page's
  element, renders an `a-style` as its look, and imports each planned module from `/code/v/<version>/<name>` or
  `/code/p/<pass>/v/<version>/<name>` via the page's import map to `/_catboat/*.js`), and
  `<catboat-doc doc="assemblies">` lists the assemblies waiting (`catboat/an-assembly`: what it did on a copy, Preview,
  Approve, ×). Blank's page loads each of these, and each panel the first time it is opened, from `/_catboat/` too
  (`SHELL_MODULES` beside `PUBLIC_MODULES`, `src/public-modules.ts`), so the page and an app's code hold one of each. `serve` answers the module and preview routes (`/_catboat/:name`, `/code/v/:version/:name`,
  `/code/p/:pass/v/:version/:name`, `/code/try/:pass/:name`). Preview runs in a CSP-locked opaque-origin frame
  (`connect-src 'none'`, `form-action 'none'`, `<link>` stylesheets, hashed import map, `worker-src blob:`; external
  fetches/tiles/fonts are blocked, `localStorage` throws, a worker starts only from a Blob, and the frame's address is
  `about:srcdoc`). Where a frame may navigate is said by the page holding it, so the frame is inside a document of
  catboat's own that says nowhere (`frame-src 'none'`) and passes messages between it and the app's page, which needs no
  policy and may hold other sites' frames. A draft that tries to leave, or that loads its page again, closes Preview; a
  link to a place in the page doesn't (`confined` in `src/an-assembly.ts`; what it can still reach is
  [deferred](deferred.md), P). Styles change where they stand;
  appended modules hot-load against the pinned version without reloading, while replaced or removed modules reload
  the page once.
- **Carried by files** (`examples/assemblies/carry.ts`): `blank:out` writes a file for each live name, and
  `places.json`, its names in their places; `blank:in` writes the folder in as one assembly, with those places, so its
  styles and scripts stand in the same order there. A folder without `places.json` is written in by name, and one
  with a `postgres/` folder has the SQL there written in its place, where the store is PostgreSQL's. Carrying by
  files is for migration-free databases: any database that has approved a migration (including the supplied Lists, Japan
  and Northwind assemblies) is refused, because a folder of live names cannot reconstruct the order earlier migrations
  ran in.

```mermaid
sequenceDiagram
  autonumber
  participant Ag as AI Agent (/mcp)
  participant S as Server (assemblies.serve)
  participant Mem as In-Memory Copy DB
  participant Hu as Human (Browser Shell)
  participant Fr as Sandboxed Frame (opaque origin)
  participant Live as Live SQLite DB

  Ag->>S: add_thing(assemblies, { says, code: { *.migration.sql, *.sql, *.css, *.js, ... } })
  S->>Live: Store assembly + its code
  S->>Mem: Copy DB (links scrubbed) -> parse *.js, run migrations, remake views/triggers, restart check, row & instructions diff
  S->>Live: Save tested report & fails (0/1)
  S-->>Hu: Assemblies menu updates live

  Hu->>Fr: Click "Preview" on an-assembly (modal dialog + sandboxed iframe)
  Fr->>S: Relay over postMessage -> WS { open, try: assemblyId }
  S->>Mem: Serve per-user copy (members read, not written; no assemblies)
  S-->>Fr: Each doc whole { things } + { opened: 1 }
  Fr->>Hu: Report "It runs on the page." (or "… at /chat", or runtime errors)

  Hu->>S: Click "Approve" -> { approve: { draft, version } }
  Note over S,Live: Refused if agent, stale draft or version, untried on a version moved past or edited draft, pending/failed test, or combined with edit
  S->>Live: Single TX: approve + *.migration.sql + remake SQL views & triggers + FK check
  S->>Live: Re-run tests on remaining pending assemblies
  S-->>Hu: Live pages update; MCP endpoint instructions update
```

SQL can't change a database's shape from within a write, so catboat lets a module act around one
(`s.around`): `assemblies` runs an assembly's migrations there, and refuses in words (`No`).
A page previewing an assembly speaks on the page's own socket: catboat lets a module hear each
message first, read and known whose it is (`s.hear`), and `assemblies` takes those of a preview for
its copy of the database, leaving the rest to catboat.

Taking this is saying that what the database's rules let in is run in each member's page, as them, and
in the database, as the app. It is for people who trust each other, as the rest is.

## The audit trail

`catboat/trail` records every write that changed the database, in the same transaction as the write, with a
snapshot of who wrote and by which hand (a person's own, or the agent link that acted for them), so history stays
legible if a member leaves or an agent link is rotated.

```ts
const t = trail(db, sql); // or trail(db, a.sql) with assemblies
const { s, remake } = app(db, t.sql, { root });
t.serve(s); // records writes on s, and starts the retention sweep if `keep` is set
```

- **Table:** `catboat_trail (id, at, who, by, by_name, via, op, doc, kind, key, fields)` is made before the app's SQL
  so apps and assemblies can query it directly (for per-doc history views, as it might be). An `add` keeps the key
  that newly appears to its writer in that doc (or `null` when none or several do).
- **Read-only doc:** `trail` (and `doc_trail`, which an app may override) shows the last `limit` writes (200 by
  default), newest first (`sort = -id`), as `a-write` things to human members named by `auditors (member)` (the
  owner by default, never agents).
- **Size and retention:** an assembly's `code` object is stored by its file names (the source is already in
  `catboat_assembly_code`), and `fields` past `maxFields` bytes (4096 by default) are summarized by size and keys. Pass
  `redact` to customize or omit fields; whatever it says, a credential's value and what a member's cell holds (its value
  or formula) are never kept, only that it was written, its name, type and who it is shared with. And `keep: { rows, days }` to trim old entries at startup and hourly.
- **On the page:** `catboat/a-write` renders one entry with a person or agent icon, who and via badge, operation,
  target doc/kind/key, local timestamp, and expandable fields. `blank` enables it only when `TRAIL=1` (off by
  default; `keep: { rows: 1000, days: 90 }`), behind a **Trail** popover at the top right shown only once writes
  exist and only to auditors; assembly test copies start with an empty `catboat_trail`. Starting an existing database
  without `TRAIL=1` drops the `trail` views and stops recording while keeping existing `catboat_trail` rows intact
  (unswept while off, and visible again if `TRAIL=1` is turned back on).

## JSON Patch writes

`catboat/patch` provides pure, zero-dependency RFC 6902 validation and atomic application (`validatePatch`,
`applyPatch`, `diffPatch`, `guardedPatch`, `PatchError`, `parsePointer`, `escapePointer`, `deepEqual`) shared by
`catboat/store`, `catboat/mcp`, `catboat/trail`, and browser elements. An edit sends either `fields` or `patch` (never
both) via `this.patch(ops)`, `<catboat-doc>.patch(kind, key, ops)`, WebSocket `/live`, `DocStore.write()`, or MCP
`edit_thing`; see [spec.md](spec.md#8-the-triggers) for stored-row semantics, refusals, and caps.

## Undo and redo

`catboat/undo` adds a per-member undo/redo ledger backed by `catboat_undo` and precondition-guarded RFC 6902 patches:

```ts
const { s } = app(db, sql, { root, undo: true }); // or undo: { max: 50, skip: ["reports"] }
```

- **Capture:** Records reversible `add`, `edit`, and `remove` writes whose doc view has a matching `instead of` trigger
  to reverse them (skipping `undo`, `trail`, `assemblies`, `code`, `members`, `credentials` and `needs`, plus any
  `skip` roots). An `edit`'s patches hold the fields the write named, so a field the doc's triggers set from them (a
  cell's `at`) is set again on replay and refuses no redo; a cell's `json` and `formula` are held together, as a
  formula sets the value, so a value made a formula is undone to the value it was. A committed `remove` spends each step, of any member, whose row
  that member reads no more, so in a doc of each member's own rows, as `cells`, another's of the same key is kept, as
  are the steps on it of the member who removed it and of their agents, for when it is added again; a
  removed row is added again from its fields, which say whatever its add needs (a cell's `name`). Removing a member
  deletes their ledger rows and their agents'; removing an agent's link gives its rows to its member, under its name;
  each by a trigger on the table, so the same however they are removed. Preview's copy attaches compute before undo, as the app does.
- **Whose:** A member steps through their own changes and those of the agents whose links they made, the newest first;
  an agent, through its own alone. The last 50 are kept, of a member and their agents together (`max`), or fewer where they hold more than 32 MiB between them, but always the last. `lastBy` and `nextBy` name the agent whose change is next, and are null for one's own.
  `lastId` and `nextId` are those steps. A write may name the step it means (`{"step": "undo", "id": 42}`), as the
  buttons do: where another, anyone's, has been written since, it is refused, and says whose comes first. A member's own write ends what they and
  their agents could redo; an agent's ends what they could of the thing it wrote, and leaves the rest.
- **Replay:** Writing `{"step": "undo"}` or `{"step": "redo"}` to `doc: "undo"` (`kind: "the-undo"`) replays the top
  step as that member through the store's `around` and `recorded` hooks (so app checks run and `trail` logs the real
  target doc/kind/key, not `undo`). A step refused on replay is rolled back, deleted as spent, and answers
  `"that can't be undone any more"` / `"that can't be redone any more"`. A thing added is undone only while it is as it
  was left, by them or their agents: what the store set beside one of their own writes in that doc (a time, a count) is no one else's change, and
  another member's is. A cell is as it was left by its value or formula, its type and who may read it, not by when it was set, nor by what its formula gives,
  which changes with what it reads.
- **Keys:** Undoing a removal, or redoing an add, adds the thing again through the app's `instead of insert` trigger,
  which is given its fields and no key. Where the database chooses the id, it can come back under a new one; where the
  trigger takes the key from the fields, it keeps its own. The member's steps on it, and their agents', follow it to its
  new key. Anything else that holds the old key (another table's row, a link, an agent) isn't changed, and no longer finds it.
- **On the page:** `doc_undo` exposes `{ undo, redo, last, next, lastBy, nextBy, lastId, nextId }` only while the member has history (omitted from
  `list_docs` when empty). Mount `<catboat-doc id="undo" doc="undo"></catboat-doc>` and import `catboat/the-undo` for
  Undo/Redo buttons, which say whose change is next where it is an agent's (`Undo Tide's`), plus Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z / Ctrl+Y outside text-entry controls.

## The MCP endpoint

`src/mcp.ts`: `/mcp/<token>`, MCP (`2026-07-28`, plus `2025-11-25` and older via `initialize`/`ping`) over one POST
route, nothing kept between requests. Unknown or revoked tokens answer `404`; cross-origin browser `Origin` headers
answer `403` (alongside the unguessable path token); unsupported versions in `MCP-Protocol-Version` or
`params._meta["io.modelcontextprotocol/protocolVersion"]` (including on notifications) answer `400` (`-32022` with
`supported` and `requested`); and mismatched headers (`MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`) answer `400`
(`-32020`). On `2026-07-28`, requests must carry `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` (on `tools/call`) —
missing headers answer `400` (`-32020`) — and `params._meta["io.modelcontextprotocol/protocolVersion"]` (missing
answers `400`, `-32602`); unknown or retired methods (`initialize`, `ping`) answer `404` (`-32601`). `server/discover`
reports `supportedVersions`, capabilities, per-member instructions, `_meta["io.modelcontextprotocol/serverInfo"]`,
`ttlMs`, and `cacheScope: "private"` (and `2026-07-28` `tools/list` / `tools/call` carry `resultType: "complete"`,
with caching hints on `tools/list`). Six tools, the
page's one message as named verbs: `list_docs`, `read_doc`, `add_thing`, `edit_thing`,
`remove_thing`, and `read_instructions`; an app that serves files adds `file_path`. An app that serves compute has its
member's `cells` and `credentials` among its docs ([Compute](#compute)). A write answers what changed in that doc, and every open
page hears it. A refusal is in the app's words.

The instructions an agent reads are `src/door.md`, served by `read_instructions`. An app adds its own
words about its docs: `mcp(s, words)`. What is written for the member the link stands for is a
doc of its SQL, `instructions` (`doc_instructions`), read as that member reads it (each thing's `text`) and given first: the agent is
told whom it works for and what they may do, not what someone might. A server may also give references by name,
`mcp(s, { instructions, named })`, each listed in `read_instructions`'s first answer by its first `#` heading and read whole with
`read_instructions` (`{"name": "…"}`). An app that keeps compute lists `compute` (`src/compute.md`) of itself. Blank keeps `src/assemblies.md` in that first answer
and lists `modelling`, `query`, `writes`, `elements`, `page`, `patterns` and, with compute, `needs` (`src/needs.md`) by
name, so an app's own words fit beside it.

## Routes

A route is `#/` and a doc's name, and `route({ places, home, beside })` (`catboat/route`) opens it in the
page's place for it: a list in `list`, a thing's own in `here` with its list beside it in `list`, its row
marked. There is no table of routes: the doc's kinds choose the elements that render it. A script stored in the
database imports it from `catboat/route`. Northwind's page is the one to read.

## App layout & examples

Every example in `examples/` (`lists`, `blank`, `cafe`, `northwind`, `japan`, `calendar` — how each is
started is the [README](../README.md#examples)'s, and [examples/](../examples/README.md)'s) follows the same layout:

- **Static app (`lists`, `cafe`, `northwind`, `japan`, `calendar`):** a `.tables.sql` migration run once via
  `forward()` for tables and indexes; a SQL file for `doc_` views and triggers remade at every start; `server.ts`
  wiring `app`, `members`, `catboat`, and `mcp` (plus `files` where used) and `main.ts` starting `Bun.serve`;
  `index.html` linking a stylesheet (which imports `../examples.css`, over `catboat/page.css`, in Japan, Calendar
  and Northwind `../controls.css`, and in Japan and Calendar `../week-and-month.css`) and `page.ts` importing
  each web component from `components/` (Japan's and Calendar's drag by `../week-and-month.ts`). A component renders in shadow DOM, names its parts for `::part()`, and never
  writes directly — it dispatches `write` (fields to change, or `null` to delete) or `patch` (RFC 6902 ops) to the enclosing `<catboat-doc>`.
- **Blank app (`examples/blank/`):** starts with only `members` and `assemblies`, and grows by
  assemblies written through the MCP endpoint, ours in `examples/assemblies/` (including apps of two pages, each a web
  component, and ES-module components importing each other by name, as `examples/assemblies/northwind.ts` does).
- **Environment:** locally `/in/foo` signs in as the owner. In production (`NODE_ENV=production`),
  set `ROOT_TOKEN` (required), `WRITER_TOKEN` (for `blank`'s agent MCP endpoint), `FILES` or `S3_BUCKET` for
  file storage, and optionally `LINK_KEY` to encrypt links at rest. `.env.example` lists every setting.

For a step-by-step workflow to design and build a new app (starting from a map like
`docs/northwind/map.svg`), see `.claude/skills/catboat/`.
