# Grown from blank

## Contents

- [What blank is](#what-blank-is)
- [Starting it, and its door](#starting-it-and-its-door)
- [The steps, for an assembly](#the-steps-for-an-assembly)
- [Northwind, as an assembly](#northwind-as-an-assembly)
- [Writing one](#writing-one)
- [The first member and the corner](#the-first-member-and-the-corner)

What an assembly is, is `docs/spec.md`'s (the building loop); how it is kept, tried and approved, `docs/guide.md`'s;
and what it may hold, by name, and how it is written, `src/assemblies.md`'s, which the door serves in `read_skill`:
call that first. Shown working in `examples/assemblies/northwind.ts` and `tests/blank/northwind.test.ts`.

## What blank is

Blank (`examples/blank/`) is a store with who's in and nothing more, and a page with nothing on it: that folder
is all a new blank needs. An app grows from it by assemblies, written through the door (`add_thing` on
`assemblies`), and made everyone's when a person approves one; ours, and the scripts that write them, are
`examples/assemblies/`. An agent never approves, and never clicks Approve. Its server:

```ts
const a = assemblies(db, sql);
const { s, remake } = app(db, a.sql);
const tries = a.serve(s, remake);
Bun.serve({ routes: { …, ...tries, "/mcp/:link": door(s, a.words, paths(s)) }, websocket: s.websocket });
```

Call `a.serve` before `Bun.serve`, because it adds to the websocket's handlers, and Bun takes them at the start.

## Starting it, and its door

- `bun run blank` starts `examples/blank/main.ts` (`server.ts` only exports `blank()`). On your own machine it
  says two addresses: the first member's sign-in (`/in/foo`) and the writer's door (`/mcp/<link>`, an agent's
  link the first member has from the start). Say neither link anywhere but to the person.
- `BLANK=:memory:` gives it a store of its own, gone when it stops; `PORT` its port (3433 unless said).
- `bun run blank` watches the files: a change to any of them, yours or another's, starts it again, and a store in
  memory starts empty. For a walk that must last, start it with `bun examples/blank/main.ts`.
- The door is MCP: JSON-RPC 2.0, one message to each POST to `/mcp/<link>` (no batch), by an agent's link alone
  (a person's own opens nothing there). `initialize`, then `tools/call` with `read_skill`, `read_doc`,
  `add_thing`, `edit_thing`, `remove_thing` and `file_path`. `examples/assemblies/northwind.ts`'s `write(door)`
  is a whole call.

## The steps, for an assembly

SKILL.md's steps are for an app in this repo. An assembly written through the door takes them so:

- 1, the map: as for any app.
- 2 and 3, the query and the triggers: its `.sql`. A new table is `create table if not exists` there, and needs no
  step: a step (`.step.sql`) is for what can't be run twice, as `alter table … add column`, or rows put in once.
- 4, the rules: tried on a copy when it is written (`tried`), and walked in Try. Each person's Try is a copy of
  their own, so a rule between two people is walked once it is approved, on a blank of its own (`BLANK=:memory:`),
  never on a store anyone uses.
- 5 and 6, who's in and the server: blank's own. Who approves is blank's too (the first member: its view
  `approvers`).
- 7, the page: `home-page.js` and its web components (below), its look in its `.css`.
- 8, the page test: Try. The frame is the page as it will be, on the copy: its forms submit, its dialogs answer, and
  who's in is there to read; who's in and the assemblies aren't written there, and say so.
- 9, the walk: Try at a desk and on a phone, then, once approved, as each person.

## Northwind, as an assembly

| Name | What it is |
| --- | --- |
| `northwind.step.sql` | its migration's step, run once, when approved, before the rest of the migration: its rows (`insert or ignore`), and the tables they go in first (`create table if not exists`), so a fix written again finds them there. Its tables and indexes stay in `northwind.sql` too: a table alone needs no step |
| `northwind.sql` | its migration's SQL, run at every start: its tables, a view for each of its docs, and their triggers; and the `skill` doc, what an agent at the door is told: whom it works for, and how Northwind is worked |
| `northwind.css` | its styles, without their `@import` (blank has `page.css`) |
| `an-order.js`, `fields.js`, `route.js` | its web components, and the scripts they import |
| `home-page.js` | the page at `/`: its body, without `#no` or a script, drawn just before `<home-page>`, then the page's script run |
| `customer-page.js` | the page at `/customer`, opened by a link in its address |
| `customer.css` | that page's own look, said where its element is (`:root:has(customer-page) { … }`) |

## Writing one

Write an assembly with a small script that reads the app's files and calls the door:

- `examples/assemblies/northwind.ts`: `written()` makes Northwind's code from its own files (TypeScript transpiled,
  `./components/x.ts` named `./x.js`), and `write(door)` calls `add_thing`. `bun run blank:northwind <door>`.
- `examples/assemblies/as-code.ts`: `page(tag, html, script)` makes a page's web component, and
  `skill([[name, words], …])` the `skill` doc, which another assembly reads back (`words`) and puts its own beside,
  as tasks does beside lists.
- `bun run blank:forward <door>` writes the assembly that brings a store from before forward.
- Tasks and aisles are kept as the files an assembly holds (`examples/assemblies/aisles/`, `examples/assemblies/tasks/`),
  read as they are. So is the clock (`examples/assemblies/clock/`), an assembly with no SQL: a page at `/clock` and
  a web component that keeps its own time, sending nothing on the socket.
  So are the eight patterns (`examples/assemblies/chat/`, `inbox/`, `poll/`, `board/`, `bookings/`, `reminders/`,
  `search/`, `dungeon/`), each a page at its own path, so any of them stand beside the others: `patterns.ts` adds each one's
  words (`<name>.md`) to the `skill` doc, beside those there, and `bun run blank:pattern <name> <door>` writes it.
  `bun run blank:out <store> <folder>` takes what is everyone's in a store out to a folder, a file for each name;
  `bun run blank:in <door> <folder> [says]` writes a folder's `.sql`, `.js` and `.css` in through a door, as one
  assembly (`examples/assemblies/carry.ts`). So what an agent wrote into one store alone is kept, and goes into another.
  A store whose code was made with steps (aisles, tasks) is refused: each ran once, on the tables as they stood.
- Blank says a refusal itself, in `#no`, until a write goes through; and for a day the last assembly approved,
  as a notice at the page's top (`a-change` in `code`), once in a browser, gone a few seconds after; `<catboat-doc>` and
  `<the-members>` are on its page already. Until anything is approved, it shows whoever made a link for an agent
  the command that gives Claude its door (`#start`); the door's words (`src/assemblies.md`) have the agent say
  what can be made, and ask, before it writes.

## The first member and the corner

- The first member is "Root" until renamed, by the person or by the step. Northwind's step names them the VP.
- Blank keeps a strip at the top while its corner holds something: an assembly waiting, or who's in. A page that
  places `<the-members>` itself takes away the corner's.
