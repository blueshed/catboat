# Grown from blank

## Contents

- [What blank is](#what-blank-is)
- [Starting it, and its MCP endpoint](#starting-it-and-its-mcp-endpoint)
- [The steps, for an assembly](#the-steps-for-an-assembly)
- [Northwind, as an assembly](#northwind-as-an-assembly)
- [Writing one](#writing-one)
- [The owner and the corner](#the-owner-and-the-corner)
- [Blank on PostgreSQL](#blank-on-postgresql)

What an assembly is, is `docs/spec.md`'s (the building loop); how it is stored, tested and approved, `docs/guide.md`'s;
and what it may hold, by name, and how it is written, `src/assemblies.md`'s, which the MCP endpoint serves in
`read_instructions`: call that first. Shown working in `examples/assemblies/northwind.ts` and
`tests/blank/northwind.test.ts`.

## What blank is

Blank (`examples/blank/`) is a database with members and nothing more, and a page with nothing on it: that folder
is all a new blank needs. An app grows from it by assemblies, written through the MCP endpoint (`add_thing` on
`assemblies`), and made live when a person approves one; ours, and the scripts that write them, are
`examples/assemblies/`. An agent never approves, and never clicks Approve. Its server:

```ts
const a = assemblies(db, sql);
const { s, remake } = app(db, a.sql, { files: store, mcp: assemblies.told });
const tries = a.serve(s, remake);
Bun.serve({ routes: { …, ...s.routes, ...tries }, websocket: s.websocket });
```

Call `a.serve` before `Bun.serve`, because it adds to the websocket's handlers, and Bun takes them at the start.

Blank serves compute (`app(db, a.sql, { …, compute: { yields: true } })`), but not for an app with a doc of its own that
compute says too (`cells`), which starts without it and logs why. Where it has none, an agent is told
so in `read_instructions` (`assemblies.told`), and an assembly's `.needs.json`, or a web component of its that imports
`catboat/the-cell` or another that shows compute, is refused. Each member's Compute, Credentials and Needs open from
the avatar's panel, and their cells, credentials and needs are docs, at the page and its MCP endpoint. An assembly's
page opens `cells` as any doc (`src/assemblies.md`); Preview's copy works its formulas out as the app does. Two
assemblies are kept as files that show it: `examples/assemblies/headcount/`, a total over what everyone shares, and
`examples/assemblies/harbour/`, whether a boat's crew sails, worked out from the real wind (a fetch source), what was
heard (a bag), who is aboard (a doc source over its `crew` doc) and the most wind each will sail in (shared cells).
Each says its cells in a needs file (`harbour.needs.json`), which each member sets up in Needs at the avatar; the page
says what isn't set up yet, opens Needs, and draws what the cells say. `blank(file, { compute: { timers, net } })`
runs its sources on a test's clock and net (`tests/blank/harbour.test.ts`). The harbour's SQL is said again for PostgreSQL
in `harbour/postgres/`.

## Starting it, and its MCP endpoint

- `bun run blank` starts `examples/blank/main.ts`, which is `start()` (`examples/blank/start.ts`, given as
  `catboat/blank/start`): it reads the settings, and starts `blank()` (`server.ts`) on the store they say. On your own machine it
  prints two addresses: the owner's sign-in link (`/in/foo`) and the writer's MCP endpoint (`/mcp/<token>`, an
  agent's link the owner has from the start). Say neither token anywhere but to the person.
- `BLANK=:memory:` gives it an in-memory database, gone when it stops; `PORT` its port (3433 unless said).
- `bun run blank` watches the files: a change to any of them, yours or another's, starts it again, and an in-memory
  database starts empty. For a walk that must last, start it with `bun examples/blank/main.ts`.
- The MCP endpoint speaks JSON-RPC 2.0, one message to each POST to `/mcp/<token>` (no batch), by an agent's token
  alone (a person's own opens nothing there). `server/discover` on `2026-07-28` (or `initialize` on `2025-11-25` and
  older), then `tools/call` with `read_instructions`, `read_doc`, `add_thing`, `edit_thing`, `remove_thing` and
  `file_path`. `examples/assemblies/northwind.ts`'s `write(door)` is a whole call.

## The steps, for an assembly

SKILL.md's steps are for an app in this repo. An assembly written through the MCP endpoint takes them so:

- 1, the map: as for any app.
- 2 and 3, the query and the triggers: its `.sql` (persistent views and triggers only, run at every start). Tables,
  indexes, `alter table … add column`, and seeded rows go in a run-once migration (`.migration.sql`).
- 4, the rules: tested on a copy when it is written (`tested`, `fails`), and walked in Preview. Each person's Preview is
  a copy of their own, so a rule between two people is walked once it is approved, on a blank of its own
  (`BLANK=:memory:`), never on a database anyone uses.
- 5 and 6, members and the server: blank's own. Who approves is blank's too (the owner: its view `approvers`).
- 7, the page: `home-page.js` and its web components (below), its look in its `.css`.
- 8, the page test: Preview. The frame is the page as it will be, on the copy: its forms submit, its dialogs answer,
  and members are there to read; members and the assemblies aren't written there, and say so.
- 9, the walk: Preview at a desk and on a phone, then, once approved, as each person.

## Northwind, as an assembly

| Name | What it is |
| --- | --- |
| `northwind.migration.sql` | its run-once migration, run when approved before views and triggers: its tables, indexes and seeded rows (`insert or ignore`), and their dates moved to the last two years, so a fix written again finds them there |
| `northwind.sql` | its views and triggers, run at every start: a view for each of its docs, their triggers, and the `instructions` doc (`doc_instructions`), what an agent at the MCP endpoint is told: whom it works for, and how Northwind is worked |
| `northwind.css` | its styles, with `../examples.css` and `../controls.css` inlined via `exampleCss()` (blank already loads `catboat/page.css`) |
| `an-order.js`, `fields.js`, `route.js` | its web components, and the scripts they import |
| `home-page.js` | the page at `/`: its body, without `#no` or a script, rendered inside `<home-page>`, then the page's script run |
| `customer-page.js` | the page at `/customer`, opened by a guest link in its address |
| `customer.css` | that page's own look, said where its element is (`:root:has(customer-page) { … }`) |

## Writing one

Write an assembly with a small script that reads the app's files and calls the MCP endpoint:

- `examples/assemblies/northwind.ts`: `written()` makes Northwind's code from its own files (TypeScript transpiled,
  `./components/x.ts` named `./x.js`), and `write(door)` calls `add_thing`. `bun run blank:northwind <url>`.
- `examples/assemblies/as-code.ts`: `page(tag, html, script)` makes a page's web component, and
  `instructions([[name, words], …])` the `instructions` doc, which another assembly reads back (`words`) and puts its own beside,
  as tasks does beside lists.
- Tasks and aisles are kept as the files an assembly holds (`examples/assemblies/aisles/`, `examples/assemblies/tasks/`),
  read as they are. So is the clock (`examples/assemblies/clock/`), an assembly with no SQL: a page at `/clock` and
  a web component that keeps its own time, sending nothing on the socket.
  So are the eight patterns (`examples/assemblies/chat/`, `inbox/`, `poll/`, `board/`, `bookings/`, `reminders/`,
  `search/`, `dungeon/`), each a page at its own path, so any of them stand beside the others: `patterns.ts` adds each one's
  words (`<name>.md`) to the `instructions` doc, beside those there, and to all but the dungeon the look they share
  (`examples/columns.css`), and `bun run blank:pattern <name> <url>` writes it.
  `bun run blank:out <database> <folder>` takes what is live in a database out to a folder, a file for each name;
  `bun run blank:in <url> <folder> [says]` writes a folder's `.sql`, `.js`, `.css` and `.needs.json` in through an MCP
  endpoint, as one assembly (`examples/assemblies/carry.ts`); a `.sql` in the folder's own `postgres/` goes in place of
  the one by its name, where the endpoint is a PostgreSQL store's. So what an agent wrote into one database alone is kept, and goes into
  another. A database whose code was made with migrations (aisles, tasks) is refused: each ran once, on the tables as
  they stood.
- Blank says a refusal itself, in `#no`, until a write goes through; and for a day the last assembly approved,
  as a notice at the page's top (`a-change` in `code`), once in a browser, gone a few seconds after; `<catboat-doc>` and
  `<the-members>` are on its page already. Until anything is approved, it shows whoever made a link for an agent
  the command that gives Claude its MCP endpoint (`#start`); `src/assemblies.md` has the agent say what can be made,
  and ask, before it writes.

## The owner and the corner

- The owner is "Root" until renamed, by the person or by a migration. Northwind's migration names them the VP.
- Blank keeps a strip at the top while its corner holds something: an assembly waiting, or members. A page that
  places `<the-members>` itself takes away the corner's.

## Blank on PostgreSQL

`start()` (`catboat/blank/start`) starts `blankPostgres` (`catboat/postgres`) where `POSTGRES_URL` or `DATABASE_URL` is
set, unless `BLANK` names a SQLite file. An app that starts it for itself says:

```ts
import { SQL } from "bun";
import { blankPostgres } from "catboat/postgres";

const started = await blankPostgres(new SQL(pgUrl), page, {
  root: ROOT,
  secret: process.env.LINK_KEY ?? "",
  store: process.env.S3_BUCKET ? Bun.s3 : folder(process.env.FILES ?? "./files"), // or GCS_BUCKET's, where that is said
  schema: process.env.POSTGRES_SCHEMA || "public",
  trialSql: process.env.POSTGRES_TRIAL_URL ? new SQL(process.env.POSTGRES_TRIAL_URL) : undefined,
  fresh: dev,
});
```

- **What it has of Blank**: all of it. Compute (`compute: false` turns it off; one replica at a time runs the members'
  sources), assemblies, background `trial_*` schema trials (claimed by one replica at a time and swept if orphaned), Preview iframe + MCP `trial` join, transactional approval + cross-replica `NOTIFY "*"`, versioned `/code/*`,
  revert, files (`Bun.s3` / GCS / folder), undo/redo, `AUTH`, and `TRAIL=1` all work on PostgreSQL. Live pages, guest
  `/code/p/:pass/*`, and agent `/file/:name?pass=*` passes are backed by `catboat_pass` and work across replicas without
  sticky sessions. So does a Preview: its page's WebSocket stays with the replica that made its copy, and
  `catboat_preview` says where the copy is, so any replica serves its code and files, and an agent that joins it by its
  `trial` ID writes from any.
- **Trial isolation**: draft `*.sql` on PostgreSQL requires `POSTGRES_TRIAL_URL` pointing at a dedicated login role with
  no rights but its own (`CREATE ROLE catboat_trial LOGIN PASSWORD '...' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  GRANT CONNECT ON DATABASE <db> TO catboat_trial;`). One that is in another role, may make a role or a database, or has
  any right on the live schema or another's tables, sequences or `security definer` functions is refused, whether the
  right was given to it or to `PUBLIC` (before PostgreSQL 15: `REVOKE CREATE ON SCHEMA public FROM PUBLIC`). Without
  `POSTGRES_TRIAL_URL`, JS/CSS-only drafts still run and draft `*.sql` is refused. `ownPg()` also blocks `DO`, dynamic `EXECUTE`,
  `U&"..."`, `SET SCHEMA`, `set_config`, role/search_path changes, a function's own settings, advisory locks,
  notifications, files and other databases, a name of PostgreSQL's own (`pg_…`, but for `pg_typeof`, `pg_trigger_depth` and
  `pg_get_serial_sequence`), any of the database's other schemas, and a function that makes, alters or drops anything but a
  `temp` table. It reads the SQL as text, so it is a second look (a name put together as it runs isn't seen): the trial
  role's rights and a person's approval are what hold.
- **MCP instructions**: `postgresAssemblies.words` puts the SQL of `src/assemblies.pg.md` in the example of `read_instructions`, and serves
  [PostgreSQL in CatBoat](postgres.md) as the `postgres` named reference so agents write PostgreSQL views, triggers,
  and migrations directly.
- **Migrating an existing SQLite Blank store to PostgreSQL** (e.g. Railway volume → Railway Postgres + S3/R2):
  1. Keep `BLANK=/data/blank.sqlite` set while taking a clean copy of `blank.sqlite` (and `files/` if moving to S3/R2).
  2. Run `bun run blank:to-postgres blank.sqlite ./pg-export [--files-from ./files] [--schema public]`, with
     `DATABASE_URL` set in its environment (an argument could be read by any program on the machine): it copies `member`, `catboat_link` (preserving IDs and `LINK_KEY`-sealed tokens), `catboat_account`, `catboat_auth`,
     `catboat_session`, `catboat_file`, `catboat_trail`, each member's cells, sources and credentials (sealed as they are,
     so `LINK_KEY` stays the same), and all app tables + rows + FKs + indexes + sequences; uploads
     files to `Bun.s3` when `S3_BUCKET` is set (or `--files-to <dir>`); and exports live `*.js`, `*.css`, `*.needs.json`,
     `places.json`, original `sqlite-sql/*.sql`, and `MIGRATE.md` to `./pg-export`. An app's whole numbers become
     `bigint`, as wide as SQLite's; a NUL character, which PostgreSQL keeps in no text, is taken out; and a value its
     column's type can't hold stops the move, which leaves nothing. What it changed or leaves behind, undo steps among it, it says in `warnings` and `MIGRATE.md`.
  3. Unset `BLANK` (keeping `ROOT_TOKEN`, `WRITER_TOKEN`, `LINK_KEY`, `DATABASE_URL`, and `S3_*`) so Blank boots on
     PostgreSQL with every existing member and agent link working immediately. A `LINK_KEY` said for the first time here
     seals them as it starts; one the links weren't sealed with stops the start.
  4. Translate `./pg-export/sqlite-sql/*.sql` to PostgreSQL in `./pg-export/*.sql` (using [postgres.md](postgres.md)),
     push with `bun run blank:in <writer-door> ./pg-export "PostgreSQL views and triggers"`, verify in Preview against
     the migrated rows, and click Approve.
