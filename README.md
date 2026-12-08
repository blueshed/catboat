<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="artwork/lightsail-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="artwork/lightsail-logo-light.svg" />
    <img alt="lightsail" src="artwork/lightsail-logo-light.svg" width="256" height="72" />
  </picture>
</h1>

SQL is the transaction. The document is the communication. lightsail is the join between them: a
query that answers in JSON, and a change that goes back through it.

Bun and its SQLite: nothing else to run it. To develop it: Bun's types, and happy-dom for the
page's tests.

## A document is a view

An app says what is said, and to whom, as one view:

```sql
create view document (who, doc, kind, id, body) as …
```

Each row is a thing in a document, as one person sees it: `body` is its JSON. Then:

- **Read** is `select` where `who` is me.
- **Write, add, delete** are `update`, `insert`, `delete` on the view. The app's `instead of`
  triggers say what each means beneath, and refuse in words (`raise(abort, '…')`). A rule a row
  must keep is on its table, once, named in the words its refusal says:
  `constraint "a list needs a name" check (…).`
- **Who can** is `select who`.
- **Who hears** is the view's difference across a write, for what each person has open.

A document is asked for one person at a time (`where who = ? and doc = ?`), so write the view so
that `who` reaches the tables: type the columns that hold ids (`integer`), index what the view
joins by, and make a part the view uses twice a view of its own, not a `with`. `bun run bench`
shows what a write costs.

## One message, both ways

```json
{ "doc": "list/1", "kind": "an-item", "id": 2, "body": { "text": "bread", "done": 1 } }
```

From a page: no `id` adds, no `body` deletes, some of a body changes it. To a page: the whole
body, or `"body": null` when it has gone. A write that is refused, or changes nothing, is
answered to its writer alone: `{ "doc": "list/1", "no": "only its maker names a list" }`.
A page opens a document with `{ "open": "list/1" }` (with `rev`, when the page arrived already
filled) and is told what is there in the same words — or nothing, if its `rev` still holds.

## A link is who you are

An app says whose each link is, as a table or a view: `link (token, who, label)`, its label null
for a person's own link, a name for one made for an agent. lightsail asks it and nothing else:
`/in/<token>` signs a browser in by a person's link, `/mcp/<token>` is the door an agent's opens,
and a page opened with `?link=<token>` in its address comes in by that link alone (with
`referrer-policy: no-referrer`, never setting or falling back to the browser's cookie).
`/out` signs the browser out: it forgets its link, which still opens what it did. It is a thing
done (a POST) by one of this site's own pages, so a link to it, or another site, signs nobody out.
A link is asked at every message and after every write: one replaced, or its member removed, opens
nothing from then on. Its page is closed (4401) before it can be told anything more, emptied, and
says so. One page is spared: the one whose own write replaced its own link. It stays in by the new
one and hears it, so it can send its browser there. (So a person has one link of their own. And
another page of theirs, though in the same browser, is closed with the rest: it is loaded again.)

A page's socket (`/live`) is always let in, and one with no link, or a link that opens nothing, is
closed at once with 4401 and the words for why: a browser can't tell a page why a socket was
refused, so the page would only guess, and go on trying.

So the trust network is a document like any other. In lists, `members` holds who's in and
the links you may see; inviting is an add to it, removing is a delete, and the rules are its
triggers:

- you invite as yourself, and the invitation is a link, made in SQL;
- you name only yourself;
- you remove only those you invited (the first member, anyone); those they invited, and what
  they made, move up to whoever invited them;
- a member's link is on the member (`path`), seen by whose it is and by whoever invited them; any
  change to it replaces it; replaced by its own member, their page goes in by the new one;
- a member makes links of their own for agents (`a-link`). An agent has a who of its own, which
  stands for its member: it sees and does what they may, but for links. It is told none (not
  its member's own, not one they gave, not another agent's) and deals in none.

The first member's link is `ROOT_TOKEN`.

## The door

`src/door.ts`: `/mcp/<token>`, MCP (2025-06-18 and older) over one POST route, nothing kept between
requests. Six tools, the
page's one message as named verbs: `list_docs`, `read_doc`, `add_thing`, `edit_thing`,
`remove_thing`, and `read_skill`. A write answers what changed in that document, and every open
page hears it. A refusal is in the app's words.

The skill an agent reads is `src/door.md`, served by the door's `read_skill`. An app adds its own
words about its documents: `door(s, words)`.

## The files

- `src/lightsail.ts`: `lightsail(db)` gives `page(path, html, { fresh, carried })` (routes to spread into
  `Bun.serve`: its shell bundle, the filled page at `path`, and when `carried` a socket taking `?link=…`),
  `routes` (`/in/:link`, `/out`, `/live`), `websocket`, and `who`, `list`, `open`, `close`, `write` for the door.
- `src/lightsail-doc.ts`: `<lightsail-doc doc="…">`. Each thing is a child element named by its kind, its
  body as attributes. The page's own custom elements are the view; `doc.write(kind, id, body)`
  is a write. A body has no field called `key`: that is the thing's id, on its element. Each
  document says how the page stands, for a stylesheet to draw: `:state(lost)` while its socket has
  dropped and it tries again, `:state(out)` when it isn't let in and tries no more. In either,
  nothing in a document can be used (it is `inert`) and a write isn't sent: it is refused, in words.
- `src/attrs.ts`: one mapping from a thing's `id` and `body` to its element's attributes, shared by
  `src/lightsail.ts` and `src/lightsail-doc.ts`.
- `src/door.ts`: `door(s, words)` is the MCP route (with `src/door.md`, its skill).
- `src/thing.ts`: `Thing`, what an app's own elements are made from: its display in a shadow DOM,
  named by parts; `write` asked of its document; a question asked in a `<dialog>` before it is
  taken away; a name written where it stands; a link copied; and the icons for a person and an
  agent.
- `src/page.css`: what every page shares: the page, its one line of words, a document and the
  things in it by their parts, the dialog, a member's row, and a colour for each member (a thing
  that says `colour` is drawn in whose it is).

## One way to import

`package.json` says what `src/` gives, and an app imports by those names, wherever it is:

| Import               | What it is                                                              |
| -------------------- | ----------------------------------------------------------------------- |
| `lightsail`          | `lightsail(db)`: the join (`src/lightsail.ts`)                          |
| `lightsail/door`     | `door(s, words)`: the MCP route                                         |
| `lightsail/doc`      | `<lightsail-doc>`, the page's document element                          |
| `lightsail/thing`    | `Thing`, what an app's own elements are made from; its dialog and icons |
| `lightsail/page.css` | what every page shares; an app's stylesheet imports it                  |

## The examples

`examples/lists/`: lists, shared by their maker, and the members. `lists.sql` is the whole app beneath
the page: its view and triggers are made anew at each start.

The page is `index.html`: it links `lists.css` (which imports `lightsail/page.css`) and one script,
`page.ts`, which imports each web component, a file of its own in `components/`. A component's
display is its shadow DOM; it names its parts and the stylesheet reaches them with `::part()`. A
component never writes: it dispatches `write` (some of its body, or null to be taken away) and
the `<lightsail-doc>` it is in hears it.

A page asks in a `<dialog>` of its own, never by the browser's `confirm`, `alert` or `prompt`: those
aren't shown everywhere (a WebView, a browser pane), and there they answer no, unseen. A test
holds `src/` and `examples/` to it.

```bash
bun run dev
```

(`examples/lists/main.ts` starts it; `examples/lists/server.ts` is the app, which the tests start too.)

Then `/in/foo` is the first member, on your own machine. Anywhere else, set `ROOT_TOKEN`
(`NODE_ENV=production` refuses to start without it). `.env.example` says each setting: copy it to
`.env`.

## Spec

`examples/spec/`: something worked out by several, a point at a time, people at a page and
agents at the door. Lists, but for whose a point is and whose a tick: an agent is a member
itself; a point is its sayer's to change; a tick on it is somebody else's agreement, and a point
everyone else has ticked is agreed. On the page a point is its words; beneath them who said it,
in their colour, and its number; and a mark for each of the others, ticked or waited for.
`spec.sql` is the whole of it beneath the page. It names nothing of lists: like lists, it imports
only `lightsail/…`. Its story is `feedback/spec-story.md`.

```bash
bun run spec
```

Port 3440, the same first link.

## The café

`examples/cafe/`: front of house, kitchen, and each customer's own order. A role is the documents
you're given (`menu`, `orders`, `order/<id>`, `kitchen`, `members`), and roles add; a customer is
a bearer holding their order's own link (`/order?link=…`), seeing only `order` read-only without
touching the browser's cookie. `cafe.sql` is the whole of it beneath the page. Its story and spec
are `feedback/cafe-spec.md`.

```bash
bun run cafe
```

Port 3450, the same first link.

Each example keeps its store beside its own code (`examples/lists/lists.sqlite`,
`examples/spec/spec.sqlite`, `examples/cafe/cafe.sqlite`), unless `LISTS`, `SPEC` or `CAFE` says where.

The tests are sorted by what they test: `tests/core`, `tests/lists`, `tests/spec` and `tests/cafe`,
and each holds its own alone (core every line of `src/`, an example's all of that example). The gate
is the format, the types, and the tests at every line and function of what runs, the page's side in
happy-dom:

```bash
bun run verify
```

`bun run lighthouse` checks lists' page in Chrome (100 on all four is the bar).
