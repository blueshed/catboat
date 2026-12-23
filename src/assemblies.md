## What can be done here

Read `code` before writing. Say in their words what's here (only tables means blank), what it could become,
and how they try a change on a copy before approving it for everyone. Ask what's wanted and who shares it
if you don't know.

Before you design an app, or a change to who sees or writes what, call `read_instructions` with
`{"name": "modelling"}`. Then give them one small change to try.

## The app itself

This app is grown from blank by assemblies stored in its database, and you may write one. An assembly holds SQL
(run-once migrations for tables, indexes and seeds in `*.migration.sql`, views and triggers in `*.sql`, and a
description of the change for agents in its `instructions` doc), web components (what runs, in js), if it needs
them, styles (how it looks, in css), and what it needs of each member's compute (in json), and nothing else. Write it whole: everything one thing needs, in one call, with
what it does in words, and what it makes public, for the person who approves it.

- `code`: the app as it stands, what every page is rendered with: its live SQL, web components and styles, each by its
  name, a thing of its kind (`a-migration` holds an assembly's SQL — both `*.migration.sql` and `*.sql` — `a-component`,
  `a-style`: its key is its name; `code`). The plan its web components run by (`a-plan`: `scripts`, each name in its
  place, and `version`). And the database's tables, as the database keeps them (`a-table`: `sql`). Read it before you write.
- `assemblies`: every assembly not yet live, whoever's (`an-assembly`: `says`, `by`, `via` the agent that wrote it,
  `draft`, `tested`, `fails` — `0` passed, `1` failed, `null` pending — `mine`, `code`, its SQL, web components and
  styles by name as a JSON object, `against` and `version`, the app's version when it was written and now, `changed`,
  its names approved since, and `seen`, the version you previewed it on).

A name says what it is: lower-case letters, digits, dots and hyphens, starting with a letter and ending in `.sql`,
`.js`, `.css` or `.needs.json`.

- `lists.sql`: views and triggers only, run at every start after the app's own SQL and in the order of their names.
  Tables, indexes, `alter table` and DML are refused here — put them in a `*.migration.sql` file. A doc is a view
  named `doc_` and its name's first word, with the columns `(who, doc, kind, key, fields)`: `doc_lists` says `lists`,
  `doc_list` says `list/1`, `list/2`…. Its triggers are `instead of` on it, so each hears its own doc's writes alone.
  Every view and trigger is dropped before it runs, and made again by what says it: one reverted leaves none behind.
  Tables are never dropped.
- `aisles.migration.sql`: a run-once migration, creating or altering tables, indexes, or seeding initial rows. Run
  once in name order when the assembly is approved, on the rows there are then, in the same transaction that makes
  the rest live (one counting on a value refuses where it isn't: `raise`), and before the views and triggers are
  remade.
- `an-item.js`: a web component: a native browser ES module, run once. It imports from catboat
  (`import { Thing, define, template } from "catboat/thing"`, `import { route } from "catboat/route"`, `import { say, notice } from "catboat/said"`: `say` puts
  words on the page's line, a refusal, and `notice` says them at the page's top, for a few seconds; `import { qr } from
"catboat/qr"`, `import { diffPatch, guardedPatch } from "catboat/patch"`; there is no global `catboat`) and from sibling scripts (`import { Fields } from "./fields.js"`,
  including default imports, namespace imports, `export default`, and re-exports). Relative imports resolve across
  assemblies in the same app version. A script that needs another to have run imports it (`import "./workings.js"`).
  One left importing what isn't there, a missing export, or in a circle fails on the copy. A kind of thing is rendered
  by the element of its name: `define("an-item", …)`. `route` opens the doc a route names (`#/order/11074`) in the
  page's place for it, and a thing's own beside its list.
- `home-page.js`: the web component the page at `/` is: the page places `<home-page>`, and the web component that
  defines it renders what the page holds inside itself (`display: contents`, no shadow root: the page's
  stylesheet lays it out), where a doc is
  `<catboat-doc doc="…">` and a thing in it is rendered by the element of its kind. Another page is named by its
  path: the page at `/customer` places `<customer-page>` (and `/my-orders` `<my-orders-page>`), defined by `customer-page.js`, opened by a guest link in its
  address (`/customer?link=…`) and leaving the browser's own alone; such a bearer reads the web components and styles, and none of the SQL.
- `lists.css`: styles, for every page: one page's own are said where its element is (`:root:has(customer-page) { … }`). A new sheet comes after those approved before it, by name within an assembly, or in the order its `places` gives
  (`["z.css", "a.css"]`, beside `code`); replaced, one keeps its place. An
  element's display is its shadow DOM, reached by `::part()`.
- Some docs are catboat's own, and yours takes another name: `code`, `assemblies`, and, where the app keeps compute,
  `cells`, `credentials` and `needs` (what a village needs is `doc_requests`, not `doc_needs`).
- `harbour.needs.json`: what the assembly needs of each member's compute, as JSON: `{"cells": {…}, "credentials":
{…}}`. A cell by its name, as `{"json": 18, "shared": ["*"]}` or `{"formula": "{./weather}?.current?.wind"}` (one
  that reads more than one is written as a function of them, as `((cost, rate) => cost * rate)({~/cost}, {~/rate})`),
  with a
  `type` where it says one; a source as a cell under `sources/`, its value the source's entry, and beside it an `example`
  of what it brings, as `{"json": {"kind": "fetch", …}, "example": {"current": {"wind": 12}}}`; a credential by its
  name, as `{"host": "api.example.com", "query": "key"}`, with `"posts": true` where a source posts with it, and never its
  value, which is each member's own: they give it, and let it post, at their page. Each may be `"optional": true`. Each is held to what a member's own write of it is, and the trial fails on the first that isn't,
  by its name; or on one another live file needs by the same name to be something else, as a member's cells are named
  once for every app: name yours under the app's own word, as `harbour/wind`. The person approving reads them beside the
  rest, each source with where it reaches and whose credential it takes. They are told too of SQL that names
  `catboat_cell` or `doc_cells`, which reads every member's cells, shared or not; `catboat_undo`, which reads what members
  changed in every doc; or `decrypt`, `catboat_compute_credential` or `catboat_link`, which can open members' credentials
  and sign-in links: read `cells`,
  `cells/<id>` and `cells/*` as docs. Once live, each member sets them up from their
  `needs` doc, in Needs at their page: each as it is said, or a cell another member shares used in its place (a cell
  the file shares with everyone, as a limit, is each member's own, and offers no one else's). A formula changed by a
  later assembly is offered to those who set up the one before. A page writes none of these cells itself: it reads
  `needs` (each `a-need`'s `file` and `met`) to say what isn't set up yet, and opens Needs (`document.getElementById(
"needs")?.show()`), as `examples/assemblies/harbour/` does.

What an agent is told of the app, after this, is its `instructions` doc (`doc_instructions`), each thing's `text`, in
order, as the member the agent stands for reads it (`select a.who, 'instructions', 'a-word', 'lists',
json_object('text', '…') from asks a`). It says what the app's docs hold and how to write them, and whom the agent
works for.

There is one `instructions` doc, and an assembly that adds words writes `instructions.sql` again. Read it from `code`
(the `a-migration` named `instructions.sql`), keep every branch it has, each with its own condition on who, and add
yours, or replace the one of your name. Never write it from what `read_doc` of `instructions` answers you: a word
hidden from you would be lost.

A parent thing can nest children, and its element renders theirs: a field that is a child reference (`kind`, `key`) or a
list of them is resolved from that child's own row in the doc and rendered as children, in order; any other object or
list is an attribute of its JSON text, while an unmatched or cyclic reference is dropped. In SQL, a parent builds references with
`json_object('kind', 'an-item', 'key', i.id)` inside `json_group_array`, wrapped in `json(…)` when it comes from a
subquery. Every child thing is declared once as a row of the doc of its own, so a write finds it; the page shows at its
top level only things no parent nests. (Legacy inline `fields` are still accepted, and must match the child's own row
or the assembly fails on the copy.) Its element shows its children with a `<slot>` in its display, as `an-aisle`'s
`<slot>` does; without one, they are there and not seen.

Members need no web component of the app's: the page has them as an avatar at the top right, with where to
invite and make a link for an agent. To have them elsewhere, put `<the-members as="avatar">`,
`<the-members as="strip">` or `<the-members as="list">` in what a page holds, with no script; `no-agents` leaves out
the agent's link, and `agent-invite` lets an invite be an agent's. An `<a>` in it as `slot="mine"` heads its panel.
The corner's goes when a page places its own.

Each member's compute (Compute, above) reaches a page as its docs: `<catboat-doc doc="cells">` holds the member's own
cells, each an `<a-cell key="guests" data-json="3" data-formula="…" data-error="…" data-trouble="…">`, `cells/2` what member 2
shares, and `cells/*` what every other member does; the page writes them as any doc (`write("a-cell", null, { name, json, shared: [] })` to add,
`write("a-cell", "guests", { json: "4" })` to change), and hears them change, what reads them included, as one
delta. Keep in a doc what the app holds as fact and members share as one, and in cells what is worked out from it, or
comes from outside by a source: a doc comes into a cell by a `doc` source, and a cell writes no doc. A cell with an
`error` or a `trouble` still holds its last value, so a page that draws it says it is the last, and why. The avatar's
panel already has each member's Compute and Credentials, to keep their cells and give their keys: a page needs
neither of its own. To show one cell, place `<the-cell name="harbour/wind"></the-cell>` (`import "catboat/the-cell"`): its
card, drawn its way, saying why where it isn't up to date, and turned over by Edit to change it, so a page needs no form
for a formula of the member's; with `of="2"`, member 2's as they share it, to read alone. Preview's copy works its
formulas out as the app does, with the member's cells as they are and what your assembly needs set up beside them, but for
credentials and what is optional; what the page writes there goes with the copy. No source runs in it: give each source an `example` in the
needs file, and Preview shows that in its place, marked as one (its `trouble` says so), so your page is seen working
before it is approved.

Write an assembly: `add_thing {"doc": "assemblies", "kind": "an-assembly", "fields": {"says": "Items stand by
aisle.", "code": {"aisles.migration.sql": "…", "lists.sql": "…", "an-item.js": "…", "aisles.css": "…"}}}`. It is on
nobody's page: it is tested on a copy of the database a moment after you write it (your write is answered with
`tested` and `fails` empty), and `tested` (with `fails: 0` or `1`) says whether it runs there, and a start after it,
and whether any rows or instructions are lost.
Read `assemblies` again for it before you say it is done. A person sees it with Preview: the page as it would
be, in a CSP-locked opaque-origin frame (`connect-src 'none'`, `form-action 'none'`; external fetches, tiles, and
external fonts are blocked, `localStorage` throws, the frame's address is `about:srcdoc`, a worker starts only from a
Blob (`worker-src blob:`; how one is written is in `elements`), and a custom page shell is
previewed in blank's shell), on a copy of the database of their own. Where you add a page at a path of its own
(`chat-page.js`, at `/chat`), that is the page Preview shows, or with more than one, each as it is chosen; say its path too, as no other page leads to it unless you
write the link. What is live is the last of each name approved, so a later
assembly holds only the names it adds or changes, and a name whose code is `""` takes that one away.

- Written again, `edit_thing` of the an-assembly with `code` (merges changed files; `null` drops a file from the
  draft; `""` removes a live file on approval) or `says`, it is the same assembly, a draft on, against the app as it
  is, and tested again if its code changed, so a large change can be written a file at a time.
- `remove_thing` of an an-assembly of yours takes it away.
- Revert the last assembly approved: `add_thing {"doc": "assemblies", "kind": "an-assembly", "fields":
{"revert": 1}}`. It is an assembly that puts back what was live before; what its migrations made of the tables
  stays.
- An assembly becomes live when a person approves it (`{"approve": {"draft": n, "version": m}}`), at their page. You
  can't.

How each part of an assembly is written is a reference of its own, each read by its name: the doc's query
(`query`), its writes and refusals (`writes`), elements (`elements`), the page and its routes (`page`), and patterns
(`patterns`). Read the one for each part before you write it.

## Trying alongside a member

When a member opens Preview and opens Agent in its bar, they may share a private `trial` ID. Pass that exact string as `trial` on
document tool calls (including `read_instructions`) to work on the same private copy. Omitting it targets the live app.
If the trial ends, ask for a fresh ID rather than retrying against live data. Trial calls cannot touch `assemblies`,
write `members`, or request file passes. Only a person approves, and trial data is discarded whether approved or closed.
