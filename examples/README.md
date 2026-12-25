# More to look at

The six to start with are in the [README](../README.md#examples). These are the rest: each shows one thing, or is there to
start from.

In local development, every example signs in as the first member at `/in/foo`.

## Apps in code

A SQL file, a server and its page, each on a port of its own.

| Example              | Start it           | Port | What it shows                                                                                                                     |
| -------------------- | ------------------ | ---: | --------------------------------------------------------------------------------------------------------------------------------- |
| [Japan](japan)       | `bun run japan`    | 3470 | A trip's days as cards, a timeline and a map of the same doc, its stops dragged about a calendar, and a page for the pocket by QR |
| [Calendar](calendar) | `bun run calendar` | 3480 | Calendars of one's own and shared, thousands of events, each tab its own week, and events dragged and stretched                   |

The five in code (these two, Lists, the café and Northwind) share [`examples.css`](examples.css), over `catboat/page.css`:
copy it beside one you lift out of here. Lists and the café share their title, rows, fields and buttons with the patterns
below, in [`columns.css`](columns.css). Japan, Calendar and Northwind share their bar, buttons and boxes, in
[`controls.css`](controls.css). Japan and Calendar share a week and a month, drawn by [`week-and-month.ts`](week-and-month.ts)
(its look is [`week-and-month.css`](week-and-month.css)), whose events are dragged by [`dragging.ts`](dragging.ts).

## Written into Blank

`bun run blank` prints your link and an agent's (`<door>`). Each of these is written through that door as an assembly, from
[`assemblies`](assemblies), and waits for you to preview and approve it.

| What                       | Write it in                                                                            | What it shows                                                |
| -------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Lists, and tasks beside it | `bun run blank:lists <door>`, then `bun run blank:in <door> examples/assemblies/tasks` | An app in code written into Blank, and another on its page   |
| Any other                  | `bun run blank:in <door> examples/assemblies/<name>`                                   | [What each is, and what to read it for](assemblies/index.md) |

The code of a Blank on SQLite, where none of it came with a migration, is taken out to files and written into another by:

```bash
bun run blank:out <store> <folder>
bun run blank:in <door> <folder>
```
