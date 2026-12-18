## What can be done here

Read `code` before writing. Say in their words what's here (only tables means blank), what it could become,
and how they try a change on a copy before approving it for everyone. Ask what's wanted and who shares it
if you don't know.

Before you design an app, or a change to who sees or writes what, call `read_skill` with
`{"name": "modelling"}`. Then give them one small change to try.

## The app itself

This app is grown from blank by assemblies kept in its store, and you may write one. An assembly is a migration
(what is kept, what is said and what a write means, in SQL, with a description of the change for agents in its
`skill` doc), web components (what is run, in js) and, if it needs them, styles (how it looks, in css), and nothing
else. Write it whole: everything one thing needs, in one call, with what it
does in words, and what it makes public, for the person who approves it.

- `code`: the app as it stands, what every page is drawn with: its migrations, web components and styles that are
  everyone's, each by its name, a thing of its kind (`a-migration`, `a-component`, `a-style`: its key is its name;
  `code`). The plan its web components run by (`a-plan`: `scripts`, each name in its place, and `turn`). And the
  store's tables, as SQLite keeps them (`a-table`: `sql`). Read it before you write.
- `assemblies`: every assembly not yet everyone's, whoever's (`an-assembly`: `says`, `by`, `via` the agent that
  wrote it, `version`, `tried`, `mine`, `code`, its migration, web components and styles by name, `against` and
  `turn`, the app's turn when it was written and now, and `changed`, its names approved since).

A name says what it is: lower-case letters, digits, dots and hyphens, starting with a letter and ending in `.sql`,
`.js` or `.css`.

- `lists.sql`: the migration's SQL, what is said and what a write means: tables, a view for each doc, and its
  triggers. Run at every start, after the app's own SQL and in the order of their names, so write it to be run
  again: `create table if not exists`. A doc is a view named `doc_` and its name's first word, with the columns
  `(who, doc, kind, key, fields)`: `doc_lists` says `lists`, `doc_list` says `list/1`, `list/2`…. Its triggers are
  `instead of` on it, so each hears its own doc's writes alone. Every view and trigger is dropped before it runs,
  and made again by what says it: one taken back leaves none behind. Tables are never dropped.
- `aisles.step.sql`: the migration's step, a change to the tables that can't be run twice (`alter table … add
column`). Run once, when the assembly is approved, on the rows there are then, in the same transaction that makes
  the rest everyone's (one counting on a value refuses where it isn't: `raise`), and
  before the migration's SQL: a step that fills a table the migration makes says it first itself (`create table if
not exists`, as the migration does).
- `an-item.js`: a web component: a module, run once. It imports from catboat
  (`import { Thing, define, template } from "catboat/thing"`, `import { route } from "catboat/route"`, `import { say, notice } from "catboat/said"`: `say` puts
  words on the page's line, a refusal, and `notice` says them at the page's top, for a few seconds; `import { qr } from
"catboat/qr"`; all four are in reach without an import too, as `catboat`: `catboat.define(…)`) and
  from the scripts beside it, by name (`import { Fields } from "./fields.js"`), and runs after those, as modules
  do: what it imports first, in the order it imports them, and each once; what it exports is theirs. A script that
  needs another to have run imports it (`import "./workings.js"`). One left importing what isn't there, or in a circle, fails on the copy. A kind of thing is drawn by the element of its name: `define("an-item", …)`. `route` opens
  the doc a route names (`#/order/11074`) in the page's place for it, and a thing's own beside its list.
- `home-page.js`: the web component the page at `/` is: the page places `<home-page>`, and the web component that
  defines it draws what the page holds just before itself, as the body's own (no shadow root: the page's
  stylesheet lays it out), where a doc is
  `<catboat-doc doc="…">` and a thing in it is drawn by the element of its kind. Another page is named by its
  path: the page at `/customer` places `<customer-page>` (and `/my-orders` `<my-orders-page>`), defined by `customer-page.js`, opened by a link in its
  address (`/customer?link=…`) and leaving the browser's own alone, so one of the app's own links (a customer's, a
  guest's) opens it; such a bearer reads the web components and styles, and none of the migrations.
- `lists.css`: styles, for every page: one page's own are said where its element is (`:root:has(customer-page) { … }`): a page's web component draws before itself, so nothing is inside it. A new sheet comes after those approved before it, by name within an assembly, or in the order its `places` gives
  (`["z.css", "a.css"]`, beside `code`); replaced, one keeps its place. An
  element's display is its shadow DOM, reached by `::part()`.

What an agent is told of the app, after this, is its migration's: a doc, `skill`, each thing's `text`, in order, as
the member the agent stands for reads it (`select a.who, 'skill', 'a-word', 'lists', json_object('text', '…') from
asks a`). It says what the app's docs hold and how to write them, and whom the agent works for.

There is one `skill` doc, and an assembly that adds words writes `skill.sql` again. Read it from `code` (the
`a-migration` named `skill.sql`), keep every branch it has, each with its own condition on who, and add yours, or
replace the one of your name. Never write it from what `read_doc` of `skill` answers you: a word hidden from you
would be lost.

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
the agent's link, and `agent-invite` lets an invite be an agent's. An `<a>` in it as `slot="mine"` heads its panel.
The corner's goes when a page places its own.

Write an assembly: `add_thing {"doc": "assemblies", "kind": "an-assembly", "fields": {"says": "Items stand by
aisle.", "code": {"aisles.step.sql": "…", "lists.sql": "…", "an-item.js": "…", "aisles.css": "…"}}}`. It is on
nobody's page: it is tried on a copy of the store a moment after you write it (your write is answered with
`tried` empty), and `tried` says whether it runs there, and a start after it, and whether any rows are lost.
Read `assemblies` again for it before you say it is done. A person sees it with Try: the page as it would
be, in a frame, on a copy of the store of their own. What is everyone's is the last of each name approved, so a later assembly holds only the
names it adds or changes, and a name whose code is `""` takes that one away.

- Written again, `edit_thing` of the an-assembly with `code` (all of it, as it is now) or `says`, it is
  the same assembly, a version on, against the app as it is, and tried again if its code changed.
- `remove_thing` of an an-assembly of yours takes it away.
- Take back the last assembly approved: `add_thing {"doc": "assemblies", "kind": "an-assembly", "fields":
{"undo": 1}}`. It is an assembly that puts back what was everyone's before; what its steps made of the tables
  stays, and one that would put back a store's leftovers (`a-leftover`) is refused.
- An assembly becomes everyone's when a person approves it, at their page. You can't.

How each part of an assembly is written is a reference of its own, each read by its name: the doc's query
(`query`), its writes and refusals (`writes`), elements (`elements`), the page and its routes (`page`), and patterns
(`patterns`). Read the one for each part before you write it.
