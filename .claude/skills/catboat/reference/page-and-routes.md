# The page, its routes and its look

## Contents

- [The page](#the-page)
- [Routes](#routes)
- [Writing, and the line of words](#writing-and-the-line-of-words)
- [The look](#the-look)

In catboat's repository, shown working in `examples/northwind/index.html`, `examples/northwind/page.ts`,
`examples/northwind/route.ts`, `examples/northwind/northwind.css`, `src/route.ts` and `src/page.css`.

## The page

Grown from blank, the page is what `home-page.js` renders inside `<home-page>` (with `display: contents`), and
`<catboat-doc>`, `<the-members>`, `<the-undo>` (`#undo`), `#no` and `page.css` are there already: no `index.html`, no script of its own, and
no `@import`. What follows is that page's body.

The page is places for docs, each a `<catboat-doc>`, and `<a>`s to routes:

```html
<nav>
  <a href="#/orders" data-to="orders order">Orders</a>
  <the-members as="avatar"><a slot="mine" id="me" href="#/employee/">My page</a><catboat-doc doc="members"></catboat-doc></the-members>
</nav>
<main>
  <section id="lists"><form id="take-order">…</form><catboat-doc id="list" doc="orders"></catboat-doc></section>
  <section id="open"><a class="back"></a><catboat-doc id="here"></catboat-doc></section>
</main>
<p id="no" role="status"></p>
```

In an app of its own, its script imports what the page renders (grown from blank, it has them):

```js
import "catboat/doc";
import "catboat/the-members";
import "./components/an-order.js";
```

`<the-members>` is members: an avatar, a strip or a list.

## Routes

A route is `#/` and a doc's name. `route` opens it in the page's place for it, so there is no table of
routes:

```js
import { route } from "catboat/route";
const beside = { order: { list: "orders", row: "an-order" }, customer: { list: "customers", row: "a-customer" } };
route({ places: { here, list }, home: "orders", beside, opened: (doc) => { /* what goes with it */ } });
```

- A list opens in `list`. A thing's own doc (`order/11074`) opens in `here`, with its list beside it in
  `list`. Its row there is marked (`--open-row`, on the row's `open` part). Each is live: a write in one is heard in
  the other.
- A doc with no `/` in its name (`sales`) opens in `list`. Name it in the nav, and leave it out of `beside`.
- A thing whose first word isn't in `beside` (`employee/2`) has the page to itself. A page of one place gives
  `here` alone (Northwind's page for a customer).
- `a.back` is the way back to the list on a phone, named as the nav names it.
- The nav's `<a>` to where you are gets `aria-current`. `data-to` names the routes it stands for.
  `body[data-doc]` and `body[data-route]` (its name's first word) say where the page is.
- The last argument runs at each route. Open there what goes with it: an order's lines are chosen from the
  products, so Northwind opens `products` in a hidden `<catboat-doc>` while an order is open.
- A thing new at a doc's top goes where the doc's query puts it: a new order first, where they are newest first.

## Writing, and the line of words

- A form writes through its doc: `list.add("an-order", { customer })` to add, `write(kind, key, fields)` to edit
  (`null` fields remove), or `patch(kind, key, ops)` for RFC 6902 JSON Patch ops (including `test` preconditions and
  exact `null` vs `remove`). When `catboat/undo` is enabled, `doc.undo()` and `doc.redo()` (or `<catboat-doc doc="undo">`
  with `catboat/the-undo`) step through the member's own changes and their agents': `doc.undo()` the newest, whatever it
  is, and `<the-undo>`'s buttons the step each shows (`lastId`, `nextId`), refused where another came first.
- `write` answers, once the server has: `""` when it's done (what changed is on the page by then), or the
  refusal's words.
- A refusal comes back as the `no` event, on the element that asked, and a notice from an element as `said`. A page that imports
  `catboat/said` renders a refusal in `#no`, and clears it once something is written, and a notice at the page's top
  (`#said`), gone a few seconds after; `say(words)` and `notice(words)` show something there itself (Northwind
  clears `#no` on a new route).
- A thing taken away sends `gone` (its kind and key) from its doc. Each `<catboat-doc>` also dispatches a non-bubbling `changed` event after whole fills, patches, deletions, and clears (`4401` or `doc` change/removal).
- A page may have 64 docs open at once. Past that, opening another is refused in words.
- While the websocket is lost, every doc's element is `:state(lost)`. When it isn't let in, every doc's element
  is `:state(out)`. In both it is `inert`, and a write is refused in words. Grey the forms too:
  `body:has(catboat-doc:state(lost)) main form`.

## The look

`catboat/page.css` is the page, its line of words, a doc's things by their parts, a thing's main action, the
dialog, a member's row and each member's colour. Grown from blank it is there already; in an app of its own, the
app's stylesheet starts `@import "catboat/page.css";`. Either styles its own parts with `::part()`:

```css
catboat-doc ::part(open) { display: grid; grid-template-areas: "words figure state" "whose figure state"; }
```

- `catboat/page.css` defines custom properties `--line`, `--blue`, `--target`, `--open-row`, and member hues
  `--m1`–`--m6` (setting `--hue` on any element with `data-colour="1"`–`"6"`). It lays each direct child of
  `catboat-doc` (and nested `[key]`) out as a padded flex row, hides `main:has(catboat-doc)` when no `<catboat-doc>` in
  it has a non-empty `doc`, and treats `main:has(catboat-doc[doc]:not([doc=""]))` as an open detail pane
  on a phone (hiding `nav`, showing `.back`, and sticking `main > :is(input, form):first-of-type` to the foot).
- A dark page says `:root { color-scheme: dark; }`: page.css draws on `Canvas`, which follows it, as does blank's
  corner at top right (`#undo`, `#assemblies-btn`, `#trail-btn`): leave it room. A bar of the page's own that stays in
  sight is stuck beneath it, `top: var(--strip, 0px)`: blank says `--strip` while the corner holds something.
- Show two docs side by side at a desk. Below `64rem` show one at a time, with `a.back`. A phone is below
  `42rem`.
- Let each column lay out its rows by its own width: `container-type: inline-size` on it, and
  `@container (max-width: 34rem)` for compact rows.
- Show a form with the list it adds to: `#lists:has(> #list[doc="orders"]) #take-order`.
- Name a thing's main action, where it has one, `part="action"` (the café's next step for an order): page.css fills
  it in the page's blue, and the app gives it its shape (its border, padding and size).
- Hide a control from those it isn't for, by members:
  `body:not(:has(the-members a-member[data-me="1"][data-boss="1"])) .bosses { display: none; }`. The trigger still refuses
  the rest. A page grown from blank does the same: members are in its light DOM, and in Preview too. A control on a
  thing is hidden by its own fields instead ([Elements](elements.md), What the person may do).
- A field in the page (`body > * > form > input`, or inside a `display: contents` page element) has page.css's look; one in a thing's display starts plain, as the words
  it is, and is the app's to style by its part (Northwind's `catboat-doc ::part(input)`, `the-order::part(choice)`).
- Tie a page's look to its route, `body[data-route="customer"]`, never a class on `<body>`. Grown from blank, a
  page's own look is said where its element is, `:root:has(customer-page) { … }` (the page renders inside its element
  with `display: contents`).
- Mark UI state on a thing with a class (`.selected`, `.picked`) or a non-`data-*` attribute (`aria-current`), or a
  style rule where it may not be rendered yet, as the router marks the open row. Server fields own all `data-*` attributes
  and leave non-`data-*` attributes untouched.
