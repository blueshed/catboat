# Café Spec — Proving `simple` Beyond Peer-to-Peer Lists

## 1. Purpose

The lists example proves `simple` for symmetric peers sharing flat documents. A **café** is the stress test for everything lists doesn't exercise:

- **Three user types, one anonymous:** Owner, Kitchen, and Customer (read-only via an unguessable receipt URL, no sign-in).
- **Asymmetric roles & workflow state machine:** Each step in an order's lifecycle belongs to a specific role and must happen in order.
- **Transactional inventory & derived totals:** Dish availability counts decrement atomically as items are ordered, refuse overselling, and restore on edit/cancel.
- **Nested display on one screen:** The Kitchen board shows active orders, each with its list of dishes and quantities.
- **Multiple UIs over one store:** Staff view (Owner / Kitchen) and a clean public Customer receipt page.

If `simple` runs this app cleanly with minimal library additions and clear SQL, the architecture generalizes beyond simple CRUD.

---

## 2. Actors & Access

| Actor        | Identity (`who`)      | How they enter                                            | What they can do                                                                                                   |
| ------------ | --------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Owner**    | `1` (first member)    | `/in/<token>` cookie (`ROOT_TOKEN`)                       | Edit menu & counts; take, edit, cancel, place, and mark orders paid; view kitchen & history; manage staff & agents |
| **Kitchen**  | `member.id` (invited) | `/in/<token>` cookie (invited by Owner)                   | Edit menu & counts; view kitchen queue; mark orders `preparing` and `ready`; rename self; replace own link         |
| **Customer** | anonymous (`0`)       | Direct URL `/receipt/<token>` (no cookie set or required) | Read live status and line items of that one receipt (`receipt/<token>`). Read-only                                 |
| **Agent**    | Owner's `member.id`   | `/mcp/<token>` (Owner's agent link)                       | Same documents and rules as the Owner through `door(s, words)`                                                     |

- **Single Owner (YAGNI):** There is one Owner (the first member, `ROOT_TOKEN`); everyone invited is Kitchen. Multi-owner support (role column, last-owner rules, peer removal) is deferred to `todo.jsonl` if ever needed.
- **Strict role separation:** The Owner intentionally cannot mark `preparing` or `ready` — proving asymmetric role enforcement is part of the test (a solo café would relax those two checks).
- **Sign-out:** Staff sign out via `POST /out` (same-origin checked), matching `example/`.

### Auth & Bounds for Anonymous Receipt Pages

Opening `/receipt/<token>` **must not** set or touch the `link` cookie, and the route answers with `referrer-policy: no-referrer` so following any link doesn't leak the token.

- The receipt page declares itself anonymous once at the page level (not per `<simple-doc>` element) and connects explicitly as anonymous.
- An Owner opening `/receipt/<token>` in another tab sees the exact public view (`who = 0`) while staying signed in as Owner on `/`; a customer with two orders can open both tabs at once.
- Opening `/` (the Staff app) without a valid `link` cookie never falls back to anonymous: `/live` closes the socket with `4401` and `"You need your link to come in."` (or `"That link opens nothing."` for a revoked cookie), putting the page in `:state(out)` with no fields and no further retries.
- Requesting anonymous access on an app that has not enabled `anon` (such as `example/`) is closed with `4401` (`"You need your link to come in."`), never let in.
- **Bound against strangers:** Because anonymous sockets are reachable without a link, each anonymous socket may hold **at most 1 open document** (never `OPEN = 64`), and opening a document that currently has no rows for `anon` (a guessed or bogus token) must not subscribe or add ongoing per-write diff cost.

---

## 3. Order Lifecycle & Writes

```text
draft ──(owner: take)──▶ taken ──(kitchen: prepare)──▶ preparing ──(kitchen: ready)──▶ ready ──(owner: place)──▶ placed ──(owner: pay)──▶ paid
  │                        │
  └──(owner: cancel)───────┴──(owner: cancel, restores stock)──▶ cancelled
```

Every write names its document, kind, operation (`add` / `edit` / `delete`), and body. All `UPDATE`s guard unchanged values and answer `"nothing changed"` per `src/door.md`.

| Action                          | Document     | Kind            | Write                                  | Allowed by      | Preconditions                                                | Refusal (in the app's words)                                                                                                         |
| ------------------------------- | ------------ | --------------- | -------------------------------------- | --------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Add dish                        | `menu`       | `a-dish`        | add `{ name, price, available }`       | Owner / Kitchen | Non-empty unique name, `price >= 0`, `available >= 0`        | `a dish needs a name`, `a dish with that name is already on the menu`, `a price can't be negative`, `availability can't be negative` |
| Edit dish                       | `menu`       | `a-dish`        | edit `{ name?, price?, available? }`   | Owner / Kitchen | Same as add                                                  | Same as add                                                                                                                          |
| Delete dish                     | `menu`       | `a-dish`        | delete                                 | Owner / Kitchen | Dish is not referenced by any order line                     | `that dish is on an order`                                                                                                           |
| Create order (`draft`)          | `orders`     | `an-order`      | add `{ label? }`                       | Owner           | —                                                            | `only the owner takes orders`                                                                                                        |
| Edit order `label`              | `order/<id>` | `the-order`     | edit `{ label }`                       | Owner           | Order is `draft` or `taken`                                  | `only the owner changes an order`, `that order is already being made`                                                                |
| Add line item                   | `order/<id>` | `an-order-item` | add `{ dish_id, qty }`                 | Owner           | Order is `draft` or `taken`; `qty > 0`; `available >= qty`   | `only the owner changes an order`, `that order is already being made`, `quantity must be at least one`, `not enough left`            |
| Edit line item `qty`            | `order/<id>` | `an-order-item` | edit `{ qty }`                         | Owner           | Order is `draft` or `taken`; `qty > 0`; `available >= delta` | Same as add line item                                                                                                                |
| Remove line item                | `order/<id>` | `an-order-item` | delete                                 | Owner           | Order is `draft`, or `taken` with > 1 line item              | `only the owner changes an order`, `that order is already being made`, `cancel the order instead`                                    |
| Submit (`draft` → `taken`)      | `order/<id>` | `the-order`     | edit `{ status: "taken" }`             | Owner           | Order is `draft` and has ≥ 1 line item                       | `only the owner takes orders`, `an order needs at least one dish`, `that order is already taken`                                     |
| Prepare (`taken` → `preparing`) | `kitchen`    | `a-ticket`      | edit `{ status: "preparing" }`         | Kitchen         | Order is `taken`                                             | `only the kitchen prepares an order`, `that order isn't waiting to be made`                                                          |
| Ready (`preparing` → `ready`)   | `kitchen`    | `a-ticket`      | edit `{ status: "ready" }`             | Kitchen         | Order is `preparing`                                         | `only the kitchen marks an order ready`, `start preparing the order first`                                                           |
| Place (`ready` → `placed`)      | `order/<id>` | `the-order`     | edit `{ status: "placed" }`            | Owner           | Order is `ready`                                             | `only the owner places an order`, `the order isn't ready yet`                                                                        |
| Pay (`placed` → `paid`)         | `order/<id>` | `the-order`     | edit `{ status: "paid" }`              | Owner           | Order is `placed`                                            | `only the owner marks an order paid`, `place the order first`                                                                        |
| Cancel (`draft`/`taken`)        | `order/<id>` | `the-order`     | edit `{ status: "cancelled" }`         | Owner           | Order is `draft` or `taken` (restores stock)                 | `only the owner cancels an order`, `that order is already being made`                                                                |
| Invite kitchen member           | `members`    | `a-member`      | add `{ name }`                         | Owner           | Non-empty unique name                                        | `only the owner invites staff`, `a member needs a name`, `somebody has that name`                                                    |
| Rename self                     | `members`    | `a-member`      | edit `{ name }`                        | Self            | Non-empty unique name                                        | `you name only yourself`, `a member needs a name`, `somebody has that name`                                                          |
| Replace member link             | `members`    | `a-member`      | edit `{ path: "" }`                    | Self or Owner   | Not the first Owner (`ROOT_TOKEN`)                           | `you replace only your own link, or one you gave`, `the first link is ROOT_TOKEN`                                                    |
| Remove kitchen member           | `members`    | `a-member`      | delete                                 | Owner           | Target is not Owner (`yours`)                                | `only the owner removes staff`                                                                                                       |
| Manage agent links              | `members`    | `a-link`        | add / edit `{ name?, path? }` / delete | Owner           | Non-empty label                                              | `only the owner makes links for agents`, `a link for an agent needs a name`                                                          |

---

## 4. Domain Rules

The store schema and triggers follow the contract above and keep these invariants:

- **Money & counts:** All prices and totals (`price`, `unit_price`, `subtotal`, `total`) are integer **pence** (`350` = `£3.50`, formatted as money by the page). Every dish has an integer `available >= 0` (no uncounted-dish flag; staples simply carry a high count).
- **Stock reservation:** Adding a line item decrements `dish.available` immediately in the same transaction (even on a `draft`, so two tabs cannot oversell). Reducing `qty`, removing a line item, or cancelling a `draft`/`taken` order restores `dish.available` immediately. Abandoned drafts are cleared by the Owner cancelling them (no background expiry timer).
- **Distinct stock refusals:** Direct menu edits below zero refuse with `"availability can't be negative"`; order line writes exceeding remaining stock refuse with `"not enough left"`.
- **Price snapshot:** Each order line snapshots `dish.price` as `unit_price` when that dish is first added to the order. Re-adding a dish already on the order increments its `qty` and preserves the existing `unit_price` snapshot.
- **Dish retirement:** Deleting a dish referenced by any order line (active or historical) refuses with `"that dish is on an order"` (never a raw foreign-key failure). Staff retire ordered dishes by setting `available = 0`.
- **Lookup performance:** `receipt/<token>` and `order/<id>` lookups through `document` should be indexed (e.g. expression indexes on `'receipt/' || token` and `'order/' || id`, already verified with `EXPLAIN QUERY PLAN` on Bun's SQLite) so per-write diffs don't scan all historical orders.

---

## 5. Documents (`document (who, doc, kind, id, body)`)

Action visibility in the UI is driven by CSS attribute selectors on existing fields (`status`, `cook`, `count`, `me`, `yours`, `path`), following `example/lists.css`.

### 5.1 `menu` (Owner and Kitchen)

- **`a-dish`**: `{ name, price, available }`

### 5.2 `orders` (Owner only)

Open orders only (`status not in ('paid', 'cancelled')`), ordered by `id`, so the counter view stays small and fast regardless of historical order volume.

- **`an-order`**: `{ label, status, total, count, path }` (where `path` is `"/receipt/<token>"`)

### 5.3 `history` (Owner only)

Finished orders (`status in ('paid', 'cancelled')`), opened only when the Owner views history.

- **`an-order`**: `{ label, status, total, count, path }`

### 5.4 `kitchen` (Kitchen and Owner)

Active kitchen queue (`status in ('taken', 'preparing', 'ready')`).

- **`a-ticket`**:
  ```json
  {
    "label": "Table 4",
    "status": "taken",
    "cook": 1,
    "items": [
      { "name": "Espresso", "qty": 2 },
      { "name": "Croissant", "qty": 1 }
    ]
  }
  ```
  - `cook` is `1` for Kitchen and `0` for Owner (keeping `role` exclusively for a member's own role on `a-member`).
  - `items` is a JSON array in `body` so agents receive structured JSON and `<a-ticket>` renders the whole kitchen board inside one flat document.

### 5.5 `order/<id>` (Owner only — working view)

- **`the-order`**: `{ label, status, total, count, path }`
- **`an-order-item`**: `{ dish_id, name, qty, unit_price, subtotal, status }`

Kitchen does not read `orders`, `history`, or `order/<id>`, keeping Kitchen's `list_docs` to three documents (`menu`, `kitchen`, `members`).

### 5.6 `receipt/<token>` (Anonymous `0` only)

Read-only public status view addressed by an unguessable 128-bit token. Emitted for `who = 0` only so staff `list_docs` never enumerates receipts.

- **`order-status`**: `{ label, status, total }`
- **`order-line`**: `{ name, qty, unit_price, subtotal }`
- **Privacy:** Contains no staff names, no links, no internal order IDs, and accepts no writes.

### 5.7 `members` (Owner and Kitchen)

- **`a-member`**: `{ name, role, by, me, yours, path }` where `role` is `'owner'` (first member) or `'kitchen'` (invited), `yours` is `1` for Owner viewing Kitchen (`0` otherwise), and `path` is visible to self and to the Owner.
- **`a-link`**: `{ name, path }` (Owner's own agent links only).
- Replacing your own link keeps the acting tab open on the new token and redirects it to the new `/in/<token>`, closing other tabs on the old link (same as `example/`).

---

## 6. Library & UI Requirements

### Minimal `src/` Additions (zero café-specific logic)

1. **Optional bounded anonymous access (`src/simple.ts`):**
   - An app may opt into anonymous sockets (`anon` identity). Only a page that explicitly requests anonymous access gets it; staff pages without a valid cookie still close `4401` (`"You need your link to come in."` / `"That link opens nothing."`).
   - Anonymous sockets stay open across writes (not revoked by `tell()`), may hold at most 1 open document, and opening a document with no rows for `anon` does not add ongoing diff subscriptions.
   - `/mcp/:link` never allows anonymous access.

2. **Structured attributes & page-level anonymous mode (`src/simple-doc.ts`):**
   - Body fields whose values are arrays or objects are serialized as JSON on element attributes rather than `"[object Object]"`.
   - A page can declare itself anonymous once so its shared socket connects as anonymous (never mixed with authenticated documents on the same page).

### Café App (`example-cafe/`)

- Two HTML pages served by `example-cafe/server.ts`:
  - `/` — Staff app (Owner POS, active orders, history, menu, kitchen board, members; sections shown by role/hash).
  - `/receipt/<token>` — Minimal public Customer receipt page with live status progress (`taken` → `preparing` → `ready` → `placed` → `paid`, plus `cancelled`) and receipt lines, served with `referrer-policy: no-referrer`.
- **No browser prompts:** Irreversible actions ask in the page's own `<dialog>` (`<form method="dialog">` + `autofocus` on the right-most action button, Escape cancels): **cancelling an order**, **deleting a dish**, **removing a member**, and **deleting an agent link**.

---

## 7. Acceptance Criteria (What Proves the Concept)

1. **End-to-end café workflow (server + `happy-dom` page tests at 100% coverage):**
   - Owner and Kitchen both add/edit dishes & availability; duplicate dish names refuse with `"a dish with that name is already on the menu"`; deleting a dish referenced by an order refuses with `"that dish is on an order"`.
   - Owner creates a draft on `orders`, adds 2 Croissants (`available` 6 → 4) on `order/<id>`; attempting 5 more refuses with `"not enough left"` leaving order and stock unchanged.
   - Owner edits quantity (2 → 1, `available` 4 → 5), re-adds the dish after a menu price change (preserving its `unit_price` snapshot), and submits (`draft` → `taken`); Kitchen's `kitchen` doc receives the `a-ticket` immediately with structured `items`.
   - Removing the last line item from a `taken` order refuses with `"cancel the order instead"`.
   - Kitchen marks `preparing` → `ready` on `kitchen`; Owner marks `placed` → `paid` on `order/<id>`, moving the order from `orders` to `history`.
   - Cancelling a `draft` or `taken` order restores dish availability and updates the customer's `receipt/<token>` to `status: "cancelled"`; cancelling a `preparing` order refuses with `"that order is already being made"`.
   - An Owner agent through `/mcp/<token>` reads `menu`, creates and submits an order, and receives the same refusals as the Owner.
   - An anonymous socket on `/receipt/<token>` receives live status and line updates across staff writes without being closed by `tell()`.
   - Owner opening `/receipt/<token>` sees the public view while keeping their Owner cookie intact, and Owner's `list_docs` does not enumerate `receipt/<token>`.

2. **What must _not_ happen (negative, security & actor-×-target checks):**
   - Opening `/` with no cookie closes `/live` with `4401` (`"You need your link to come in."`), sets `:state(out)`, hides inputs, and stops retrying (never silently anonymous).
   - Requesting anonymous access on `example/` (which does not enable `anon`) closes with `4401` (`"You need your link to come in."`).
   - An anonymous socket opening a staff document (`menu`, `orders`, `kitchen`, `members`, `order/<id>`) or a bad token (`receipt/<bad>`) receives nothing, cannot write, and leaves no subscription in `heard` for empty documents; attempting to open a second document on an anonymous socket is refused.
   - Owner cannot mark `preparing` or `ready`; Kitchen cannot read or write `orders`, `history`, or `order/<id>`, cannot invite/remove staff or create agent links, and cannot rename or replace another Kitchen member's link.
   - Out-of-order transitions (`taken` → `placed`, `ready` → `paid`, `draft` → `preparing`) refuse in the app's words.
   - Owner cannot remove themselves, and the first Owner's link stays `ROOT_TOKEN`; `POST /out` signs staff out (rejecting `GET` and cross-origin `POST`).
   - No-op `UPDATE`s on dishes, orders, order items, and members refuse with `"nothing changed"`.
   - Confirmation `<dialog>`s ask before cancelling an order, deleting a dish, removing a member, or deleting an agent link; zero `confirm(` / `alert(` / `prompt(` in `example-cafe/`.

3. **Quality gates:** `bun run verify` passes at 100% line & function coverage across `src/`, `example/`, and `example-cafe/` (keeping existing lists tests untouched), and `bun run lighthouse` scores **100** for Performance, Accessibility, Best Practices, and SEO on `/` (Staff) and `/receipt/<token>` (Customer).

4. **Library restraint:** `src/simple.ts` grows by fewer than ~15 lines for bounded `anon`, `src/simple-doc.ts` by ~5 lines, with zero café-specific logic in `src/`.

5. **Measured latency:** With 50 anonymous customers watching their own `receipt/<token>` pages + Owner + Kitchen open + 500 historical orders in the DB (and a separate check with 50 bogus-token anonymous probes), a staff write stays under ~10 ms.
