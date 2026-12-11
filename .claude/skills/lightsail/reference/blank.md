# Written into the blank page

## Contents

- [What the blank page is](#what-the-blank-page-is)
- [A change's files](#a-changes-files)
- [Scripts](#scripts)
- [Writing and trying a change](#writing-and-trying-a-change)
- [The first member and the corner](#the-first-member-and-the-corner)

Shown working in `examples/blank/northwind.ts` and `tests/blank/northwind.test.ts`. Its rules are `src/views.md`.

## What the blank page is

The blank page (`examples/blank/`) is a store with who's in and nothing more. An app is written into it through
the door as one change (`add_thing` on `drafts`), tried on a copy of the store, and made everyone's when a person
approves it. An agent never approves, and never clicks Approve.

Call the door's `read_skill` first. Its "The app itself" (`src/views.md`) is the rules a change is held to. The
steps are the same as any app's. The server is the blank page's own:

```ts
const v = views(db, sql);
const remake = members(db, v.sql, { root });
const s = lightsail(db);
const tries = v.serve(s, remake);
Bun.serve({ routes: { …, ...tries, "/mcp/:link": door(s, v.words, paths(s)) }, websocket: s.websocket });
```

Call `v.serve` before `Bun.serve`, because it adds to the websocket's handlers, and Bun takes them at the start.

## A change's files

A change is files by name, code kept in the store (`lightsail/views` in the code, todo 90). The blank page keeps
each by its name, as an `a-view` in its `views` doc. A name's ending says what a file is. Northwind's:

| File | What it is |
| --- | --- |
| `northwind.step.sql` | run once, when approved, before the SQL: its tables (`create table if not exists`) and its rows (`insert or ignore`), so a fix written again finds them there. Its tables and indexes stay in the SQL too |
| `northwind.sql` | the SQL, run at every start: its tables, a view for each of its docs, and their triggers |
| `northwind.md` | the door's words for everyone |
| `page.html` | the page at `/`: what its body holds, without `#no` or a script |
| `customer.html` | the page at `/customer`, opened by a link in its address. Its bearer reads its html, css and js, never its SQL or words |
| `northwind.css` | the look, without its `@import` (the blank page has `page.css`) |
| `customer.css`, `customer.js` | that page's own, drawn and run there alone |
| `an-order.js`, `fields.js`, `route.js`, `page.js` | modules |

- SQL files run after the blank page's own, in the order of their names. Stylesheets go in the order of their
  names too, so say which page a rule is for.
- A file whose code is `""` takes that file away.
- A step that renames a table: drop the views that read it first, as `src/views.ts`' own step does. On a Mac a
  rename there checks no view; on Linux, where it runs live, it does.

## Scripts

- A script imports from `lightsail/thing` (`Thing`, `define`, `template`, `asks`, …), from `lightsail/route`, and
  from the scripts beside it by name: `import { Fields } from "./fields.js"`. It runs once those have.
- Write `import { … } from "…"` and `export`. Any other import is refused when the change is tried.
- `<lightsail-doc>` and `<the-members>` are on the page already.
- The blank page says a refusal itself, in `#no`, and clears it when a write goes through. A page needs no line
  of words of its own unless it says more.

## Writing and trying a change

Write it with a small script that reads the app's files and calls the door. `examples/blank/northwind.ts` does it
for Northwind: `written()` makes the files from Northwind's own (TypeScript transpiled, `./components/x.ts` named
`./x.js`), and `write(door)` calls `add_thing`. `bun run blank:northwind <door>` runs it.

- Tried, a change says whether it runs on a copy and a start after it, which rows are lost, which tables are new,
  which rows are added, and any thing said twice, differently. Read it before you say it is done.
- A person sees it with Try: the page as it would be, in a frame, on a copy of their own.
- A fix before approval is `edit_thing` of the `a-draft` with all of its `code`: the same change, a version on,
  tried again. After approval, a fix is a new change.
- `add_thing` of an `a-draft` with `{"undo": 1}` takes back the last change approved. What its steps made of the
  tables stays.

## The first member and the corner

- The first member is "Root" until renamed, by the person or by the step. Northwind's step names them the VP.
- The blank page keeps a strip at the top while its corner holds something: a change waiting, or who's in. A page
  that places `<the-members>` itself takes away the corner's.
