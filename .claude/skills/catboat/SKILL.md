---
name: catboat
description: Builds and changes apps on catboat, a single-page app of routes and docs over SQLite or PostgreSQL views, one for each doc, `doc_<name> (who, doc, kind, key, fields)`, with members and their sign-in links, each member's compute (cells, formulas and sources), an MCP endpoint for agents, and apps grown from blank at runtime, an assembly at a time. Covers the map, each doc's view and its triggers, refusals in the app's own words, members and other sign-in links, the MCP endpoint's instructions, the server (SQLite, GCS snapshots, or PostgreSQL via `catboat/postgres`), compute, the page and its routes, elements made from `Thing`, the look, tests in SQL and happy-dom, and the walk. Use when building, changing or testing an app under catboat/ (examples/northwind, lists, cafe, japan, blank), or writing an assembly into blank through its MCP endpoint.
---

# Building an app on catboat

**An app is a SQL view for each doc, `doc_<name> (who, doc, kind, key, fields)`, and a page that opens docs by their
name.** What someone sees is the rows the view returns for their `who`. A write goes through its doc's view, and a
trigger on it says what it means, or refuses in the app's own words (a validation error). A page, a customer's guest
link and an agent at the MCP endpoint all go through the same views: write a rule once, in SQL, never again in the page.

The words, and the two loops an app takes part in, phase by phase, are `docs/spec.md`: read its Words first. How to
work in this repo, and the gate, are `CLAUDE.md`'s. Northwind (`examples/northwind/`) uses nearly all of it; lists
(`examples/lists/`) is the smallest.

## The steps

For a new activity or a change to who can do or see what, use [Modelling a CatBoat app](../modelling-catboat/SKILL.md)
to work out the stories and the docs for the map.

Copy this, and tick each step as it passes:

```
- [ ] 1 The map: examples/<app>/map.ts draws map.svg; the person approves it before anything is built
- [ ] 2 The query: tables with named checks; who sees what; a branch per doc; members
- [ ] 3 The triggers: on their doc's view, guarded by kind; an insert checks the writer; `is not` for each field
- [ ] 4 The story test: every rule and refusal, written as each who
- [ ] 5 Members: members as the app's people; other sign-in links; the MCP endpoint's instructions
- [ ] 6 The server, in call order
- [ ] 7 The page, its routes, its elements, its look
- [ ] 8 The page test, in happy-dom
- [ ] 9 The walk: a desk and a phone, as each person; a fresh agent given only a sign-in link
```

An app grown from blank takes the same steps by assemblies: [Grown from blank](reference/blank.md) says how.

Run `bun test tests/<app>` after each step, and `bun run verify` before handing it over; go on only when it
passes. Handed over, it is reviewed (`reviewing-catboat`, its `diff` lens).

**The map** (step 1) is one picture of the docs. Each is a box named as its route (`orders`, `order/<id>`), with
its kinds, who reads it, who writes what, and the rules in a line each. Arrows show how one leads to another. The
picture is the brief: what is built is what was drawn, and a change to the plan is a change to the picture first.
It is kept beside the app: Northwind's is `examples/northwind/map.ts` (`bun examples/northwind/map.ts` writes
`map.svg` beside it). Its words are the rules' own: when a rule changes in the SQL, its line on the map changes too.

## Reference

Read the file for the step at hand. Each stands alone, and says each thing once.

- **[The query: docs in SQL](reference/query.md)** (step 2): a doc's view, who is asking, tables, a thing's fields,
  things inside things, members, dates, speed.
- **[Writes and refusals](reference/writes-and-rules.md)** (3): triggers, who may, refusals in words, `nothing
  changed`, two people at once.
- **[Tests and the walk](reference/tests-and-walk.md)** (4, 8, 9): the rules in SQL, the page in happy-dom, the gate,
  the walk, an agent.
- **[Members, sign-in links and the MCP endpoint](reference/members-and-links.md)** (5): members, the app's own
  people and their who, other links, encrypted links, agents, the MCP endpoint's instructions.
- **[The server](reference/server.md)** (6): the call order, `app()`'s options, migrations, pages, the MCP endpoint and files,
  compute, PostgreSQL.
- **[The page, its routes and its look](reference/page-and-routes.md)** (7): the page's element, its layout, forms,
  routes, what has a look already.
- **[Elements: a thing drawn](reference/elements.md)** (7): `Thing`, `render`, fields to element, buttons, asking first,
  inputs.
- **[Grown from blank](reference/blank.md)**: starting blank, the steps for an assembly, writing one from files, an app with
  assemblies, blank on PostgreSQL, and moving there from SQLite.
- **[PostgreSQL in CatBoat](reference/postgres.md)** (2, 3): tables, views, triggers and refusals there, and what stands for
  each piece of SQLite's SQL.
- **[Patterns: a game, a board, a log](reference/patterns.md)** (2, 3, 7): a board of things inside things, a move and an
  event, a log, a command that joins an open page.

Blank's MCP endpoint serves the `modelling`, `query`, `writes`, `elements`, `page`, `patterns`, `needs`, `compute` (and
`postgres` on PostgreSQL) references, plus Blank's example assemblies (`example/<name>`), to agents who have nothing else:
`CLAUDE.md` says how they are written.
