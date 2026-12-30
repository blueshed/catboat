# Assemblies

An assembly is a change to an app that is running: its SQL, its web components, their styles, and what an agent is told of
them. Each folder here is one, as files. A folder is the change alone, and not the app it goes into.

Start Blank (`bun run blank`). It prints your link and an agent's (`<door>`). Write a folder in through the agent's, then
preview it on your page and approve it:

```bash
bun run blank:in <door> examples/assemblies/board
```

This page is for people. Blank's MCP door also lists every folder here as `example/<name>` in `read_instructions`, with its
routes, tables, docs, components and needs worked out from its code (and its `postgres/` files when running on PostgreSQL).
Beside its code, a folder has a `.md` of its own name for agents: all of it is what an agent in the
app is told, and its first sentence is what the person who approves it reads. A stylesheet that several share (`@import "../../columns.css";`) goes in with the first
of them, and is left as it is from then on.

## Start here

Small enough to read whole, and to copy.

| Folder                                        | What it is                                                                                   | What to read it for                                                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| [`board/`](board)                             | A leaderboard at `/board`: your points and place, and the top 50                             | One table, one doc and one write. Two quick taps on + are two points, as each says how many to add                                |
| [`poll/`](poll)                               | Polls at `/poll`, with a vote each, changed at will                                          | A named `check` whose name is the refusal a person reads                                                                          |
| [`headcount/`](headcount)                     | How many each person is bringing, at `/headcount`, and a total anyone may work out their way | The least of Compute: cells, a formula and a needs file, with no SQL                                                              |
| [`desktop/`](desktop), then [`words/`](words) | A pad of notes at `/`, then a button on it that counts words                                 | One assembly that adds to another's page, by what that page exports. Desktop takes the page at `/`, so give it a Blank of its own |
| [`clock/`](clock)                             | A station clock at `/clock`                                                                  | A page with no SQL, and one component                                                                                             |

## Growing an app

| Folder            | What it is                                                                                                                                      | What to read it for                                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [`due/`](due)     | A day each job is due, on the Jobs app that [`src/assemblies/assemblies.md`](../../src/assemblies/assemblies.md) gives an agent at Blank's door | A column added to a table with rows in it, and the files of an app that change with it. Have an agent write Jobs in first                  |
| [`tasks/`](tasks) | Work as a wall of steps, each below what it waits on, beside Lists                                                                              | A second app on the first one's page. Write Lists in first (`bun run blank:lists <door>`): on any other page its trial fails, and says why |

A live `.js`, `.css`, `.md` or `.needs.json` file in a folder takes the place of the one of its name in the app, as `due/` does `a-job.js`; its `due.sql` migration alters `job` and replaces `doc_jobs` once on approval. Where you have
changed one of those, ask your agent to make the change to the app as it is now, and give it the folder to read.

## More patterns

Each is a page at a path of its own, so any of them go into one Blank together.

| Folder                    | What it is                                      | What to read it for                                                               |
| ------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------- |
| [`chat/`](chat)           | Rooms at `/chat` anyone may join                | A room's messages are read by those in it, and the last 50 alone                  |
| [`inbox/`](inbox)         | Letters at `/inbox`, from one member to another | Everyone opens the same doc, and each reads their own                             |
| [`bookings/`](bookings)   | Things to book, at `/bookings`                  | Two bookings that overlap are both kept, and each says so                         |
| [`reminders/`](reminders) | What to do and when, at `/reminders`            | A view that reads the clock, and a moment that is the same one in every time zone |
| [`search/`](search)       | Notes at `/search`, found by their words        | SQLite's full-text search, with each person's own words to find                   |

## To see what Blank can hold

| Folder                | What it is                                                                                  | What to read it for                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`harbour/`](harbour) | Do we sail? At `/harbour`, from the wind, who is aboard and the most wind each will sail in | Sources, shared cells and formulas beside SQL, and what a page says while they are late. It runs on PostgreSQL too, with the files in its `postgres/` |
| [`dungeon/`](dungeon) | A dungeon at `/dungeon` that people walk, and an agent is the master of                     | What each may see, things inside things, and an agent with a part of its own                                                                          |

The SQL of the others is SQLite's.

## The scripts

| File                                               | What it does                                                                                                                                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`write.ts`](write.ts)                             | The commands `blank:in`, `blank:lists` and `blank:out`                                                                                                     |
| [`carry.ts`](carry.ts)                             | Reads a folder, and writes it in as one assembly. `blank:out` takes what is live in a SQLite Blank out to a folder, where none of it came with a migration |
| [`catalog.ts`](catalog.ts)                         | Exposes every folder here at Blank's MCP door as an `example/<name>` reference, with its structure worked out from its code                                |
| [`door.ts`](door.ts)                               | What an agent does at a door: calls a tool, reads what is live, proposes an assembly                                                                       |
| [`lists.ts`](lists.ts), [`as-code.ts`](as-code.ts) | Write [Lists](../lists), an app in code, in as an assembly. It is refused where there is a page at `/` already                                             |
