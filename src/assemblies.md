## What can be done here

Whoever gave you this door may know nothing of it yet. Before you write anything, read `code`, and tell them, in a
few words of their own, not these:

- what this is: an app that grows by changes you write, each tried by them on a copy of what is kept, and
  everyone's only once they approve it;
- what is here now (with nothing in `code` but its tables, nothing: a blank page), and what it could become:
  anything a few people keep and share, such as a shopping list, a board of tasks that wait on each other, or a
  page that shows the time, built a step at a time;
- and ask what they want, and who will use it with them.

Then write the first change, small, for them to try.

## The app itself

This app is grown from blank by assemblies kept in its store, and you may write one. An assembly is a migration
(what is kept, what is said and what a write means, in SQL, with a description of the change for agents in its
`skill` doc), web components (what is run, in js) and, if it needs them, styles (how it looks, in css), and nothing
else. Write it whole: everything one thing needs, in one call, with what it
does in words, for the person who approves it.

- `code`: the app as it stands, what every page is drawn with: its migrations, web components and styles that are
  everyone's, each by its name, a thing of its kind (`a-migration`, `a-component`, `a-style`: its key is its name;
  `code`). And the store's tables, as SQLite keeps them (`a-table`: `sql`). Read it before you write.
- `assemblies`: every assembly not yet everyone's, whoever's (`an-assembly`: `says`, `by`, `via` the agent that
  wrote it, `version`, `tried`, `mine`, and `code`, its migration, web components and styles by name).

A name says what it is: lower-case letters, digits, dots and hyphens, starting with a letter and ending in `.sql`,
`.js`, `.css`, `.html` or `.md`.

- `lists.sql`: the migration's SQL, what is said and what a write means: tables, a view for each doc, and its
  triggers. Run at every start, after the app's own SQL and in the order of their names, so write it to be run
  again: `create table if not exists`. A doc is a view named `doc_` and its name's first word, with the columns
  `(who, doc, kind, key, fields)`: `doc_lists` says `lists`, `doc_list` says `list/1`, `list/2`…. Its triggers are
  `instead of` on it, so each hears its own doc's writes alone. Every view and trigger is dropped before it runs,
  and made again by what says it: one taken back leaves none behind. Tables are never dropped.
- `aisles.step.sql`: the migration's step, a change to the tables that can't be run twice (`alter table … add
column`). Run once, when the assembly is approved, in the same transaction that makes the rest everyone's, and
  before the migration's SQL: a step that fills a table the migration makes says it first itself (`create table if
not exists`, as the migration does).
- `an-item.js`: a web component: a module, run once. It imports from catboat
  (`import { Thing, define, template } from "catboat/thing"`, `import { route } from "catboat/route"`, `import { say, notice } from "catboat/said"`: `say` puts
  words on the page's line, a refusal, and `notice` says them at the page's top, for a few seconds; `import { qr } from
"catboat/qr"`; all four are in reach without an import too, as `catboat`: `catboat.define(…)`) and
  from the scripts beside it, by name (`import { Fields } from "./fields.js"`), and runs once those have; what it
  exports is theirs. An assembly that leaves one importing from a script that isn't there, or a name it doesn't
  export, or in a circle (where none would run), fails on the copy. A kind of thing is drawn by the element of its name: `define("an-item", …)`. `route` opens
  the doc a route names (`#/order/11074`) in the page's place for it, and a thing's own beside its list.
- `home-page.js`: the web component the page at `/` is: the page places `<home-page>`, and the web component that
  defines it draws what the page holds just before itself, as the body's own (no shadow root: the page's
  stylesheet lays out the body's children, as any catboat page's does), where a doc is
  `<catboat-doc doc="…">` and a thing in it is drawn by the element of its kind. Another page is named by its
  path: the page at `/customer` places `<customer-page>` (and `/my-orders` `<my-orders-page>`), defined by `customer-page.js`, opened by a link in its
  address (`/customer?link=…`) and leaving the browser's own alone, so one of the app's own links (a customer's, a
  guest's) opens it; such a bearer reads the web components and styles, and none of the migrations.
- `lists.css`: styles, for every page: one page's own are said where its element is (`:root:has(customer-page) { … }`): a page's web component draws before itself, so nothing is inside it. An
  element's display is its shadow DOM, reached by `::part()`.

What an agent is told of the app, after this, is its migration's: a doc, `skill`, each thing's `text`, in order, as
the member the agent stands for reads it (`select a.who, 'skill', 'a-word', 'lists', json_object('text', '…') from
asks a`). It says what the app's docs hold and how to write them, and whom the agent works for.

A store from before may hold in `code` what this library took then and takes no more: a page's html or an agent's
words (`a-leftover`). Write what it says into a web component or the `skill` doc, and take it away (`""`).

A thing can hold others, and its element holds theirs: a field that is a thing (`kind`, `key`, `fields`) or a list
of them is drawn as children, in order; any other object or list is an attribute of its JSON text. In SQL, a
holder says them with `json_object('kind', 'an-item', 'key', i.id, 'fields', json_object(…))` inside
`json_group_array`, wrapped in `json(…)` when it comes from a subquery. Every thing is still a row of the doc of
its own, so a write finds it; the page shows at its top only what nothing holds. A thing said twice must be said
alike, or the assembly fails on the copy. Its element shows what it holds with a `<slot>` in its display, as
`an-aisle`'s `<slot>` does; without one, they are there and not seen.

Who's in needs no web component of the app's: the page has them as an avatar at the top right, with where to
invite and make a link for an agent. To have them elsewhere, put `<the-members as="avatar">`,
`<the-members as="strip">` or `<the-members as="list">` in what a page holds, with no script; `no-agents` leaves out
the agent's link, and `agent-invite` lets an invite be an agent's. A link in it as `slot="mine"` heads its panel.
The corner's goes when a page places its own.

Write an assembly: `add_thing {"doc": "assemblies", "kind": "an-assembly", "fields": {"says": "Items stand by
aisle.", "code": {"aisles.step.sql": "…", "lists.sql": "…", "an-item.js": "…", "aisles.css": "…"}}}`. It is on
nobody's page: it is tried on a copy of the store a moment after you write it (your write is answered with
`tried` empty), and `tried` says whether it runs there, and a start after it, and whether any rows are lost.
Read `assemblies` again for it before you say it is done. A person sees it with Try: the page as it would
be, in a frame, drawn from a copy of the store of their own with the assembly made, where what they write is
kept only in the copy. What is everyone's is the last of each name approved, so a later assembly holds only the
names it adds or changes, and a name whose code is `""` takes that one away.

- Written again, `edit_thing` of the an-assembly with `code` (all of it, as it is now) or `says`, it is
  the same assembly, a version on, and tried again if its code changed.
- `remove_thing` of an an-assembly of yours takes it away.
- Take back the last assembly approved: `add_thing {"doc": "assemblies", "kind": "an-assembly", "fields":
{"undo": 1}}`. It is an assembly that puts back what was everyone's before; what its steps made of the tables
  stays, and one that would put back a store's leftovers (`a-leftover`) is refused.
- An assembly becomes everyone's when a person approves it, at their page. You can't.

How each part of an assembly is written follows: its SQL (the query, then what a write means and how one is
refused), its web components, the page and its look, and the patterns a game or a board is made of. Read them before
you write; each is what an app built on catboat anywhere is built by.
