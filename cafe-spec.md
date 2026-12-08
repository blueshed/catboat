# Café Spec — Proving `simple` Beyond Peer-to-Peer Lists

## 1. Purpose

The lists example proves `simple` for symmetric peers sharing flat documents. A **café** is the stress test for everything lists doesn't exercise:

- **Three user types, one anonymous:** Owner, Kitchen, and Customer (read-only via an unguessable order URL, no sign-in).
- **Asymmetric roles & workflow state machine:** Each step in an order's lifecycle belongs to a specific role and must happen in order.
- **Transactional inventory & derived totals:** Dish availability counts decrement atomically as items are ordered, refuse overselling, and restore on edit/cancel.
- **Nested display on one screen:** The Kitchen board shows many active orders, each with its own list of dishes and quantities.
- **Multiple UIs over one store:** Staff view (Owner / Kitchen) and a clean public Customer status page.

If `simple` runs this app cleanly with minimal library additions and clear SQL, the architecture generalizes beyond simple CRUD.

---

## 2. Actors & Access

| Actor                  | Identity (`who`)                 | How they enter                                          | What they can do                                                                                     |
| ---------------------- | -------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Owner**              | `member.id` (`role = 'owner'`)   | `/in/<token>` cookie (first member via `ROOT_TOKEN`)    | Edit menu & dish counts; take, edit, cancel, place, and mark orders paid; manage staff & agent links |
| **Kitchen**            | `member.id` (`role = 'kitchen'`) | `/in/<token>` cookie (invited by Owner)                 | Edit menu & dish counts; view kitchen queue; mark orders `preparing` and `ready`                     |
| **Customer / Anyone**  | `0` (anonymous)                  | Direct URL `/order/<token>` (no cookie set or required) | Read live status and line items of that one order (and optionally public `menu`). Read-only          |
| **Agent** _(optional)_ | `member.id`                      | `/mcp/<token>`                                          | Same documents as its member through `door(s, words)`                                                |

### Key auth rule for Customer URLs

Opening `/order/<token>` **must not** set or touch the `link` cookie. The customer page connects anonymously (`/live?anon`), so an Owner opening a customer receipt link in another tab sees the exact public view (`who = 0`) while staying signed in as Owner on `/`, and a customer with two orders can open both tabs at once. The unguessable 128-bit `token` in the document name (`order/<token>`) _is_ the read capability.

---

## 3. Order Lifecycle

```text
draft ──(owner: take)──▶ taken ──(kitchen: prepare)──▶ preparing ──(kitchen: ready)──▶ ready ──(owner: place)──▶ placed ──(owner: pay)──▶ paid
  │                        │
  └──(owner: cancel)───────┴──(owner: cancel, restores stock)──▶ cancelled
```

### Transitions & Refusals

| Transition                    | Allowed by      | Preconditions                                                  | Refusal (in the app's words)                                                             |
| ----------------------------- | --------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Add / edit dish on menu       | Owner / Kitchen | `price >= 0`, `available >= 0`, non-empty unique name          | `a dish needs a name`, `a price can't be negative`, `availability can't be negative`     |
| Delete dish from menu         | Owner / Kitchen | Dish is not referenced by any `order_item`                     | `that dish is on an order`                                                               |
| Create order (`draft`)        | Owner           | —                                                              | `only the owner takes orders`                                                            |
| Add / edit / remove line item | Owner           | Order is `draft` or `taken`; `dish.available` can cover delta  | `only the owner changes an order`, `that order is already being made`, `not enough left` |
| `draft` → `taken`             | Owner           | Order has at least 1 line item                                 | `only the owner takes orders`, `an order needs at least one dish`                        |
| `taken` → `preparing`         | Kitchen         | Order is `taken`                                               | `only the kitchen prepares an order`, `that order isn't waiting to be made`              |
| `preparing` → `ready`         | Kitchen         | Order is `preparing`                                           | `only the kitchen marks an order ready`, `start preparing the order first`               |
| `ready` → `placed`            | Owner           | Order is `ready`                                               | `only the owner places an order`, `the order isn't ready yet`                            |
| `placed` → `paid`             | Owner           | Order is `placed`                                              | `only the owner marks an order paid`, `place the order first`                            |
| `draft`/`taken` → `cancelled` | Owner           | Order is `draft` or `taken` (restores dish `available` counts) | `only the owner cancels an order`, `that order is already being made`                    |

> Note: `dish.available` keeps the table constraint `"availability can't be negative"` for direct menu edits. Order-item triggers explicitly check `available < delta` and raise `"not enough left"` before decrementing, so menu edits and order taking each speak in the right words.

---

## 4. Data Model (`cafe.sql`)

```sql
create table if not exists member (
  id integer primary key,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  role text not null constraint "a member is owner or kitchen" check (role in ('owner', 'kitchen')),
  inviter integer references member
);

create table if not exists link (
  id integer primary key,
  token unique default (lower(hex(randomblob(16)))),
  who integer references member,
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> '')
);

create table if not exists dish (
  id integer primary key,
  name unique constraint "a dish needs a name" check (name is not null and trim(name) <> ''),
  price integer not null constraint "a price can't be negative" check (price >= 0),
  available integer not null default 0 constraint "availability can't be negative" check (available >= 0)
);

create table if not exists cafe_order (
  id integer primary key,
  token text not null unique default (lower(hex(randomblob(16)))),
  label text not null default '',
  status text not null default 'draft'
    constraint "unknown order status"
    check (status in ('draft', 'taken', 'preparing', 'ready', 'placed', 'paid', 'cancelled')),
  created_at text not null default (datetime('now'))
);

create table if not exists order_item (
  id integer primary key,
  order_id integer not null references cafe_order,
  dish_id integer not null references dish,
  qty integer not null constraint "quantity must be at least one" check (qty > 0),
  unit_price integer not null constraint "a price can't be negative" check (unit_price >= 0),
  unique (order_id, dish_id)
);
```

### Indexes (including expression index for customer URLs)

```sql
create index if not exists link_who on link (who);
create unique index if not exists link_own on link (who) where label is null;
create index if not exists member_inviter on member (inviter);
create index if not exists order_item_order on order_item (order_id);
create index if not exists order_item_dish on order_item (dish_id);
create index if not exists cafe_order_status on cafe_order (status);
-- Lets SQLite push `doc = 'order/<token>'` straight into an index scan through the `document` view:
create index if not exists cafe_order_doc on cafe_order ('order/' || token);
create index if not exists cafe_order_id_doc on cafe_order ('order/' || id);
```

> Verified with `EXPLAIN QUERY PLAN` on Bun's SQLite: `SELECT * FROM document WHERE who = 0 AND doc = 'order/abc'` uses `SEARCH cafe_order USING INDEX cafe_order_doc (<expr>=?)` without changing `simple`'s 5-column view contract.

### Inventory, Price & Deletion Semantics

- `order_item.unit_price` snapshots `dish.price` when the item is added, so later menu price changes do not alter open or paid receipts.
- **Adding an item** (`qty` of `dish_id`):
  1. Verifies caller is Owner and order is `draft` or `taken`.
  2. Verifies `(select available from dish where id = dish_id) >= qty`, else raises `"not enough left"`.
  3. Updates `dish set available = available - qty where id = dish_id` and inserts into `order_item` (or increments `qty` if `dish_id` is already on the order).
- **Changing `qty`** (`old_qty` → `new_qty`):
  - Verifies `available >= (new_qty - old_qty)`, else raises `"not enough left"`, then adjusts `dish.available` and updates `order_item.qty`.
- **Removing an item** or **cancelling a `draft`/`taken` order**:
  - Adds the removed/order quantities back to `dish.available` in the same trigger transaction.
- **Deleting a dish (`drop_dish`):**
  - Checks `exists (select 1 from order_item where dish_id = old.id)` and raises `"that dish is on an order"` (so `pragma foreign_keys = on` never falls through to `"that couldn't be written"`). Staff retire ordered dishes by setting `available = 0`.

---

## 5. Documents (`document (who, doc, kind, id, body)`)

### 5.1 `menu` (Owner, Kitchen, and Anonymous `0`)

- **`a-dish`** (`id = dish.id`)
  ```json
  { "name": "Croissant", "price": 350, "available": 6, "edit": 1 }
  ```
  `edit` is `1` for Owner/Kitchen, `0` for Anonymous.

### 5.2 `orders` (Owner)

Active and recent orders for taking, serving, and marking paid.

- **`an-order`** (`id = cafe_order.id`)
  ```json
  {
    "label": "Table 4",
    "status": "ready",
    "total": 1050,
    "count": 3,
    "path": "/order/8f3a...",
    "can_place": 1,
    "can_pay": 0,
    "can_cancel": 0
  }
  ```

### 5.3 `kitchen` (Kitchen and Owner)

Orders the kitchen needs to act on (`status in ('taken', 'preparing', 'ready')`).

- **`a-ticket`** (`id = cafe_order.id`)
  ```json
  {
    "label": "Table 4",
    "status": "taken",
    "items": [
      { "name": "Espresso", "qty": 2 },
      { "name": "Croissant", "qty": 1 }
    ],
    "can_prepare": 1,
    "can_ready": 0
  }
  ```
  - **Design choice for nested items:** `items` is a real JSON array in `body` (`json(json_group_array(...))`), so MCP agents receive clean structured JSON rather than double-encoded strings. On the page, `<simple-doc>` serializes object/array fields via `JSON.stringify` when setting attributes, and `<a-ticket>` parses `this.getAttribute("items")` to render the ticket's lines cleanly in one flat document — avoiding nested `<simple-doc>` elements (and avoiding `OPEN` limit / `heard` multiplication).

### 5.4 `order/<id>` (Owner and Kitchen — staff working view)

- **`the-order`** (`id = cafe_order.id`): full order header, `total`, `path` (`/order/<token>`), and role-specific action flags (`can_take`, `can_prepare`, `can_ready`, `can_place`, `can_pay`, `can_cancel`, `can_edit`).
- **`an-order-item`** (`id = order_item.id`):
  ```json
  { "dish_id": 2, "name": "Croissant", "qty": 1, "unit_price": 350, "subtotal": 350, "edit": 1 }
  ```

### 5.5 `order/<token>` (Anonymous `0` only)

Read-only public status view addressed by unguessable `cafe_order.token`. Emitted for `who = 0` only; the `/order/:token` page connects via `/live?anon` so signed-in staff opening a customer link also view it as `who = 0`.

- **`order-status`** (`id = cafe_order.id`):
  ```json
  { "label": "Table 4", "status": "preparing", "total": 1050 }
  ```
- **`order-line`** (`id = order_item.id`):
  ```json
  { "name": "Croissant", "qty": 1, "unit_price": 350, "subtotal": 350 }
  ```
- **Privacy guarantee:** `order/<token>` contains no staff names, no links, no internal `id` leaks needed for writes, and no write triggers accept writes on `order-status` or `order-line`.
- **Enumeration guarantee:** Anonymous (`who = 0`) never has an MCP door (`list_docs` is unreachable), and because `order/<token>` is emitted for `who = 0` only, staff `list(me)` returns only staff docs (`menu`, `orders`, `kitchen`, `order/<id>`, `members`).

### 5.6 `members` (Owner, and Kitchen read-only for self/team)

Same trust network pattern as `lists.sql`, extended with `role` (`'owner'` | `'kitchen'`):

- **`a-member`**: `{ name, role, by, me, yours, path }`
- **`a-link`**: `{ name, path }` (agent links, Owner/Kitchen as allowed)

Only `owner` may invite or remove members (or change roles).

---

## 6. Required Changes to `simple`

Keeping the library minimal, the café requires **two small additions** in `src/`:

1. **Optional anonymous access in `simple(db, { anon?: Who })` (`src/simple.ts`):**
   - When `anon !== undefined` and `/live` receives a request with `?anon` (explicit public page) **or** with **no `link` cookie**, upgrade the socket with `{ link: "", who: anon, docs: [] }` instead of returning `401`.
   - If a `link` cookie _is_ present and invalid on a non-`?anon` `/live` request (e.g. a revoked staff link), still return `401` (do not silently downgrade a revoked staff member to anonymous).
   - Inside `websocket.message`, only re-check `who(ws.data.link)` when `ws.data.link !== ""` (anonymous sockets stay open with `who = anon`).
   - `/mcp/:link` never falls back to `anon`.

2. **Structured attribute serialization & `?anon` support in `src/simple-doc.ts`:**
   - Serialize object/array body fields with `typeof v === "object" ? JSON.stringify(v) : String(v)` instead of bare `String(v)` so nested JSON like `a-ticket.items` never becomes `"[object Object]"`.
   - Allow a public page to request an anonymous socket (e.g. `<simple-doc doc="order/…" anon>` connecting to `/live?anon`).
   - On a revoked `4401` close on a staff page, show `e.reason` and stop retrying (per `feedback/002-5e74ebb.md` #4).

3. **Two HTML pages in `example-cafe/server.ts`:**
   - `/` — Staff app (Owner POS + Menu + Kitchen board + Members; switches tabs/sections by role/hash).
   - `/order/:token` — Minimal Customer status page rendering `<simple-doc doc="order/<token>" anon>` with live status progress (`taken` → `preparing` → `ready` → `placed` → `paid`) and receipt lines.

---

## 7. Open Design Questions to Validate While Building

1. **Stock reservation timing:** Should `dish.available` decrement immediately as items are added to a `draft` order (prevents overselling between two staff taking orders, needs cancel/delete to restore), or only when `draft` → `taken`? Default spec above decrements on item add/edit/remove.
2. **Kitchen board interactivity:** Does the Kitchen board render `items` as a JSON attribute on `a-ticket` (1 document, fast) or nested `<simple-doc>` per order? Default spec uses `json_group_array` in `a-ticket` so the kitchen stays 1 open document.
3. **Write amplification under customer load (`todo #12`):** Benchmark 1 Owner + 2 Kitchen screens + 50 open Customer `/order/<token>` tabs while ticking orders and stock counts. Measure `ms / write` using the same methodology as `tests/difference.ts` to verify whether `cafe_order_doc` expression index alone keeps latency well under ~5 ms, or if table-level invalidation is needed.
4. **SQLite trigger ergonomics:** Evaluate whether stock-delta updates on `order_item` (add, qty change, delete, order cancel) stay clean and readable in SQLite triggers without local variables.

---

## 8. Acceptance Criteria (What Proves the Concept)

The café proves `simple` if:

1. **Full workflow end-to-end (server + `happy-dom` page tests at 100% coverage):**
   - Owner and Kitchen both edit menu & availability; Customer cannot; deleting a dish referenced by an order is refused with `"that dish is on an order"`.
   - Owner takes an order for 2 Croissants (available drops 6 → 4); attempting 5 more is refused with `"not enough left"` and leaves both order and stock unchanged.
   - Owner edits quantity (2 → 1, available 4 → 5) and submits (`draft` → `taken`); Kitchen's `kitchen` doc receives the ticket immediately with structured `items`.
   - Owner cannot mark `preparing`/`ready`; Kitchen cannot mark `placed`/`paid` or edit order items; out-of-order transitions (`taken` → `placed`, `ready` → `paid`) are refused in clear words.
   - Kitchen marks `preparing` → `ready`; Owner marks `placed` → `paid`.
   - An **anonymous** WebSocket (no cookie) opens `order/<token>` and receives every status change live, while any write attempt from that socket is refused.
   - Owner opening `/order/<token>` sees the customer status view (via `/live?anon`) while keeping their Owner session cookie intact, and `list_docs` for staff does not enumerate `order/<token>`.
   - Cancelling a `taken` order restores dish availability; cancelling a `preparing` order is refused.
2. **Quality gates:** `bun run verify` passes at 100% line/function coverage, and `bun run lighthouse` scores **100** for Performance, Accessibility, Best Practices, and SEO on both `/` (Staff) and `/order/<token>` (Customer).
3. **Library restraint:** `src/simple.ts` grows by fewer than ~15 lines to support `anon`, `src/simple-doc.ts` by ~5 lines, with zero café-specific logic in `src/`.
4. **Measured latency:** With 50 anonymous customers watching their own `/order/<token>` pages + Owner + Kitchen open + 500 historical orders in the DB, a write (taking an order or marking ready) stays under ~10 ms.
