<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="artwork/lightsail-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="artwork/lightsail-logo-light.svg" />
    <img alt="lightsail" src="artwork/lightsail-logo-light.svg" width="256" height="72" />
  </picture>
</h1>

SQL is the transaction. The document is the communication. lightsail is the join between them: a
query that answers in JSON, and a change that goes back through it.

Bun and its SQLite: nothing else to run it (files are kept in a folder, or in S3 by Bun's own
client). To develop it: Bun's types, and happy-dom for the page's tests.

## A document is a view

An app says what is said, and to whom, as one view:

```sql
create view document (who, doc, kind, id, body) as …
```

Each row is a thing in a document, as one person sees it: `body` is its JSON. Then:

- **Read** is `select` where `who` is me.
- **Write, add, delete** are `update`, `insert`, `delete` on the view. The app's `instead of`
  triggers say what each means beneath, and refuse in words (`raise(abort, '…')`). A rule a row
  must keep is on its table, once, named in the words its refusal says:
  `constraint "a list needs a name" check (…).`
- **Who can** is `select who`.
- **Who hears** is the view's difference across a write, for what each person has open.

A document is asked for one person at a time (`where who = ? and doc = ?`), so write the view so
that `who` reaches the tables: type the columns that hold ids (`integer`), index what the view
joins by, and make a part the view uses twice a view of its own, not a `with`. `bun run bench`
shows what a write costs.

## One message, both ways

```json
{ "doc": "list/1", "kind": "an-item", "id": 2, "body": { "text": "bread", "done": 1 } }
```

From a page: no `id` adds, no `body` deletes, some of a body changes it. To a page: the whole
body, or `"body": null` when it has gone. A write that is refused, or changes nothing, is
answered to its writer alone: `{ "doc": "list/1", "no": "only its maker names a list" }`.
A page opens a document with `{ "open": "list/1" }` (with `rev`, when the page arrived already
filled) and is told what is there in the same words — or nothing, if its `rev` still holds.

## A link is who you are

An app says whose each link is, as a table or a view: `link (token, who, label)`, its label null
for a person's own link, a name for one made for an agent. lightsail asks it and nothing else:
`/in/<token>` signs a browser in by a person's link, `/mcp/<token>` is the door an agent's opens,
and a page opened with `?link=<token>` in its address comes in by that link alone (with
`referrer-policy: no-referrer`, never setting or falling back to the browser's cookie).
`/out` signs the browser out: it forgets its link, which still opens what it did. It is a thing
done (a POST) by one of this site's own pages, so a link to it, or another site, signs nobody out.
A link is asked at every message and after every write: one replaced, or its member removed, opens
nothing from then on. Its page is closed (4401) before it can be told anything more, emptied, and
says so. One page is spared: the one whose own write replaced its own link. It stays in by the new
one and hears it, so it can send its browser there. (So a person has one link of their own. And
another page of theirs, though in the same browser, is closed with the rest: it is loaded again.)

**A link may be kept sealed.** Among people who trust each other a link is kept as it is, and
`lightsail(db)` asks for nothing. Say a key, `lightsail(db, key)`, and `token` is the link as it's
kept, never as it opens: a copy of the store's file, without the key, gives no link. The same link
is always sealed the same way, so one is found by its seal; and with the key a seal is opened again,
to say a link to whoever may be told it. Both are SQL's either way: a trigger that makes a link keeps
`seal(lower(hex(randomblob(16))))`, and the view says `'/in/' || unseal(token)`; with no key they say
what they're given. A key is long, unguessable, and kept where the store isn't (the examples read
`LINK_KEY`). Said for the first time, it seals each link where it stands. After that it is needed, and
isn't changed: a store's links are opened only by the key that sealed them, and a start without it,
or with another, says so.

A page's socket (`/live`) is always let in, and one with no link, or a link that opens nothing, is
closed at once with 4401 and the words for why: a browser can't tell a page why a socket was
refused, so the page would only guess, and go on trying.

## The trust network

It is a document like any other: `members` holds who's in and the links you may see; inviting is an
add to it, removing is a delete, and the rules are its triggers. It is written once, for an app to
take (`lightsail/members`):

```ts
members(db, sql, { key, root }); // around the app's own SQL: its tables and views before, its rules after
const s = lightsail(db, key); // key: only if links are to be kept sealed
```

The app's `document` says who's in with `union all select * from members`, and asks for whom a who
asks with `asks (who, member, agent)`. The rules:

- you invite as yourself, and the invitation is a link, made in SQL;
- you name only yourself;
- you remove only those you invited (the first member, anyone); those they invited, and what
  they made, move up to whoever invited them;
- a member's link is on the member (`path`), seen by whose it is and by whoever invited them; any
  change to it replaces it; replaced by its own member, their page goes in by the new one;
- a member makes links of their own for agents (`a-link`). An agent has a who of its own, which
  stands for its member: it sees and does what they may, but for links. It is told none (not
  its member's own, not one they gave, not another agent's) and deals in none;
- such a link may have an end (`until`, a moment: `2027-01-31T00:00:00Z`). Past it, it opens
  nothing and says so (`ended`); given a later end, or none, it opens again;
- an invitation that says `agent` is an agent's: a member itself, who comes in by the door.

The first member's link is `ROOT_TOKEN`: said at each start, never made.

What an app adds is on its own tables. What goes with a member who is removed is a trigger
`before delete on member` (lists passes their lists up to whoever invited them). What an invitation
said is kept as it was said (`member.said`), for the app to make something of: the café reads a
member's roles from it, and refuses one without (`before insert on member`). An app with links of its
own besides (the café's customers, by their order's) makes `link` anew:
`select * from member_links union all …`. And an app that would rather not have a rule refuses it on
the table (spec, where an agent is always a member, makes no link for one to act as somebody).

`lightsail/a-link` is the row such a link is drawn as: an app's page imports it. `lightsail/a-member` is a
member's row, for any app, and `lightsail/the-members` is who's in as one element a page places with no
script: `<the-members as="avatar">` (the default), `as="strip"` or `as="list"`, with `no-agents` and
`agent-invite`. It holds the members' document in its light DOM and adds where to invite.

## A store is brought forward

The view and its triggers are made anew at each start; the tables beneath them are not, and hold
what was written when they were another shape. A change to them is a step (`lightsail/forward`):

```ts
const step = forward(db); // asked before anything is made
step("an item may hold a file", `alter table item add column file`);
```

A step is named, and run once: in one transaction with the record that it was, so a store says how
far it has come (`brought_forward`), and a step that fails leaves it as it stood. A store that is new
has had every step: it is made as its SQL says now. While a step runs, a row may point at one that
isn't there yet, so a table can be made again (another made, and named as the first was); once it is
done none may. `members` brings its own tables forward so, and an app whose members were once its
own has a step before it: spec's and the café's stores from then keep their members, links and all
they held.

## Files

A thing holds a file by its name, `file:<sha256>.<ext>`: a field of its body like any other, so who
may give a thing a file, or take it off, is the app's triggers' to say. And a file is let out through
a document that holds it, to whoever that document is said to: who reads a file is the view's to
say, as who reads anything is.

```ts
routes: { ...s.routes, ...files(s, store) } // lightsail/files
```

- `PUT /file/<its name>` keeps what's sent and answers `file:<sha256>.<ext>`: its name is what's in
  it, so the same file is kept once. From this site's own pages alone, by a link, and only so big
  (`{ max }`, 8 MiB unless said).
- `GET /file/<sha256>.<ext>?doc=<a document>` gives it, if a thing in that document, as the asker
  sees it, holds that name. Not there, and not yours, are the one answer. It is never this site's own
  page: it runs nothing, it is what its name says, and what isn't a picture or a sound is taken down,
  not shown.
- `store` is anything that gives a file by its name: `folder(path)`, or S3 by Bun's own client
  (`Bun.s3`, which reads `S3_BUCKET` and the rest, or an `S3Client` of your own).

On the page, a thing asks its document: `this.doc.keep(file)` answers the name to write, and
`this.doc.href(name)` is where it's read from.

## Views kept in the store

What an app is made of can be kept where its things are, and written as they are: by a member, or by
their agent at the door. Not only how its page looks and what it runs, but what is kept beneath it,
what is said and what a write means. An app says so (`lightsail/views`), and starts with nothing but
who's in; the rest is written, live, while it is used.

```ts
const v = views(db, sql); // around the app's own SQL, as the members are
const remake = members(db, v.sql, { root });
const s = lightsail(db);
const tries = v.serve(s, remake); // a change written is tried; one approved is run; Bun.serve's routes: ...tries
// and the door tells an agent of them, and of what has been written: door(s, v.words)
```

```sql
create view document (who, doc, kind, id, body) as … union all select * from views;
```

- A view is named as a file would be, and its name says what it is: `page.html` is what the page is
  made of, `lists.css` how it looks, `an-item.js` what is run (once, with `lightsail` in reach: all
  of `lightsail/thing`), `lists.sql` what is said and what a write means (made again at every start,
  after the app's own SQL), `aisles.step.sql` a change to the tables (run once), and `lists.md` what
  an agent is told.
- **A change is views written together**, with one `says`, in one call: aisles is a column, what is
  said of it and how an item shows it. It is written, tried, approved and taken back as one, never
  half. Written again, it is the same change, a version on.
- **A change written is tried on a copy of the store** (in memory, with no link that opens anything):
  as approving it would, and a start after it. What it did is said beside it (`tried`): that it
  runs, or how it fails; any rows lost; the tables it makes. One that fails isn't approved until it
  is written again.
- **It is on nobody's page until it is approved.** Try opens the page as it would be with it, in a
  frame of no origin of its own (`sandbox="allow-scripts"`), over the page: what the change runs there
  can't reach the page, its link or its socket. The frame's socket is the page holding it
  (`src/frame.ts`): what it says goes on the page's socket marked as the change's, and the server
  answers from a copy of the store of that person's own, with the change made, made again when the
  change is written again and let go when the page goes. What is written in the frame is kept only in
  the copy; who's in and the changes are not in it. Anyone may try any change.
- **Approved, it is everyone's**: in one transaction, its steps are run (each kept, as `forward`'s
  are), what is said and what a write means are made again, and every open page has it. Approve
  names the version it was shown: one written since is refused. Approving is a person's, never an
  agent's; which person is the app's to say, by a trigger of its own
  (`before update of approved on view_draft`).
- **Taken back**: the last change approved, by a change that puts back what was everyone's before it,
  approved as any is. What its steps made of the tables stays.
- Every change is kept, with who wrote it, the agent it was written by, who approved it, and in what
  turn (`view_draft`, `view_code`); what is everyone's is `view_live`.
- On the page, `<lightsail-doc doc="views">` holds them (`lightsail/a-view` draws each) and
  `<lightsail-doc doc="drafts">` lists the changes (`lightsail/a-draft`: what it did on a copy, Try,
  Approve, ×). `serve` answers the routes the frame needs (`/_try.js`, its script). How a page looks, and what it is made of, change where they stand; what it runs
  changes by loading the page again, which it does. `views` also says the store's tables, as SQLite
  keeps them, for whoever writes the next change.

SQL can't change a store's shape from within a write, so lightsail lets a module act around one
(`s.around`): the views run a change's steps there, and refuse in words (`No`).

Taking this is saying that what the store's rules let in is run in each member's page, as them, and
in the store, as the app. It is for people who trust each other, as the rest is.

## The door

`src/door.ts`: `/mcp/<token>`, MCP (2025-06-18 and older) over one POST route, nothing kept between
requests. Six tools, the
page's one message as named verbs: `list_docs`, `read_doc`, `add_thing`, `edit_thing`,
`remove_thing`, and `read_skill`. A write answers what changed in that document, and every open
page hears it. A refusal is in the app's words.

The skill an agent reads is `src/door.md`, served by the door's `read_skill`. An app adds its own
words about its documents: `door(s, words)`.

## The files

- `src/lightsail.ts`: `lightsail(db)` gives `page(path, html, { fresh, carried })` (routes to spread into
  `Bun.serve`: its shell bundle, the filled page at `path`, and when `carried` a socket taking `?link=…`),
  `routes` (`/in/:link`, `/out`, `/live`), `websocket`, and `who`, `list`, `open`, `close`, `write` for the door
  (and `holds`, for files), and `around(f)`: what a module does around each write that SQL can't.
- `src/lightsail-doc.ts`: `<lightsail-doc doc="…">`. Each thing is a child element named by its kind, its
  body as attributes; a field that is a thing, or a list of them, is its children, in order
  (`feedback/things-in-things.md`). The document's top is what no thing in it holds; a thing held is told
  by its kind and id wherever it stands, and writes where it stands. The page's own custom elements are the view; `doc.write(kind, id, body)`
  is a write. A body has no field called `key`: that is the thing's id, on its element. Each
  document says how the page stands, for a stylesheet to draw: `:state(lost)` while its socket has
  dropped and it tries again, `:state(out)` when it isn't let in and tries no more. In either,
  nothing in a document can be used (it is `inert`) and a write isn't sent: it is refused, in words.
  `doc.keep(file)` keeps a file and answers its name; `doc.href(name)` is where one is read from.
- `src/seal.ts`: `seals(db, key)` gives `seal` and `unseal`, and names them in SQL. `lightsail(db, key)`
  and `members` call it.
- `src/members.ts`: `members(db, sql, { key, root, said })` puts the trust network around an app's SQL:
  `src/members.sql` (its tables, `member_links`, `link`, `asks` and the `members` document) before,
  `src/members.rules.sql` (what a write to `members` means) after, and answers what makes them again,
  on the store or a copy of it. The app's SQL may be asked of the store (`views`). A store from before is
  brought forward: its links sealed where they stand, so they open what they did.
- `src/forward.ts`: `forward(db)` gives `step(name, how)`: a change to the tables, run once and kept with
  its record. `has(db, table, column)` asks a store's shape.
- `src/files.ts`: `files(s, store, { max })` is the `/file/:name` route, and `folder(path)` a store.
- `src/a-link.ts`: `<a-link>`, the row a link made for an agent is drawn as.
- `src/a-member.ts`: `<a-member>`, a member's row, for any app.
- `src/the-members.ts`: `<the-members>`, who's in as an avatar, a strip or a list, with where to invite.
- `src/views.ts`: `views(db, sql)` puts views kept in the store around an app's SQL: `src/views.sql` (their
  tables, and the `views` and `drafts` documents) before, what is everyone's of the changes' SQL after
  it, and `src/views.rules.sql` (what a write to them means) last; `serve(s, remake)` tries a change
  written and runs one approved. `views.words` is what an agent is told of them (`src/views.md`).
- `src/a-view.ts`: `<a-view>`, a view drawn: put in the page, made its look, or run.
  `src/a-draft.ts`: `<a-draft>`, a change's row.
- `src/attrs.ts`: one mapping from a thing's `id` and `body` to its element: its own fields its attributes
  (an object or list that isn't things, as JSON text), and the things it holds its children; shared by
  `src/lightsail.ts` and `src/lightsail-doc.ts`.
- `src/door.ts`: `door(s, words)` is the MCP route (with `src/door.md`, its skill).
- `src/thing.ts`: `Thing`, what an app's own elements are made from: its display in a shadow DOM,
  named by parts; `write` asked of its document; a question asked in a `<dialog>` before it is
  taken away; a name written where it stands; a link copied; and the icons for a person and an
  agent.
- `src/page.css`: what every page shares: the page, its one line of words, a document and the
  things in it by their parts, the dialog, a member's row, and a colour for each member (a thing
  that says `colour` is drawn in whose it is).

## One way to import

`package.json` says what `src/` gives, and an app imports by those names, wherever it is:

| Import                  | What it is                                                              |
| ----------------------- | ----------------------------------------------------------------------- |
| `lightsail`             | `lightsail(db)`: the join (`src/lightsail.ts`)                          |
| `lightsail/door`        | `door(s, words)`: the MCP route                                         |
| `lightsail/members`     | `members(db, sql, { key, root })`: the trust network, around an app     |
| `lightsail/files`       | `files(s, store)`: the files route; `folder(path)`, a store             |
| `lightsail/forward`     | `forward(db)`: a store brought forward, a step at a time                |
| `lightsail/seal`        | `seals(db, key)`: `seal` and `unseal`, where an app wants them itself   |
| `lightsail/a-link`      | `<a-link>`, the row a link made for an agent is drawn as                |
| `lightsail/a-member`    | `<a-member>`, a member's row, for any app                               |
| `lightsail/the-members` | `<the-members>`, who's in as an avatar, a strip or a list               |
| `lightsail/views`       | `views(db, sql)`: views kept in the store, around an app's SQL          |
| `lightsail/a-view`      | `<a-view>`, a view kept in the store, drawn                             |
| `lightsail/a-draft`     | `<a-draft>`, the row a change is drawn as                               |
| `lightsail/doc`         | `<lightsail-doc>`, the page's document element                          |
| `lightsail/thing`       | `Thing`, what an app's own elements are made from; its dialog and icons |
| `lightsail/page.css`    | what every page shares; an app's stylesheet imports it                  |

## The examples

`examples/lists/`: lists, shared by their maker, and the members. `lists.sql` is the whole app beneath
the page, but for who's in, which is lightsail's: its view and triggers are made anew at each start.
An item may hold a file (the paperclip): a picture is shown small, and either opens.

The page is `index.html`: it links `lists.css` (which imports `lightsail/page.css`) and one script,
`page.ts`, which imports each web component, a file of its own in `components/`. A component's
display is its shadow DOM; it names its parts and the stylesheet reaches them with `::part()`. A
component never writes: it dispatches `write` (some of its body, or null to be taken away) and
the `<lightsail-doc>` it is in hears it.

A page asks in a `<dialog>` of its own, never by the browser's `confirm`, `alert` or `prompt`: those
aren't shown everywhere (a WebView, a browser pane), and there they answer no, unseen. A test
holds `src/` and `examples/` to it.

```bash
bun run dev
```

(`examples/lists/main.ts` starts it; `examples/lists/server.ts` is the app, which the tests start too.)

Then `/in/foo` is the first member, on your own machine. Anywhere else, set `ROOT_TOKEN`
(`NODE_ENV=production` refuses to start without it), and say where files are kept (`FILES`, a
folder that lasts, or `S3_BUCKET`). `LINK_KEY` is only for keeping links sealed. `.env.example` says each setting: copy it to `.env`.

## The blank page

`examples/blank/`: a store with who's in and nothing more, and a page with nothing on it. What the app
is, its SQL included, is written into the store. (A store from before keeps lists' SQL as a change of
its own.)

```bash
bun run blank                # says the first member's link, and the door of its agent's link
bun run blank:lists <door>   # writes lists there, through that door, as an agent would
bun run blank:aisles <door>  # then aisles: an aisle holds its items (a thing in a thing)
```

Open the first link and the page is blank, and the store holds who's in and nothing more. Run the
second command, and the page is lists: one change, made from lists' own files by
`examples/blank/lists.ts` (its SQL, words, page, look, elements and script), tried on a copy and
listed in a corner to be approved. Invite someone: their page is blank, but for the change, until
the first member approves it. Then write another through the door, and see it on one page only.

## Spec

`examples/spec/`: something worked out by several, a point at a time, people at a page and
agents at the door. Lists, but for whose a point is and whose a tick: an agent is a member
itself; a point is its sayer's to change; a tick on it is somebody else's agreement, and a point
everyone else has ticked is agreed. On the page a point is its words; beneath them who said it,
in their colour, and its number; and a mark for each of the others, ticked or waited for.
`spec.sql` is the whole of it beneath the page, but for who's in. It names nothing of lists: like
lists, it imports only `lightsail/…`. Its story is `feedback/spec-story.md`.

```bash
bun run spec
```

Port 3440, the same first link.

## The café

`examples/cafe/`: front of house, kitchen, and each customer's own order. A role is the documents
you're given (`menu`, `orders`, `order/<id>`, `kitchen`, `members`), and roles add; a customer is
a bearer holding their order's own link (`/order?link=…`), seeing only `order` read-only without
touching the browser's cookie. `cafe.sql` is the whole of it beneath the page, but for who's in: a
member's roles are what their invitation said. Its story and spec
are `feedback/cafe-spec.md`.

```bash
bun run cafe
```

Port 3450, the same first link.

Each example keeps its store beside its own code (`examples/lists/lists.sqlite`,
`examples/spec/spec.sqlite`, `examples/cafe/cafe.sqlite`), unless `LISTS`, `SPEC` or `CAFE` says where.

The tests are sorted by what they test: `tests/core`, `tests/lists`, `tests/spec` and `tests/cafe`,
and each holds its own alone (core every line of `src/`, an example's all of that example). The gate
is the format, the types, and the tests at every line and function of what runs, the page's side in
happy-dom:

```bash
bun run verify
```

`bun run lighthouse` checks lists' page in Chrome (100 on all four is the bar).
