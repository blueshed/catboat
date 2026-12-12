# Deferred: parameterized queries

Written down while `src/` is small, and not built until a real app hits it.

## 1. What `doc_` views already cover

`lightsail` asks one thing of an app: a SQLite view `doc_<name> (who, doc, kind, key, fields)` for
each kind of doc, queried one person and one doc at a time (`where who = ? and doc = ?`). That
already covers two kinds of filtered reads with no new concept:

- **Named buckets:** `orders/open`, `orders/today`, `kitchen` — fixed `where` clauses inside the
  SQL view.
- **Resource-addressed docs:** `order/12`, `table/4`, `list/1`, `spec/1` — the `doc` string _is_
  the parameter, because the SQL view can enumerate every finite resource that exists.

Two existing todos sit right at this edge:

- **Todo 14 (`examples/lists/lists.sql`):** `doc = 'list/' || id` can't always be pushed into an
  index on `id` (expression indexes help for child tables; keeping it inside the SQL view matches
  `docs/spec.md`'s rule).
- **Todo 26 (`src/lightsail.ts`):** the open list or spec is named after `#`, which the server
  never sees. Moving it into the URL path (`/list/1`, `/order/12`) lets `s.page()` fill it on the
  server too.

## 2. Where a SQL view hits its wall

**Arbitrary query parameters** — free-text search (`?q=oat`), date ranges
(`?from=2026-12-01&to=2026-12-08`), sorting, or pagination (`?limit=20&offset=40`).

A SQL view has to produce every valid `doc` value before `where doc = ?` filters it. It can
enumerate every `order/12` in the table; it cannot enumerate every possible `(q, from, to)` tuple.

## 3. Three shapes, when an app actually needs it

1. **Keep `lightsail` for named live docs; serve ad-hoc reads beside it.**
   A plain `Bun.serve` route (`GET /search?q=…`, gated by `s.who(req.cookies.get("link"))`) runs a
   parameterized SQLite query and returns JSON or HTML.
   - **Pro:** zero growth in `src/`; one-off searches and reports don't add live diff cost to
     `heard` (todo 12).
   - **Con:** not live over the WebSocket, and not automatically exposed through `door.ts`.

2. **Keep the viewer's filter in SQL.**
   A `filter` row per `who` (e.g. `q = 'oat'`), written like any other thing; a `search` doc joins
   against `who`'s filter row (`where name like '%' || f.q || '%'`).
   - **Pro:** pure `lightsail`, zero changes to `src/`, live updates and SSR included.
   - **Con:** shared across a viewer's open tabs unless scoped per tab, and every write re-evaluates
     the search while it's open.

3. **Parameterized doc queries.**
   Allow named parameterized queries alongside `doc_` SQL views, keyed by `(who, doc, params)` —
   e.g. `open(me, "orders", { status: "open", since })`.
   - **Pro:** solves arbitrary parameters directly, and pairs naturally with URL-path SSR
     (todo 26).
   - **Con:** breaks `docs/spec.md`'s rule (each doc is a `doc_` SQL view, with nothing declared
     beside it); requires parameter validation, canonical keying in `heard`, and bounds against a
     client opening many distinct parameterized queries (raising `todo 12` write cost).

## 4. When to revisit

Not yet. `lists`, `spec`, `cafe` (`menu`, `orders`, `order/<id>`, `order`, `kitchen`, `members`),
and `northwind` all live inside §1. Revisit when a real story needs live free-text search,
arbitrary date-range filtering, or paginated history.

---

# Addendum (9 Dec 2026): what else was weighed against PocketBase

Peter asked what would change the answer to "how is this not PocketBase?". Eight things were named.
Four are built: the trust network as something an app takes (`lightsail/members`), links sealed at
rest with an end (`lightsail/seal`), files (`lightsail/files`), and migrations
(`lightsail/forward`). These are the remaining four, written down and not built. Where a todo
already says it, the todo is named.

## A. A write's cost that doesn't grow with what's open (todos 12, 14)

After every write each open doc is asked again, and one list open on a thousand pages is still
re-read person by person.

1. **Derive reach from the `doc_` SQL views (DBSP delta rules).**
   From a view's own joins and a changed row (from row triggers), compute which open docs the write
   could have touched, and ask only those.
   - **Pro:** nothing declared beside the SQL view (holds `docs/spec.md`'s rule), so nothing to
     drift out of step.
   - **Con:** compiling delta queries from arbitrary SQL views is real machinery in `src/`.
2. **SQLite says what was written.**
   Bun's `db.onUpdate` (or triggers) names the tables a write changed; a doc's tables are read once
   from `explain` of its query.
   - **Pro:** nothing for the app to say, and much smaller than full delta compilation.
   - **Con:** by table, not by row: a tick of milk still asks every open list.

Ruled out by `docs/spec.md`'s rule: asking the app to declare reach beside its SQL views (tried
with `reach_<table>` and undone on 11 Dec — see todo 12), or splitting `doc` into a name and key
column (see todo 14).

**When:** an app with more than a few hundred pages open at once, or a doc that many share.

## B. May I, asked beforehand (todos 2, 10, 50)

A refusal is a trigger's, in words, so a page learns it by trying, and an agent by guessing. The
apps answer it one field at a time (`mine`, `yours`), which the stylesheet reads.

1. **Go on saying it in the body.** A field for each thing a page would hide.
   - **Pro:** nothing new; it is already how × is offered only to who may.
   - **Con:** said twice, once in the SQL view and once in the trigger, and they can part.
2. **Try it, and take it back.** A write made inside a savepoint that is rolled back answers
   whether it would be refused, and why (the direction recorded in todos 2, 10, and 50).
   - **Pro:** said once: the trigger is the answer, holding `docs/spec.md`'s rule.
   - **Con:** extra work for each button; and "would this be refused" depends on what's written.

Ruled out by `docs/spec.md`'s rule: a `may` column on the SQL view repeating trigger rules.

**When:** an agent spends real turns on refusals, or a page shows buttons that only refuse.

## C. A record of who changed what, and by which hand (todo 6)

A write keeps no trace. An agent has a `who` of its own (`agent/<id>`), so the SQL view knows the
hand, and nothing writes it down. PocketBase doesn't have this either, so it would be a lead, not a
catching up.

1. **`lightsail` keeps a log.** One row a write: when, who, the doc, the kind, the id, and what was
   told. Kept after the write, in the same transaction.
   - **Pro:** every app has it, and nothing can write around it.
   - **Con:** it grows for ever unless something trims it; and a body may hold what shouldn't be
     kept twice.
2. **The app keeps its own**, in its triggers, where it matters (an order's status, say).
   - **Pro:** only what's wanted, in the app's words.
   - **Con:** forgotten once, it isn't there; and the trust network's own writes would want it too.

A log is also a doc: who may read it is the SQL view's to say, as with anything.

**When:** agents write to something that matters after the fact (money, an order, a decision).

## D. Something to start from

It is `private`, `0.0.0`, and starting a new app outside this repo still means cloning it. Whoever
chooses between this and PocketBase weighs that against a single binary and a dashboard.

1. **Publish it** (`bun add lightsail`): the exports are already said in `package.json`.
2. **`bun create`**, a template for a new app outside this repo.

Not weighed: an admin screen, or a REST API for each table. Those would make it a smaller
PocketBase. The store is one file, and SQLite's own tools read it (its links apart, when sealed).

**When:** somebody other than Peter is to build on it.

---

# Addendum (12 Dec 2026): external side effects and background work (todo 25)

A write in lightsail is local and synchronous: SQLite triggers never call out over the network, and
an assembly in `blank` intentionally carries no server-side scripts, secrets, or outbound HTTP.

When an app needs external side effects — payments, email, webhooks, retries on transient `503`s,
or waking an agent when it is its turn (todo 25) — the boundary is an **outbox**:

1. **The write records intent in the store** (e.g. a row with `status = 'pending'`), committed
   atomically like any other write.
2. **An external actor performs the call** — a `Bun.serve` route or background worker in a static
   app, or an AI agent through the MCP door — handles retries and transient failures outside
   SQLite, and writes the outcome back into the store (`status = 'done'` or `'failed'`) as an
   ordinary write.

What is deferred is a built-in notification or webhook hook so lightsail itself can wake a worker
or an agent when a doc changes, instead of polling or waiting for a person to say go.

**When:** a real app needs unattended retries, scheduled work, or agents woken automatically on a
write.
