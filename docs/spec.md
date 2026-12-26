# The catboat specification

> The dom is build from a sql query and displayed by a web component, while a websocket keeps the dom upto date
> and the web component listens for and reflects those changes.
>
> — Peter, 10 December 2026

catboat is two loops. The runtime loop, twelve phases, is how a write reaches every page that has its doc open. The building
loop, six, is how an app is grown from blank while it runs, an assembly at a time. This page says what each phase takes and
gives, in the words below. How catboat behaves, and its limits, is [the guide](guide.md). How to write an app is
[the skill](../.claude/skills/catboat/SKILL.md).

## The rule

- A phase takes only what its row says: what the phase before it gives, or a phase it names.
- A phase may be made quicker, put right where it was wrong, or let take more than it did. What it gives stays what it gave,
  or more: never less, never different.
- Nothing done to a phase asks an earlier phase, or the app, for anything it doesn't already give.
- An app says each thing once: its queries, its triggers and the rules on its tables, its web components, and their styles.
  Nothing else is asked of it. Grown from blank, it says them in its assemblies.
- Only a release marked as breaking may change what a phase takes or gives, or what an app supplies. The change is written here
  first. The release names the databases and clients it supports, brings those databases and their code forward, and explains
  what an app must change.

Each todo in `todo.jsonl` names its phase (`phase`), and is held to this page before it is built.

## Words

> If we overlap browser terms or sql terms we need to be distinct so that we can understand what we are talking
> about. First law of language - distinct!
>
> — Peter, 11 December 2026

A word of SQL's, the browser's, MCP's or Bun's means here only what it means there. catboat's own words are none of theirs,
but for a sign-in link or guest link, which is never `<a>` or `<link>`.

**catboat's own**

| Word              | Is                                                                                                                                                                                                                                         | Not                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| doc               | what a page opens, named as `order/10248`: its query's word, then which one. It is a list of things, for each who as they may see it                                                                                                       | the browser's `document`                                    |
| who               | the user that a sign-in link, guest link or provider says someone is                                                                                                                                                                       |                                                             |
| anyone            | public: the who a doc names for a file given to whoever asks, with a link or none. It reads files, and nothing else                                                                                                                        | a member; a link's who                                      |
| thing             | one item of a doc: a kind, a key and its fields                                                                                                                                                                                            |                                                             |
| kind              | what type of thing it is, and its element's name                                                                                                                                                                                           | a SQL or JS type                                            |
| key               | the id saying which one of its kind it is                                                                                                                                                                                                  | HTML's `id`                                                 |
| sort order        | where a thing stands in its doc: its query's sixth column, `sort`, where the query gives one                                                                                                                                               | SQL's `order by`                                            |
| fields            | a thing's data, as JSON: words, a number, an object, a thing, or a list of things                                                                                                                                                          | `<body>`, a request's body                                  |
| top-level         | the things of a doc with no parent in it                                                                                                                                                                                                   |                                                             |
| parent / children | a thing holding others in its fields (nested), and the things it holds                                                                                                                                                                     |                                                             |
| secret            | what encrypts tokens in the database, kept where the database isn't (`LINK_KEY`)                                                                                                                                                           | a key                                                       |
| rev               | what a doc is, said short: each thing's hash (its kind, key, sort order and fields) added together                                                                                                                                         |                                                             |
| the write         | a thing added, edited or removed, by a person at their page or their agent at the MCP endpoint: its fields, some of them, an RFC 6902 `patch`, or `null`                                                                                   | `document.write()`                                          |
| the delta         | what puts a doc someone has open back in step with its query                                                                                                                                                                               | a difference                                                |
| refusal           | a validation error: a write declined in the app's words (where `error` is what broke)                                                                                                                                                      | an unexpected error                                         |
| database          | an app's SQLite file, or its Postgres database (`catboat/postgres`)                                                                                                                                                                        | `catboat/files`'s blob `Store`                              |
| DocStore          | where docs are read and written (`catboat/store`): SQLite, SQLite snapshots in a bucket (`catboat/snapshot`), or PostgreSQL (`catboat/postgres`)                                                                                           | `database`; `catboat/files`'s `Store`                       |
| migration         | SQL run once on a database, and recorded by its name: an app's tables, views and triggers, or an assembly's tables, indexes and first rows                                                                                                 | an assembly's views and triggers, made again at every start |
| code              | SQL, web components, styles and needs, each by its name: what an assembly holds, and, approved, what is live (the doc `code`)                                                                                                              | the library                                                 |
| plan              | the live web components in order, each by its name with the assembly its code is from, and the app's version: one thing in `code`, by which a page runs them                                                                               | SQLite's query plan                                         |
| blank             | catboat with nothing of an app's own: members, and an empty page, where assemblies are written                                                                                                                                             |                                                             |
| approve           | what only a person does, to make an assembly live                                                                                                                                                                                          | accept                                                      |
| assembly          | what an app is grown from blank by: SQL, web components, styles and words for agents, tried, approved and reverted as one                                                                                                                  | the delta; the browser's `change`                           |
| draft             | an assembly's revision number, one more each time it is written again                                                                                                                                                                      | the app's `version`                                         |
| version           | the app's revision number, one more each time an assembly is approved (0 on blank)                                                                                                                                                         | an assembly's `draft`                                       |
| members           | the people in the app (the `members` doc), managed by whoever the app allows                                                                                                                                                               |                                                             |
| owner             | the first member, whose sign-in link is `ROOT_TOKEN`                                                                                                                                                                                       |                                                             |
| sign-in link      | what lets someone in and says who they are (`token`, `who`, `agent`); what it carries is a token                                                                                                                                           | `<a>`, `<link>`                                             |
| token             | the secret value carried by a sign-in link or guest link                                                                                                                                                                                   | a session cookie                                            |
| guest page        | a page (`<catboat-doc guest>`, `s.page(..., { guest: true })`) opened by a guest link (`?link=…`), with `referrer-policy: no-referrer`                                                                                                     | a member's sign-in link                                     |
| instructions      | an app's words for agents: each assembly's `*.md` file, plus `doc_instructions` for words only some members may read (read over the MCP endpoint via `read_instructions`)                                                                  |                                                             |
| identity provider | what `AUTH` names: routes where someone signs in with an account of another service's. catboat keeps the session, one for each browser                                                                                                     |                                                             |
| MCP endpoint      | the HTTP endpoint (`/mcp/<token>`) where an agent reads docs, writes, and writes assemblies                                                                                                                                                |                                                             |
| provider          | what says whose a browser's session is, or refuses it, in place of looking up a person's sign-in link: a cookie of its own, and routes where someone signs in                                                                              |                                                             |
| account           | who someone is by another's service: who says so, and its own name for them. It is a member's once they open their invitation, their own sign-in link, and sign in                                                                         |                                                             |
| the library       | catboat's own TypeScript and SQL                                                                                                                                                                                                           | an app's code                                               |
| compute           | each member's cells, kept by the server and shared between members, read and written as docs (`cells`, `cells/<id>`, `cells/*`, `credentials`)                                                                                             | a doc                                                       |
| cell              | one place in a member's compute, by its name (`guests`; `{~/guests}` in a formula, `{/2/guests}` another's): a value, or a formula over other cells                                                                                        | a thing; a table's row or column                            |
| formula           | what a cell is worked out by: an expression that reads only the cells it names (`{~/guests} * 2`), and reaches no clock, network or host                                                                                                   | SQL; a web component                                        |
| source            | a cell under `sources/` that says what the server brings in for its member, and into which cell: a cron (the time), a bag (a cell's last values), a fetch (what an address answers), a doc (its things) or a post (what a service answers) | an assembly's code                                          |
| credential        | what a service asks for (an API key, a token), kept for a member by its name, sent to its own host alone, and never told again                                                                                                             | the `secret`; a token                                       |
| need              | what an assembly asks of each member's compute, in a file of its own (`harbour.needs.json`): a cell with its value, formula or source, or a credential with its host. Each member sets it up, or uses another's                            | a package's dependency                                      |
| type              | what a cell says it is, and how it shows, as a media type: `text/plain`, `text/markdown`, `application/json` or `text/javascript` (code, run only to draw what it yields), with `shows=` its way                                           |
| way               | how a cell is drawn (`shows=`): text, number, money, markdown, tree or line, each by a reader, with its own parameters (`currency=EUR`)                                                                                                    |
| card              | a cell on a page, in the member's Compute panel or placed alone (`<the-cell name="guests">`): its front draws it its way, and Edit turns it to its back, where it is changed                                                               |

**Borrowed, in their owner's sense**

- SQL's: the query (the `select` a doc's `doc_` view holds), a view, a table, a trigger, a row, a database.
- The browser's: the page (in JavaScript, `document`), the DOM, an element, an attribute, a web component, a shadow
  root, a part, a stylesheet, an input, an event, a frame, render.
- Bun's: the websocket, a message, subscribe, publish, a topic.

In prose, a query _returns_, the server _sends_ or _publishes_, and the database _stores_.

## The runtime loop

![catboat, phase by phase: the runtime loop's twelve phases and the building loop's six, and the open todos on each](spec.svg)

| #   | Phase                    | `phase`           | Takes                                                                                            | Gives                                                                                                                                                                               |
| --- | ------------------------ | ----------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The subscribe            | `subscribe`       | a page naming each doc it shows, for the person who opened it                                    | the who and each doc, for the query; and the page's websocket subscribed to each doc                                                                                                |
| 2   | The query                | `query`           | a who and a doc                                                                                  | the doc as they see it: its things, each a kind, a key and its fields, as JSON, in order                                                                                            |
| 3   | Its JSON                 | `json`            | the query's answer                                                                               | the doc's top-level things, each parent holding its children in its fields                                                                                                          |
| 4   | The DOM                  | `dom`             | the JSON                                                                                         | an element for each thing: named by its kind, its key `key`, its fields `data-*` attributes, its children nested, in order                                                          |
| 5   | The web component        | `component`       | its element: `data-*` attributes and children                                                    | what a person sees and uses, rendered in its own shadow root, styled by its parts                                                                                                   |
| 6   | The write                | `write`           | a person's action on a component (or a form's `submit`)                                          | a `write` event: some of its fields, or `null`; or a `patch` event: RFC 6902 operations; the doc's element makes it a message by the thing's kind and key                           |
| 7   | The websocket            | `socket`          | the message: doc, kind, key (none on an add) and `fields` (`null` on removal) or `patch`         | the message at the server, as the who that opened the page; who has a page open (`catboat_present`, where the database has that table); and back, whatever is published to the page |
| 8   | The triggers             | `triggers`        | the message, and its who                                                                         | the tables changed; or a refusal in the app's own words, or that nothing changed, and no more                                                                                       |
| 9   | The delta                | `delta`           | a write that changed the tables, the docs people have open (1), and what each was last sent (10) | for each doc: each thing new, with all its fields; of each changed, the fields that changed; and each gone                                                                          |
| 10  | The publish              | `publish`         | the delta                                                                                        | to each page subscribed to the doc: a message for each thing: all its fields where it is new, those that changed where it isn't, or `null` when it has gone                         |
| 11  | The DOM change           | `dom-change`      | those messages                                                                                   | the same elements, changed in place: added, those of their `data-*` attributes and children that changed set, or removed                                                            |
| 12  | The web component, again | `component-again` | its `data-*` attributes and children changed                                                     | rendered again, once for all that changed together, leaving an input someone is in until they leave it                                                                              |

### 1. The subscribe

A page names each doc it shows. It arrives with each of them filled: the server runs phases 2 to 4 for the page's who (7), and
each doc carries its `rev`. The page's websocket then subscribes to each doc, with that `rev`, and hears whatever is published
to it. Where the `rev` still matches, nothing more is sent. Where it doesn't, the doc's top-level things are sent whole, in one
message, and the page puts them right where it stands (11). A websocket that comes back subscribes again, with the `rev` it
last had. Leaving a doc, or closing the websocket, unsubscribes it.

### 2. The query

The query is the only place an app says what is in a doc, who may see it, and in what order. Each doc's query is a view of its
own, named `doc_` and the first word of the doc's name (`doc_order` answers `order/10248`, `order/10249`…). Asked for one who
and one doc, it returns that doc's things as that who may see them. A sixth column, `sort`, gives each thing's sort order.
Without it, no order is promised.

### 3. Its JSON

A child is a row of the doc in its own right, so a write finds it by its kind and key. Its parent names it in its fields by
reference, `{ kind, key }`, with the `key` of the same JSON type as the child's. This phase puts the child's fields there from its
row. A reference that matches no row, or goes round in a circle, is dropped. Children nest at most 32 deep, and a doc fills at
most `max(rows × 32, 32,768)` of them; a row past either limit stays top-level, and a warning is logged. A child given whole,
`{ kind, key, fields }`, is accepted, and must match its row. The doc's top-level things are those with no parent in it.

### 4. The DOM

One mapping makes elements from the JSON: on the server for the page that arrives filled, and on the page for each message.
Each field is a lower-case `data-<name>` attribute, words and numbers as they are and any other value as JSON text. A field that
is a thing, or a list of things, is children. The thing's identity is `key`. So no field can set one of HTML's own attributes. A
kind that isn't a custom element's name makes no element.

### 5. The web component

An app's element renders its thing from its `data-*` attributes, in its own shadow root, named by parts that a stylesheet styles.
Its children show where its display has a `<slot>`. It never writes to the server itself.

### 6. The write

A component asks for a write by an event: `write`, with the fields to change, or `null` to take the thing away; or `patch`, with
RFC 6902 operations on the thing's own fields. The doc's element hears it, and makes the message from the thing's kind, its
`key` and the doc's name. An add is asked of the doc's element itself (`doc.add()`), with no key.

A write carries a mark of the page's own, and is answered with it, to that page alone: done, or refused in words, which the
doc's element gives to the component that asked. It is answered done once what it changed has been published (10) to the
writer's own open docs, and to everyone's where 32 or fewer are behind; the rest are published to just after. What changed is
never the answer: it is published, to every page alike.

While the websocket is lost, or the page is shut out (7), the doc's element can't be used, and a write is refused in words, never
kept to be sent later.

### 7. The websocket

One websocket carries all of a page's docs, both ways, a message at a time. From the page:

```json
{ "open": "list/1", "rev": "~k2f" }
{ "close": "list/1" }
{ "doc": "list/1", "kind": "an-item", "fields": { "text": "bread" }, "mark": 1 }
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": { "done": 1 }, "mark": 2 }
{ "doc": "list/1", "kind": "an-item", "key": 2, "patch": [{ "op": "replace", "path": "/done", "value": 1 }], "mark": 3 }
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": null, "mark": 4 }
```

To the page: a doc whole, a new thing, some fields of a changed one, one gone, and the two answers to a write:

```json
{ "doc": "list/1", "rev": "~k2f", "things": [{ "kind": "an-item", "key": 2, "fields": { "text": "bread", "done": 0 } }] }
{ "doc": "list/1", "kind": "an-item", "key": 3, "fields": { "text": "milk", "done": 0 }, "after": null, "rev": "~9ab" }
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": { "done": 1 }, "some": 1, "rev": "~c07" }
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": null, "rev": "~d11" }
{ "doc": "list/1", "done": 1 }
{ "doc": "list/1", "no": "only its maker names a list", "mark": 2 }
```

Who the page is for comes from its sign-in link, or from a [provider](guide.md#signing-in-with-an-account), by a cookie of its
own and never an address. It is checked as the page opens, at every message and before each publish.

A page shut out is closed (`4401`, with the reason) before it hears the delta, and tries no more. So is each page of a session
that signs out. Only the page whose own write replaced its own sign-in link goes on, by the new one. A page left open from
version 0.4.5 or before has a `rev` with no `~`: it is closed so too, and told to load again, as it would misread what is published now. A
page that loses its connection for another reason tries again, and subscribes to its docs again (1). A close says nothing about
whether a write was kept.

A guest page (`<catboat-doc guest>`, `s.page(..., { guest: true })`) is let in by the guest link in its address (`?link=…`), or by
the browser's cookie when its address has none. The link is sent nowhere (`no-referrer`).

Where the database has a table `catboat_present (who)`, as `members` makes, who has a page open is kept there: added as their
first websocket opens, removed as their last closes, cleared at a start, and published to every open doc whose query reads it.

### 8. The triggers

A write goes to the same doc's view, as an insert, update or delete on it. The view's triggers say what it means beneath, and
refuse in the app's words. A rule a row must keep is on its table, and refuses by its name. A write that changes nothing is
answered so, and goes no further.

An edit sends `fields` or a `patch`, not both:

- **`fields`** are merged into the thing's: those sent replace theirs, and one sent as `null` is taken away.
- **`patch`** is RFC 6902 (`add`, `remove`, `replace`, `move`, `copy`, `test`), applied whole or not at all to the thing's own row,
  in which a child is only its `{ kind, key }`: a child is changed by its own kind and key. A failed `test` is refused:
  `it changed since you read it`. A patch has at most 256 operations, values at most 32 deep, and copies at most 1 MiB in all.

Writes are made one at a time, in the order they arrive; on PostgreSQL, whichever server they arrive at. Two edits of one thing's
different fields both stand. Of the same field, the later stands, unless a `test` or the app's trigger checks what the writer was
shown.

### 9. The delta

The delta is what puts a doc someone has open back in step with its query. After a write, each open doc it could have changed is
asked again (2, 3) and compared with what was last sent.

- **Which docs** is known from the queries alone. A query is cut at its top-level `union all` into parts, and only the parts that
  read a table the write changed are asked. A part that reads the clock is asked again each minute while a doc of it is open, and
  every part after another program writes to the database.
- **Which fields.** Of a thing that changed, the delta is the fields whose values changed. One with no value now is `null`.
- **What a thing holds.** Its children don't say which field each is from. So where one came, went or moved in it, the delta is
  every field of its that holds any, each child whole. A child that changed itself is told by itself.
- **A thing whose fields come in another order than they did** is told whole, as its children stand by that order.

Nothing of this is asked of the app.

### 10. The publish

A doc's delta is published to the pages that subscribed to that doc as that who (1), and to no others. A message for each thing:

- **New**: all its fields.
- **Changed**: the fields that did. `some` says they are only some of them, and `holds` that what it holds is among them.
- **Gone**: `null`.

A child is published where it stands, marked `held`. A new top-level thing says which it comes `after` (`null` is first), and
nothing where it is last. One whose sort order (2) changed says so too. The last message of a delta carries the doc's new `rev`.

### 11. The DOM change

A message changes the elements of its thing wherever they stand in the doc:

- A new one is put where the message says, or last. One already there that is said to stand elsewhere is moved.
- A changed one has the attributes of the fields it is sent set as the mapping (4) says, and its children where they are sent. A
  field sent as `null` takes its attribute away. Its other `data-*` attributes stay.
- One gone is removed.

Attributes that aren't `data-*` (the page's classes, `style`, `hidden`) are left alone. A page sent a change to a thing it doesn't
have is out of step: it asks for the doc again, whole, and draws nothing more of it until that comes. A doc sent whole is put
right by key, in place, so what someone is typing, an open dialog and where the page is scrolled all stay.

### 12. The web component, again

A component is rendered once for all of its `data-*` attributes that changed together, and needs to declare none of them
(`observedAttributes`). One that reacts to a field's change says `changed(name, was, now)`. An input someone is typing in keeps
what they type until they leave it, and then shows what the doc says.

## The building loop

> an assembly is a migration, web component and an agent description
>
> — Peter, 12 December 2026

| #   | Phase                | `phase`     | Takes                                                                                                                                                                                                                                                   | Gives                                                                                                                                                                                                                                                                                        |
| --- | -------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The app as it stands | `stands`    | blank, and every assembly approved, in order                                                                                                                                                                                                            | the SQL (migrations, views and triggers), web components and styles that are live, each by its name, and the database's tables, as SQLite stores them                                                                                                                                        |
| 2   | The assembly         | `assembly`  | the app as it stands, and what someone wants of it                                                                                                                                                                                                      | an assembly, with what it does in words, what it needs of each member's compute where it needs any, and the app's version it was written against: one write to `assemblies`, by a member or their agent                                                                                      |
| 3   | The trial            | `trial`     | the assembly                                                                                                                                                                                                                                            | what it did on a copy of the database, as approving it would, and at a start after it: that it runs, or how it fails, in words; the rows each table lost or gained, and the tables new; and that each need could be set up as it is said, or why not                                         |
| 4   | The frame            | `frame`     | an assembly tested, and a person who asks to preview it                                                                                                                                                                                                 | the page as it would be with it, in a frame, from a copy of the database of their own; and whether it runs there, or what failed, and the order its web components ran in; and that they previewed that draft on the version                                                                 |
| 5   | The approval         | `approve`   | a person's word, naming the draft they were shown and the app's version they were shown it on, of an assembly that passed its trial and, where the app has moved past it or the draft was edited (`draft > 1`), that they previewed on the app as it is | in one transaction: its run-once migrations run and recorded, its views and triggers made again; its web components, styles and needs live; and its version; or a refusal in words, and nothing                                                                                              |
| 6   | The app, again       | `app-again` | what is live now                                                                                                                                                                                                                                        | to every open page, the web components and styles that are live now, and their plan; to every agent at the MCP endpoint, what the instructions say of the app; to each member, what the needs live ask of their compute, and which are met; and every waiting assembly, tested again on them |

The building loop runs on the runtime loop. An assembly written (2) and its approval (5) are writes to `assemblies` (runtime 6 to
8), and what is live reaches each page by the publish of `code` (runtime 10 to 12). What an assembly adds is what the runtime loop
takes of any app: queries, triggers, rules on tables, web components and styles.

### 1. The app as it stands

At version 0 it is blank. At each version after, it is blank and every assembly approved, in the order they were approved: each
file by its name, the last approved of that name, and the database's tables as SQLite stores them. It is read as the doc `code`,
by whoever would write the next assembly.

- **SQL.** Tables, indexes and first rows are made and changed only by migrations, each run once. The views and triggers of the
  other `.sql` files are dropped and made again at each start, the files run by name.
- **Styles, then web components**, stand in the order their names came in, and by name within a version unless the assembly gave
  their order. One replaced keeps its place. One removed and written again comes last. One reverted is where it stood.
- **A page loads its web components** as browser modules, by the plan (`scripts` and `version`), from an address for each version:
  `/code/v/<version>/<name>`, or `/code/p/<pass>/v/<version>/<name>` for a guest page. `catboat/*` is at `/_catboat/*.js`, by the
  page's import map, and `./fields.js` is the live file by that name, whichever assembly it came in.

### 2. The assembly

An assembly holds files, each by its name:

- **SQL**: views and triggers (`lists.sql`), and migrations (`due.migration.sql`). For words only some members may read, an
  assembly may also define `doc_instructions`, which an agent reads as its member may (runtime 2).
- **Web components** (`an-item.js`), each a script that may import another of the app's. A page is one too: the page at `/` places
  `<home-page>`, and the page at `/customer` places `<customer-page>`.
- **Styles** (`lists.css`), **words for agents** (`jobs.md`, read in approval order by `read_instructions`), and what it needs of
  each member's compute (`harbour.needs.json`).

It is written whole, in one write to `assemblies`, with what it does in words for the person who approves it. It is known by a
number never given to another, and keeps the app's version it was written against. Only whoever wrote it writes it again, or
takes it away.

Written again, it is the same assembly, its `draft` one more, written against the app as it is then. `code` is a JSON object,
merged like any field: naming one file changes that one, and `null` drops a file from the assembly. A file given as `""` is taken
out of the app when the assembly is approved. The row says what the assembly adds, replaces, takes away and runs once, and which
of its names have changed in the app since it was written.

`{ "revert": 1 }` is an assembly that puts back what was live before the last approved, each name where it stood. It is approved
as any is. What migrations made of the tables stays, so one that had only migrations is refused.

### 3. The trial

Once an assembly is written, or its code changed, it is tried on a copy of the database, in a process of its own: made live as
approving it would, then started again. No sign-in link or secret of the database's opens anything there. Until it has passed, it
can't be approved. What it did is on its row: `tested` in words, and `fails`, which is `null` while it waits, `0` if it passed and
`1` if it failed.

It says the rows each table lost or gained, the tables that are new, and any of the `instructions` that are gone. It also says how
each doc the assembly changes is asked (9), with what a write to each table costs, timed. None of these fails it. It fails on:

- a web component that doesn't read as a script, or that imports a file that isn't there, a name that file doesn't export, or in a
  circle, unless it was so already;
- SQL that reaches outside the database, ends its transaction, or leaves a comment open, and anything but views and triggers in a
  `.sql` (an approval refuses these too);
- a row that points at one that isn't there;
- a doc that says one thing twice, differently;
- a change that takes `members` or `code` from the page, or an assembly that waits from `assemblies`.

It says no value read from a row: the words of a rule, and what SQLite quotes back, are said only where the SQL says them. It
doesn't draw the page or try what each member may write, and says so.

### 4. The frame

A person who asks previews the page as it would be with the assembly. While the trial still runs, the preview waits for it, and if
it failed, says why.

- **The frame** is `<iframe sandbox="allow-scripts allow-forms">`, of no origin, under a strict Content Security Policy. Scripts
  come only from `/_catboat/`, `/code/` and the import map; styles by `<link>`; pictures and media from `/file/` or `data:`; a worker
  only from a Blob. It can make no request and submit no form elsewhere (`connect-src 'none'`, `form-action 'none'`). It is held in
  a document whose `frame-src 'none'` lets it go nowhere: a draft that tries closes the preview.
- **Its docs** come from a copy of the database for that page alone, with the assembly made live in it: the runtime loop, run on
  the copy. Its websocket is relayed through the page that holds it. What is written there stays there. `members` is read and not
  written, `assemblies` isn't in it, and undo starts empty.
- **An agent may join it.** The preview shows its person a `trial` ID, which their own agent gives with each call at the MCP
  endpoint. Neither may write `assemblies` or `members`, and the agent keeps no file there.
- **It ends** when the frame or its page closes, the agent's link is removed (for the agent), the assembly is written again, or
  another is approved. Written again while the frame is open, the preview starts anew.

Once its docs are open and its modules have loaded, the frame says whether the page runs, or what failed: a doc refused and a page
element never defined are failures too. If nothing failed, the database records that this person saw this `draft` on this
`version`.

### 5. The approval

Only a person approves, never an agent. Which person is the app's to say, by a view of its own (`approvers`). They write
`{ approve: { draft, version } }`, naming the draft they were shown and the app's version they were shown it on. It is refused:

- if the assembly was written again since, or another approved since;
- if its trial hasn't passed;
- if the same write changes the assembly too;
- if the assembly was edited (`draft > 1`), or the app has moved past the version it was written against, and this person hasn't
  previewed that draft on the app as it is (4).

In one transaction its migrations run, each recorded in `catboat_forward`, its views and triggers are made again, and its web
components, styles and needs become live, as the app's next version. If any of it fails, it is refused in words, and none of it is
done.

### 6. The app, again

Every open page has what is live now. Its styles change where they stand, and a new one comes after the rest. Web components that
come after all those the page has loaded are loaded beside them. If one it has loaded was replaced, taken away or moved, the page
loads again once, and runs none of the new ones first. An agent reads what the instructions say now. Every waiting assembly is
tried again (3) on the app as it is.

## Beside the loops

These take part in the loops at the phases named, and give no phase anything it doesn't already take.

- **Who and links** (`who`): a sign-in link, `link (token, who, agent)`, or a provider says who someone is (runtime 1, 7). Who may
  read is what the query returns (runtime 2), who may write is what the triggers allow (runtime 8), and who may approve is the
  app's own view (building 5). A person's link (`agent` 0) opens pages, and an agent's (`agent` 1) opens the MCP endpoint: neither
  opens the other. An app's own guest link (`agent` 0) is carried in a guest page's address (runtime 7). An agent is told no
  sign-in link, makes none, and invites no one. The tables, views and triggers of catboat's own begin `catboat_`, but for those an
  app shares: `member`, `asks`, `member_links`, `link`, `members`, `approvers`, `auditors` and `trail`.
- **The door** (`door`): the MCP endpoint. Over HTTP, an agent reads a doc's JSON (runtime 2, 3) and writes the same message to the
  triggers (runtime 8). It is answered with each thing that changed, whole, as it has no page to put part of one on. It writes an
  assembly (building 2), and never approves one (building 5).
- **Files** (`files`): a file is named by its content, `file:<sha256>.<ext>`, in a doc's fields, in `catboat_file`, and at
  `/file/<name>`. It is kept by someone the app lets in, and given to whoever has a doc that holds it, or to whoever asks where a
  doc says it to `anyone` (runtime 2). An agent keeps and reads one by a pass that lasts a few minutes (`file_path`).
- **The trail** (`trail`): where an app asks for it, a record of every write that changed the database, kept in the same transaction
  (runtime 8), with who wrote it and through which agent, read as a doc by those the app's `auditors` view allows. Beside it, undo:
  each member's last writes, stepped back through as writes to the same docs' triggers.
- **Routes** (`routes`): a route names the doc the page opens (runtime 1).
- **Apps and process** (`apps`, `process`): the examples, blank among them, the tests, the gate and deploying.
