# The café — story and spec

One document combining the agreed story, the spec derived from it, and what we learned from the
earlier pre-story draft. Where anything differs, the story (§1) is right. Peter's words are quoted;
nothing here is built until he says.

---

## 1. The story

### Why

Peter (8 Dec 2026):

- "cafe spec was to be a story that expressed the use cases that would give crisp expression to
  anonymous and roles. I guess it fails."
- Asked which use case he meant by anonymous: "Customer's own order".
- Of `simple` itself: "I am trying to make the surface as small as possible so that you use it."

The café is not here to prove `simple` can hold a large app. It is a story of twelve lines, each
true only if a role, or the customer, exists; and the least that must be built for it to hold. Left
out on purpose: a price as it was when ordered, a history of finished orders, targets for speed,
Lighthouse. They can be stories of their own.

### Twelve lines

Told in a café's own words (below), not ours.

1. Ana and Cara are front of house. Ben is in the kitchen. Ana invited them both.
2. Front of house and the kitchen agree the menu, and the count of each dish.
3. A customer asks for two croissants and an espresso. Ana rings it in. The count of croissants is
   two fewer.
4. Ana gives the customer their order's link.
5. The customer opens it on their phone. They see their own order, and that it is Preparing. They
   see nothing else: no other order, no menu to change, nobody's name.
6. Ana opens the customer's link on her own phone to check it, and stays Ana.
7. The ticket is in the kitchen. Ben fires it. Ana and Cara see that it's fired, as it happens.
8. Ana and Cara can't fire a ticket or bump it: that is the kitchen's. Ben can't ring an order in,
   run it, or take the money: that is front of house's.
9. Ben bumps the ticket: the order is up, on the pass. The customer sees Ready, as it happens. Cara
   runs it, and takes the money.
10. The customer can change nothing.
11. When the last croissant is rung in, croissants are 86'd: front of house can't ring one in until
    the kitchen gives them a count again.
12. Ana's agent, through the door, can do what Ana can, and is refused what she is refused.

Every line but the last needs a role or the customer to be true. Line 12 holds for free (an agent is
Ana's who): a check, not a test.

- **Line 2 is Peter's** ("Did I not say the desk and the kitchen agree the menu and number of each
  dish?"): both roles edit the menu and the counts, and the count crosses roles without either
  writing the other's document (lines 2, 3, 11).
- **Cara** (lines 1, 7, 8, 9) makes front of house a role and not "who came first".
- **Ana checking a customer's link** (line 6) will happen on the first day; it is the one line that
  asks something of `src/`.

### The café's words

Peter (8 Dec 2026): "surely there is a confirmed sociolect for working in a cafe?" There is. Each
term below was checked against a trade glossary or till maker's own documentation; the story and
spec use these and no others.

| Word                     | Means                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| **front of house**       | those who deal with customers: take orders, bring food, take money                        |
| **kitchen**              | back of house: those who make it                                                          |
| **ring in**              | enter an order at the till, which sends it to the kitchen                                 |
| **ticket**               | the order as the kitchen has it (also chit, dupe)                                         |
| **fire**                 | start making an order                                                                     |
| **bump**                 | the kitchen clears a finished ticket from its screen; the order is then ready             |
| **up**, on **the pass**  | ready: the pass is where the kitchen puts finished food and front of house collects it    |
| **run**                  | take it from the pass to the customer                                                     |
| **void**                 | take an order, or something on it, off before it is made                                  |
| **count**                | how many of a dish there are; it goes down with each one rung in, and at none it can't be |
| **86**                   | out of a dish; it stays 86'd until it is given a count again                              |
| **Preparing**, **Ready** | what a customer's screen says of their order, first one and then the other                |

Sources: Toast ([restaurant slang](https://pos.toasttab.com/blog/on-the-line/restaurant-slang),
[restaurant terms](https://pos.toasttab.com/blog/on-the-line/restaurant-terms),
[86 an item](https://support.toasttab.com/en/article/86-an-Item)); WebstaurantStore
([kitchen slang](https://www.webstaurantstore.com/article/511/kitchen-slang-phrases.html));
Escoffier ([kitchen jargon](https://escoffier.edu/blog/culinary-arts/more-useful-examples-of-chef-jargon));
Aldelo ([item voids and countdowns](https://www.aldelo.com/news/item-voids-and-inventory-count-downs));
NCR ([the kitchen display](https://docs.ncrvoyix.com/restaurant/aloha-cloud/using/using_the_kitchen_display_system));
Epson ([customer-facing display](https://files.support.epson.com/pdf/pos/kds/111-56-qum-001_r3.36_trueorder_kds_customer_facing_display-quick_user_manual.pdf)).

---

## 2. What it means

In three sentences: **a who is a bearer; a role is the documents you're given; each document is
yours to read, or to read and write.**

- **The customer isn't anonymous.** They are someone known by one thing — the order's link they
  hold: a who that isn't a member. That replaces five mechanisms from the earlier draft (user 0, an
  `anon` library option, `?anon`, a page-level anonymous mode, and a bound against strangers). A
  page open to all with no link at all stays outside `simple`.
- **A role is the documents you're given, and roles add.** Front of house has its documents, kitchen
  has its own; someone with both roles has both, and nothing switches between them.
- **To read, or to read and write, is a fact of a who and a document.** Not of each row. Where rights
  differ row by row inside one document (like `members` in lists, or `a-point` in `spec/`), a write
  still looks at who is writing and at the row (todo 2). The café has none of those except who
  invites in `members`.
- **A role is kept from another's work by not having its document.** A write through a document that
  isn't yours changes nothing (`nothing changed`), covering both line 8 and line 10 with no extra
  refusal words.
- **An agent can't yet tell a read-only document from a writable one without trying** (line 12,
  todo 10). A customer's page simply has no fields.

---

## 3. Who

| Who                | Is                                           | Comes in by       | Story |
| ------------------ | -------------------------------------------- | ----------------- | ----- |
| **Front of house** | a member with that role (Ana, Cara)          | their own link    | 1     |
| **Kitchen**        | a member with that role (Ben)                | their own link    | 1     |
| **Customer**       | whoever holds one order's link; not a member | that order's link | 4, 5  |
| **Agent**          | a member's agent link; it is that member     | the door          | 12    |

- **Roles add.** A member is front of house, kitchen, or both, and has the documents of each.
- **The first member is front of house.** Front of house invites, and says which role or roles.
  Otherwise members are as in lists: you name yourself, replace your own link, and whoever invited
  someone may replace their link or remove them.
- **An order's link is the order's own.** The app's `link` says so, as it says whose a member's is.

---

## 4. Documents

| Document     | Front of house | Kitchen     | Customer | Holds                                                                                      |
| ------------ | -------------- | ----------- | -------- | ------------------------------------------------------------------------------------------ |
| `menu`       | write          | write       |          | `a-dish`: name, price, count                                                               |
| `orders`     | write          |             |          | `an-order`: label, status, total, how many dishes, path (its link)                         |
| `order/<id>` | write          |             |          | `the-order`: label, status, total, path. `an-order-line`: dish, name, qty, price, subtotal |
| `order`      |                |             | read     | the same `the-order` (without its path) and `an-order-line`s, of their one order           |
| `kitchen`    |                | write       |          | `a-ticket`: label, status. `a-ticket-line`: its ticket, name, qty                          |
| `members`    | as in lists    | as in lists |          | `a-member`: name, front, kitchen, by, me, yours, path. `a-link` (an agent's)               |

- **To have a document of your role's is to write it.** `menu`, `orders`, `order/<id>`, and
  `kitchen` need no flag saying so.
- **The customer's document is `order`:** named by nothing but who they are, so their page needs
  only the link in its address, not the order's id. It is the one read-only document.
- `menu` is the one document two roles share, and both write it (story 2).
- `orders` holds the orders not yet paid or void. Front of house sees a ticket fired there (story 7).
- `kitchen` holds the tickets: orders rung in, fired, or up. A ticket's lines are flat rows grouped
  by their ticket — not a list inside a body and not a nested document per ticket (which would
  re-read every ticket on every write, todo 12).
- **What the customer's page says:** Preparing while the order is `open`, `in`, or `fired`; Ready
  when it is `up`; then that it has been served (`run`, `paid`), or that it was voided.
- A member's roles are `front` and `kitchen`, each `0` or `1`, given at invitation (changing roles
  later is left out). Money is whole pence. Every dish has a count.

---

## 5. An order's life, and every write

```text
open ─▶ in ─▶ fired ─▶ up ─▶ run ─▶ paid
  └─────┴──▶ void
```

An order is `open` while it is being rung in, and `in` once it is: then it is a ticket.

| What               | Through      | On              | Write                              | Refused with                                                                                                                    |
| ------------------ | ------------ | --------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Add, change a dish | `menu`       | `a-dish`        | add, edit `{ name, price, count }` | `a dish needs a name`, `a dish with that name is already on the menu`, `a price can't be negative`, `a count can't be negative` |
| Take a dish off    | `menu`       | `a-dish`        | delete                             | `that dish is on an order`                                                                                                      |
| Open an order      | `orders`     | `an-order`      | add `{ label }`                    |                                                                                                                                 |
| Name it            | `order/<id>` | `the-order`     | edit `{ label }`                   | `that order is already fired`, `that order is void`                                                                             |
| Add a dish to it   | `order/<id>` | `an-order-line` | add `{ dish, qty }`                | as naming it, and `no such dish`, `quantity must be at least one`, `that's 86'd`, `not enough left`                             |
| Change how many    | `order/<id>` | `an-order-line` | edit `{ qty }`                     | as adding                                                                                                                       |
| Void a line        | `order/<id>` | `an-order-line` | delete                             | as naming it, and, if it is the last on an order that is in, `void the order instead`                                           |
| Ring it in         | `order/<id>` | `the-order`     | edit `{ status: "in" }`            | `an order needs at least one dish`                                                                                              |
| Fire it            | `kitchen`    | `a-ticket`      | edit `{ status: "fired" }`         | `that ticket isn't waiting`                                                                                                     |
| Bump it            | `kitchen`    | `a-ticket`      | edit `{ status: "up" }`            | `fire it first`                                                                                                                 |
| Run it             | `order/<id>` | `the-order`     | edit `{ status: "run" }`           | `it isn't up yet`                                                                                                               |
| Take the money     | `order/<id>` | `the-order`     | edit `{ status: "paid" }`          | `run it first`                                                                                                                  |
| Void it            | `order/<id>` | `the-order`     | edit `{ status: "void" }`          | `that order is already fired`                                                                                                   |
| Invite             | `members`    | `a-member`      | add `{ name, front, kitchen }`     | `only front of house invites`, `a member needs a name`, `somebody has that name`, `a member has a role`                         |

Who may make each write is §4's table. Only `members` checks who is writing (`only front of house
invites`), because both roles hold it.

Rules across them:

- **The count** (story 2, 3, 11). Putting a dish on an order takes from its count at once; reducing
  it, voiding the line, or voiding the order gives it back. Exceeding the count refuses with
  `not enough left`; at none the dish is 86'd (`that's 86'd`) until given a count again on the menu.
  Reducing a dish is never refused, 86'd or not.
- **A line names its dish by id** and shows its name. Adding a dish already on the order adds to its
  existing line (`INSERT ... ON CONFLICT DO UPDATE`).
- **A write changes one thing.** Editing an order names `label` or `status`, not both (so SQLite's
  unordered `instead of` triggers never race); naming both is refused in words. An order doesn't go
  back: `an order doesn't go back`.
- **No-op writes say `nothing changed`**, as everywhere in `simple`, including deleting an order
  (an order is voided, not deleted).
- **What can't be undone asks first,** in the page's own `<dialog>`: voiding an order, taking a dish
  off the menu, removing a member, deleting an agent's link.

---

## 6. The one thing asked of `src/`

Story 6: Ana opens a customer's link on her own phone, and stays Ana.

- A page's socket may come in by a link carried in the page's own address, not only the browser's
  cookie. The customer's page never sets or reads the cookie, so whoever is signed in stays signed
  in, and two orders can be open at once.
- **A link in the address is the only one asked.** If it opens nothing, the page is told so and
  closed (`4401`), never falling back to the browser's cookie (a bad customer link in Ana's browser
  never comes in as Ana).
- It is still a link, asked of `link` like any other, served with `referrer-policy: no-referrer`.

Nothing else is asked of `src/`.

---

## 7. It is built when

Each line of the story can be done, and seen, by the people in it:

| Story | Shown by                                                                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------------- |
| 1     | Ana invites Cara as front of house and Ben as kitchen; each comes in by their link and has their documents          |
| 2     | Cara and Ben each add a dish and change a count; each sees the other's change as it's made                          |
| 3     | Ana rings in two croissants and an espresso; the menu's count of croissants is two fewer                            |
| 4, 5  | The order's link opens the customer's page: that order, Preparing, and no other document                            |
| 6     | Ana opens it in her own browser and is still Ana on her own page                                                    |
| 7     | Ben fires the ticket; Ana's page and Cara's each say so without being asked                                         |
| 8     | Ana's write to fire or bump it changes nothing; so does Ben's to ring in, run, or take the money                    |
| 9     | Ben bumps it; the customer's page says Ready without being asked; Cara runs it and takes the money                  |
| 10    | Whatever the customer's page sends, nothing is changed                                                              |
| 11    | With the last croissant rung in, another is refused as 86'd; Ben gives croissants a count of six, and it is rung in |
| 12    | Ana's agent rings in an order through the door, and its write to fire it changes nothing                            |

Plus what the story implies:

- Voiding a line or an order gives the count back; the last line of an order that is `in` can't be
  voided alone; a `fired` order can't be voided.
- The customer's link opens no document but `order`: not `menu`, not `kitchen`, not another's order.
- A bad link in a page's address closes the page as out, in Ana's browser too.
- A member who is both front of house and kitchen has the documents of both, and can do what each
  can.
- Ben is refused inviting: `only front of house invites`.
- Each of the four things that can't be undone asks first in `<dialog>`, and Escape cancels.
- `bun run verify` passes at 100% line and function coverage with the café's files in it, leaving
  the lists and spec tests untouched.

---

## 8. History: before the story, and notes kept from review

The first draft (288 lines, formerly `cafe-spec-before-story.md`) framed the café as a stress test
for an app with:

- a single **Owner** (`who = 1`) and invited **Kitchen** staff (no peer front of house like Cara);
- **anonymous `who = 0`** customers at `/receipt/<token>`, which forced five library mechanisms
  (`anon` option, `?anon` socket mode, page-level anonymous flag, 1-doc-per-anon cap, and skipping
  subscriptions on empty docs);
- a `history` document, `unit_price` price snapshots, structured JSON `items` arrays in `a-ticket`
  (requiring JSON attribute serialization in `src/simple-doc.ts`), and a `< 10 ms` latency bar for
  50 concurrent customers + 500 historical orders.

Writing the 12-line story above collapsed all of that into **one concept ("a who is a bearer")** and
**one small ask on `src/` (§6)**. Notes from both Claude's and Gemini's reviews that still apply if
and when the café is built:

- **`cafe.sql` is the true complexity center.** Expressing the order state machine and stock deltas
  in SQLite `instead of` triggers is denser than `lists.sql`. Keep triggers single-purpose (§5:
  never edit `label` and `status` in one write), and use `INSERT ... ON CONFLICT DO UPDATE` for
  adding a dish already on an order.
- **Cross-document POS wiring.** Clicking a dish in `menu` writes an `an-order-line` to `order/<id>`:
  keep components pure by dispatching an app event wired in `page.ts`.
- **Measure `todo 12` before optimising.** With many customers watching their `order` documents,
  every write re-asks every open document (todo 12). Measure real write latency on the café view
  before bending `src/` to track which documents a write could touch.
- **Note on "agree" (line 2).** Taken here as: both roles hold and edit `menu`, and both see changes
  live. If "agree" ever meant one proposes and the other ticks (like `spec/`), that would be a
  different line.
- **What the café still won't test:** a write spanning multiple documents, more than one socket's
  state on a single page, or more than one SQLite store.
