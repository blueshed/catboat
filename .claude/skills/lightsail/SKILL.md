---
name: lightsail
description: Builds and changes apps on lightsail, a single-page app of routes and docs over SQLite views, one for each doc, `doc_<name> (who, doc, kind, id, body)`, with members and their links, an MCP door for agents, and apps grown from blank at runtime, an assembly at a time. Covers the map, the view and its triggers, refusals in the app's own words, members and other links, the door's words, the server, the page and its routes, elements made from `Thing`, the look, tests in SQL and happy-dom, and the walk. Use when building, changing or testing an app under lightsail/ (examples/northwind, lists, cafe, spec, blank), or writing an assembly into blank through its door.
---

# Building an app on lightsail

**An app is a SQL view for each doc, `doc_<name> (who, doc, kind, id, body)`, and a page that opens docs by their
what.** What someone sees is the rows the view gives for their `who`. A write goes through its doc's view, and a
trigger on it says what it means, or refuses in the app's own words. A page, a customer's link and an agent at the
door all go through the same views: write a rule once, in SQL, never again in the page.

The two loops an app takes part in, runtime and building, phase by phase, with what each takes and gives, are
`docs/spec.md`. An app says each thing once: its queries, its triggers and the rules on its tables, its web
components, and their styles. Nothing else is asked of it: never a second statement of what a query already says.
Grown from blank, it says them in its assemblies.

Northwind (`examples/northwind/`) uses nearly all of it. Lists (`examples/lists/`) is the smallest.

## Words

| Word | Means |
| --- | --- |
| who | who asks: a member's key, `agent/<id>` for an agent's link, or the app's own (`customer/VINET`) |
| doc | what one who reads under one name, its what (`orders`, `order/10248`); `doc` is also its column and attribute; never the browser's `document`, which is the page |
| thing | one row of a doc: a kind, a key (`id` in the code, todo 91) and its fields (`body` in the code, todo 91) |
| kind | what a thing is (`an-order`); its element has the same name |
| element | a thing drawn on the page, made from `Thing` |
| a doc's view | the SQL view `doc_` and its first word (`doc_orders`, `doc_order`); lightsail joins them all as `document`; other SQL views are named (`sees`, `us`) |
| link | what lets a who in (`/in/<link>`, `/mcp/<link>`, `?link=`); `token` is the column it is kept in; an `<a>` is never a link |
| member | a person (or an agent) in `member`; the first member is `member.id = 1` |
| refusal | a write refused, in the app's own words |
| blank | lightsail with nothing of an app's own: who's in, and a page with nothing on it |
| assembly | what an app grows from blank by: a migration, web components and their styles, written whole, tried on a copy, approved by a person, and taken back as one |
| migration | an assembly's SQL: its steps (`aisles.step.sql`, run once) and its queries, triggers and rules (`lists.sql`, run at every start) |

## The server, in call order

```ts
const db = new Database(file);
db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
forward(db)("an item may hold a file", () => { /* a change to a table, once */ });
members(db, sql, { key, root });                             // the app's SQL, inside who's in
if (!db.query(`select 1 from employee`).get()) db.run(data); // a new store's rows, once
const s = lightsail(db, key);                                // asks `document`, so it must be made
Bun.serve({
  port,
  routes: { ...s.page("/", page, { fresh: dev }), ...s.routes, "/mcp/:link": door(s, words) },
  websocket: s.websocket,
});
```

In blank, `assemblies(db, sql)` comes first and `a.serve(s, remake)` comes before `Bun.serve`.

## The steps

Copy this, and tick each step as it passes:

```
- [ ] 1 The map: docs/<app>/map.ts draws map.svg; the person approves it before anything is built
- [ ] 2 The view: tables with named checks; who sees what; a branch per doc; who's in
- [ ] 3 The triggers: on their doc's view, guarded by kind; an insert checks the writer; `is not` for each field
- [ ] 4 The story test: every rule and refusal, written as each who
- [ ] 5 Who's in: members as the app's people; other links; the door's words
- [ ] 6 The server, in call order
- [ ] 7 The page, its routes, its elements, its look
- [ ] 8 The page test, in happy-dom
- [ ] 9 The walk: a desk and a phone, as each person; a fresh agent given only a link
```

**The verify loop.** Run `bun test tests/<app>` after each step. Run `bun run verify` before handing it over. Fix,
and run again until it is clean. Only go on when it passes.

**The map** (step 1) is one picture of the docs. Each is a box named as its route (`orders`, `order/<id>`), with
its kinds, who reads it, who writes what, and the rules in a line each. Arrows show how one leads to another. The
picture is the brief: what is built is what was drawn, and a change to the plan is a change to the picture first.
Northwind's is `docs/northwind/map.ts` (`bun docs/northwind/map.ts` writes `docs/northwind/map.svg`). Its words
are the rules' own: when a rule changes in the SQL, its line on the map changes too.

## Reference

Read the file for the task at hand. Each stands alone.

- **[The view: docs in SQL](reference/sql-documents.md)**: an app's SQL file, who sees what, a doc's view, a
  thing's fields, things inside things, speed.
- **[Writes and refusals](reference/writes-and-rules.md)**: triggers, guards, `nothing changed`, refusals in words.
- **[Who's in, links and the door](reference/members-and-links.md)**: members, the app's own people, other links,
  sealed links, agents, the door's words.
- **[The server](reference/server.md)**: call order, pages, the door and files, a store, steps.
- **[The page, its routes and its look](reference/page-and-routes.md)**: places, routes, forms, the line of words,
  the stylesheet.
- **[Elements: a thing drawn](reference/elements.md)**: `Thing`, `render`, fields to element, inputs, asking first.
- **[Tests and the walk](reference/tests-and-walk.md)**: the rules in SQL, the page in happy-dom, the gate, the walk,
  an agent.
- **[Grown from blank](reference/blank.md)**: an assembly, what it holds, its pages and scripts, trying and approving.

The rules of working in this repo, and the gate, are `CLAUDE.md`'s.
