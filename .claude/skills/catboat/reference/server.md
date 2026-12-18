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
forward(db)("an item may hold a file", () => { /* a change to a table, once (Steps) */ });
const { s } = app(db, sql);                                  // the app's SQL inside who's in, then catboat
if (!db.query(`select 1 from employee`).get()) db.run(data); // a new store's rows, once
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
- Run steps (`forward`) between `database` and `app`, because they change the tables the SQL then reads.
- Put a new store's rows in after `app`, which made their tables.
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

Each doc's view and its triggers are made again at each start. The tables are not. A change to a table that holds rows
is a step: named, run once on every store, and recorded in `catboat_forward`:

```ts
forward(db)("an item may hold a file", () => {
  if (has(db, "item") && !has(db, "item", "file")) db.run(`alter table item add column file`);
});
```

- Every step runs once on every store, including a fresh store, in order. Guard a step with `has()` where a table is
  also made by `create table if not exists`, so it does nothing when that shape is already present.
- A store `database` opens, a step, and an assembly's steps on the store or its copy, have `legacy_alter_table`
  off, so a rename checks every view on a Mac as it does on Linux. A step that renames a table drops the views that
  read it first, as `src/assemblies.ts`' own steps do.
- Try a step on a copy of an old store before it goes live.
