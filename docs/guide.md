# The catboat guide

How catboat behaves, its limits, and how a database is upgraded: for an agent building an app on it in code. How to do each
thing is the [skill](../.claude/skills/catboat/SKILL.md). What page, server and store promise each other is the
[specification](spec.md). What catboat gives people, and how they start, is the [README](../README.md). Working on the
library is [CLAUDE.md](../CLAUDE.md).

![A browser page and an AI agent send the same JSON messages to CatBoat, which selects, inserts, updates and deletes through a doc's SQLite view, over the app's tables and triggers](artwork/how-it-works.svg)

## A doc's query is a view

An app has a view for each doc, named `doc_` and the first word of the doc's name (`lists` is `doc_lists`; `list/1`,
`list/2`… are `doc_list`). Each row is one thing, as one person sees it:

```sql
create view doc_lists (who, doc, kind, key, fields) as …
```

- **To read** is to `select` where `who` is me.
- **To add, edit or remove** is to `insert`, `update` or `delete` on the doc's own view. Its `instead of` triggers say what
  each means, and refuse in words (`raise(abort, '…')`).
- **A rule a row must keep** is on its table, named in the words its refusal says:
  `constraint "a list needs a name" check (…)`.

How to write them: [the query](../.claude/skills/catboat/reference/query.md) and
[writes and refusals](../.claude/skills/catboat/reference/writes-and-rules.md).

## One message, both ways

```json
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": { "text": "bread", "done": 1 } }
```

From a page, a message with no `key` adds, one with `"fields": null` removes, and any other changes the fields it names. To
a page, a new thing comes with all its fields, a changed one with those that changed, and one that has gone with
`"fields": null`. The whole exchange is the specification's ([the websocket](spec.md#7-the-websocket),
[the publish](spec.md#10-the-publish)). What an app's builder needs of it:

- **A write is answered.** `doc.write()` and a thing's `this.write()` answer `""` once it is done, or the words of the
  refusal. A refusal is also a `no` event on the thing that asked. A page that imports `catboat/said` shows it, in
  `#no`, until something is written.
- **Done means stored.** The writer's own open docs have been told by then, and everyone's where 32 or fewer had changed.
  Beyond that the rest are told just after, and `s.behind()` says how many are left.
- **A view that fails doesn't fail the write.** If a doc's query throws after a write (words read as JSON that aren't), the
  server logs the view's name and tells the other docs. That doc is asked again once something that it reads is written, or views change, or at
  the next write if what failed may pass, such as a limit on time. (PostgreSQL's `statement_timeout`, say. Then everybody's
  waits for that, though the view was slow for one person alone.)
- **When a doc is asked again.** After a write, a doc someone has open is asked again only where its view reads a table the
  write changed. A view that reads the clock (`date('now')`) is asked again each minute too. A write to the database by
  another program is noticed within a second.
- **A view is asked in parts**, cut at its top-level `union all`, and only the parts that read what changed. A view that
  begins with `with`, uses plain `union`, `intersect` or `except`, or ends with `order by` or `limit` is asked whole.

### Things in things

A thing holds others by naming their `kind` and `key` in one of its fields, and each is a row of the same doc
([how](../.claude/skills/catboat/reference/query.md#things-inside-things)).

- A held thing is edited by its own kind and key. Its holder isn't sent again.
- Things nest at most 32 deep, and a doc fills at most 32 times its rows or 32,768 things, whichever is more. A row past
  either limit stands at the top of the doc, and the server logs a warning.
- A reference that matches no row, or that goes round in a circle, is left out.
- A field that is a plain object or list is one attribute, sent and parsed whole each time it changes. Keep those small. A
  list that grows, or is changed an item at a time, is things in a thing.

## A link is who you are

An app says whose each sign-in link is, in a view `link (token, who, agent)`: `agent` is 1 for a link made for an agent, and
0 for a person's or a guest's. catboat makes one for its members, and an app may add
[links of its own](../.claude/skills/catboat/reference/members-and-links.md#other-links).

- `/in/<token>` signs a browser in, by a person's link. `/mcp/<token>` is the MCP endpoint, by an agent's.
- `?link=<token>` in the address of a guest page opens that page by that link, and leaves the browser's own as it was.
- `/out` signs a browser out. It takes a POST from one of the site's own pages. The link still opens what it did.
- A link is checked at every message and before every publish. Once it is replaced, or its member removed, it opens nothing,
  and its pages are closed before they are told anything more. The one page spared is the one that replaced its own link:
  it goes on with the new one. Other pages of that person's, in the same browser too, must be loaded again.
- Guest links are turned off by `GUEST_LINKS=0`, or `app`'s `guestLinks: false`.
- A link that a page copies, or shows as a QR code, is at the page's own address. `LINK_HOST` (or `catboat()`'s `linkHost`)
  says another host name for it to carry: this machine's name on the network, for a page opened at `localhost`, whose own
  address no other machine can open. A name alone, with no `http://` and no port; anything more stops the start. Behind a
  proxy or on a domain leave it unset, as the page's own address is the one people use: left set there, it sends every link
  to that name. A page that is open when it is changed goes on with the old name until it is loaded again. The page is told
  it on its `<html>` tag, which its HTML must then have.
- Links can be kept [encrypted](../.claude/skills/catboat/reference/members-and-links.md#encrypted-links), so that a copy of
  the database opens nothing.

A `<catboat-doc>` says how its connection is, for a stylesheet: `:state(in)`; `:state(lost)`, while it tries again, after 1
second and then up to 30; and `:state(out)`, once the server has refused it, when it is emptied and tries no more. While it
is lost or out it can't be used, and a write is refused rather than kept for later.

### Signing in with an account

`AUTH` names a module that signs people in with an account they have elsewhere. Unset, or `links`, a person's link signs
them in. `catboat/google` is Google's; [signing in](sign-in.md) says how others fit. A module of your own is a function of
the settings that gives its routes:

```ts
// ./auth.ts, with AUTH=./auth.ts in .env
import type { SignIn } from "catboat/sign-in";

export default (settings: Record<string, string | undefined>): SignIn => ({
  routes: (signedIn) => ({
    "/sign-in": async (req) => {
      // send the browser to the other service; or, when it comes back, find out whose account it is, and then:
      return signedIn(req, { issuer: "https://accounts.google.com", subject: "…" });
    },
  }),
});
```

- `subject` is the service's own name for the person (Google's `sub`), never an email address, which can pass to someone
  else.
- A module that can't be loaded, or gives no sign-in, stops the start. Nothing falls back to links. It is run by the server,
  and is as trusted as the app.
- `app(db, migrations, { signIn })` says one directly.
- **A member's sign-in link becomes an invitation.** Opened, it sends the browser to `/sign-in`, and the account that signs
  in is that member's from then on. It works once, and ends after 7 days unopened, but for the owner's (`ROOT_TOKEN`). An
  account that is no member's is refused. Once ended it isn't given to anyone: `members` says `ended` in place of its `path`,
  and `{ "replace": 1 }` gives another. (In JSON its `path` is there, and is `null`.)
- **To invite someone again**, whoever may remove them writes `{ "rebind": 1 }` on their `a-member`: their account and
  sessions go, and they have a new invitation. A sign-in with the old account that was under way makes no session, unless it is
  SQL from outside the app that invites them, on PostgreSQL.
- **A session is one browser's.** The database keeps a hash of its cookie, so nobody comes in with a copy of that. (Links are in the
  database as they are, unless `LINK_KEY` is set. And 0.5.1 on PostgreSQL, without `LINK_KEY`, wrote the cookie itself in the row of a
  pass or a Preview: one that was left there stays until its time is up and another is made, or you delete the rows of
  `catboat_pass` and `catboat_preview` with the server stopped. It signs somebody in only while that session lasts.) It ends
  8 hours after it began, or 30 minutes after it was last used: `app`'s `session: { hours, idleMinutes }` says otherwise.
  (`days` in place of `hours` has no idle limit unless `idleMinutes` is said.)
- **Ending one.** `/out` ends this browser's. A member sees their own in `members`, each an `a-session`, and removes one to
  end it. Replacing a member's link ends all of theirs; a new `ROOT_TOKEN` ends the owner's. Removing a member ends theirs.
- **There is no way back to links.** A database that has used accounts refuses to start without `AUTH`.
- Agents still come in by their links.

Beneath this, `catboat(store, secret, provider)` takes a provider, `{ cookie, who, whoAsync?, mayHaveEnded?, touch?, out?, routes?, hashed? }`, which
says whose a browser's session is in place of looking up a person's link. `sessions(store, signIn)` in `catboat/sign-in`
makes the one above, from a store (`sqliteDocStore(db)`), and a test can give its own. `who(session)` answers at once, with a
`Who` or `null`; if it throws, the session is refused. On PostgreSQL, `whoAsync(session, tx)` is asked instead.
On PostgreSQL `whoAsync` is asked for every open page each time a doc is told, at the moment the docs are read, as a session can end by its time or
by another server's write that isn't heard of yet. So it is to ask on the `tx` it is given: the telling holds that connection until every page has its
answer, and on a small pool there may be no other. All are asked at once, so an app with many pages open does well to ask for them in one query. If
its SQL fails for one page, that page alone is closed. `mayHaveEnded({ whole, tables })` is for a write that no open doc reads: it is given the tables that
changed, and where it answers `false`, as no session has ended since, by them or by time, nobody is asked after.
`touch(session)` is told that a session was used. `hashed` gives a session's hash, for PostgreSQL to keep in place of the session of a page
that reads the app's code or has a Preview open: without it that session is there as links are, encrypted if `LINK_KEY` is set and as
it is if not.

### The store beneath

`app()` puts catboat on a SQLite file. `snapshotApp()`, in `catboat/app` too, puts it on SQLite snapshots in a bucket, and
`postgresApp()` on PostgreSQL. Beneath each is a `DocStore` (`catboat/store`): `sqliteDocStore(db, { secret })`,
`snapshotDocStore(snapshot, { secret })`, or `openPostgresDocStore(sql, { schema, secret })` from `catboat/postgres`.
`catboat()` takes any of them, or a `Database`.

- `s.store.mutate((db) => …)` changes tables outside a doc's write, all of it or none, and tells the open pages. It isn't in the
  order that `s.write` keeps: await one before the other where that matters.
  TypeScript has it on the store that you made or were given (`sqliteDocStore(…)`, or `postgresApp()`'s `store`), as `s.store` may be any.
- Hooks round a write (`s.around`, `s.recorded`) are given the `db` to use. On a snapshot store that is the copy being
  written, so use it and never one kept from outside. On PostgreSQL the hooks are the store's own (`store.around`,
  `store.recorded`), and are given the transaction.
- `s.hear({ message, close })` hears each page's messages before catboat does. While `message` takes its time over a page's
  write, other writes are made before it, and one written as `async` counts as taking its time though it waits for nothing. So
  answer `false` at once, from a function that isn't `async`, for each message that isn't yours. A page's write is heard once all that
  the page said before it is answered, so what you send in answer comes in order. So where an
  app hears messages, the writes that one page sends together are told one by one. A stop waits while you go on answering what was
  said before it, and gives up after 5 s without an answer; what runs your server may end it sooner.

## The trust network

`members` is a doc like any other: the people who are in, and their sign-in links. `app()` puts it in every app.
What an app adds to it is in [the skill](../.claude/skills/catboat/reference/members-and-links.md).

An `a-member` has `name`; `by`, who invited them; `me`, 1 on your own; `yours`, 1 if you may remove them; `colour`, 1 to 6;
`agent`; `present`, 1 while they have a page open; and `path`, their link, which every person is shown. The people in an app
trust each other, so any of them gives somebody their link again when it is lost, or shows it to another device of theirs.
Once they have signed in with an account they have no link, and `account` is in its place, for them and whoever invited them.
An `a-link` is a link you made for an agent, and only you see it. The rules:

- You invite as yourself. The invitation is the new member's sign-in link.
- You name only yourself.
- You remove only those you invited. The owner removes anyone. Those they had invited pass to whoever invited them.
- `{ "replace": 1 }` on a member replaces their link: yours, or that of somebody you may remove. The old one opens nothing. The owner's is
  `ROOT_TOKEN`, and is replaced by starting with another.
- You make links for your agents. An agent has a `who` of its own, `agent/<id>`, never given to another. It sees and does
  what you may, with three exceptions: it is told no link, makes none, and invites, names and removes nobody.
- An agent's link may have an end (`until`, as `2027-01-31T00:00:00Z`). Past it, it opens nothing and is `ended`. Given a
  later end, or none, it opens again.
- An invitation that says `agent` makes a member that is an agent, who comes in by the MCP endpoint.

The owner is member 1, called `Root` until renamed. `ROOT_TOKEN` is their link. It is written to the database at each start,
encrypted if `LINK_KEY` is set and as it is if not.

On a page, `<the-members as="avatar">` (or `strip`, or `list`), from `catboat/the-members`, shows who is in and has the
place to invite. `agent-invite` lets an invitation be an agent's, and `no-agents` takes away the place to make a link for an
agent. What the page puts in it as `slot="mine"` heads its panel: the page's own links, as "My page".

## A database is brought forward

`database(file)` opens a SQLite file for one server at a time. Its lock is on `<file>.lock`, beside it: a second server
is refused while the first runs, and the lock goes when that process ends, however it ends.

An app is its migrations: its tables, views and triggers, in one file, run once on a database and never changed. A change is
another migration, after it:

```ts
const db = database(file);
const { s } = app(db, { lists: migration, "an item has a day": day });
```

```sql
-- "an item has a day": to change a view, drop it and make it again, and its triggers, which go when it is dropped
alter table item add column day;
drop view doc_list;
create view doc_list (who, doc, kind, key, fields) as …;
create trigger add_item instead of insert on doc_list …;
```

- Each runs in one transaction with its record (`catboat_forward`), on a new database too. One that fails leaves the database
  as it was, stops the start, and is tried again at the next.
- Keep every migration in the list, in its order: a new database is made by all of them.
- What one makes is left alone: a start drops none of it. So the version of the app before
  one may be put back for a while.
- catboat makes its own views at every start, but for one the app has made by that name. While a migration runs, `asks`,
  `members` and `member_links` are there, and `link`, `docs`, `trail` and catboat's docs (`doc_members`) aren't.
  - A trigger on `doc_members`, say, goes on a `doc_members` that the app makes itself.
  - SQLite checks every view as a table is renamed, so one that reads `link`, say, is dropped before that and made again after.
    PostgreSQL makes no view of one that isn't there.
- `migrations(db)` runs one after `app()`:

  ```ts
  const migrate = migrations(db); // catboat/migrations
  migrate("first lists", data); // rows that need a first member to belong to
  ```

- While one runs, a row may point at one that isn't there yet, so a table can be made again. By its end, none may.
- One that uses `encrypt` or `decrypt` runs in `app()`, which has the secret. Run before it, it is refused.
- SQL given to `app()` as a string, or a function of the database, is run at every start instead, and its views and triggers
  are made again each time. In Blank, catboat's own views and triggers are remade at each start, while assembly `*.sql` files
  run once as recorded migrations (`catboat_forward`) and stay.

**Before an update, copy the database.** A newer catboat brings its own tables forward as it opens a database, and an older
one may not open it again. If an update stops at the start, the way on is a later version, or the copy.

- **To 0.4, from 0.3.16.** Start it cleanly on 0.3.16 first. Once 0.4 has opened it, whether or not it started, it is no
  longer for 0.3.16. If 0.3.16 is run on it anyway, it leaves two records of its migrations, `brought_forward` and
  `catboat_forward`, and 0.4 refuses that.
- **From 0.4.5 to 0.5.0+, with compute** (Blank has it unless told `compute: false`). Once 0.5.0 has opened
  it, 0.4.5 stops with `"catboat_cell" uses the reserved catboat_ prefix`. Without compute, 0.4.5 opens it, drops the
  views and triggers that 0.5.0 promoted out of `catboat_assembly_live` into run-once migrations, and puts its own built-in
  views in place — leaving those assembly views missing even if you start 0.5.0 again. Always roll back from the pre-upgrade
  copy.
- **From 0.5 to 0.6, in code of your own that asks `s`.** The database is as it was, and so are an app's SQL, pages and door:
  an app that only starts and serves changes nothing, and 0.5 opens its database again. What `s` is asked of the store answers a promise on SQLite too, as it
  did by its `Async` names on PostgreSQL, so your routes and tests await it:

  | 0.5                                                                                  | 0.6                                                                    |
  | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
  | `s.read(me, doc)`, `s.open(me, doc)`, `s.list(me)`                                   | `await s.read(me, doc)`, `await s.open(me, doc)`, `await s.list(me)`   |
  | `s.write(me, message)`                                                               | `await s.write(me, message)`; refused, it rejects with the app's words |
  | `s.changed()`                                                                        | `await s.changed()`, or as it was: every page is told a moment later   |
  | `s.who(link, agent)`                                                                 | `await s.whoHas(link, agent)`                                          |
  | `s.current(ws)`                                                                      | `await s.whoIs(ws)`                                                    |
  | `heldPass(s, pass, …)` (`catboat/files`)                                             | `await whosePass(s, pass, …)`                                          |
  | `s.readAsync`, `openAsync`, `writeAsync`, `listAsync`, `changedAsync`                | the same without `Async`                                               |
  | `s.whoOfAsync`, `holdsAsync`, `calledAsync`, `hasViewAsync`, `hasAssembliesForAsync` | the same without `Async`                                               |
  | `s.whoAsync(link, agent)`                                                            | `s.whoHas(link, agent)`                                                |
  - The `Async` names still work in 0.6, awaited as they were, and go in 0.7.
  - `s.who`, `s.current` and `heldPass` throw, and say what to write in their place. Asked without `await`, `s.who(link) == null`
    would never be true, and would let everyone in.
  - TypeScript finds nearly every other call that lacks its `await`, but not a write whose answer isn't used: Bun's type-aware lint
    does. Refused, such a write is a rejection that nothing handles, which ends a process of Bun's. In JavaScript, look for each name above.
  - A migration on an app's SQL, where that is a function with `migrations` on it, is run now whatever is on.
    0.5 left it out with the trail, undo, compute or assemblies, and always on PostgreSQL. So one whose work your SQL
    has since done by other means may be refused, which stops the start: try it on a copy.
  - A `relay` (`catboat()`'s fourth argument) is waited for by the write it is told of. One that waits for a write of the same app
    stops them all, so it doesn't.
  - A provider of your own (`{ cookie, who, whoAsync? }`), `s.around`, `s.recorded` and `store.mutate` are as they were, but
    that pages may be told of a `store.mutate` on SQLite just after it answers.

## Backing up a database

SQLite keeps the latest writes in `<file>-wal` until it moves them into the file. So the file alone, copied while its server
runs, can be without them, and it opens as if nothing were missing. Copy it one of two ways:

- **with the server stopped**: copy the file, and its `-wal` if there is one;
- **while it runs**: `vacuum into` a new file, from a connection of your own:

```sh
bun -e 'new (require("bun:sqlite").Database)(process.argv[1]).run("vacuum into ?", [process.argv[2]])' store.sqlite copy.sqlite
```

Keep with it what the database doesn't hold: the files, in their folder (`FILES`) or bucket, and `LINK_KEY`, without which
encrypted links and credentials can't be opened. To restore, stop the server, put the copy and the files where they were,
and start it with the same `LINK_KEY`.

To look in a database, or copy it, with the `sqlite3` command, have version 3.47 or newer. An older one can't read a trigger
that works out the words of its refusal, as compute's do, and stops with `malformed database schema`. The line above runs
Bun's own SQLite.

## PostgreSQL

An app's database is one SQLite file, or a schema in PostgreSQL 16 or later, which several servers may share: what is
written at one is told to the pages open at the others. Docs, members, links, files, trail, undo, compute, assemblies and
Preview are the same there. The SQL differs: views, functions and triggers are written as PostgreSQL has them.

- An app in code starts with `postgresApp()`, given its migrations as `app()` is, and reads and writes with `await`:
  [the server](../.claude/skills/catboat/reference/server.md#postgresql).
- Blank starts there where `POSTGRES_URL` or `DATABASE_URL` is set:
  [Blank on PostgreSQL](../.claude/skills/catboat/reference/blank.md#blank-on-postgresql).
- What stands for each piece of SQLite: [PostgreSQL in CatBoat](../.claude/skills/catboat/reference/postgres.md).
- A Blank already on SQLite [can be moved](../.claude/skills/catboat/reference/blank.md#moving-a-blank-from-sqlite-to-postgresql).

## Files

A thing holds a file by its name, `file:<sha256>.<ext>`, in one of its fields. So the app's triggers say who may put a file
in a thing, and its views say who may read one. `files` in `app()`'s options turns them on
([the server](../.claude/skills/catboat/reference/server.md#mcp-and-files)).

- **To keep one**, `PUT /file/<its own name>` with its bytes, from one of the site's own pages. It answers `201` with the
  name to write in a field. On a page, `this.doc.keep(file)` does it. The same file sent twice is kept once.
- **To read one**, `GET /file/file:<sha256>.<ext>?doc=<a doc that holds it>`. On a page, `this.doc.href(name)` is that address.
  If the doc, as the asker sees it, doesn't hold that name, the answer is the same as if there were no such file.
- **What it does in a browser.** A picture, sound or video is shown, and anything else is downloaded. Nothing in it runs.
- **Its size.** `max` is 8 MiB unless said. A file is held in memory while it is kept.
- **What nothing holds.** A member may have 64 MiB of files that no doc holds (`unheld`), and is refused more until they put
  one in a thing.
- **Sweeping.** A file is kept for good, unless `SWEEP_FILES` gives a number of days (or `after`, in ms): one that no doc has
  held for that long is deleted, at a start and every hour.

**A public file** is one a doc says to the who `anyone`. It is given to whoever asks, with no link:

```sql
create view doc_public (who, doc, kind, key, fields, sort) as
select 'anyone', 'public', 'a-resource', id, json_object('file', file), id from resource where file is not null;
```

It is at `/file/file:<sha256>.<ext>?doc=public`. `anyone` reads files and nothing else, and no link is theirs. Once the view
stops saying it, its address stops giving it: a browser asks again each time it is opened. `PUBLIC_FILES=0`, or `app`'s
`publicFiles: false`, turns public files off.

**What a file is called** as it is saved is the `name` beside it in the doc: `json_object('file', file, 'name', name)`. It
keeps the file's own ending, whatever the name says, and is cut at 120 characters. With no name, it is saved by its hash. A
member's browser keeps a file for a year with the name it had then, so a new name is seen only by those who haven't opened
it.

## Compute

`compute: true` in `app()`'s options gives each member cells beside the app's docs: values, formulas over them, and sources
that bring values in. What they are, and how each is written, is [src/compute/compute.md](../src/compute/compute.md). What an app says it
needs of them is [src/needs/needs.md](../src/needs/needs.md). Turning it on and showing it on a page is
[the server](../.claude/skills/catboat/reference/server.md#compute). How it behaves:

- **Its docs are `cells` and `credentials`** (and `needs`, in an app with assemblies). An app with a doc of its own by one of
  those names stops at its start. One with assemblies starts without compute instead, and logs which doc to rename.
- **Who writes.** A member and their agents write that member's cells, with no approval. A formula reads only the cells it
  names, and reaches no clock, network or file. A member that is itself an agent has no cells.
- **Worked out in the write.** Every formula that reads what a write changed is worked out in the same transaction, another
  member's too, so pages hear it all at once. Formulas that read each other in a circle keep their values and say so. A write
  that would work out more than 10,000 formulas is refused.
- **Trouble travels with the value.** Where a source or a formula fails, its cell keeps the last value it had. That cell, and
  every cell worked out from it, says it isn't up to date in `error` or `trouble`. Show that beside the value. Of another
  member's cell, only that it isn't up to date is said, not why.
- **A `text/javascript` cell** is run only to draw the numbers it yields, in the member's page, in a sandboxed frame that
  reaches no network, for at most a second. The server never runs it, and it changes nothing in the app.
- **Compute turned off** (`compute: false`) leaves what members kept in the database.

**Sources** run at the server from when it starts, with no page open.

- A server started again doesn't fetch early or post twice: when each last fetched, and what it last posted, are kept.
- An answer that comes after its source was changed or removed is dropped, as is a post's after its credential was.
- **A post is sent once**, as `from` changes or someone runs it, as each may cost money. It is never sent again by itself: one that
  fails says why, and its member decides whether to run it.
  - What it last asked is recorded before it is sent, and one that can't be recorded isn't sent. So neither a restart nor a
    change to its source sends the same again.
  - One is out at a time. Where `from` changes meanwhile, that is sent once the answer has come.
  - A credential is posted with at most 100 times a day, however many of its member's sources use it. Its day begins with the
    first.
- A fetch or a post reaches public addresses only, and follows no redirect. An answer is at most 5 MiB, waited for 10 seconds
  (a post, 2 minutes).

**Credentials** are sealed with `LINK_KEY`. With none set, they are kept as they were given.

- A person gives a credential at their own page. No agent can, and nobody is told its value again. The trail, undo and
  Preview's copy don't have it.
- It goes to its own host alone, over https. A post uses it only where its member has ticked that it may.
- One changed with its value left out keeps its value, for the same host only.

**On PostgreSQL** the same holds whichever server a write goes to. One server runs everyone's sources. If it stops, another
takes them up, within a minute. A credential is sealed before it is sent to the database, so PostgreSQL never has its value
or `LINK_KEY`.

## Assemblies: the building loop

An app can be grown while it runs, an assembly at a time: SQL, web components and styles, written as one by a member or their
agent, tried on a copy of the database, seen in Preview, and live once a person approves it. What each phase takes and gives
is the [specification](spec.md#the-building-loop). What an assembly holds is [src/assemblies/assemblies.md](../src/assemblies/assemblies.md), which
an agent reads at the MCP endpoint. Blank is the app made for this, and
[Grown from blank](../.claude/skills/catboat/reference/blank.md) has its server and the steps.

**An approved assembly runs as the app**: in the database, and in each member's page as them. A trial finds mistakes, and
proves nothing of an assembly meant to deceive. The person who reads and approves it is what protects the others. So this is
for people who trust each other.

- **The trial** runs once an assembly is written, and again when its code changes or another is approved. It applies the SQL
  to a copy in memory, in a process of its own that is stopped after 5 seconds, and starts the copy again. It says what became
  of the rows, and what each write costs. It doesn't draw the page or try who may write what.
- **SQL that is refused**, in a trial and at approval: a statement that begins `attach`, `vacuum`, `pragma`, `begin`, `commit`,
  `end`, `rollback`, `savepoint` or `release`; a comment or quote left open; a parameter (`$`, `@`, `:` or `#` outside quotes);
  temporary objects (`create temp …`); and dropping or replacing catboat's non-overridable start-made views, triggers or
  functions (a migration may replace `link`, `doc_members`, `approvers` or `auditors`).
- **Preview** is the page as it would be, over a copy of the database for that person alone. Any member may open it. The copy lasts until Preview is
  closed, the assembly is written again or another is approved, and at most a day. Members are read there and not written. The
  frame reaches no network and no storage, and one that tries to go to another address closes Preview. What it can still reach
  is [deferred, P](deferred.md).
- **Approval** is a person's, never an agent's. `approvers (member)`, a view of the app's, says which person: Blank's is the
  owner, and with no such view any person may. It is refused if the assembly was written again, or another approved, since the
  person was shown it. If the assembly was edited, or the app has moved on since it was written, that person must preview it
  first.
- **Every `*.sql` file runs once**, at approval, in alphabetical order in the transaction that makes the assembly live,
  recorded in `catboat_forward` ([the building loop](spec.md#the-building-loop)). Tables, indexes, seed rows, views,
  triggers and (on PostgreSQL) functions all stay across restarts; changing or dropping them later is another `*.sql`
  migration. CatBoat's own start-made views and triggers are remade at each start, leaving migrated ones alone.
- **Open pages** take a new style, or a new script that comes after those they have run, where they stand. A script replaced
  or removed reloads the page once. So a new command is best added by a script that registers itself with the page
  ([patterns](../.claude/skills/catboat/reference/patterns.md)): what someone is typing is kept.
- **Order.** Styles and scripts keep the place they first came in. An assembly can order its own by `places`.
- **Reverting** puts back the code that was live before the last approval. What its migrations did to the tables stays.

A module can act round a write, as assemblies does, where SQL can't do it alone: `s.around`, in
[writes and refusals](../.claude/skills/catboat/reference/writes-and-rules.md).

## The audit trail

`trail` in `app()`'s options records every write that changed the database, in the same transaction, with who wrote it and
through which agent, by name, so it still reads if they leave. In Blank it is `TRAIL=1`, with 1,000 rows and 90 days.

```ts
const { s } = app(db, { lists: migration }, { trail: { keep: { rows: 1000, days: 90 } } }); // or true
```

| Option      | What it does                                                                              |
| ----------- | ----------------------------------------------------------------------------------------- |
| `limit`     | how many of the latest writes the doc shows: 200                                          |
| `maxFields` | above this many bytes, a write's fields are kept as their size and names: 4096            |
| `redact`    | a function that changes or leaves out fields before they are kept                         |
| `keep`      | `{ rows, days }`: older ones are deleted, at a start and every hour. Without it, none are |

- The doc `trail` shows it, newest first, each an `a-write` (drawn by `catboat/a-write`), to the members in
  `auditors (member)`: the owner, unless the app makes that view. Agents never see it.
- The table is `catboat_trail (id, at, who, by, by_name, via, op, doc, kind, key, fields)`, for an app's own views, as a
  thing's history.
- A credential's value, and what a member's cell holds, are never kept in it. An assembly's code is kept as its file names.
- Turned off, the rows stay, and are neither shown nor swept.

## JSON Patch writes

An edit sends `fields` or a `patch` (RFC 6902), never both: `this.patch(ops)`, `doc.patch(kind, key, ops)`, or `edit_thing`
at the MCP endpoint. A `test` in it refuses the edit if the thing has changed. A patch has at most 256 operations, values at
most 32 deep, and copies at most 1 MiB in all ([the triggers](spec.md#8-the-triggers)). `catboat/patch` has the functions,
for a page or a server: `validatePatch`,
`applyPatch`, `diffPatch`, `guardedPatch`, `parsePointer`, `escapePointer`, `deepEqual` and `PatchError`.

## Undo and redo

`undo: true` in `app()`'s options, or `undo: { max: 50, skip: ["reports"] }`, keeps each member's last changes so that they
can step back through them. On the page, `<catboat-doc id="undo" doc="undo"></catboat-doc>` and an import of
`catboat/the-undo` give the two buttons, and Cmd/Ctrl+Z outside a field.

- **An undo is a write**: the opposite of the first, through the same triggers, as that member. One the app
  refuses, in its own words, is kept to be tried again; one that can't be done any more is dropped. The trail records it as
  the write it is.
- **What is kept**: each `add`, `edit` and `remove` whose doc has a trigger for its opposite. Not those to `members`,
  `assemblies` or `credentials`, setting up a need, nor the docs named in `skip`.
- **Whose**: a member steps through their own changes and their agents', the latest first. An agent has its own alone. The last
  50 are kept (`max`), of a member and their agents together, with those undone that wait to be redone, or fewer where they
  come to more than 32 MiB.
- **A change made since by someone else** stands: undoing an edit of a field they have changed, or the adding of a thing they
  have, is refused with `that can't be undone any more`.
- **Keys**: a removed thing is added again by the app's insert trigger, which is given its fields and no key. Where the
  database chooses the id, it comes back under a new one, and what else named the old one no longer finds it.
- **To write it yourself**: edit the one thing of the doc `undo` with `{ "step": "undo" }` or `{ "step": "redo" }`. With `"id"`,
  its `lastId` or `nextId`, it is refused if another change has been made since. `lastBy` and `nextBy` name the agent whose
  change is next, or are `null`. The doc is empty until there is something to undo.

## The MCP endpoint

`/mcp/<token>`, by an agent's link, takes one JSON-RPC message to each POST, and keeps nothing between them. Its tools are
`list_docs`, `read_doc`, `add_thing`, `edit_thing`, `remove_thing`, `read_instructions` and, with files, `file_path`. A write
answers what changed in that doc. What an agent is told first is [src/mcp/door.md](../src/mcp/door.md), and an app adds
[its own words](../.claude/skills/catboat/reference/members-and-links.md#the-mcp-endpoints-instructions).

For someone writing a client:

- It speaks MCP `2026-07-28`, by `server/discover`, and `2025-11-25` and older, by `initialize`.
- On `2026-07-28` each request carries the headers `MCP-Protocol-Version`, `Mcp-Method` and, on `tools/call`, `Mcp-Name`, and
  says the version in `params._meta["io.modelcontextprotocol/protocolVersion"]` too.
- `404`: the token opens nothing, or there is no such method. `403`: a browser's page from another site. `400`: a version it
  doesn't speak (`-32022`, with those it does), a header that is missing or doesn't match (`-32020`), or no version in
  `_meta` (`-32602`).

## App layout & examples

Each app in [examples/](../examples/README.md) has the same files:

- `<app>.migration.sql`: its tables, views and triggers. A change is another file beside it.
- `<app>.md`: what an agent is told of it.
- `server.ts`: `database`, `app`, and the pages. `main.ts` starts it.
- `index.html`, a stylesheet over `catboat/page.css`, `page.ts`, and a web component for each kind in `components/`.

Blank (`examples/blank/`) starts with only its members, and grows by assemblies. Ours are in `examples/assemblies/`.

On your own machine, `/in/foo` signs in as the owner. With `NODE_ENV=production`, `ROOT_TOKEN` must be set. Every setting is
in `.env.example`.
