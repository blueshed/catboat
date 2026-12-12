# Grown from blank

## Contents

- [What blank is](#what-blank-is)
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
const remake = members(db, a.sql, { root });
const s = lightsail(db);
const tries = a.serve(s, remake);
Bun.serve({ routes: { …, ...tries, "/mcp/:link": door(s, a.words, paths(s)) }, websocket: s.websocket });
```

Call `a.serve` before `Bun.serve`, because it adds to the websocket's handlers, and Bun takes them at the start.

## Northwind, as an assembly

| Name | What it is |
| --- | --- |
| `northwind.step.sql` | its migration's step, run once, when approved, before the rest of the migration: its tables (`create table if not exists`) and its rows (`insert or ignore`), so a fix written again finds them there. Its tables and indexes stay in `northwind.sql` too |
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
  `bun run blank:out <store> <folder>` takes what is everyone's in a store out to a folder, a file for each name;
  `bun run blank:in <door> <folder> [says]` writes a folder's `.sql`, `.js` and `.css` in through a door, as one
  assembly (`examples/assemblies/carry.ts`). So what an agent wrote into one store alone is kept, and goes into another.
  A store whose code was made with steps (aisles, tasks) is refused: each ran once, on the tables as they stood.
- Blank says a refusal itself, in `#no`, and for a day the last assembly approved, as a notice (`a-change` in
  `code`); it clears either when a write goes through; `<lightsail-doc>` and
  `<the-members>` are on its page already.

## The first member and the corner

- The first member is "Root" until renamed, by the person or by the step. Northwind's step names them the VP.
- Blank keeps a strip at the top while its corner holds something: an assembly waiting, or who's in. A page that
  places `<the-members>` itself takes away the corner's.
