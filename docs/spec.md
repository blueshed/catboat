# The catboat specification

> The dom is build from a sql query and displayed by a web component, while a websocket keeps the dom upto date
> and the web component listens for and reflects those changes.
>
> — Peter, 10 December 2026

catboat is two loops. The runtime loop, twelve phases, is how a write reaches every page that has its doc open.
The building loop, six, is how an app is grown from blank, an assembly at a time, while it runs. The runtime loop
starts at the subscribe, which the publish answers, and turns on the query; the building loop
starts at blank, and turns on the approval. Each phase names all it takes, and which phase gives it
where that isn't the one before. This page says what each takes and gives, in the words below. How each is built is
[the guide](guide.md); what an app writes is [the skill](../.claude/skills/catboat/SKILL.md).

## The rule

- A phase takes only what its row says it takes: what the phase before it gives, or a phase it names.
- A phase may be made quicker, made right where it was wrong, or let take more than it did.
  What it gives stays what it gave, or more: never less, never different.
- Nothing done to a phase asks an earlier phase, or the app, for anything it doesn't already give.
- An app says each thing once: its queries, its triggers and the rules on its tables, its web components, and
  their styles. Nothing else is asked of it. Built from blank, it says them in its assemblies.
- A release expressly marked as breaking may change what a phase takes or gives, or what an app supplies. The
  changes are specified here first. The release names the databases and clients it supports, brings supported
  databases and their kept code forward, and explains what an app must change. Other releases keep the rule above.

Each todo in `todo.jsonl` names its phase (`phase`). A todo's direction is held to this page before it is built.

## Words

> If we overlap browser terms or sql terms we need to be distinct so that we can understand what we are talking
> about. First law of language - distinct!
>
> — Peter, 11 December 2026

A word of SQL's, the browser's, MCP's or Bun's means here only what it means there. catboat's own words are none of
theirs, but for a sign-in link (or guest link), which is never `<a>` or `<link>`.

**catboat's own**

| Word              | Is                                                                                                                                                                                                                                                                                               | Not                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| doc               | a document a page opens, named `order/10248`: its query's word, then which one. Its query returns it for each who, as they may see it: its things, as JSON                                                                                                                                       | the browser's `document`              |
| who               | the user a sign-in link, guest link or provider says someone is                                                                                                                                                                                                                                  |                                       |
| anyone            | public: the who a doc names for a file returned to whoever asks, with a link or none. It reads files, and nothing else                                                                                                                                                                           | a member; a link's who                |
| thing             | one item of a doc: a kind, a key and its fields                                                                                                                                                                                                                                                  |                                       |
| kind              | what type of thing it is, and its element's name                                                                                                                                                                                                                                                 | a SQL or JS type                      |
| key               | the id saying which one of its kind it is                                                                                                                                                                                                                                                        | HTML's `id`                           |
| sort order        | where a thing stands in its doc: its query's sixth column, `sort`, where the query gives one                                                                                                                                                                                                     | SQL's `order by`                      |
| fields            | a thing's data, as JSON: words, a number, an object, a thing, or a list of things                                                                                                                                                                                                                | `<body>`, a request's body            |
| top-level         | the things of a doc with no parent in it                                                                                                                                                                                                                                                         |                                       |
| parent / children | a thing holding others in its fields (nested), and the things it holds                                                                                                                                                                                                                           |                                       |
| secret            | what encrypts tokens in the database, kept where the database isn't (`LINK_KEY`)                                                                                                                                                                                                                 | a key                                 |
| rev               | what a doc is, said short: each thing's hash (its kind, key, sort order and fields) added together                                                                                                                                                                                               |                                       |
| the write         | a thing added, edited or removed, by a person at their page or their agent at the MCP endpoint: its fields, some of them, an RFC 6902 `patch`, or `null`                                                                                                                                         | `document.write()`                    |
| the delta         | what is needed to put a doc someone has open back in sync with its query                                                                                                                                                                                                                         | a difference                          |
| refusal           | a validation error: a write declined in the app's words (where `error` is what broke)                                                                                                                                                                                                            | an unexpected error                   |
| database          | an app's SQLite file, or its Postgres database (`catboat/postgres`)                                                                                                                                                                                                                              | `catboat/files`'s blob `Store`        |
| DocStore          | the async commit-before-publish boundary (`catboat/store`) shared by local SQLite, fenced snapshots (`catboat/snapshot`), and Postgres (`catboat/postgres`), distinct from `database` and `catboat/files`'s blob `Store`                                                                         | `database`; `catboat/files`'s `Store` |
| migration         | a change run once to create or change tables, indexes or initial rows, kept with its record (views and triggers are remade at every start; the stored kind `a-migration` holds both)                                                                                                             | a whole assembly's SQL                |
| code              | SQL, web components, styles and needs, each by its name: what an assembly holds, and, approved, what is live (the doc `code`)                                                                                                                                                                    | the library                           |
| plan              | the live web components, each by its name, in order, with the assembly its code is from, and the app's version: one thing in `code`, by which a page runs them                                                                                                                                   | SQLite's query plan                   |
| blank             | catboat with nothing of an app's own: members, and a page with nothing on it, where assemblies are written                                                                                                                                                                                       |                                       |
| approve           | what only a person does, to make an assembly live                                                                                                                                                                                                                                                | accept                                |
| assembly          | the unit an app is grown from blank by: chiefly SQL (migrations and views/triggers), web components and instructions for agents, tested, approved and reverted as one                                                                                                                            | the delta; the browser's `change`     |
| draft             | an assembly's revision number, incremented each time it is written again                                                                                                                                                                                                                         | the app's `version`                   |
| version           | the app's revision number, incremented each time an assembly is approved (0 on blank)                                                                                                                                                                                                            | an assembly's `draft`                 |
| members           | the people in the app (the `members` doc), managed by whoever the app allows                                                                                                                                                                                                                     |                                       |
| owner             | the first member, seeded at start with `ROOT_TOKEN`                                                                                                                                                                                                                                              |                                       |
| sign-in link      | what lets someone in and says who they are (`token`, `who`, `agent`); what it carries is a token                                                                                                                                                                                                 | `<a>`, `<link>`                       |
| token             | the secret value carried by a sign-in link or guest link                                                                                                                                                                                                                                         | a session cookie                      |
| guest page        | a page (`<catboat-doc guest>`, `s.page(..., { guest: true })`) opened by a guest link (`?link=…`), with `referrer-policy: no-referrer`                                                                                                                                                           | a member's sign-in link               |
| instructions      | an app's words for agents (`doc_instructions`, read over the MCP endpoint via `read_instructions`)                                                                                                                                                                                               |                                       |
| identity provider | what `AUTH` names: routes where someone signs in with an account, which may wait on others, and end by naming it. catboat stores the session, one for each browser, in the database                                                                                                              |                                       |
| MCP endpoint      | the HTTP endpoint (`/mcp/<token>`) where an agent reads docs, writes, and writes assemblies                                                                                                                                                                                                      |                                       |
| provider          | what says whose a browser's session is, or refuses it, in place of looking up a person's sign-in link: a cookie of its own, an answer from what is stored here (synchronous on SQLite; async on Postgres), and routes where someone signs in, which may wait                                     |                                       |
| account           | who someone is by another's service: who says so, and its own name for them. A member's once their invitation, their own sign-in link, is opened before they sign in                                                                                                                             |                                       |
| the library       | catboat's own TypeScript and SQL                                                                                                                                                                                                                                                                 | an app's code                         |
| compute           | each member's cells, kept by the server as rows and shared between members, read and written as docs (`cells`, `cells/<id>`, `cells/*`, `credentials`) at a page and the MCP endpoint (`catboat/compute`)                                                                                        | a doc                                 |
| cell              | one place in a member's compute, by its name (`guests`; `{~/guests}` in a formula, `{/2/guests}` another's): a value, or a formula over other cells, worked out in the write that changes them                                                                                                   | a thing; a table's row or column      |
| formula           | what a cell is worked out by: an expression that reads only the cells it names (`{~/guests} * 2`), and reaches no clock, network or host                                                                                                                                                         | SQL; a web component                  |
| source            | what a member's cell under `sources/` says the server runs for them, into a cell: a cron (the time), a bag (a cell's last values), a fetch (what an address answers), a doc (its things, as they read it) or a post (what a service answers a cell's value, Claude's among them)                 | an assembly's code                    |
| credential        | what a service asks for (an API key, a token), kept for a member by its name, given at their page and sent by a fetch, or by a post where they said it may post, to its own host alone, over https; never said again                                                                             | the `secret`; a token                 |
| need              | what an assembly asks of each member's compute, said in a file of its own (`harbour.needs.json`): a cell by its name, with its value, formula or source, or a credential by its name and host, any of them optional; set up by each member, or met by another member's cell shared with everyone | a package's dependency                |
| type              | what a cell says it is, and how it shows, as a media type: `text/plain`, `text/markdown`, `application/json` or `text/javascript` (code, run only to draw what it yields), with `shows=` its way                                                                                                 |
| way               | how a cell is drawn (`shows=`): text, number, money, markdown, tree or line, each by a reader, with its own parameters (`currency=EUR`)                                                                                                                                                          |
| card              | a cell on a page, in the member's Compute panel or placed alone (`<the-cell name="guests">`): its front draws it its way, and Edit turns it to its back, where it is changed                                                                                                                     |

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
| 6   | The write                | `write`           | a person's action on a component (or a form's `submit`)                                          | a `write` event: some of its fields, an RFC 6902 `patch`, or `null`; the doc's element makes it a message by the thing's kind and key                                               |
| 7   | The websocket            | `socket`          | the message: doc, kind, key (none on an add) and `fields` (`null` on removal) or `patch`         | the message at the server, as the who that opened the page; who has a page open (`catboat_present`, where the database has that table); and back, whatever is published to the page |
| 8   | The triggers             | `triggers`        | the message, and its who                                                                         | the tables changed; or a refusal in the app's own words, or that nothing changed, and no more                                                                                       |
| 9   | The delta                | `delta`           | a write that changed the tables, the docs people have open (1), and what each was last sent (10) | for each doc: each thing new, with all its fields; of each changed, the fields that changed; and each gone                                                                          |
| 10  | The publish              | `publish`         | the delta                                                                                        | to each page subscribed to the doc: a message for each thing: all its fields where it is new, those that changed where it isn't, or `null` when it has gone                         |
| 11  | The DOM change           | `dom-change`      | those messages                                                                                   | the same elements, changed in place: added, those of their `data-*` attributes and children that changed set, or removed                                                            |
| 12  | The web component, again | `component-again` | its `data-*` attributes and children changed                                                     | rendered again, once for all that changed together, leaving an input someone is in until they leave it                                                                              |

### 1. The subscribe

A page names each doc it shows. It arrives with each of them filled, phases 2 to 4 run on the server
for the page's who (7), and each carries its `rev`. Its websocket then subscribes to each doc, a topic of Bun's own: from
then on whatever is published to it reaches that page. A `rev` that still matches is sent nothing more; one that
doesn't is sent the doc's top-level things whole, in one message, which the page puts right where it stands (11). A websocket
that comes back subscribes again with the `rev` each doc was last published with. Leaving a doc, or closing the
websocket, unsubscribes it.

### 2. The query

The query is the only place an app says what is in a doc, who may see it, and in what order. Each doc's query is
a view of its own, named `doc_` and the first word of the doc's name (`doc_order` answers `order/10248`,
`order/10249`…). Asked for one who and one doc, it returns that doc's things, as that who may see them, as JSON. A query may give
each thing's sort order, a sixth column `sort`: the doc's things are in that order. One that gives none promises no
order.

### 3. Its JSON

A child nested inside a parent is declared once as a row of the doc in its own right (so a write finds it by its kind
and key); its parent names it in its fields by reference (`{ kind, key }`, with `key` matching the child row's JSON type),
and phase 3 fills the child's fields from that row. Any reference that matches no row or cycles is dropped; expansion
is capped at depth 32 and `max(rows × 32, 32,768)` nodes (rows cut by either limit stay at the doc's top level and log
a warning). Inline `{ kind, key, fields }` children remain accepted as a query shape, and must match
their row. The doc's top-level things are those with no parent in it. The JSON's text is what is compared, hashed and
published: nothing else stands for it.

### 4. The DOM

One mapping makes elements from the JSON, on the server for the page that arrives filled and on the page for each
message published. Every field maps to a lowercase `data-<name>` attribute: words and numbers directly, and any
other non-nested value as JSON text; a field that is a thing, or a list of them, is children. The thing's identity
stays on `key`, so server fields never collide with HTML's own attributes (including `key`, `style`, `hidden`, `slot`,
or `on*` handlers). A kind that isn't a custom element's name makes no element.

### 5. The web component

An app's own element renders its thing from its `data-*` attributes (`dataset` / `Thing`'s field readers), in its own
shadow root (with `[hidden] { display: none !important }` enforced), named by parts that a stylesheet styles. Its
children render where its display has a `<slot>`. It never writes to the server itself.

### 6. The write

A component asks for a write by a `write` event (fields to change, or `null` to take the thing away) or a `patch`
event (`this.patch(ops)` / `doc.patch(kind, key, ops)` for RFC 6902 `test` preconditions and exact `null` vs `remove`,
addressing the thing's own stored row with held children as `{ kind, key }` references — edit a held child by its own
kind and key). Text entry
uses native HTML `<form>` elements with `submit` and `required` (cleared with `sent()` once done). The doc's
element it is in hears the event, and makes the message from the thing's kind, its `key`, and the doc's name. An
add is asked of the doc's element itself (`doc.add()`), with no key. While the doc's websocket is lost or the page is shut out
(7), its element can't be used, and a write is refused in words, never kept to be sent later. A write carries a
mark of the page's own, and is answered with it, to that page alone: done, once what it changed has been
published (10) to the writer's own open docs, and to others' where 32 or fewer are behind (more are published to
after, a view at a time), or refused in words, which the doc's element shows on the component that asked. What changed is
never the answer: it is published, to every page alike.

### 7. The websocket

One websocket carries all of a page's docs, both ways, a message at a time. Who the page is for comes from
its sign-in link by default, or from a [provider](guide.md#a-link-is-who-you-are), by a cookie of its own and never an
address. Catboat checks on opening, at every message and before each publish, including a delayed one (synchronously on SQLite; asynchronously and batched when auth tables change on Postgres). A page shut out is closed (`4401`) before it hears the delta, and one whose session ends by
signing out is closed with nobody writing. Only the page whose own write replaced its own sign-in link follows the new sign-in link.
A close says nothing about whether a write was kept. A page told `4401` gives the reason and tries no more.
A page that loses its connection tries again and subscribes to its docs again (1). One left open from before a release that
changed what is published would misread it: it is known by its `rev`, which such a release writes otherwise, and is told `4401`,
to load the page again.

A guest page (`<catboat-doc guest>`, `s.page(..., { guest: true })`) carrying a guest link in its address (`?link=…`) is let in by that guest link first, and
by the browser's cookie when its address has none; the guest link is sent nowhere (`no-referrer`). Where the database holds a
`catboat_present (who)` table (or view over per-instance heartbeats on Postgres, made by `members`, or by an app of its own), who has a page open is stored there: added on
their first open websocket, removed on their last close, and cleared for this process at each start, then published to every open doc
whose query reads it (as `members` does).

### 8. The triggers

A write goes back to the same doc's view, as an insert, update or delete on it. Its triggers say what
the write means beneath it, and refuse in the app's words; a rule a row must keep is on its table, and refuses by
its name. An edit sends either `fields` (merged into the thing's fields: those sent replace theirs, and one sent as `null` is taken
away) or an RFC 6902 JSON Patch `patch` array (`add`, `remove`, `replace`, `move`, `copy`, `test`), applied atomically
to the thing's own stored row fields (with held children represented as `{ kind, key }` references; change a held child by
its own kind and key) so a failed `test` refuses stale edits (`"it changed since you read it"`) and `replace`
with `null` stays distinct from `remove`. A patch is capped in op count (256), value depth (32), and cumulative `copy` size (1 MiB). A write that changes nothing is answered so, and goes no further. On SQLite, one process holds the database, and writes are
made one at a time, in the order they arrive; on Postgres (`catboat/postgres`), multiple processes share one database, each write commits in a Postgres transaction with `NOTIFY` on commit, and session-mode `LISTEN` delivers invalidations to every process (re-checking open docs by `rev` after any reconnect). Two edits of one thing's different fields both stand; of the same
field, the later stands, unless the app's trigger checks what the writer was shown (as an approval names the version
it was shown) and refuses a stale write in words.

### 9. The delta

The delta is what is needed to put a doc someone has open back in sync with its query. After a write, each doc someone has open that the write
could have changed is asked again by its query (2, 3), and its JSON compared with what was last sent. Which docs a write
could have changed is known from the queries and their JSON alone: a query is cut at its top-level `union all` into
parts, and only the parts that read a table the write changed are asked, once for every doc of the query that is
open. What was last sent is kept as a hash of each field of each thing, and of what each thing holds: so of a thing that
changed, the delta is the fields whose values changed. Which fields a kind of thing has is its query's to say (2), so only an
assembly changes that, and a delta carries new values alone. One with no value now is `null`, as a write says it (6); and so is
one the thing had from one part of its query, where a write moved it to another that doesn't say it. A thing's children are its
element's children, with nothing to say which field each is from: so where what a thing holds changed (one came, went, or
stands elsewhere in it), the delta is every field that holds any, each child whole. A child that changed itself is told by
itself. The order of a thing's fields is its query's too, and its children stand by it: where fields it had come in another order,
the thing is told whole. A part that may read the clock is asked again each minute while a doc of it is
open, and every part after a write by another connection to the database.

### 10. The publish

A doc's delta is published to the doc, the topic each page that subscribed to it (1) is on, and to no other: for a thing new
to the doc's top, all its fields; for one that changed, the fields that did, said to be only some of them (`some`), and whether
what it holds is among them (`holds`); for one gone, `null`. What didn't change is not sent: a long description beside a price is sent
when the page opens, and not with each price. The topic is the doc and its who, because the query answers each who as
they may see it. A child nested inside a parent is published where it stands. A new top-level thing says where it stands
among the others, as its query orders them (2): after the thing before it, or first (`after`), and nothing where
it is last; and, where the query gives each thing's sort order (2), so does a thing whose sort order changed. The last
message of a delta carries the doc's `rev` after it. Each is known from the query, and none
is asked of the app.

### 11. The DOM change

A message changes the elements of its thing wherever they stand in the doc: a new thing is added, a changed one
has the `data-*` attributes of the fields it is sent set as the mapping (4) says, and its children where they are sent, and one
gone is removed. A field sent as `null` takes its `data-*` attribute away. Every other `data-*` attribute stays as it is, and one
sent as it is already is not touched. A page sent a change to a thing it doesn't have, at the doc's top or inside another, is out
of step: it asks for the doc again, whole (1), and draws nothing more of it until that comes. Every non-`data-*` attribute (the page's classes, `style`, `hidden`, `key`, or the
element's own) is left untouched. A new top-level thing is put where the publish says it stands, and
last where it says nothing; one already there that it says stands elsewhere now is moved there. A doc sent whole is put right by key, in place: each thing kept where it can be and
rendered, in the order it says, and one no longer there removed. Nothing is emptied, so what someone is typing, a
dialog and where the page is scrolled stay.

### 12. The web component, again

One shared `MutationObserver` per window watches every connected `Thing` for `data-*` attribute changes, so subclasses
never declare `observedAttributes`. All changes in a turn flush once in a single microtask batch (with an optional
`changed(name, was, now)` hook for elements that react to specific field transitions). An input someone is
typing in keeps what they type until they leave it, and then shows what the doc says.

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

The building loop rides the runtime loop: an assembly written (2) and its approval (5) are writes to
`assemblies` (runtime 6 to 8), and what is live reaches each page by the publish of `code` (runtime 10 to
12). It gives the runtime loop nothing it doesn't already take: an assembly is queries, triggers, rules on
tables, web components and their styles, which the runtime loop takes of any app.

### 1. The app as it stands

At version 0 it is blank. Each version after, it is blank and every assembly approved, in the order they were
approved: each SQL file, web component and style by its name, the last approved of that name, and the
database's tables as SQLite stores them. Tables, indexes and initial rows are created and changed only by run-once
migrations; what runs at every start is views and triggers alone (dropped and remade on each start). Its styles, then its web components, stand in the order their names came in,
and by name within a version, unless the assembly gave their order: one replaced keeps its place, one removed and
written again comes in anew, and one reverted is where it stood. Its views and triggers are run by name. It is read as
`code`, by whoever would write the next assembly, with its plan (`scripts` and `version`). Every page loads its
planned web components as native browser ES modules from version-snapshot URLs (`/code/v/<version>/<name>`, its
version said with when it was approved, as a browser keeps each for a year, or `/code/p/<pass>/v/<version>/<name>` for `?link=` guest pages), resolving `catboat/*` via the page's import map
(`/_catboat/*.js`) and sibling `./*.js` imports across assembly boundaries: the browser handles module order,
single evaluation, default/namespace imports, and re-exports.

### 2. The assembly

An assembly is what the app grows by. Chiefly, it adds migrations and views/triggers to the database, adds a web
component or several, and adds a description of the change to the `instructions` doc, so that agents understand it; it
may bring styles too. Each is held by its name (the stored kind `a-migration` holds both SQL parts):

- **its SQL**: views and triggers (`lists.sql`, run at every start, validated per file so tables, indexes and DML are
  refused there), and its run-once migrations (`aisles.migration.sql`, each run once when approved). Its description of
  the change is a thing of the `instructions` doc (`doc_instructions`), which an agent at the MCP endpoint reads as
  the one who asks reads it (runtime 2).
- **a web component** (`an-item.js`), a script, which may import another of the app's. A page is a web component:
  the page at a path places the element named for it (`home-page` at `/`, `customer-page` at `/customer`), and the
  web component that defines it renders what the page holds.
- **a style** (`lists.css`), for how the page looks.

It is written whole, in one write to `assemblies`, with what it does in words for the person who approves it, and
the app's version it was written against (the last version approved, 0 on blank). It is known by a number never given
to another, though it is taken away. Its `code` and `replaces` are real JSON objects (`a-plan`'s `scripts` a real JSON
array): writing back the `code` just read changes nothing, editing one file merges into `code`, and setting a file to
`null` drops it from the draft. Written again, it is the same assembly, a `draft` on, written against the app
as it is then; only whoever wrote it writes it again or takes it away. Beside it is said what it adds, replaces
(and what the assembly it replaces says), takes away and runs once, and what of its names has changed since it was
written. A name
given nothing (`""`) is removed from what is live when it is approved. It is on nobody's page until it is
approved. The last assembly approved is reverted (`{"revert": 1}`) by an assembly that puts back what was live
before it, each name where it stood, approved as any is; what its migrations made of the tables stays. There is none
to revert until one is approved, and one that had only migrations is not reverted.

### 3. The trial

Each draft whose code is new is tested on a copy of the database in an isolated child process once its write is answered,
with no sign-in link that opens anything there: made live as approving it would, then started again. What it did is reported
as any change is, and until then it isn't approved. What it did is shown beside it (`tested`, with `fails` `null` while
pending, `0` when passed, `1` when failed): that it runs, or how it fails, in words; the rows each table lost or
gained, the tables new, and any `instructions` keys the assembly dropped (`instructions no longer says: …`, redacting
non-literal keys). It fails on a web component that
doesn't read as a script, or that would import from one that isn't there, or a name it doesn't export, or in a
circle; on SQL that would reach a file beside the database or the server's SQLite, end its transaction, leave a comment
open, or put non-view/trigger statements in live `.sql` (an approval refuses it too); on a row pointing at one that isn't there; on a doc with duplicate rows of differing fields or a legacy inline child
that disagrees with its row; and where the database
would answer no `members` or `code` doc, or not every assembly waiting in `assemblies`. A web component broken before the assembly doesn't
fail it. The copy encrypts with a secret of its own, so nothing encrypted in the database opens there. Its words say no value
read from a row: a rule's words, and what SQLite quotes back, are said where the SQL says them, and a thing said
twice by its kind and its doc's view (that it fails or runs is still said: deferred, `docs/deferred.md` 105). It
says too that neither the page nor what each member may write was tried, and how the doc views the assembly changes are
asked (9), and fails on none of it: its parts, or why it is one; that it gives no
sort order; that it may read the clock; each table a part reads row by row to be asked for one doc; and what a write to each table costs on the
copy, timed: the write, and asking again for one doc each part it reaches.

### 4. The frame

A person who asks previews the page as it would be with the assembly, in an opaque-origin `<iframe sandbox="allow-scripts allow-forms">` locked down by a strict Content Security Policy (`default-src 'none'`, scripts only from `/_catboat/`, `/code/`, and the hashed import map, a worker only from a Blob (`worker-src blob:`), host stylesheets by `<link>`, images and media only from `/file/` or `data:`, `connect-src 'none'`, `form-action 'none'`), held by a document whose `frame-src 'none'` lets it navigate nowhere: a draft that tries closes the preview. While a draft's database trial is still running (`tested` empty), the preview shows progress and disables Approve until the trial settles, then renders the frame or reports the trial's failure. The frame's websocket is relayed through the page holding it (`/_catboat/frame.js`), and the server answers its docs and preview modules (`/code/try/<pass>/<name>`) from a copy of the database of that page's own, let go when the frame closes, with the assembly made: the runtime loop, run on the copy. Live undo history is cleared on the copy, and undo/redo runs independently inside it when the app enables undo. The preview bar offers a private `trial` ID (never posted to the iframe) so an authorised agent of that same member can join the same copy over MCP (`trial` argument on document tools); agent writes relay live to the frame, while `assemblies`, `members` writes, file passes, and live `store` image reads are refused. Closing the frame or socket, revoking the agent sign-in link, revising the draft, or approving another assembly ends access for both. What is written there is kept only in the copy; members are read there, and not written, and the assemblies are not in it. Once its docs open and planned ES modules settle, the frame reports whether it runs there, or what failed — including a doc refused or a page element (`<*-page>`) never defined — and the plan order its web components loaded in. Once the frame settles with no errors (`ran: []`), the database stores that this person saw this `draft` on the app's `version` (`seen`). Another approved while the frame is open, it shows an app that is no longer: it says so, is approved from nowhere, and is answered no until previewed again on a copy of the app as it is. Written again while the frame is open, it shuts the old copy and waits or renders anew.

### 5. The approval

Only a person approves, never an agent, and which person is the app's to say, by a view of its own (`approvers`). The
approval writes `{ approve: { draft, version } }`, naming the draft it was shown and the app's version it was shown on:
one written since is refused, as is one shown before another was approved, one not yet tested, one that failed its
trial, or an approval combined with edits (`code`, `says`, `places`). One the app has moved past since it was written, or one that has been edited (`draft > 1`),
is approved only by a person who has previewed that draft, in a frame, on the app as it is (4). Two approving on one version, one
is approved and the other refused. In one
transaction, its migrations run, each once and recorded in `catboat_forward`, and its views and triggers
are made again. Its web components and styles become live, in its version. Any of it failing is a
refusal in words, and none of it is done.

### 6. The app, again

Every open page has what is live now: its styles change where they stand, and a new style comes after the
rest, as a page opened now has them. When `a-plan` publishes a new plan whose prefix matches every module already
loaded on the page, only the appended modules are imported (resolving relative imports against the pinned version
URL so existing module instances stay live without reloading); if any already-loaded module was replaced, taken away,
or reordered, the page reloads once without running the new plan first. An agent at the MCP endpoint reads what its instructions say of the app as
any doc (runtime 2). Every waiting assembly is tested again (3) on what is live
now, and the app as it stands (1) is the app the next assembly is written against.

## Beside the loops

These take part in the loops at the phases named, and give no phase anything it doesn't already take.

- **Who and links** (`who`): a sign-in link (`link (token, who, agent)`) or provider says who someone is (runtime 1, 7). Who may read is what the query returns
  (runtime 2), who may write is what the triggers allow (runtime 8), and who may approve is the app's own view
  (building 5). By default a person's own sign-in link (`agent = 0`) opens their page; replacing a sign-in link writes `{ replace: 1 }`
  and rotates its token in place (`path` is read-only). Only a sign-in link made for an agent (`agent = 1`) opens the MCP endpoint,
  never a page. One of the app's own guest links (a customer's, `agent = 0`) is carried in a guest page's address (`?link=…`, runtime 7),
  beside the browser's own. An agent is given no sign-in links, invites no one, and creates no sign-in link. Internal catboat tables,
  views, triggers and indexes use the reserved `catboat_` prefix; shared objects (`member`, `asks`, `member_links`,
  `link`, `members`, `approvers`, `auditors`, `trail`) stay unprefixed.
- **The door** (`door`): the MCP endpoint. Over HTTP, not the websocket, an agent reads a doc's JSON (runtime 2, 3), writes the same
  message straight to the triggers (runtime 8), and is answered with each thing that changed, whole: it has no page to put a part of one on. It
  writes an assembly (building 2), and never approves one (building 5).
- **Files** (`files`): one name form, `file:<sha256>.<ext>` (its content's hash), is used in doc fields, `catboat_file`,
  `/file/<name>` routes and the MCP endpoint; `PUT` answers `201` with the name and a `Location: /file/<name>` header, while
  physical storage holds `<sha256>.<ext>`. A file is stored by someone the app lets in, no larger than the app allows, and
  let out to whoever's doc holds it, or to whoever asks, where a doc marks it public (`anyone`, runtime 2), called by the
  `name` said beside it there. One no doc holds counts against who stored it, and is kept, unless the app says how long
  until it is swept. An agent at the MCP endpoint stores and reads one by a pass that lasts a while (`file_path`).
- **The trail** (`trail`): an optional record of every write that changed the database, kept in the same transaction
  (runtime 8) with a snapshot of who wrote and by which hand (person or agent), read as a doc (`trail`, runtime 2)
  by whoever the app's `auditors` view allows (the owner by default). Beside it, optional per-member undo/redo
  (`catboat/undo`, `catboat/the-undo`) records reversible writes as precondition-guarded RFC 6902 patches and replays
  them through the same doc triggers (`doc: "undo"`, `{"step": "undo" | "redo"}`) atomically, keeping each member's
  stack, with their agents' changes in it by name, private and omitting `undo` from `list_docs` while empty.
- **Routes** (`routes`): a route names the doc the page opens (runtime 1).
- **Apps and process** (`apps`, `process`): the examples, blank among them, the tests, the gate and
  deploying.
