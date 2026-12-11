# The page, its routes and its look

## Contents

- [The page](#the-page)
- [Routes](#routes)
- [Writing, and the line of words](#writing-and-the-line-of-words)
- [The look](#the-look)

Shown working in `examples/northwind/index.html`, `examples/northwind/page.ts`, `examples/northwind/route.ts`,
`examples/northwind/northwind.css`, `src/route.ts` and `src/page.css`.

## The page

The page is places for docs, each a `<lightsail-doc>`, and `<a>`s to routes:

```html
<nav>
  <a href="#/orders" data-to="orders order">Orders</a>
  <the-members as="avatar"><a slot="mine" id="me" href="#/employee/">My page</a><lightsail-doc doc="members"></lightsail-doc></the-members>
</nav>
<main>
  <section id="lists"><form id="take-order">…</form><lightsail-doc id="list" doc="orders"></lightsail-doc></section>
  <section id="open"><a class="back"></a><lightsail-doc id="here"></lightsail-doc></section>
</main>
<p id="no" role="status"></p>
```

Its script imports what the page draws:

```ts
import "lightsail/doc";
import "lightsail/the-members";
import "./components/an-order.ts";
```

`<the-members>` is who's in: `as="avatar"` (the default), `"strip"` or `"list"`. `no-agents` leaves out making a
link for an agent, and `agent-invite` lets an invitation be an agent's. Its `slot="mine"` `<a>`s head its panel.

## Routes

A route is `#/` and a doc's name (its what). `route` opens it in the page's place for it, so there is no table of
routes:

```ts
import { route } from "lightsail/route";
const beside = { order: { list: "orders", row: "an-order" }, customer: { list: "customers", row: "a-customer" } };
route({ here, list }, "orders", beside, (doc) => { /* what goes with it */ });
```

- A list opens in `list`. A thing's own doc (`order/11074`) opens in `here`, with its list beside it in
  `list`. Its row there is marked (`--open-row`, on the row's `open` part). Each is live: a write in one is heard in
  the other.
- A doc with no `/` in its what (`sales`) opens in `list`. Name it in the nav, and leave it out of `beside`.
- A thing whose first word isn't in `beside` (`employee/2`) has the page to itself. A page of one place gives
  `here` alone (`examples/northwind/customer.ts`).
- `a.back` is the way back to the list on a phone, named as the nav names it.
- The nav's `<a>` to where you are gets `aria-current`. `data-to` names the routes it stands for.
  `body[data-doc]` and `body[data-route]` (its what's first word) say where the page is.
- The last argument runs at each route. Open there what goes with it: an order's lines are chosen from the
  products, so Northwind opens `catalogue` on `products` while an order is open.
- The page puts a thing new at a doc's top at its end (not yet: todo 68). Northwind's `route.ts` moves a new
  order to where newest first says.

## Writing, and the line of words

- A form writes through its doc: `list.write("an-order", null, { customer })`. That is
  `write(kind, id, body)`: no key (`id` in the code, todo 91) adds, `null` fields (`body` in the code, todo 91)
  remove.
- A refusal comes back as the `no` event, and a notice from an element as `said`. The page says both in `#no`, and
  clears it on `write` and on a new route (Northwind's `say`, in `route.ts`).
- A thing taken away sends `gone` (its kind and key) from its doc.
- A page may have 64 docs open at once. Past that, opening another is refused in words.
- While the websocket is lost, every doc's element is `:state(lost)`. When it isn't let in, every doc's element
  is `:state(out)`. In both it is `inert`, and a write is refused in words. Grey the forms too:
  `body:has(lightsail-doc:state(lost)) main form`.

## The look

The app's stylesheet imports `lightsail/page.css` (the page, its line of words, a doc's things by their
parts, the dialog, a member's row, each member's colour), and draws its own parts with `::part()`:

```css
@import "lightsail/page.css";
lightsail-doc ::part(open) { display: grid; grid-template-areas: "words figure state" "whose figure state"; }
```

- Show two docs side by side at a desk. Below `64rem` show one at a time, with `a.back`. A phone is below
  `42rem`.
- Let each column draw its rows by its own width: `container-type: inline-size` on it, and
  `@container (max-width: 34rem)` for compact rows.
- Show a form with the list it adds to: `#lists:has(> #list[doc="orders"]) #take-order`.
- Hide a control from those it isn't for, by who's in:
  `body:not(:has(the-members a-member[me="1"][boss="1"])) .bosses { display: none; }`. The trigger still refuses
  the rest.
- Tie a page's look to its route, `body[data-route="customer"]`, never a class on `<body>`: the blank page keeps
  only what a page's body holds.
- Mark a thing with a style rule, as the router marks the open row, never with an attribute on it: the next
  drawing takes away any attribute its fields don't say.
