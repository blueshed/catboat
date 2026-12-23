# The server

## Contents

- [The order](#the-order)
- [Pages](#pages)
- [MCP and files](#mcp-and-files)
- [Compute](#compute)
- [A database](#a-database)
- [Migrations](#migrations)
- [PostgreSQL](#postgresql)

Shown working in `examples/northwind/server.ts`, and in `examples/lists/server.ts` with a secret, files and a migration.

## The order

```ts
const db = database(file);                                    // catboat/app: the SQLite database, one server's alone
const step = forward(db);
const existing = has(db, "employee");
step("northwind tables", () => {                              // tables & indexes, once (Migrations)
  db.run(SECRET ? tables : plain(tables));
  if (existing) record(db, "northwind seed");                 // existing database (even empty): never re-seed
});
const { s } = app(db, sql, { mcp: words });                  // views & triggers inside members, then catboat + MCP
step("northwind seed", () => {                               // a genuinely new database's rows, once
  db.run(data);
});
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

- `database`, `app` and `dev` are `catboat/app`'s. `app` calls `members`, then `catboat`, and optionally wires
  `trail`, `files`, and `mcp` into `s.routes`, reading `ROOT_TOKEN` and `LINK_KEY` unless told them:
  `app(db, sql, { root, secret, owner, signIn, trail, files, mcp, compute, undo, preview, guestLinks, publicFiles, session })`.
- Run table-creation and schema-change migrations (`forward`) between `database` and `app`, because they create or
  update the tables the views and triggers in `sql` read.
- Put a genuinely new database's seed rows in a `forward` migration after `app` (when `member` 1 and `encrypt()` are
  ready). Record the seed migration atomically inside the tables migration when the table already existed before
  upgrading, so an existing database whose starter rows were deleted is never re-seeded, while a failed fresh seed still
  retries on the next start.
- Every-start `sql` (string or callback) holds only persistent views and triggers (tables, indexes, temp views or
  triggers, and DML are refused at startup).
- Import the SQL and the `.md` as text: `import sql from "./northwind.sql" with { type: "text" }`.

## Pages

- `s.page(path, html, { fresh, guest, without })` gives the routes for one page. Each `<catboat-doc doc>` in it arrives
  filled with that doc's things, for whoever opens it.
- `fresh: dev` reads the page again at each request. Without it, the page is read once.
- `guest: true` is a page opened by `?link=…`: a customer's page (`<catboat-doc guest>`). It comes in by that link
  first, by the browser's own link (its cookie) when the address has none, and never sets the cookie. It has its own
  websocket, sends no referrer, and automatically enables `?link=…` auth on `files()` unless overridden.
- `without` is a selector: what it finds in the page is left out as it is served, for what this app hasn't. Blank marks
  what its page has for compute `data-compute`, and leaves it out where compute is off.
- `s.routes` is `/in/:link` (signs a browser in by a sign-in link, then goes to `/`), `/out` (signs it out; POST,
  from the page), `/live` (the page's websocket), plus `/file/:name` and `/mcp/:token` when `files` or `mcp` are passed
  to `app()`.

## MCP and files

- Pass `mcp: words` to `app()` (or mount `...mcp(s, words)` from `catboat/mcp`, which exposes `/mcp/:token`): `words`
  is the app's `.md` as text.
- Pass `files: { store, max }` to `app()` (or spread `...files(s, store, { max })`), with `folder(path)` or a bucket as
  the store. A file is at most 8 MiB unless `max` (in bytes) says otherwise; for `blank()`, pass
  `blank(file, { port, root, store, writer, trail, undo, max, signIn })`. Passing both `files` and `mcp` to `app()` wires
  `paths(s)` automatically so agents can keep files.
- A field holds a file by its name. Check it on the table, as lists' `item.file` is checked.

## Compute

- Pass `compute: true` to `app()` for each member's cells, as the docs `cells`, `cells/<id>`, `cells/*` and `credentials`:
  values, and formulas over other cells, kept in the database, worked out in the write that changes what they read,
  and shared between members. The server runs each member's sources (cells under `sources/`: a cron, a bag, a fetch,
  a doc or a post) from when it starts, and keeps their credentials for their fetches and posts, sealed as links are (encrypted with
  `secret`, as given without one). `compute: { timers, net }`
  runs them on a test's own clock and net. `blank()` passes it, with `yields: true`: an app with a doc of its own that
  compute says too (`cells`) starts without compute and logs why, where `compute: true` refuses to start. What `app()`
  gives says whether it is on (`compute`). `postgresApp()` takes and gives the same, and one of its servers runs the
  sources for all.
- A page and an agent at the MCP endpoint read and write them as any doc. With `preview`, a draft's page in Preview
  writes its copy's cells, and its formulas are worked out there.
- A page may place `<the-cells>`, `<the-credentials>` and `<the-needs>`, the member's panels (`catboat/the-cells`,
  `catboat/the-credentials`, `catboat/the-needs`), opened by `show()`, as blank's page does from the avatar's panel.
  `<the-cell name="guests">` (`catboat/the-cell`) is one cell's card, anywhere in a page. Each is in the page's import map, as blank's `index.html` has them. `<the-needs>` asks for a credential by a
  bubbling `credential` event, which the page answers with `credentials.give(e.detail)`.
- How it works is `docs/guide.md`'s Compute.

## A database

- Each example keeps its SQLite database beside its code unless an environment variable says where (`NORTHWIND`,
  `LISTS`). Each runs on a port of its own (Northwind 3460, lists 3430), unless `PORT` says otherwise.
- `ROOT_TOKEN` is the owner's sign-in link token. The examples use `foo` on your own machine. With
  `NODE_ENV=production` it must be given, or the server stops.
- Never print or commit a database file, its tokens, or `ROOT_TOKEN`.

## Migrations

Each doc's view and its triggers are dropped and made again at each start. Tables, indexes, schema changes, and
initial seed rows are never in every-start SQL — each is a run-once migration, named, run once on every database, and
recorded in `catboat_forward`:

```ts
const step = forward(db);
step("an item may hold a file", () => {
  if (has(db, "item") && !has(db, "item", "file")) db.run(`alter table item add column file`);
});
step("lists tables", () => {
  db.run(tables);
});
```

- Every migration runs once on every database, including a fresh one, in order. Guard pre-0.4 legacy migrations with
  `has()` so they do nothing on a fresh database or when that shape is already present.
- A database `database` opens, a migration, and an assembly's migrations on the database or its test copy, have
  `legacy_alter_table` off, so a rename checks every view on a Mac as it does on Linux. A migration that renames a table
  drops the views that read it first, as `src/assemblies.ts`' own migrations do.
- Test a migration on a copy of an old database before it goes live.

## PostgreSQL

Multi-replica apps run on PostgreSQL through `catboat/postgres` using Bun's built-in `SQL` client (zero extra packages):

```ts
import { SQL } from "bun";
import { dev, ROOT } from "catboat/app";
import { folder } from "catboat/files";
import { postgresApp } from "catboat/postgres";

const sql = new SQL(process.env.POSTGRES_URL ?? process.env.DATABASE_URL!);
const schema = process.env.POSTGRES_SCHEMA || "public";
await sql.begin(async (tx) => {
  await tx.unsafe(`create schema if not exists "${schema}"; set local search_path to "${schema}"`);
  await tx.unsafe(tablesSql);                                 // run-once DDL / idempotent schema setup, in that schema
});
const { s, stop } = await postgresApp(sql, viewsSql, {
  root: ROOT,
  secret: process.env.LINK_KEY ?? "",
  schema,
  files: { store: process.env.S3_BUCKET ? Bun.s3 : folder(process.env.FILES ?? "./files") },
  trail: process.env.TRAIL === "1" ? { keep: { rows: 1000, days: 90 } } : false,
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

- **Version**: PostgreSQL 16 or later.
- **Connection pool**: `LISTEN`/`NOTIFY` requires a direct Postgres connection or session-mode pooler (not transaction-mode
  PgBouncer). `postgresApp` keeps a dedicated listener connection alongside the query pool.
- **Reads and writes of the server's own** wait for the database: `await s.readAsync(me, doc)` and
  `await s.writeAsync(me, message)`. `s.read` and `s.write` are SQLite's, and throw here.
- **SQL dialect**: write `tablesSql` and `viewsSql` in PostgreSQL syntax — see [PostgreSQL in CatBoat](postgres.md).
- **Files across replicas**: set `S3_BUCKET` (plus `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`,
  `S3_SECRET_ACCESS_KEY`) so `Bun.s3` shares uploads across instances, or `GCS_BUCKET` for `gcsFileStore`.
  One instance sweeps at a time.
- **`LINK_KEY`**: stays inside Bun (never passed to PostgreSQL); `postgresMembers` seals links in-process before writing
  to `catboat_link` and unseals them on read. Links kept before there was one are sealed at the next start, and a start
  whose `LINK_KEY` is missing, or isn't the one they were sealed with, stops.
- **Shutdown**: call `stop()` on `SIGINT`/`SIGTERM` so the `LISTEN` client, presence heartbeats, and file sweep timers
  close cleanly.
