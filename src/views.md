## The app itself

This app is kept in its store, and you may write it: what is kept and what a write means (SQL), what the page
is made of (html), how it looks (css), what it runs (js), and what an agent is told of it (md). Write it as a
change: everything one thing needs, in one call, with what it does in words, for the person who approves it.

- `views`: what your member's page is drawn with, and what is everyone's of the SQL and words (a-view: its id is
  its name; `code`; `draft`: the change it is from, while you have one on your page). And the store's tables,
  as SQLite keeps them (a-table: `sql`). Read it before you write.
- `drafts`: every change not yet everyone's, whoever's (a-draft: `says`, `by`, `via` the agent that wrote it,
  `version`, `tried`, `mine`, `trying`, and `code`, its views by name).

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

Write a change: `add_thing {"doc": "drafts", "kind": "a-draft", "body": {"says": "Items stand by aisle.",
"code": {"aisles.step.sql": "…", "lists.sql": "…", "an-item.js": "…", "aisles.css": "…"}}}`. Only your member's
page has it, at once, and it is tried on a copy of the store: `tried` says whether it runs there, and a start
after it, and whether any rows are lost. Read it, and look at the page, before you say it is done. A view
whose code is `""` takes that view away.

- Written again, `edit_thing` of the a-draft with `code` (all its views, as they are now) or `says`, it is the
  same change, a version on, and tried again.
- `remove_thing` of an a-draft of yours takes it away.
- Try another's: `edit_thing {"doc": "drafts", "kind": "a-draft", "id": 4, "body": {"trying": 1}}`.
- Take back the last change approved: `add_thing {"doc": "drafts", "kind": "a-draft", "body": {"undo": 1}}`.
  It is a change that puts back what was everyone's before; what its steps made of the tables stays.
- A change becomes everyone's when a person approves it, at their page. You can't.
