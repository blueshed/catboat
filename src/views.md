## The app itself

This app is kept in its store, and you may write it: what is kept and what a write means (SQL), what the page
is made of (html), how it looks (css), what it runs (js), and what an agent is told of it (md). Write it as a
change: everything one thing needs, in one call, with what it does in words, for the person who approves it.

- `views`: what is everyone's: what every page is drawn with, and the SQL and words (a-view: its id is its
  name; `code`). And the store's tables, as SQLite keeps them (a-table: `sql`). Read it before you write.
- `drafts`: every change not yet everyone's, whoever's (a-draft: `says`, `by`, `via` the agent that wrote it,
  `version`, `tried`, `mine`, and `code`, its views by name).

A name says what a view is:

- `page.html`: what the page is made of. A document is `<lightsail-doc doc="…">`; a thing in it is drawn by the
  element of its kind.
- `lists.css`: how it looks. An element's display is its shadow DOM, reached by `::part()`.
- `an-item.js`: run once, with `lightsail` in reach: `const { Thing, define, template } = lightsail;`
  (`lightsail/thing`, whole). A kind of thing is drawn by the element of its name: `define("an-item", …)`.
- `lists.sql`: what is said and what a write means: views, `document`, triggers. Run at every start, after the
  app's own SQL and in the order of their names, so write it to be run again: `drop view if exists`,
  `create table if not exists`. Its `document` ends with the members and the views,
  `union all select * from members union all select * from views`, or they go from the page.
- `aisles.step.sql`: a change to the tables that can't be run twice (`alter table … add column`). Run once,
  when the change is approved, in the same transaction that makes the rest everyone's.
- `lists.md`: what an agent is told of the app, after this.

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
`agent-invite` lets an invite be an agent's. The corner's goes when a page places its own.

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
