---
name: lightsail
description: Use before building or changing an app on lightsail (a single-page app of routes and documents over SQLite, with members, a door for agents, and views kept in the store): its map, its SQL and rules, who's in, its server, its page and routes, its elements, its look, its door's words, its tests, or writing it into the blank page at runtime. reference.md has a contents table; read only the section the task needs.
---

# Building an app on lightsail

Find your task in the contents table at the top of [reference.md](reference.md), and read that section alone.
Each section stands on its own, and names where it's shown working, mostly in Northwind (`examples/northwind/`),
which uses nearly all of it.

**An app is one SQL view, `document (who, doc, kind, id, body)`, and a page that opens documents by name.** What
someone sees is the rows the view gives for their `who`; a write goes through the view, and a trigger says what
it means, or refuses in the app's own words. A page, a customer's link and an agent at the door all go through the
same view: write a rule once, in SQL, never again in the page.

A new app goes in this order, each step looked at before the next:

1. **The map**, drawn and approved before anything is built (§1).
2. **The SQL**: tables, who sees what, the `document` view a branch per document, and the triggers (§2, §3).
3. **Who's in**: the members as your own people, and anyone else with a link of their own (§4).
4. **The server** (§5), then **the page and its routes** (§6), **the elements** (§7), **the look** (§8).
5. **The door's words** for an agent, written for whom it works for (§9).
6. **Tests and the walk** (§10): the rules in SQL, the page in happy-dom, a desk and a phone, and a fresh agent
   given only a link.

The same app can be written into the blank page instead, at runtime, as one change a person approves (§11):
the steps are the same, but the server is blank's. Call its door's `read_skill` first: it says the rules a change
is held to.

The rules of working here, and the gate (`bun run verify`), are `CLAUDE.md`'s. Traps already met are §12.
