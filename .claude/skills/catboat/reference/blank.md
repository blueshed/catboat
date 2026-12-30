# Grown from blank

## Contents

- [What blank is](#what-blank-is)
- [Starting it](#starting-it)
- [The steps, for an assembly](#the-steps-for-an-assembly)
- [Writing one from files](#writing-one-from-files)
- [Its page](#its-page)
- [An app with assemblies](#an-app-with-assemblies)
- [Blank on PostgreSQL](#blank-on-postgresql)
- [Moving a Blank from SQLite to PostgreSQL](#moving-a-blank-from-sqlite-to-postgresql)

What an assembly may hold, by name, and how each file is written is `src/assemblies/assemblies.md`'s. The MCP endpoint serves it in
`read_instructions`: call that first. What happens to one from writing to approval is `docs/spec.md`'s (The building loop).
Shown working in `examples/assemblies/due/` and `tests/blank/due.test.ts`.

## What blank is

Blank (`examples/blank/`) is a database with members in it and a page with nothing on it. An app grows from it by assemblies: an
agent writes one through the MCP endpoint (`add_thing` on `assemblies`), and it is live when a person approves it. An agent never
approves one, and never clicks Approve.

## Starting it

- `bun run blank` starts it on `examples/blank/blank.sqlite`, at port 3433. It prints two addresses: the owner's sign-in link
  (`/in/foo`), and the MCP endpoint of an agent's link that the owner has from the start (`/mcp/<token>`). Tell neither to anyone
  but the person.
- `BLANK=:memory:` gives it a database that is gone when it stops. `PORT` is its port. `.env.example` has the rest.
- `bun run blank` starts again whenever a file changes, and an in-memory database is then empty. For a walk that must last, use
  `bun examples/blank/main.ts`.
- In a test: `blank(file, options)` (`catboat/blank`), with `port`, `root`, `secret`, `store`, `writer` (the agent's token),
  `trail`, `undo`, `max`, `signIn` and `compute`. It answers `{ db, server, s, writer }`.
- To call the endpoint, `callTool(door, name, args)` in `examples/assemblies/door.ts` does it. What it sends is
  `docs/guide.md`'s (The MCP endpoint).

## The steps, for an assembly

SKILL.md's steps are for an app in this repository. An assembly takes them so:

- **1, the map**: as for any app.
- **2 and 3, the query and the triggers**: every `.sql` file in an assembly is a run-once migration (recorded in
  `catboat_forward`), holding tables, indexes, `alter table`, seed rows, views, triggers, and (on PostgreSQL) functions together.
  Nothing it makes is dropped or rebuilt on approval or server restart; later changes are new `.sql` migrations.
- **4, the rules**: tried on a copy when it is written (`tested`, `fails`), and walked in Preview. Each person's Preview is a copy
  of their own. So walk a rule between two people once it is approved, in a blank of its own (`BLANK=:memory:`), never in a
  database anyone uses.
- **5 and 6, members and the server**: blank's own. The owner approves (its view `approvers`).
- **7, the page**: `home-page.js`, its web components, and its `.css`.
- **8, the page test**: Preview. It is the page as it will be, on the copy: its forms submit and its dialogs answer. Members can
  be read there. Members and assemblies can't be written there, and it says so.
- **9, the walk**: Preview at a desk's width and a phone's, then, once approved, as each person.

## Writing one from files

An assembly kept as files is a folder. `examples/assemblies/due/` is one, a day for each job, on the app in `src/assemblies/assemblies.md`:

| Name | What it is |
| --- | --- |
| `due.sql` | a migration run once: adds `due` to `job`, drops and recreates `doc_jobs` and its triggers with the day in them |
| `a-job.js` | the app's own web component, whole, with the day to set |
| `due.css` | where the day stands, at a desk and on a phone |
| `due.md` | what an agent is told of it, and, in its first sentence, the person who approves it |

- It holds what changes, and nothing else of the app. A live `.js`, `.css`, `.md` or `.needs.json` file takes the place of the
  live one of its name: where that has been changed since, read it at the endpoint (`read_doc` of `code`) and change that.
  `code` also shows the live database schema directly (`a-table`, `a-view`, `a-trigger`, `a-function`).
- `bun run blank:in <endpoint> <folder> [says]` writes a folder in, as one assembly. Its `.md` goes in by its own name, read by
  `read_instructions` beside what is told already. A stylesheet it imports from beside it (`@import "../../columns.css";`) goes in
  by its own name, where the app has none of that name. Where the Blank is on PostgreSQL, a file in the folder's `postgres/`
  goes in place of the one of its name.
- An assembly that adds to another's page imports what that page exports (`words.js` has `register` from Desktop's, `tasks.js`
  `listsPage` from Lists'). Where the page is another's, its trial fails and says so.
- The others are in `examples/assemblies/index.md`, with what each is to be read for, and Blank's MCP endpoint serves every one
  of them as `example/<name>` in `read_instructions` (with its routes, tables, docs, components and needs worked out from its
  code, and PostgreSQL overrides when running on PostgreSQL). Lists alone is written from an app in code, by
  `examples/assemblies/lists.ts`.
- `bun run blank:out <database> <folder>` takes what is live in a Blank out to a folder, a file for each name. A Blank with a
  migration in it is refused, as those ran once on the tables of their time.

## Its page

- It says a refusal itself, in `#no`, until a write goes through. `<catboat-doc>` and `<the-members>` are loaded already, and so
  is `catboat/page.css`.
- Its corner has the assemblies that wait, the members, and in the avatar's panel each member's Compute, Credentials and Needs. A
  page that places `<the-members>` itself takes away the corner's.
- For a day after one is approved, each browser is shown what it says, once.
- Until anything is approved, whoever has a link for an agent is shown the command that gives Claude its endpoint.
- The owner is "Root" until they, or a migration, change it.

## An app with assemblies

Blank's server is `examples/blank/server.ts`. What makes an app one that grows:

```ts
const migrations = { blank: "create view if not exists approvers (member) as select 1;" }; // who approves: the first member
const { s, door } = app(db, migrations, {
  assemblies: true,
  agent: { name: "Writer", token: process.env.WRITER_TOKEN },
  mcp: true,
  compute: true,
  undo: true,
  files: store,
});
Bun.serve({ port, routes: { ...pages, ...s.routes }, websocket: s.websocket });
```

- `assemblies: true` puts what is live of them round the app's SQL, their scripts and styles in `s.routes`, and their Preview at
  an agent's endpoint. With it, `mcp: true` tells an agent how an assembly is written.
- `agent` is a link for an agent of the first member's, and `door` its endpoint, `/mcp/<token>`. With no `token`, it is the first
  of their agents' links that still opens, or a new one.
- An app that already has a doc named `cells`, `credentials` or `needs` starts without compute, and logs why. An agent is then told
  so, and an assembly that needs compute is refused.

## Blank on PostgreSQL

Blank starts there where `POSTGRES_URL` or `DATABASE_URL` is set and `BLANK` isn't. All of Blank works there, over several
servers, with no need for a person to stay with one. An app that starts it for itself says:

```ts
import { SQL } from "bun";
import { ROOT } from "catboat/app";
import { folder } from "catboat/files";
import { blankPostgres } from "catboat/blank/postgres";

const { server, writer, stop } = await blankPostgres(new SQL(process.env.POSTGRES_URL!), {
  root: ROOT,
  secret: process.env.LINK_KEY ?? "",
  store: process.env.S3_BUCKET ? Bun.s3 : folder(process.env.FILES ?? "./files"),
  schema: process.env.POSTGRES_SCHEMA || "public",
  trialSql: process.env.POSTGRES_TRIAL_URL ? new SQL(process.env.POSTGRES_TRIAL_URL) : undefined,
});
```

**An assembly with SQL needs a role of its own to be tried as**, whose address is `POSTGRES_TRIAL_URL`. Without it, an assembly
of scripts and styles alone is tried, and one with SQL is refused.

```sql
create role catboat_trial login password '…' nosuperuser nocreatedb nocreaterole noinherit;
grant connect on database <db> to catboat_trial;
```

- The role may have no rights but its own, or it is refused: in no other role, making no role or database, and with none on the
  app's schema, or on another's tables, sequences or `security definer` functions, given to it or to `public`. Before
  PostgreSQL 15 that asks for `revoke create on schema public from public`.
- An assembly's SQL is read before it is tried, and refused where it holds `do`, `execute`, `set schema`, `set_config`, a role or a
  `search_path`, a function's own settings, advisory locks, `notify`, files, other databases or schemas, a `pg_…` name (but
  `pg_typeof`, `pg_trigger_depth` and `pg_get_serial_sequence`), `U&"…"`, or a function that makes anything but a `temp` table.
- That reading is only a second look, as a name put together while it runs isn't seen. What protects the app is the role's rights,
  and the person who approves.

An agent is given PostgreSQL's SQL by `read_instructions`, and [PostgreSQL in CatBoat](postgres.md) as its reference `postgres`.

## Moving a Blank from SQLite to PostgreSQL

The PostgreSQL schema must have no members yet. The Blank stays on SQLite until step 3.

1. Take a clean copy of its database (`docs/guide.md`, Backing up a database), and of its files if they move to a bucket. What
   anyone writes after the copy isn't moved.
2. From a checkout of catboat at the Blank's version, with `DATABASE_URL` in the environment, where no other program can read it:

   ```bash
   bun run blank:to-postgres blank.sqlite ./pg-export --files-from ./files
   ```

   - It copies the members, links, accounts, sessions, files, trail, each member's cells, sources and credentials, and every
     table of the app with its rows, foreign keys, named checks and indexes. Links and credentials stay encrypted as they are.
   - The files go to `S3_BUCKET`, or to the folder that `--files-to` says. `--schema` is `public` unless said.
   - A whole number's column becomes `bigint`. A NUL character is taken out. A value that its new column can't hold stops the
     move, and nothing is kept of it.
   - The app's scripts, styles, words (`.md`) and needs go to `./pg-export`, its SQL to `./pg-export/sqlite-sql`, and what was changed or left
     behind (undo's steps, assemblies that waited) is listed in `./pg-export/MIGRATE.md`. Read that.
3. Start Blank with `BLANK` unset, and `ROOT_TOKEN`, `WRITER_TOKEN` and `LINK_KEY` as they were. Every member's and agent's link
   works at once. The app's page and docs come back with step 5.
4. Write each file of `./pg-export/sqlite-sql` again for PostgreSQL, in `./pg-export` ([PostgreSQL in CatBoat](postgres.md)).
   Leave out `tables.sql`: the tables are there.
5. `bun run blank:in <endpoint> ./pg-export "PostgreSQL views and triggers"`, walk it in Preview against the moved rows, and
   approve it.
