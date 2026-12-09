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

---

# Addendum (9 Dec 2026): what else was weighed against PocketBase

Peter asked what would change the answer to "how is this not PocketBase?". Eight things were named.
He chose three, and they are built (CHANGELOG, 9 Dec): the trust network as something an app takes,
links sealed at rest with an end, and files. These are the other five, written down and not built.
Where a todo already says it, the todo is named.

## A. A write's cost that doesn't grow with what's open (todos 12, 14)

After every write each open document is asked again, and one list open on a thousand pages is two
thirds of a second a write. The view alone can't say which documents a write could have touched.

1. **The app says what a document reads.** A table, or a comment the start reads:
   `list/<id>` reads `item`, `share`, `list`. A write to `item` asks only those.
   - **Pro:** small in `src/`; the bench would show it at once.
   - **Con:** a second thing to keep true beside the view; wrong, a page silently hears nothing.
2. **SQLite says what was written.** Bun's `db.onUpdate` (or the triggers) names the tables a write
   changed; a document's tables are read once from `explain` of its query.
   - **Pro:** nothing for the app to say, so nothing to get wrong.
   - **Con:** by table, not by row: a tick of milk still asks every open list. Row-level needs
     shape 1, or the name and key as two columns (todo 14, and §3.3 above).
3. **Split `doc` into a name and a key** (todo 14). Not the whole answer, but it makes each ask
   cheap, and it is what parameterized documents (§3.3) want too.

**When:** an app with more than a few hundred pages open at once, or a document that many share.

## B. Changing the tables beneath, with data in them

The view and its triggers are made anew at each start, so they are never out of step. The tables
aren't: `create table if not exists` leaves an old one as it was. Three stores have been brought
forward by hand so far (links renamed, links sealed, an item's `file`), each a few lines in the
example's server or in `members`, each with its own test.

**Built, the same day** (shape 2, by name not number): Peter, on reading this, "you had discussed
migrations but have not considered implementing and so now spec and cafe are cul-de-sacs".
`lightsail/forward`: a step is named, run once, and kept with its record; an app's steps and the
members' are each in their own order, and where one must come before the other the app says so by
when it asks. Spec's and the café's old stores are brought forward by it. What follows is as it was
written.

1. **Keep doing it by hand**, where it is needed, tested against a store as it was.
   - **Pro:** nothing in `src/`; each is read where it applies.
   - **Con:** nothing says which have run, so each must ask the store what it looks like.
2. **Numbered steps.** `pragma user_version`, and a list of SQL, each run once in order.
   - **Pro:** dull, and known to work; what a store has had is a number.
   - **Con:** an app's steps and `members`' own would need one order between them.

**When:** the second app that is deployed, or the first step that can't be told from the store's shape.

## C. May I, asked beforehand (todos 2, 10)

A refusal is a trigger's, in words, so a page learns it by trying, and an agent by guessing. The
apps answer it one field at a time (`mine`, `yours`), which the stylesheet reads.

1. **Go on saying it in the body.** A field for each thing a page would hide.
   - **Pro:** nothing new; it is already how × is offered only to who may.
   - **Con:** said twice, once in the view and once in the trigger, and they can part.
2. **A column on the view**, `may`: what a write of this thing could be (`change`, `delete`).
   The door says it with each thing; the page hides by it.
   - **Pro:** one place a page and an agent both look.
   - **Con:** still said twice; and it can't say which fields, or which values.
3. **Try it, and take it back.** A write made inside a transaction that is rolled back answers
   whether it would be refused, and why.
   - **Pro:** said once: the trigger is the answer.
   - **Con:** a round trip for each button; and "would this be refused" depends on what's written.

**When:** an agent spends real turns on refusals, or a page shows buttons that only refuse.

## D. A record of who changed what, and by which hand (todo 6)

A write keeps no trace. An agent has a who of its own (`agent/<id>`), so the view knows the hand,
and nothing writes it down. PocketBase doesn't have this either, so it would be a lead, not a
catching up.

1. **`lightsail` keeps a log.** One row a write: when, who, the document, the kind, the id, and
   what was told. Kept after the write, in the same transaction.
   - **Pro:** every app has it, and nothing can write around it.
   - **Con:** it grows for ever unless something trims it; and a body may hold what shouldn't be
     kept twice.
2. **The app keeps its own**, in its triggers, where it matters (an order's status, say).
   - **Pro:** only what's wanted, in the app's words.
   - **Con:** forgotten once, it isn't there; and the trust network's own writes would want it too.

A log is also a document: who may read it is the view's to say, as with anything.

**When:** agents write to something that matters after the fact (money, an order, a decision).

## E. Something to start from

It is `private`, `0.0.0`, and an app begins by reading three examples. Whoever chooses between this
and PocketBase weighs an afternoon against a binary and a dashboard.

1. **Publish it** (`bun add lightsail`): the exports are already said in `package.json`.
2. **A first document, in ten minutes.** One file of SQL, one page, `members` taken, and a link
   to open it by: what the README says, done once from nothing.
3. **`bun create`**, a template that is that first document.

Not weighed: an admin screen, or a REST API for each table. Those would make it a smaller
PocketBase. The store is one file, and SQLite's own tools read it (its links apart, now sealed).

**When:** somebody other than Peter is to build on it.
