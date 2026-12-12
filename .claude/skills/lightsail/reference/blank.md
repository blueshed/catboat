# Grown from blank

## Contents

- [What blank is](#what-blank-is)
- [What an assembly holds](#what-an-assembly-holds)
- [Scripts](#scripts)
- [Writing and trying an assembly](#writing-and-trying-an-assembly)
- [The first member and the corner](#the-first-member-and-the-corner)

Shown working in `examples/blank/northwind.ts` and `tests/blank/northwind.test.ts`. Its rules are
`src/assemblies.md`. The phases it goes through are the building loop, in `docs/spec.md`.

## What blank is

Blank (`examples/blank/`) is a store with who's in and nothing more, and a page with nothing on it. An app grows
from it by assemblies, each a migration, web components and their styles, written through the door as one
(`add_thing` on `assemblies`), tried on a copy of the store, and made everyone's when a person approves it. An agent
never approves, and never clicks Approve.

Call the door's `read_skill` first. Its "The app itself" (`src/assemblies.md`) is the rules an assembly is held
to. The steps are the same as any app's. The server is blank's own:

```ts
const a = assemblies(db, sql);
const remake = members(db, a.sql, { root });
const s = lightsail(db);
const tries = a.serve(s, remake);
Bun.serve({ routes: { …, ...tries, "/mcp/:link": door(s, a.words, paths(s)) }, websocket: s.websocket });
```

Call `a.serve` before `Bun.serve`, because it adds to the websocket's handlers, and Bun takes them at the start.

## What an assembly holds

An assembly is a migration, web components and their styles, each by its name, kept in the store
(`lightsail/assemblies`), and nothing else. Once approved, blank keeps each by its name in its `code` doc, a thing
of its kind: `a-migration`, `a-component`, `a-style`. A name's ending says what it is. Northwind's:

| Name | What it is |
| --- | --- |
| `northwind.step.sql` | its migration's step, run once, when approved, before the rest of the migration: its tables (`create table if not exists`) and its rows (`insert or ignore`), so a fix written again finds them there. Its tables and indexes stay in `northwind.sql` too |
| `northwind.sql` | its migration's SQL, run at every start: its tables, a view for each of its docs, and their triggers; and the `skill` doc, what an agent at the door is told: whom it works for, and how Northwind is worked |
| `northwind.css` | its styles, without their `@import` (blank has `page.css`) |
| `an-order.js`, `fields.js`, `route.js` | its web components, and the scripts they import |
| `home-page.js` | the page at `/`, a web component: blank places `<home-page>`, and it draws what the page holds (its body, without `#no` or a script) just before itself, as the body's own, then runs the page's script |
| `customer-page.js` | the page at `/customer`, opened by a link in its address: blank places `<customer-page>` there. Its bearer reads the web components and styles, never the migration |
| `customer.css` | that page's own look, said under its element (`:root:has(customer-page) { … }`) |

- A page is written with `examples/blank/as-code.ts`' `page(tag, html, script)`, and the `skill` doc with its
  `skill([[name, words], …])`, which another assembly reads back (`words`) and puts its own beside, as tasks does.
- A migration's SQL runs after blank's own, in the order of the names. Styles go in the order of their names too,
  and are every page's: say which page a rule is for.
- A name whose code is `""` takes that one away.
- A step that renames a table: drop the views that read it first, as `src/assemblies.ts`' own steps do. On a Mac a
  rename there checks no view; on Linux, where it runs live, it does.
- A store written before may hold a page's html or an agent's words, which the library took then and takes no
  more (`a-leftover` in `code`). `bun run blank:forward <door>` writes the assembly that brings it forward.

## Scripts

- A web component imports from `lightsail/thing` (`Thing`, `define`, `template`, `asks`, …), from
  `lightsail/route`, and from the scripts beside it by name: `import { Fields } from "./fields.js"`. It runs once
  those have. One that puts its own beside another assembly's page imports it: `import "./home-page.js"`.
- Write `import { … } from "…"` and `export`. Any other import is refused when the assembly is tried.
- `<lightsail-doc>` and `<the-members>` are on the page already.
- Blank says a refusal itself, in `#no`, and clears it when a write goes through. A page needs no line of words of
  its own unless it says more.

## Writing and trying an assembly

Write it with a small script that reads the app's files and calls the door. `examples/blank/northwind.ts` does it
for Northwind: `written()` makes its code from Northwind's own files (TypeScript transpiled, `./components/x.ts`
named `./x.js`), and `write(door)` calls `add_thing`. `bun run blank:northwind <door>` runs it.

- Tried, an assembly says whether it runs on a copy and a start after it, which rows are lost, which tables are
  new, which rows are added, and any thing said twice, differently. Read it before you say it is done.
- A person sees it with Try: the page as it would be, in a frame, on a copy of their own.
- A fix before approval is `edit_thing` of the `an-assembly` with all of its `code`: the same assembly, a version
  on, tried again. After approval, a fix is a new assembly.
- `add_thing` of an `an-assembly` with `{"undo": 1}` takes back the last assembly approved. What its steps made of
  the tables stays; one that took away a store's leftovers (a page's html, an agent's words) isn't taken back, as that
  would put them back.

## The first member and the corner

- The first member is "Root" until renamed, by the person or by the step. Northwind's step names them the VP.
- Blank keeps a strip at the top while its corner holds something: an assembly waiting, or who's in. A page that
  places `<the-members>` itself takes away the corner's.
