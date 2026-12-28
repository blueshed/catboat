# The page, its routes and its look

## Contents

- [The page's element](#the-pages-element)
- [How the page is laid out](#how-the-page-is-laid-out)
- [Forms that add](#forms-that-add)
- [Several docs, and routes](#several-docs-and-routes)
- [Refusals, and a lost connection](#refusals-and-a-lost-connection)
- [What has a look already](#what-has-a-look-already)
- [Your own look](#your-own-look)

In catboat's repository, this is shown working in `examples/northwind/index.html`, `examples/northwind/page.ts`,
`examples/northwind/northwind.css`, `src/runtime/page/shell/route.ts` and `src/runtime/page/page.css`. An app of its own has an `index.html` that holds what
is written here inside `<home-page>`; its script imports `catboat/doc`, `catboat/the-members`, `catboat/said` (which makes the
line a refusal is said on, `#no`) and each element, and its stylesheet starts `@import "catboat/page.css";`.

## The page's element

`home-page.js` defines `<home-page>`, which the page at `/` puts in place. `chat-page.js` defines `<chat-page>`, for the page
at `/chat`. It is a plain element with no shadow DOM, and fills itself once:

```js
import { define } from "catboat/thing";

define(
  "home-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.firstChild) return;
      document.title = "Supper";
      this.innerHTML = `<main><h1>Supper</h1><catboat-doc doc="menu"></catboat-doc></main>`;
    }
  },
);
```

- `<catboat-doc doc="menu">` shows a doc and keeps it up to date. Each thing in it is drawn by the element of its kind.
  A page that shows one doc needs nothing more.
- Give what the page needs a class or an `id` of its own. Taken already: `code`, `undo`, `members`, `assemblies`, `trail`,
  `start`, `cells`, `credentials`, `needs`, `no` and `said`.
- Undo, the assemblies waiting and the members' avatar are at the top right already, where someone invites others and makes
  a link for an agent. To have the members elsewhere, put `<the-members as="avatar">`, `as="strip"` or `as="list"` in your
  page, and the corner's goes.
- `doc.addEventListener("changed", …)`, on a `<catboat-doc>`, hears each change to it and its first arrival, empty or not, for a
  page that draws something from the whole doc. Its things are its children: `[...doc.children]`, each with its `key` and
  `dataset`. It has come once it has the attribute `rev`: don't say before then that there is nothing.
  One written in a served page's HTML has come before the script runs, and nothing is heard of it: draw once at the start too.
- Where a thing shows something of another doc, call its `render()` as that doc's `changed` is heard, and read it there.

## How the page is laid out

`page.css` is there already.

- At a desk the page is at most 52rem wide. A `<nav>` is a column 15rem wide with `<main>` beside it. With no `<nav>`,
  `<main>` has the whole width. Change these where your page is: `:root:has(home-page) { --page: 66rem; --nav: 18rem; }`.
- On a phone, below 42rem, it is one column. A `<nav>` steps aside while `<main>` has a doc open, and an `<a class="back">` in
  `<main>` leads back to it.
- On a phone, the first `form` or `input` that is a child of `<main>` keeps to the foot of the screen, under the thumb. For
  a form that should stay where it is written, put it in a `<section>`.
- `<main>` is hidden while it has a `<catboat-doc>` and none in it names a doc. One that names a doc is shown, though the doc
  is empty.
- In a doc, each thing is a row: a flex box with some padding. Lay it out your own way with `a-dish { display: block; }`.
- Leave the top right of the page clear. A bar of your own that stays in sight goes beneath it: `top: var(--strip, 0px)`.
- Try it at 375px wide. What is tapped is at least 44px high.

## Forms that add

```js
import { adds } from "catboat/thing";

adds(this.querySelector("form"), (says) => menu.add("a-dish", { name: says.name, price: Number(says.price) }));
```

- `menu` is the `<catboat-doc>`. `add(kind, fields)` adds a thing. `write(kind, key, fields)` changes one, or takes it away
  with `null` for its fields. `patch(kind, key, ops)` sends RFC 6902 operations. Each answers `""` once it is done, or the
  words of the refusal.
- `says` has the words of each field, by its `name`, trimmed. A ticked checkbox says `on`, and one that isn't says nothing.
  What was typed is emptied as it is sent, for the next, and comes back if it is refused.
- A form in a `<dialog>` keeps its words until the thing is added, and then the dialog closes. A refusal is said in the open
  dialog's `<p role="alert"></p>`, if it has one. Cancel is the browser's own: a button in a `<form method="dialog">` of its
  own, beside the button that adds, which names the form it is for (`<button form="add-dish">`).
- Show a form only to those it is for. The page has the members, so what is the owner's alone (member 1) is hidden by:
  `body:not(:has(a-member[key="1"][data-me="1"])) .captain { display: none; }`. The trigger still refuses them.

## Several docs, and routes

A route is `#/` and a doc's name. `#/order/12` opens the doc `order/12`.

```js
import { route } from "catboat/route";

this.innerHTML = `<nav><a href="#/orders" data-to="orders order">Orders</a><catboat-doc id="list"></catboat-doc></nav>
  <main><a class="back"></a><catboat-doc id="here"></catboat-doc></main>`;
route({
  places: { list: this.querySelector("#list"), here: this.querySelector("#here") },
  home: "orders",
  beside: { order: { list: "orders", row: "an-order" } },
  opened: (doc) => {},
});
```

- A list opens in `list`. A thing's own doc opens in `here`, with its list beside it and its row there marked. `beside` says
  which list and which kind. What isn't in `beside` has `here` to itself.
- In a row, `<a part="open" href="#/order/12">` opens it. Draw the link only where this person may read that doc.
- `home` is the doc for an address with none. `opened` runs at each route. Other docs that a route needs, as the products to
  choose from, go in a `<catboat-doc hidden>`.
- `body[data-route="order"]` and `body[data-doc="order/12"]` say where the page is, for the stylesheet. The `<a>` in the nav
  to where you are has `aria-current`. `data-to` lists the first words it stands for.
- A page may have 64 docs open.
- A page at a path of its own may be opened by a guest's link, `/customer?link=…`, where the app's SQL gives them one.

## Refusals, and a lost connection

- A refusal is shown at the foot of the page, and goes once something is written. Don't show it again.
- `say(words)`, from `catboat/said`, shows words there. `notice(words)` shows them at the top for a few seconds.
- While the connection is lost, each `<catboat-doc>` is `:state(lost)` and can't be used, and the page says so. Grey your
  own forms with it: `body:has(catboat-doc:state(lost)) form { opacity: 0.5; }`.

## What has a look already

These part names, in a thing that is in a doc, are styled by `page.css`. Use one for what it is, and other names for
anything else.

| Part | What it is |
| --- | --- |
| `row`, `open`, `words`, `whose` | a row that opens something, its words, and whose it is |
| `name` | an input a name is written in |
| `kind` | an icon at the head of a row |
| `toggle`, `does` | small buttons: on and off, and one that does something, as `drop`'s × does |
| `action` | the main thing to do here, filled in blue: give it its border, padding and size |
| `ask`, `asks`, `answers`, `keep`, `sure`, `armed` | what `asks()` and `drop()` make |

It also gives `--line` (a border), `--blue` (what is tapped, and links), `--target` (a small button's least size), `--open-row`
(the row that is open), and `--hue` to an element with `data-colour="1"` to `"6"`, a
member's colour.

## Your own look

- Style a thing from outside: `a-dish::part(name) { font-weight: 600; }`, and by its fields:
  `a-dish[data-taken="1"]::part(action) { display: none; }`.
- For one page alone, begin with where its element is: `:root:has(chat-page) { … }`.
- The page is light or dark as the person's device is. For one of your own, `:root { color-scheme: dark; }`, and take colours
  from `Canvas`, `CanvasText` and `light-dark(…)`.
- Let a column lay out its rows by its own width: `container-type: inline-size` on it, and `@container (max-width: 34rem)`.
- An outside font or picture doesn't load in Preview. Draw with CSS or an inline `<svg>`, and use the fonts people have.
- A `<dialog>` of the page's own has no look until you give it one.
