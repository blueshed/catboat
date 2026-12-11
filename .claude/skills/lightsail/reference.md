# lightsail: reference

| #   | Task                                                                     | Where it's shown working                                                                    |
| --- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| 1   | [The map first](#1-the-map-first)                                        | `docs/northwind/map.ts`, `docs/northwind/map.svg`                                           |
| 2   | [The document view](#2-the-document-view)                                | `examples/northwind/northwind.sql` (the smallest: `examples/lists/lists.sql`)               |
| 3   | [Writes, and refusals in words](#3-writes-and-refusals-in-words)         | `examples/northwind/northwind.sql` (its triggers), `tests/northwind/story.test.ts`          |
| 4   | [Who's in, and other links](#4-whos-in-and-other-links)                  | `examples/northwind/northwind.sql` (`staff`, `sees`, `us`, `link`), `src/members.sql`       |
| 5   | [The server](#5-the-server)                                              | `examples/northwind/server.ts`, `examples/northwind/main.ts`                                |
| 6   | [The page and its routes](#6-the-page-and-its-routes)                    | `examples/northwind/index.html`, `page.ts`, `route.ts`, `src/route.ts`                      |
| 7   | [Elements: a thing drawn](#7-elements-a-thing-drawn)                     | `examples/northwind/components/` (the smallest: `a-sum.ts`; fields: `fields.ts`)            |
| 8   | [The look](#8-the-look)                                                  | `examples/northwind/northwind.css`, `src/page.css`                                          |
| 9   | [The door's words](#9-the-doors-words)                                   | `examples/northwind/northwind.md`, the `skill` branch of `northwind.sql`, `src/door.md`     |
| 10  | [Tests and the walk](#10-tests-and-the-walk)                             | `tests/northwind/`, `tests/dom.ts`                                                          |
| 11  | [Written into the blank page, at runtime](#11-written-into-the-blank-page-at-runtime) | `examples/blank/northwind.ts`, `tests/blank/northwind.test.ts`, `src/views.md` |
| 12  | [Traps](#12-traps)                                                       | met while building                                                                          |

## 1. The map first

Before any code: the story, drawn as one picture of the documents, and approved by the person whose app it is.
Each document is a box named as its route (`orders`, `order/<id>`, `customer/<code>`), with what is in it (its
kinds), who reads it, who writes what, and the rules in a line each. Arrows are how one leads to another (an
order to its customer). The picture is the brief: what is built is what was drawn, and a change to the plan is a
change to the picture first.

Northwind's is `docs/northwind/map.ts`, which draws `map.svg` (`bun docs/northwind/map.ts`). Its words are the
rules' own: when the SQL changes a rule, the map's line changes with it.

## 2. The document view

An app's SQL file (`northwind.sql`) is run at every start, so everything in it can run twice: tables are
`create table if not exists`, and views and triggers are dropped first (`drop view if exists …`). Money is whole
cents; a rule a row must keep is a named check on its table, and its name is the refusal's words:

```sql
price integer constraint "a price can't be negative" check (price >= 0),
```

**Who sees what is a view of its own**, said in one sentence, and every document's branch joins it. Northwind's:

```sql
-- you see the orders taken by you or by anyone below you
create view sees (who, employee) as
select a.who, b.employee from asks a join staff s on s.member = a.member join below b on b.boss = s.employee;
```

**`document` is one branch per document**, `union all`: a `who`, the document's name, the kind of thing, its
id, and its body as JSON. A list and a thing's own are two documents, and a thing can be in both (an order in
`orders` and in `customer/VINET`): said alike in each, a write to it is heard in both.

```sql
create view document (who, doc, kind, id, body) as
select s.who, 'orders', 'an-order', o.id, json_object('company', o.company, 'total', o.total)
  from sees s join an_order o on o.employee = s.employee
union all
select r.who, 'order/' || o.id, 'the-order', o.id, json_object(…, 'open', r.us and o.shipped is null)
  from order_reader r join orders o on o.id = r.ord
union all
…
union all select * from members;   -- who's in (lightsail's own); blank's apps add: union all select * from views
```

- **It ends with who's in**: `union all select * from members` (lightsail's own, not added for you); in blank,
  `… union all select * from views` after it.
- A document's name is its route (`order/10248` is `#/order/10248`), and its first word chooses the elements.
- A body says what the page needs to draw and what its triggers need to decide: Northwind's `open` and `us` say
  whether the order can be changed, and by whom, so the page greys what can't be.
- A list newest first is a subquery with its `order by`: `select * from (select … order by o.id desc)`.
- A thing that holds others says them in its body: `json_group_array(json_object('kind', 'a-product', 'id', p.id,
  'body', json(p.body)))` (`products`' `a-category`); each held thing is a row of the document too, so a write
  finds it.
- A sum, a count or a name beside an id is read, never written: say it in the body, and write what it comes from.

## 3. Writes, and refusals in words

A write is an `insert` (add), `update` (edit) or `delete` (remove) on `document`, and an `instead of` trigger
says what it means, one per kind and document:

```sql
create trigger add_line instead of insert on document
when new.doc like 'order/%' and new.kind = 'an-order-line'
  -- only for whoever may read the order: anyone else's write finds no trigger, and changes nothing
  and exists (select 1 from document where who = new.who and doc = new.doc and kind = 'the-order') begin
  select raise(abort, 'only we change an order') where not exists (select 1 from us where who = new.who);
  select raise(abort, 'a shipped order is only read')
    from orders where id = cast(substr(new.doc, 7) as integer) and shipped is not null;
  select raise(abort, 'a discontinued product can''t be ordered')
    from product where id = new.body ->> 'product' and discontinued;
  insert into order_line (ord, product, price, qty) …;
end;
```

- A refusal is `raise(abort, '…')` in the words the business would say, and the page and the agent are told it
  as it is: write it for them.
- An edit is given only the fields that change; the trigger reads the rest from `old.body`.
- A write nothing changes is refused as `nothing changed`, so a trigger's `update` says `where … is not …` for
  each field it sets.
- An edit's fields are merged into the body (`json_patch`): a field given as `null` is taken out, so
  `new.body ->> 'note'` is null (a boat put back in service).
- A thing is removed through any document that holds it.
- Today is `date('now')`, in UTC, not the user's own day. A rule on today goes in a trigger: a check can't call
  `date('now')`.
- What a person may do is decided here, never in the page. **The page hides or greys what the body says can't
  be**: say it in the body as a field (`mine`, `open`, `us`), and the element reads it:
  `this.$("cancel").hidden = this.getAttribute("mine") !== "1"`. A boat's "back in service" is the secretary's,
  so `the-boat`'s body says `mine` for them alone, and its button is there for them alone. A refusal is for what
  slips past, never what the page offered.

Test each rule in SQL, through `s.write(who, …)`, before there is a page (§10).

## 4. Who's in, and other links

`members(db, sql, { root })` puts lightsail's trust network around the app's SQL: members, invitations, a link
for each, and links for agents (`src/members.sql`). The first member's link is `ROOT_TOKEN` (`foo` on your own
machine: `/in/foo`).

- **An app whose people are its members** (a club, a family) needs nothing more here: `asks` and `member` are
  its people, and the first member (`member.id = 1`) is whoever the app makes of them (a secretary).
- **What only the first member does, on the page**: who's in is a document of `a-member` things, each with its
  `key` (the member's id) and `me` ("1" for you), in the light DOM. A form for the first member alone:
  `body:not(:has(a-member[me="1"][key="1"])) .secretary { display: none; }`. The trigger still refuses everyone
  else.
- **A member as one of your own people**: a view from member to person by name (Northwind's `staff`, a member
  being the employee of that name), and a trigger on `member` refusing a name that isn't one
  (`member_employee`). Who may invite whom is that trigger's too ("you invite only those below you").
- **`asks (who, member, agent)`** is who is asking for which member: a member for themself, an agent for the
  member whose link it has. Join it, never `member`, so an agent sees and does what its member may.
- **Another kind of link** (a customer's, a guest's): remake `link`, `select * from member_links union all
  select token, 'customer/' || id, null from customer`, with a `token` column on the table
  (`default (seal(lower(hex(randomblob(16)))))`). Its `who` is `customer/VINET`; give it documents of its own,
  and a page that carries its link (§5).
- An agent is told no link (`'path', iif(u.who glob 'agent/*', null, …)`).

## 5. The server

```ts
const db = new Database(file);
members(db, sql, { root });            // the trust network, around the app's SQL
const s = lightsail(db);
Bun.serve({
  port,
  routes: {
    ...s.page("/", page, { fresh: dev }),                                       // the page, filled for who you are
    ...s.page("/customer", customerPage, { fresh: dev, carried: true }),        // a link in the address
    ...s.routes,                                                                // /in/:link, /out, /live
    "/mcp/:link": door(s, words),                                               // the door
  },
  websocket: s.websocket,
});
```

- A store that's new is given its rows once (`if (!db.query("select 1 from employee").get()) db.run(data)`).
- `carried: true` is a page opened by `?link=…`, which leaves the browser's own link (its cookie) alone: a
  customer's page.
- Each example keeps its store beside its code, unless an environment variable says where (`NORTHWIND`), and
  runs on a port of its own (Northwind 3460); a walk runs on `:memory:` (`lightsail-northwind-walk`, 3461).

## 6. The page and its routes

The page is places for documents, each `<lightsail-doc>`, and links to routes. A route is `#/` and a document's
name; the router (`lightsail/route`) opens it in the page's place, so there is no table of routes:

```html
<nav>
  <a href="#/orders" data-to="orders order">Orders</a>     <!-- marked for orders, and for an order -->
  <the-members as="avatar"><a slot="mine" id="me" href="#/employee/">My page</a><lightsail-doc doc="members"></lightsail-doc></the-members>
</nav>
<main>
  <section id="lists"><form id="take-order">…</form><lightsail-doc id="list" doc="orders"></lightsail-doc></section>
  <section id="open"><a class="back"></a><lightsail-doc id="here"></lightsail-doc></section>
</main>
<p id="no" role="status"></p>
```

```ts
import { route } from "lightsail/route";
const beside = { order: { list: "orders", row: "an-order" }, customer: { list: "customers", row: "a-customer" } };
route({ here: $("here"), list: $("list") }, "orders", beside, (doc) => { /* what goes with it */ });
```

- A list opens in `list`; a thing's own (`order/11074`) in `here`, with its list beside it in `list`, its row
  marked (`--open-row`, on its `open` part). Two documents, each live: a write in one is heard in the other.
- A thing with no list (`employee/2`) has the place to itself. A page of one place gives `here` alone.
- A document that isn't a thing's own (`bookings`, my own) opens in `list`, as any list does: name it in the nav,
  and leave it out of `beside`.
- `a.back` is the way back to the list on a phone, named as the nav names it. The nav's link to where you are is
  `aria-current`; `body[data-doc]` and `body[data-route]` say where the page is, for a stylesheet.
- A form writes through its document: `list.write("an-order", null, { customer })`; a refusal comes back as the
  `no` event, said in `#no`.
- `slot="mine"` in `the-members` is the page's own links, heading who's in.
- What a route needs besides its documents is opened with it: an order's lines are chosen from the products, so
  `opened` opens `catalogue` on `products` while an order is open.

## 7. Elements: a thing drawn

Each kind is an element of its name, made from `Thing`: its display is a shadow DOM of named parts, and its
body's fields are its attributes.

```ts
import { define, template, Thing } from "lightsail/thing";
const display = template(`<a part="open"><span part="words"></span><span part="figure"></span></a>`);
export class ASum extends Thing {
  static observedAttributes = ["employee", "name", "total"];
  constructor() { super(display); }
  attributeChangedCallback() {
    this.$<HTMLAnchorElement>("open").href = `#/employee/${this.getAttribute("employee")}`;
    this.$("words").textContent = this.getAttribute("name");
  }
}
define("a-sum", ASum);
```

- A row in a list is a link to its own document (`#/order/11074`); a link to another document is a link to its
  route, drawn as a link only where the reader may go (Northwind's `link()`, in `fields.ts`).
- An element never writes a table: `this.write({ qty: 20 })` asks its document, and `null` takes it away, after
  `this.ask(…)` in a `<dialog>` (never `confirm`).
- Fields written where they stand are `fields.ts`'s `Fields`: each changed asks one write of its own, and greys
  when the body says it can't be (`open`, `mine`).
- A field absent from the body is `null` in its JSON, and its attribute is gone: read `getAttribute(k) ?? …`.

## 8. The look

The app's stylesheet imports `lightsail/page.css` (the page, its line of words, a document's things by their
parts, the dialog, a member's row) and draws its own parts with `::part()`:

```css
@import "lightsail/page.css";
:is(#list, #here) > an-order::part(open) { display: grid; grid-template-areas: "words figure" "whose state"; }
```

- Two documents side by side at a desk; one at a time where they don't fit (`@media (max-width: 64rem)`), with
  `a.back` shown; a phone at `42rem`.
- Each column draws its rows by its own width: `container-type: inline-size` on it, and `@container (max-width:
  34rem)` for its compact rows.
- A form shows with the list it adds to: `#lists:has(> #list[doc="orders"]) #take-order`.
- Look at it at a desk and on a phone before saying it works (§10).

## 9. The door's words

An agent comes in by a link a member made for it (`/mcp/<link>`), and reads `read_skill` first: the door's own
words (`src/door.md`), then the app's. The app's are two:

- **For whom it works**: the app's `skill` document, a branch of `document` read as the agent's member reads
  it, each thing's `text` in order. Northwind's says whom you work for, who they report to, the people below
  them with their orders, what they may do, and the tasks only they may do, as worked calls:

  ```sql
  select u.who, 'skill', 'a-word', 1, json_object('text', 'You work at Northwind … for ' || e.first || …)
  from us u join employee e on e.id = u.employee
  union all
  select u.who, 'skill', 'a-word', 2, json_object('text', '**Keep products.** `edit_thing` a `the-product` …')
  from us u where u.boss
  ```

- **For everyone**: `door(s, words)`, the app's `.md` (`northwind.md`): its documents in a table of what leads to
  what, its numbers (cents, whole percents, what a total is), each task as a worked call, and the refusals with
  what to do about each.

Write practical help, not theory: what to call, with what, and what it answers. Then give a fresh agent only a
link and one request, and read what it did (§10): where it misreads, the words are wrong.

## 10. Tests and the walk

- **The rules, in SQL**: `tests/northwind/story.test.ts` starts the app on `:memory:` and writes as each person
  (`s.write(who, …)`), asserting what each reads and each refusal's words, an agent at the door included.
- **The page, in happy-dom against the real server**: `tests/northwind/page.test.ts`. `enter(url)` (from
  `tests/dom.ts`), the page's html put in the body, `browser.link = "foo"`, then the page's script imported;
  `until(() => …, "what")` waits for what the socket brings. Test what was asked in its words (a write in the
  order is heard in its row beside it).
- **The gate**: `bun run verify`, the format, the types, and every line and function of what runs.
- **Unlooked at, it doesn't work yet.** If you can't open a browser, say so when you hand it over: the person
  tries it (blank's Try, then the page) and the look is theirs to judge. Then walk it as each person: a member
  who isn't the first one sees no control the SQL would refuse them.
- **The walk**: the app on its walk port, looked at at a desk and on a phone (the browser pane's `mobile`), every
  route; a change shown in a screenshot.
- **An agent**: a fresh model given only a link and a request ("Ship order 11074"); what it did, and what it
  said, read against the store.

## 11. Written into the blank page, at runtime

The blank page (`examples/blank/`) is a store with who's in and nothing more; an app is written into it through
the door as one change (`add_thing` on `drafts`), tried on a copy, and made everyone's when a person approves
it (an agent never does). **Call the door's `read_skill` first**: what it says of the app itself is
`src/views.md`, the rules a change is held to, and it is the reference for this section.

- **The names are the app's own**: `boats.sql`, `boats.step.sql`, `boats.css`, `a-boat.js`. A name's ending says
  what it is; the table below is Northwind's, as an example.
- **Written again**, a fix, it is `edit_thing` of the `a-draft` with all of its `code` (every view, as it is now):
  the same change, a version on, tried again. Approved, a fix is a new change, the same files written again.
- **The first member is "Root"** until renamed: by the person, or by the app's step (Northwind's names them the VP).
  Who the first member is to the app (a secretary, the VP) is the first member, `member.id = 1`.
- **A script has in reach** what it imports: `lightsail/thing` (`Thing`, `define`, `template`, `asks`, …) and
  `lightsail/route`, and the views beside it (`./fields.js`). `<lightsail-doc>` and `<the-members>` are already on
  the page. An older view's `const { Thing } = lightsail;` still runs; write imports.
- **The blank page says a refusal itself**, in `#no`, and clears it when a write goes through; a view needs no
  line of words of its own unless it says more (Northwind's says what each route is).
- **Write the change with a small script** that reads the app's files and calls the door:
  `examples/blank/lists.ts` (files as they are) or `examples/blank/northwind.ts` (TypeScript, transpiled), and
  `examples/blank/write.ts` for the call.

| View                 | What it is                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `northwind.step.sql` | run on approval, before the SQL: the tables it fills (`create table if not exists`) and its rows (`insert or ignore`), so that written again, as a fix is, it finds them there. Its tables, indexes too (`create unique index if not exists`), stay in the SQL as well |
| `northwind.sql`      | the SQL, run at every start; its `document` ends `union all select * from members union all select * from views`, or the page loses who's in and itself |
| `northwind.md`       | the door's words for everyone                                                                  |
| `page.html`          | the page at `/`: what its body holds                                                          |
| `customer.html`      | the page at `/customer`, opened by a link in its address; a bearer reads the page's html, css and js, never its SQL or words |
| `northwind.css`      | the look, without its `@import` (the blank page has `page.css`)                                |
| `customer.css`, `customer.js` | that page's own: drawn and run at `/customer` alone                                   |
| `an-order.js`, `fields.js`, `route.js`, `page.js` | modules: `import { Thing } from "lightsail/thing"`, `import { Fields } from "./fields.js"`; each runs once what it imports from has |

`examples/blank/northwind.ts` makes all of it from Northwind's own files (`bun run blank:northwind <door>`):
TypeScript transpiled, `./components/x.ts` named `./x.js`. Tried, it says whether it runs on a copy, and a start
after it, and the tables it makes; Try shows the page as it would be, in a frame, on a copy. The first member
approves it at the page. A fix is the same files written again, tried and approved the same way.

- A page's html is what its body holds, so a class on its `<body>` is lost: key a page's look on its route
  (`body[data-route="customer"]`), which the router sets.
- Views are ordered by name, so two stylesheets that both set `body` go by name: say which page a rule is for.
- Blank keeps a strip at the top while its corner holds something (a change waiting, or a member no view places):
  a view that places who's in (`<the-members>` in its nav) has the corner's taken away.

## 12. Traps

- **A redraw takes away attributes the body doesn't have**: mark an open row with a style rule (the router's),
  never an attribute set on it.
- **A thing new at a document's top is put at its end** (todo 68): Northwind's `route.ts` moves a new order to
  where newest first says.
- **happy-dom has no popover API and no `a.part`**: mock `hidePopover`; set `part` by its attribute.
- **Bun's hot reload can fail mid-edit** ("Failed to load bundled module"): restart the server.
- **A walk server that doesn't watch** serves what it started with: restart it after a change to `src/`.
- **A walk's store in memory is lost when the server stops**, and a person's approval with it: walk blank on a
  store in a file.
- **macOS SQLite keeps `legacy_alter_table` on**: a rename checks no view there, and does on Linux, where it
  runs live; try a change to a store's shape on a copy of an old store.
- **`s.who(link, true)` asks for an agent's link**; a member's or a customer's is `s.who(link)`.
- **A page never asks by `confirm`, `alert` or `prompt`**: in a WebView or the browser pane they answer no,
  unseen. Ask in a `<dialog>` (`this.ask`).
