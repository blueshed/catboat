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
const { s } = app(db, sql);                                  // views & triggers inside who's in, then catboat
step("northwind seed", () => {                               // a genuinely new store's rows, once
  db.run(data);
});
Bun.serve({
  port,
  routes: {
    ...s.page("/", page, { fresh: dev }),
    ...s.page("/customer", customerPage, { fresh: dev, carried: true }),
    ...s.routes,
    "/mcp/:link": door(s, words),
  },
  websocket: s.websocket,
});
```

- `database`, `app` and `dev` are `catboat/app`'s. `app` calls `members` and then `catboat`, both with the same
  secret, and reads `ROOT_TOKEN` and `LINK_KEY` unless it is told them: `app(db, sql, { root, secret, said })`.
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

- `s.page(path, html, { fresh, carried })` gives the routes for one page. Each `<catboat-doc doc>` in it arrives
  filled with that doc's things, for whoever opens it.
- `fresh: dev` reads the page again at each request. Without it, the page is read once.
- `carried: true` is a page opened by `?link=…`: a customer's page. It comes in by that link first, by the
  browser's own link (its cookie) when the address has none, and never sets the cookie. It has its own websocket and sends no referrer.
- `s.routes` is `/in/:link` (signs a browser in by a person's link, then goes to `/`), `/out` (signs it out; POST,
  from the page) and `/live` (the page's websocket).

## The door and files

- `door(s, words)`: `words` is the app's `.md` as text.
- To keep files, spread `...files(s, store)` (the `/file/:name` route) into the routes, with `folder(path)` or a
  bucket as the store. A file is at most 8 MiB, unless you say: `files(s, store, { max })`, in bytes, or, where
  `blank()` starts the app, `blank(file, port, undefined, store, undefined, undefined, { max })`. Give the door
  `paths(s)` too, so an agent can keep one: `door(s, words, paths(s))`.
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
