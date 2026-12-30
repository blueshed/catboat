# The server

## Contents

- [The order](#the-order)
- [Migrations](#migrations)
- [Pages](#pages)
- [MCP and files](#mcp-and-files)
- [Compute](#compute)
- [Settings](#settings)
- [PostgreSQL](#postgresql)

Shown working in `examples/northwind/server.ts`, and in `examples/lists/server.ts` with files.

## The order

```ts
import { app, database, dev } from "catboat/app";
import { migrations } from "catboat/migrations";

import customerPage from "./customer.html";
import data from "./data.sql" with { type: "text" };
import page from "./index.html";
import words from "./northwind.md" with { type: "text" };
import migration from "./northwind.migration.sql" with { type: "text" };

const db = database(file);
const { s } = app(db, { northwind: migration }, { mcp: words });
migrations(db)("northwind seed", data); // its first rows, once there is a first member
Bun.serve({
  port,
  routes: {
    ...s.page("/", page, { fresh: dev }),
    ...s.page("/customer", customerPage, { fresh: dev, guest: true }),
    ...s.routes,
  },
  websocket: s.websocket,
});
```

`app(db, migrations, options)` puts the members round the app's SQL, and answers `s`, which reads and writes as a member would
(`await s.read(who, doc)`, `await s.write(who, message)`) and has the routes and the websocket. What `s` is asked of the
store answers a promise, on every database. All of its options may be left out:

| Option | What it is |
| --- | --- |
| `root`, `secret` | the owner's sign-in token, and what links are encrypted with: `ROOT_TOKEN` and `LINK_KEY` unless said |
| `owner` | an object kept in the first member's `said`, as the café's `{ front: 1 }` |
| `files`, `mcp` | [below](#mcp-and-files) |
| `undo`, `trail`, `compute` | `true`, or their options: `docs/guide.md` |
| `signIn`, `session` | signing in with an account, and how long it lasts: `docs/guide.md` |
| `guestLinks`, `publicFiles` | `false` turns off `?link=…` pages, or files said to `anyone` |
| `assemblies`, `agent` | an app that grows as it runs, and a link for an agent: [An app with assemblies](blank.md#an-app-with-assemblies) |

## Migrations

An app is its migrations: its tables, its views (who sees what) and its triggers (what a write means). Each is run once on
every database, in order, and recorded by its name:

```ts
const { s } = app(db, { lists: migration, "an item has a day": day });
```

- Never change one that has run: it isn't run again. A change is another, after it. Keep them all in the list.
- What one makes is left alone at every start. catboat makes its own views after them all: `link`, `docs`, `trail` and
  `doc_members` aren't there while one runs. A trigger on `doc_members` goes on one that the app makes itself, and a view that
  reads one of them is dropped before a table is renamed, and made again after.
- To change a view, drop it and make it again, and its triggers, which go when it is dropped.
- First rows that belong to a member go in one run by `migrations(db)` after `app`, as above. Rows that someone has deleted
  aren't put back.
- SQLite checks every view as a table or column is renamed, and as a column is dropped. A rename is made in the views that
  read it too. Before a column they read is dropped, or the table is made again, drop those views, and make them after.
- Test one on a copy of an old database before it goes live.

What else holds for them, and what an update of catboat asks, is `docs/guide.md`'s (A database is brought forward).

## Pages

- `s.page(path, html, { fresh, guest, without })` gives the routes for one page. Each `<catboat-doc doc>` in it arrives
  filled, for whoever opens it.
- `fresh: dev` reads the page again at each request. Without it, the page is read once.
- `guest: true` is a page that a guest's link opens (`?link=…`), as a customer's. In it, write `<catboat-doc guest>`.
- `without` is a selector. What it finds in the page is left out as it is served.
- `s.routes` is `/in/:link`, `/out`, `/live` (the websocket) and `/_ready` (200, or 503 while the server can't answer), with
  `/file/:name` and `/mcp/:token` where `files` and `mcp` are given.

## MCP and files

- `mcp: words` gives agents their way in, `/mcp/<token>`. `words` is the app's `.md` as text.
- `files: store`, or `files: { store, max }`, keeps files, in `folder(path)` (`catboat/files`) or a bucket: `Bun.s3`, or
  `gcsFileStore` (`catboat/snapshot`). A file is at most 8 MiB unless `max` says, in bytes. With both, an agent can keep files
  too.
- A field holds a file by its name. Check it on the table, as lists' `item.file` is checked.

## Compute

- `compute: true` gives each member cells: the docs `cells`, `cells/<id>`, `cells/*` and `credentials`. What they are is
  `src/compute/compute.md`'s, and how they behave `docs/guide.md`'s. `app()` answers whether it is on, as `compute`.
- `compute: { timers, net }` runs the members' sources on a test's own clock and net.
- On a page, `<the-cell name="guests">` (`catboat/the-cell`) is one cell's card. `<the-cells>`, `<the-credentials>` and
  `<the-needs>` (`catboat/the-cells`…) are the member's panels, each opened by its `show()`. `<the-needs>` asks for a credential
  by a `credential` event, which the page answers with `credentials.give(e.detail)`. Blank's page has them all.

## Settings

- Each example keeps its database beside its code unless a variable says where (`NORTHWIND`, `LISTS`), and has a port of its
  own (Northwind 3460, lists 3430) unless `PORT` says.
- `ROOT_TOKEN` is the owner's sign-in token. On your own machine it is `foo` unless said. With `NODE_ENV=production` it must
  be said, or the server stops.
- Never print or commit a database, its tokens, or `ROOT_TOKEN`.

## PostgreSQL

Several servers may share one database, through `catboat/postgres` and Bun's own `SQL` client:

```ts
import { SQL } from "bun";
import { dev } from "catboat/app";
import { folder } from "catboat/files";
import { postgresApp } from "catboat/postgres";

import migration from "./notes.migration.sql" with { type: "text" };

const { s, stop } = await postgresApp(new SQL(process.env.POSTGRES_URL!), { notes: migration }, {
  schema: process.env.POSTGRES_SCHEMA || "public",
  files: { store: process.env.S3_BUCKET ? Bun.s3 : folder(process.env.FILES ?? "./files") },
  undo: true,
  mcp: words,
});
const server = Bun.serve({
  port,
  routes: { ...s.page("/", page, { fresh: dev }), ...s.routes },
  websocket: s.websocket,
});
process.once("SIGTERM", () => void stop().finally(() => server.stop(true)));
```

- **Migrations are as on SQLite**: each is run once, by its name, with its tables, functions, views and triggers in it.
  [PostgreSQL in CatBoat](postgres.md) says how each is written. The first member is there before the first of them, so its first
  rows may be theirs.
- **A string in place of the list**, or a function that gives one, is SQL run at every start. Its views and triggers are dropped
  first, so a table there says `create table if not exists`, and a function `create or replace`.
- **Options** are `app()`'s, with `schema`, and `files` always as `{ store }`.
- **The connection** is direct, or by a pooler in session mode. A pooler in transaction mode (PgBouncer's) loses
  `LISTEN`/`NOTIFY`, by which the servers tell each other. PostgreSQL is 16 or later.
- **Files** go in a bucket where there is more than one server: `S3_BUCKET`, with `S3_ENDPOINT`, `S3_REGION`,
  `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`.
- **`LINK_KEY`** is never sent to PostgreSQL. Links kept before there was one are encrypted at the next start. A start without
  it, or with another, stops.
- **An app compiled to one file** (`bun build --compile`) tries an assembly's files by running itself again, with none of its settings, and
  `postgresApp()` answers that run. What comes before it runs then too, so it prints nothing, opens no port and needs no
  setting. Where it can't be so, `import "catboat/assemblies"` is the app's first line, and the run ends there.
- **Call `stop()`** as the server ends, so that its listener and timers close.
