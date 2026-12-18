# The server

## Contents

- [The order](#the-order)
- [Pages](#pages)
- [The door and files](#the-door-and-files)
- [A store](#a-store)
- [Steps](#steps)

Shown working in `examples/northwind/server.ts`, and in `examples/lists/server.ts` with a secret, files and a step.

## The order

```ts
const db = database(file);                                    // catboat/app: the store, one server's alone
const step = forward(db);
const existing = has(db, "employee");
step("northwind tables", () => {                              // tables & indexes, once (Steps)
  db.run(SECRET ? tables : plain(tables));
  if (existing) record(db, "northwind seed");                 // existing store (even empty): never re-seed
});
const { s } = app(db, sql, { mcp: words });                  // views & triggers inside who's in, then catboat + MCP
step("northwind seed", () => {                               // a genuinely new store's rows, once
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
  `app(db, sql, { root, secret, owner, signIn, trail, files, mcp })`.
- Run table-creation and schema-change steps (`forward`) between `database` and `app`, because they create or update
  the tables the views and triggers in `sql` read.
- Put a genuinely new store's seed rows in a `forward` step after `app` (when `member` 1 and `encrypt()` are ready).
  Record the seed step atomically inside the tables step when the table already existed before upgrading, so an
  existing store whose starter rows were deleted is never re-seeded, while a failed fresh seed still retries on the
  next start.
- Every-start `sql` (string or callback) holds only persistent views and triggers (tables, indexes, temp views or
  triggers, and DML are refused at startup).
- Import the SQL and the `.md` as text: `import sql from "./northwind.sql" with { type: "text" }`.

## Pages

- `s.page(path, html, { fresh, guest })` gives the routes for one page. Each `<catboat-doc doc>` in it arrives
  filled with that doc's things, for whoever opens it.
- `fresh: dev` reads the page again at each request. Without it, the page is read once.
- `guest: true` is a page opened by `?link=…`: a customer's page (`<catboat-doc guest>`). It comes in by that link
  first, by the browser's own link (its cookie) when the address has none, and never sets the cookie. It has its own
  websocket, sends no referrer, and automatically enables `?link=…` auth on `files()` unless overridden.
- `s.routes` is `/in/:link` (signs a browser in by a person's link, then goes to `/`), `/out` (signs it out; POST,
  from the page), `/live` (the page's websocket), plus `/file/:name` and `/mcp/:token` when `files` or `mcp` are passed
  to `app()`.

## MCP and files

- Pass `mcp: words` to `app()` (or mount `...mcp(s, words)` from `catboat/mcp`, which exposes `/mcp/:token`): `words`
  is the app's `.md` as text.
- Pass `files: { store, max }` to `app()` (or spread `...files(s, store, { max })`), with `folder(path)` or a bucket as
  the store. A file is at most 8 MiB unless `max` (in bytes) says otherwise; for `blank()`, pass
  `blank(file, { port, root, store, writer, trail, max, signIn })`. Passing both `files` and `mcp` to `app()` wires
  `paths(s)` automatically so agents can keep files.
- A field holds a file by its name. Check it on the table, as lists' `item.file` is checked.

## A store

- Each example keeps its store beside its code unless an environment variable says where (`NORTHWIND`, `LISTS`).
  Each runs on a port of its own (Northwind 3460, lists 3430), unless `PORT` says otherwise.
- `ROOT_TOKEN` is the first member's link. The examples use `foo` on your own machine. With
  `NODE_ENV=production` it must be given, or the server stops.
- Never print or commit a store, its links, or `ROOT_TOKEN`.

## Steps

Each doc's view and its triggers are dropped and made again at each start. Tables, indexes, schema changes, and
initial seed rows are never in every-start SQL — each is a run-once step, named, run once on every store, and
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

- Every step runs once on every store, including a fresh store, in order. Guard pre-0.4 legacy steps with `has()` so
  they do nothing on a fresh store or when that shape is already present.
- A store `database` opens, a step, and an assembly's steps on the store or its copy, have `legacy_alter_table`
  off, so a rename checks every view on a Mac as it does on Linux. A step that renames a table drops the views that
  read it first, as `src/assemblies.ts`' own steps do.
- Try a step on a copy of an old store before it goes live.
