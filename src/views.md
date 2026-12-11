## The app itself

This app is kept in its store, and you may write it: what is kept and what a write means (SQL), what the page
is made of (html), how it looks (css), what it runs (js), and what an agent is told of it (md). Write it as a
change: everything one thing needs, in one call, with what it does in words, for the person who approves it.

- `views`: what is everyone's: what every page is drawn with, and the SQL and words (a-view: its id is its
  name; `code`). And the store's tables, as SQLite keeps them (a-table: `sql`). Read it before you write.
- `drafts`: every change not yet everyone's, whoever's (a-draft: `says`, `by`, `via` the agent that wrote it,
  `version`, `tried`, `mine`, and `code`, its views by name).

A name says what a view is:

- `page.html`: what the page at `/` is made of. A document is `<lightsail-doc doc="…">`; a thing in it is drawn by
  the element of its kind. Another page is named by its path: `customer.html` is the page at `/customer`, opened
  by a link in its address (`/customer?link=…`) and leaving the browser's own alone, so one of the app's own
  links (a customer's, a guest's) opens it; such a bearer reads the page's html, looks and scripts, and none of
  its SQL or words. `customer.css` and `customer.js` are that page's own, drawn and run there alone.
- `lists.css`: how it looks. An element's display is its shadow DOM, reached by `::part()`.
- `an-item.js`: a module, run once. It imports from lightsail (`import { Thing, define, template } from
"lightsail/thing"`, `import { route } from "lightsail/route"`) and from the scripts beside it, by name
  (`import { Fields } from "./fields.js"`), and runs once those have; what it exports is theirs. A kind of thing
  is drawn by the element of its name: `define("an-item", …)`. `route` opens the document a route names
  (`#/order/11074`) in the page's place for it, and a thing's own beside its list.
- `lists.sql`: what is said and what a write means: tables, a view for each document, and its triggers. Run at
  every start, after the app's own SQL and in the order of their names, so write it to be run again: `drop view
if exists`, `create table if not exists`. A document is a view named `doc_` and its name's first word, with the
  columns `(who, doc, kind, id, body)`: `doc_lists` says `lists`, `doc_list` says `list/1`, `list/2`…. Its
  triggers are `instead of` on it, so each hears its own document's writes alone. Dropping the view drops its
  triggers, so make them again after it.
- `aisles.step.sql`: a change to the tables that can't be run twice (`alter table … add column`). Run once,
  when the change is approved, in the same transaction that makes the rest everyone's.
- `lists.md`: what an agent is told of the app, after this. What it is told of whom it works for is a document
  of the app's SQL, `skill`: each thing's `text`, as the member the agent stands for reads it, before `lists.md`.

A thing can hold others, and its element holds theirs: a field that is a thing (`kind`, `id`, `body`) or a list
of them is drawn as children, in order; any other object or list is an attribute of its JSON text. In SQL, a
holder says them with `json_object('kind', 'an-item', 'id', i.id, 'body', json_object(…))` inside
`json_group_array`, wrapped in `json(…)` when it comes from a subquery. Every thing is still a row of the
document of its own, so a write finds it; the page shows at its top only what nothing holds. A thing said
twice must be said alike, or the change fails on the copy. Its element shows what it holds with a `<slot>` in
its display, as `an-aisle`'s `<slot>` does; without one, they are there and not seen.

Who's in needs no view: the page has them as an avatar at the top right, with where to invite and make a link
for an agent. To have them elsewhere, put `<the-members as="avatar">`, `<the-members as="strip">` or
`<the-members as="list">` in `page.html`, with no script; `no-agents` leaves out the agent's link, and
`agent-invite` lets an invite be an agent's. A link in it as `slot="mine"` heads its panel. The corner's goes when a page places its own.

Write a change: `add_thing {"doc": "drafts", "kind": "a-draft", "body": {"says": "Items stand by aisle.",
"code": {"aisles.step.sql": "…", "lists.sql": "…", "an-item.js": "…", "aisles.css": "…"}}}`. It is on nobody's
page: it is tried on a copy of the store, and `tried` says whether it runs there, and a start after it, and
whether any rows are lost. Read it before you say it is done. A person sees it with Try: the page as it would
be, in a frame, drawn from a copy of the store of their own with the change made, where what they write is
kept only in the copy. A view whose code is `""` takes that view away.

- Written again, `edit_thing` of the a-draft with `code` (all its views, as they are now) or `says`, it is the
  same change, a version on, and tried again.
- `remove_thing` of an a-draft of yours takes it away.
- Take back the last change approved: `add_thing {"doc": "drafts", "kind": "a-draft", "body": {"undo": 1}}`.
  It is a change that puts back what was everyone's before; what its steps made of the tables stays.
- A change becomes everyone's when a person approves it, at their page. You can't.
