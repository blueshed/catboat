# Working on lightsail

For an agent working on the library. What it is is the README, what each phase of its two loops (runtime and
building) takes and gives is `docs/spec.md`, and how each part works is `docs/guide.md`: read them first. A change holds to the spec's rule:
it keeps what its phase gives, and asks nothing new of an earlier phase or of the app.
To build an app on lightsail, in order, load the `lightsail` skill (`.claude/skills/lightsail/`). An agent
using a running app through its door reads `src/door.md` instead (the door serves it as `read_skill`);
it is a different reader, and the two aren't merged.

## How work is done here

- **Each fact is said in one place**, and everything else links to it: the words and the phases are
  `docs/spec.md`'s, how each part works `docs/guide.md`'s, how an app is built the `lightsail` skill's references.
  A copy is how they drift.
- **Bun only.** Bun and its SQLite run it, and nothing else: no runtime dependency is added. To develop
  it, Bun's types and happy-dom. Scripts are `bun run …`; files are written as files, not by the shell.
- **The gate is `bun run verify`**: the format, the types, and the tests at every line and function of
  what runs. Not `bun test --coverage`, which neither checks the format nor holds coverage at 100%.
  It passes before a commit.
- **Every commit carries its CHANGELOG line**, under `## [Unreleased]`, in plain words, quoting Peter
  where it was his. What isn't done is a todo: a line in `todo.jsonl` with its number, and the
  CHANGELOG says the number. Nothing is "not yet" without one. Each todo names its `phase` (`docs/spec.md`).
- **`feedback/` is reviews, and only reviews.** A review is `feedback/NNN-<commit>.md`, numbered in the order
  reviews are written, naming who wrote it and the commit it reviewed. What it found is mended or made a todo,
  and the CHANGELOG says which. How to review is the `reviewing-lightsail` skill
  (`.claude/skills/reviewing-lightsail/SKILL.md`, a plain file any reviewer reads, Claude or Gemini). Specs, stories and design notes are in `docs/`.
- **Commits, pushes and deploys are on Peter's word**, each time. Work lands on `main`.
- **`live` is what Railway runs.** Both apps deploy from it (`blank` and `lists`, each with its own
  store on its own volume); a push to `live` moves both. It moves to `main` on Peter's word.
- **A store is brought forward by steps** (`src/forward.ts`), run once each, on stores that exist.
  macOS SQLite keeps `legacy_alter_table` on, so a rename there checks no view; Linux, where it runs
  live, checks every one. A step turns it off, and a change to a store's shape is started on a copy
  of an old store, as strict as Linux, before it goes live.
- **A change to a running app is an assembly** (a migration, web components and their styles) written
  through its door (`add_thing` on `assemblies`), tried on a copy of the store. Only a person approves it; an
  agent never does, and never clicks Approve for them.
- **A page asks in a `<dialog>`** of its own, never by the browser's `confirm`, `alert` or `prompt`:
  those aren't shown everywhere (a WebView, a browser pane), and there they answer no, unseen. A test
  holds `src/` and `examples/` to it.
- **A page is looked at, at a desk and on a phone,** before it is said to work.

## The tests and the stores

The tests are sorted by what they test: `tests/core`, `tests/lists`, `tests/spec`, `tests/cafe`,
`tests/northwind` and `tests/blank`, and each holds its own alone (core every line of `src/`, an example's all of that
example). The page's side runs in happy-dom.

```bash
bun run verify
```

`bun run bench` shows what a write costs. `bun run phases` draws the spec's picture again after a todo or a
phase changes; the tests fail while it is behind. `bun run lighthouse` checks lists' page in Chrome (100 on all
four is the bar).

Each example keeps its store beside its own code (`examples/lists/lists.sqlite`,
`examples/spec/spec.sqlite`, `examples/cafe/cafe.sqlite`, `examples/northwind/northwind.sqlite`,
`examples/blank/blank.sqlite`), unless `LISTS`, `SPEC`, `CAFE`, `NORTHWIND` or `BLANK` says where. `.env.example` says each setting. A store, its link
tokens and `ROOT_TOKEN` are never printed or committed.

## The files in `src/`

- A doc's query is a view of its own, `doc_` and the first word of its what (`doc_order` for `order/10248`), with
  its triggers; a write goes to it alone. `members()` joins them all as `document` at each start.
- `src/lightsail.ts`: `lightsail(db)` gives `page(path, html, { fresh, carried })` (routes to spread into
  `Bun.serve`: its shell bundle, the filled page at `path`, and when `carried` a websocket taking `?link=…`),
  `routes` (`/in/:link`, `/out`, `/live`), `websocket`, and `who`, `list`, `open`, `close`, `write` for the door
  (and `holds`, for files), and `around(f)`: what a module does around each write that SQL can't.
- `src/lightsail-doc.ts`: `<lightsail-doc doc="…">`, the doc's element. Each thing is a child element named by its kind,
  its fields (`body` in the code, todo 91) as attributes; a field that is a thing, or a list of them, is its children,
  in order. The doc's top is what no thing in it holds; a thing held is told by its kind
  and key (`id` in the code, todo 91) wherever it stands, and writes where it stands. The page's own custom elements
  draw what a person sees; `doc.write(kind, id, body)` is a write. Its fields have none called `key`: that is the
  thing's key, on its element. Each doc's element says how the page stands, for a stylesheet to draw: `:state(lost)`
  while its websocket has dropped and it tries again, `:state(out)` when it isn't let in and tries no more. In either,
  nothing in a doc's element can be used (it is `inert`) and a write isn't sent: it is refused, in words.
  `doc.keep(file)` keeps a file and answers its name; `doc.href(name)` is where one is read from.
- `src/seal.ts`: `seals(db, key)` gives `seal` and `unseal`, and names them in SQL. `lightsail(db, key)`
  and `members` call it.
- `src/members.ts`: `members(db, sql, { key, root, said })` puts the trust network around an app's SQL:
  `src/members.sql` (its tables, `member_links`, `link`, `asks` and the `members` doc) before, `src/members.rules.sql`
  (what a write to `members` means) after, and answers what makes them again, on the store or a copy of it. The app's
  SQL may be asked of the store, from the assemblies kept there (`lightsail/assemblies`). A store from before is brought
  forward: its links sealed where they stand, so they open what they did.
- `src/forward.ts`: `forward(db)` gives `step(name, how)`: a change to the tables, run once and kept with
  its record. `has(db, table, column)` asks a store's shape.
- `src/files.ts`: `files(s, store, { max })` is the `/file/:name` route, and `folder(path)` a store.
- `src/a-link.ts`: `<a-link>`, the row a link made for an agent is drawn as.
- `src/a-member.ts`: `<a-member>`, a member's row, for any app.
- `src/the-members.ts`: `<the-members>`, who's in as an avatar, a strip or a list, with where to invite.
- `src/assemblies.ts`: `assemblies(db, sql)` puts the assemblies kept in the store around an app's SQL, the
  building loop: `src/assemblies.sql` (its tables, and the `code` and `assemblies` docs) before, what is everyone's
  of their migrations after it, and `src/assemblies.rules.sql` (what a write to them means) last;
  `serve(s, remake)` tries an assembly written and runs one approved. `assemblies.words` is what an agent is told
  of it (`src/assemblies.md`).
- `src/code.ts`: the code that is everyone's, drawn: `<a-style>` its look, `<a-component>` run, and the page's
  element placed (`<home-page>` at `/`, `<customer-page>` at `/customer`) for a web component to draw.
  `src/an-assembly.ts`: `<an-assembly>`, an assembly's row.
- `src/attrs.ts`: one mapping from a thing's key and fields (`id` and `body`) to its element: its own fields its
  attributes (an object or list that isn't things, as JSON text), and the things it holds its children; shared by
  `src/lightsail.ts` and `src/lightsail-doc.ts`.
- `src/door.ts`: `door(s, words)` is the MCP route (with `src/door.md`, its skill); the app's `skill` doc,
  read as the asker reads it, comes before its words.
- `src/route.ts`: `route(places, home, beside)`, the router: a route is `#/` and a doc's what, opened in the page's
  place, a thing's own beside its list. `src/script.ts`: a script kept in the store, read as a module, its imports and
  exports, for `lightsail/code` to run and `lightsail/assemblies` to try.
- `src/thing.ts`: `Thing`, what an app's own elements are made from: its display in a shadow DOM,
  named by parts; drawn once (`render`) after its attributes change together; an input filled (`fillIn`)
  unless someone is in it; `write` asked of its doc's element; a question asked in a `<dialog>` before it is
  taken away; a name (`names`) or a whole number (`counts`) written where it stands; a link copied;
  and the icons for a person and an agent.
- `src/page.css`: what every page shares: the page, its one line of words, a doc's element and the
  things in it by their parts, the dialog, a member's row, and a colour for each member (a thing
  that says `colour` is drawn in whose it is).

## One way to import

`package.json` says what `src/` gives, and an app imports by those names, wherever it is:

| Import                  | What it is                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `lightsail`             | `lightsail(db)`: the join (`src/lightsail.ts`)                                       |
| `lightsail/door`        | `door(s, words)`: the MCP route                                                      |
| `lightsail/members`     | `members(db, sql, { key, root })`: the trust network, around an app                  |
| `lightsail/files`       | `files(s, store)`: the files route; `folder(path)`, a store                          |
| `lightsail/forward`     | `forward(db)`: a store brought forward, a step at a time                             |
| `lightsail/seal`        | `seals(db, key)`: `seal` and `unseal`, where an app wants them itself                |
| `lightsail/a-link`      | `<a-link>`, the row a link made for an agent is drawn as                             |
| `lightsail/a-member`    | `<a-member>`, a member's row, for any app                                            |
| `lightsail/the-members` | `<the-members>`, who's in as an avatar, a strip or a list                            |
| `lightsail/assemblies`  | `assemblies(db, sql)`: the assemblies kept in the store, around an app's SQL         |
| `lightsail/code`        | `<a-style>`, `<a-component>`: the code that is everyone's, drawn; the page's element |
| `lightsail/an-assembly` | `<an-assembly>`, the row an assembly is drawn as                                     |
| `lightsail/doc`         | `<lightsail-doc>`, the doc's element                                                 |
| `lightsail/route`       | `route(places, home, beside)`: the router, a route a doc's what                      |
| `lightsail/thing`       | `Thing`, what an app's own elements are made from; its dialog and icons              |
| `lightsail/page.css`    | what every page shares; an app's stylesheet imports it                               |
