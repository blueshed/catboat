# Deferred: parameterized queries

Written down while `src/` is small, and not built until a real app hits it.

## 1. What the single `document` view already covers

`simple` asks one thing of an app: a SQLite view `document (who, doc, kind, id, body)`, queried one
person and one document at a time (`where who = ? and doc = ?`). That already covers two kinds of
filtered reads with no new concept:

- **Named buckets:** `orders/open`, `orders/today`, `kitchen` — fixed `where` clauses inside the
  view.
- **Resource-addressed documents:** `order/12`, `table/4`, `list/1`, `spec/1` — the `doc` string
  *is* the parameter, because the view can enumerate every finite resource that exists.

Two existing todos sit right at this edge:

- **Todo 14 (`example/lists.sql`):** `doc = 'list/' || id` can't always be pushed into an index on
  `id` (expression indexes help for child tables; splitting `doc` into a name and a key would let
  SQLite search directly).
- **Todo 26 (`src/simple.ts`):** the open list or spec is named after `#`, which the server never
  sees. Moving it into the URL path (`/list/1`, `/order/12`) lets `s.page()` fill it on the server
  too.

## 2. Where the single view hits its wall

**Arbitrary query parameters** — free-text search (`?q=oat`), date ranges
(`?from=2026-12-01&to=2026-12-08`), sorting, or pagination (`?limit=20&offset=40`).

A SQL view has to produce every valid `doc` value before `where doc = ?` filters it. It can
enumerate every `order/12` in the table; it cannot enumerate every possible `(q, from, to)` tuple.

## 3. Three shapes, when an app actually needs it

1. **Keep `simple` for named live documents; serve ad-hoc reads beside it.**
   A plain `Bun.serve` route (`GET /search?q=…`, gated by `s.who(req.cookies.get("link"))`) runs a
   parameterized SQLite query and returns JSON or HTML.
   - **Pro:** zero growth in `src/`; one-off searches and reports don't add live diff cost to
     `heard` (todo 12).
   - **Con:** not live over the WebSocket, and not automatically exposed through `door.ts`.

2. **Keep the viewer's filter in SQL.**
   A `filter` row per `who` (e.g. `q = 'oat'`), written like any other thing; a `search` document
   joins against `who`'s filter row (`where name like '%' || f.q || '%'`).
   - **Pro:** pure `simple`, zero changes to `src/`, live updates and SSR included.
   - **Con:** shared across a viewer's open tabs unless scoped per tab, and every write re-evaluates
     the search while it's open.

3. **Parameterized document queries.**
   Allow named parameterized queries alongside (or instead of) the single view, keyed by
   `(who, doc, params)` — e.g. `open(me, "orders", { status: "open", since })` or a `(kind, key,
   params)` split.
   - **Pro:** solves arbitrary parameters and todo 14 together, and pairs naturally with URL-path SSR
     (todo 26).
   - **Con:** breaks "one SQL view is the whole app"; requires parameter validation, canonical keying
     in `heard`, and bounds against a client opening many distinct parameterized views (raising
     `todo 12` write cost).

## 4. When to revisit

Not yet. Lists, spec, and the café (`menu`, `orders`, `order/<id>`, `order`, `kitchen`, `members`)
all live inside §1. Revisit when a real story needs live free-text search, arbitrary date-range
filtering, or paginated history.
