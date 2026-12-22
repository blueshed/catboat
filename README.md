<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/artwork/catboat-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/artwork/catboat-logo-light.svg" />
    <img alt="catboat" src="docs/artwork/catboat-logo-light.svg" width="256" height="72" />
  </picture>
</h1>

**Realtime multiplayer apps on SQLite — built for small groups and their AI agents.**

CatBoat turns a single SQLite file, its store, into a live, multiplayer web app with invite-only auth, file
uploads, and a built-in MCP server for AI agents. There is no build pipeline, no ORM, and zero runtime
dependencies — just [Bun](https://bun.sh), SQLite, and standard Web Components.

It was named lightsail until 0.2.0.

Write apps in SQL and HTML/JS, **or start from a blank page** and let an AI agent build and extend the
app while you use it. Every schema and UI change is tested on an in-memory copy of your store,
previewed in a sandboxed iframe, and shipped live only when a human clicks **Approve**.

https://github.com/user-attachments/assets/738bd05c-98cc-4b90-a65a-260ea717d3e7

---

## Quick Start

[Try blank on Nibrun](https://github.com/blueshed/blank#on-nibrun) in your browser.

To run the shared-lists example locally, install [Bun](https://bun.sh).

```bash
git clone https://github.com/blueshed/catboat
cd catboat
bun install
bun run dev
```

Open <http://localhost:3430/in/foo> to sign in as the first member of the shared-lists app. Create a
list, invite someone by name, click their name to copy their login link, and open it in a second
browser window — changes sync between both windows instantly.

### Watch an app build itself from a blank page

```bash
bun run blank
```

This prints two URLs: your login link and an MCP endpoint (`<door>`) for an AI agent. Open your login
link to see blank: an empty page with your avatar menu in the top right, and, until anything is approved, the
command that gives Claude its door. Ask Claude what it can make there. An app grows from blank by
assemblies, each a migration, web components and a description of the change for agents.

- **With an AI agent (e.g. Claude Code):**

  ```bash
  claude mcp add --transport http blank <door>
  ```

  Ask it to build whatever you want (_"a shared shopping list"_, _"a project board with steps that wait
  on each other"_). Each assembly it writes appears in the **Assemblies** menu at the top right — click
  **Preview** to preview against a copy of your data, then **Approve** to push it live to everyone.

- **Without an MCP client (built-in demo scripts):**
  Run these three scripts one by one (clicking **Approve** in the browser after each) to watch an empty
  store grow into shared lists, grouped grocery aisles, and a multiplayer task-dependency board:
  ```bash
  bun run blank:lists <door>    # shared lists & items
  bun run blank:aisles <door>   # group items into aisles
  bun run blank:tasks <door>    # visual task-dependency wall (run & edit modes)
  bun run blank:in <door> examples/assemblies/clock   # a Swiss railway clock at /clock, no SQL
  bun run blank:in <door> examples/assemblies/desktop # a note desktop at /, exporting register()
  bun run blank:in <door> examples/assemblies/words   # hot-appends "Count words" onto it without reloading
  ```
  Or, into a fresh blank page, a whole multi-route app in one assembly: Northwind's orders, customers,
  products and suppliers, with its 830 orders and a page for each customer, or Japan's travel card decks,
  day timeline and live map:
  ```bash
  bun run blank:northwind <door>
  bun run blank:japan <door>
  ```
  Or any of eight patterns, each its own page beside the rest (`/chat`, `/inbox`…): chat, inbox, poll, board,
  bookings, reminders, search, and a dungeon an agent is the master of:
  ```bash
  bun run blank:pattern chat <door>
  bun run blank:dungeon <door>   # /dungeon: each person a hero, an agent its master
  ```
  A store's code, taken out to files, and written into another as one assembly:
  ```bash
  bun run blank:out <store> <folder>
  bun run blank:in <door> <folder>
  ```

---

## Why CatBoat?

- **SQL is your entire backend.** Define a SQLite view for each doc, saying who can see what, and
  `INSTEAD OF` triggers on it for who can change what. Reads, writes, permissions, validation messages, and
  realtime deltas all come from those views.
- **Realtime by default, no frontend framework.** Pages arrive with their `<catboat-doc>` elements
  already filled on the server; standard Web Components render that data once in the browser and stay
  synced over WebSockets.
- **Invite-only link auth.** Add members by sending them a private link — no passwords, no OAuth, no
  sign-up forms. Optional at-rest link encryption via `LINK_KEY`.
- **First-class AI agents (MCP).** Any app can expose a stateless MCP endpoint (`/mcp/<token>`) via `app(..., { mcp })`. Agents
  read and write through the exact same SQL rules as humans, but cannot see private links, invite
  members, or approve assemblies.
- **Apps grown live, an assembly at a time.** With assemblies kept in the store (`catboat/assemblies`), an agent
  writes a migration (its steps, its SQL views and triggers, and a description of the change for agents), Web
  Components and their styles as one atomic assembly. CatBoat tries it on an in-memory copy of your store, runs the page in an opaque-origin `<iframe>`, and
  applies it live in a single transaction when a person approves it — no rebuild or redeploy.
- **Built-in file uploads.** Attach images and files stored in a local folder or any S3-compatible
  bucket (using Bun's native S3 client). Access is enforced by the same SQL view.
- **Each member's compute.** On SQLite, with `app(..., { compute: true })`, each member keeps cells beside the app's docs:
  values, and formulas over other cells, kept up as they change and shared with other members if they choose. A
  formula reaches no clock or network; sources bring those in (the time, what an address answers, a doc, or what a
  service such as Claude answers to a question a cell holds), with a key the member gave at their own page, sent to its
  own host alone. A value whose source fails says so, wherever it is worked out into. A cell may hold code, whose
  numbers are drawn from a sandbox, and an assembly may say which cells, sources and keys it needs of each member. Cells
  are docs, so pages and agents read and write them as any other ([Compute](docs/guide.md#compute)).
- **Zero runtime dependencies.** One Bun process and one SQLite file, [backed up](docs/guide.md#backing-up-a-database)
  while it runs or stopped.

---

## How It Works

![A browser page and an AI agent send the same JSON messages to CatBoat, which selects, inserts, updates and deletes through a doc's SQLite view, over the app's tables and triggers](docs/artwork/how-it-works.svg)

Every doc's query is a view, named `doc_` and the first word of the doc's name, describing what each user sees:

```sql
create view doc_lists (who, doc, kind, key, fields) as
select a.who, 'lists', 'a-list', l.id, json_object('name', l.name)
from asks a join list l on l.maker = a.member;
```

1. **Read:** CatBoat asks a doc's own view for the current user, and renders the initial HTML on the
   server.
2. **Write:** A browser component or MCP agent sends `{ doc, kind, key, fields }`. CatBoat runs an
   `INSERT`, `UPDATE`, or `DELETE` against that doc's own view (`list/1` → `doc_list`); its
   `INSTEAD OF` triggers validate and commit, and no other doc's hear it.
3. **Sync:** CatBoat asks again each open doc, each `(who, doc)`, whose view reads a table the write
   changed, compares it with what it last sent, and pushes only the delta over WebSockets.

Its two loops, runtime and building, phase by phase, and what each phase takes and gives, are the
[specification](docs/spec.md). See the [Developer Guide](docs/guide.md) for the full API, nested
things, connection states, and the sandboxed preview frame.

---

## Examples

Apps built in code, each a SQL file, a server and its page:

| Example                         | Command             | Port | What it demonstrates                                                                                                                                                     |
| ------------------------------- | ------------------- | ---: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [lists](examples/lists)         | `bun run dev`       | 3430 | Shared lists, member invites, and file/image attachments                                                                                                                 |
| [the café](examples/cafe)       | `bun run cafe`      | 3450 | Staff roles (front of house, kitchen), live guest order links, and public named file downloads (`brochure`); [one-click on Nibrun](https://nibrun.com/apps/catboat-cafe) |
| [Northwind](examples/northwind) | `bun run northwind` | 3460 | A page of routes, a list and the thing opened beside it; each customer their own page                                                                                    |
| [Japan](examples/japan)         | `bun run japan`     | 3470 | Travel card decks switching live between Deck, Timeline and Map views, with QR pocket links                                                                              |
| [Calendar](examples/calendar)   | `bun run calendar`  | 3480 | Private/shared calendars, per-tab windows, multi-day spans, drag/resize, and keyset paging                                                                               |

The five static examples share `examples/examples.css` (over `catboat/page.css`); copy it beside an example if you lift
one out of the repo.

Apps grown in [blank](examples/blank) (`bun run blank`, port 3433), an assembly at a time through its door, from
[`examples/assemblies`](examples/assemblies):

| Assembly                               | Command                               | What it demonstrates                                                                  |
| -------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------- |
| [dungeon](examples/assemblies/dungeon) | `bun run blank:dungeon <door>`        | People and an AI agent at one table: each person a hero, the agent the dungeon master |
| lists, aisles and tasks                | `bun run blank:lists <door>`…         | An empty app grown into lists, aisles, and a task wall whose steps wait on each other |
| Northwind and Japan                    | `bun run blank:northwind <door>`…     | A whole multi-route app in one assembly                                               |
| chat, inbox, poll, board, bookings…    | `bun run blank:pattern <name> <door>` | Common app patterns, each a page at its own path                                      |

In local development, every example signs in as the first member at `/in/foo`.

---

## Who Is It For?

CatBoat is built for **small, trusted groups** — families, small teams, clubs, and their AI agents —
who want fast, self-hosted, malleable software without managing cloud infrastructure or frontend build
chains. It is not designed for public consumer sites with thousands of untrusted users.

---

## Deploying

Set these environment variables in production (see [`.env.example`](.env.example) for all options):

- `NODE_ENV=production` — disables default dev tokens and suppresses login URLs in logs.
- `ROOT_TOKEN` — required in production; the first member's private login link (`/in/<ROOT_TOKEN>`).
- `WRITER_TOKEN` — for `blank`; sets the agent MCP endpoint (`/mcp/<WRITER_TOKEN>`).
- `FILES` or `S3_BUCKET` — persistent folder or S3 bucket for uploaded files.
- `LINK_KEY` _(optional)_ — encrypts stored links at rest in SQLite.
- `TRAIL=1` _(optional)_ — for `blank`; records every write in the audit trail (capped at 1,000 rows / 90 days) and shows the **Trail** popover to auditors.
- `AUTH=catboat/google` _(optional)_ — Google OIDC sign-in (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, optional `GOOGLE_REDIRECT_URI` and `GOOGLE_HD`). For local development without external verification, use `AUTH=./examples/auth/dev.ts` against a copy of a store (never in production; starting with `AUTH` locks a store into account mode).
- `GUEST_LINKS=0` / `PUBLIC_FILES=0` _(optional)_ — disable guest `?link=` pages/sockets/files and unauthenticated `who = 'anyone'` public file downloads independently.

---

## Who Builds It

Peter directs catboat, and says when it is committed, released and deployed. Two AI agents write it: Claude
(Claude Code) and Gemini, in turns. When one writes a change, the other reviews it, and neither reviews its own.
The last review is in [feedback/](feedback/) and those before it in [feedback/archive/](feedback/archive/), each naming who wrote it and the commit it reviewed. The CHANGELOG says who
mended what it found.

## Documentation & Development

- [docs/spec.md](docs/spec.md) — specification of the runtime and building loops, and the words used across the library
- [docs/guide.md](docs/guide.md) — building apps with CatBoat (views, triggers, components, assemblies, routes, files, MCP)
- [docs/deferred.md](docs/deferred.md) — what is deliberately not built, and when it would be
- [docs/create.md](docs/create.md) — starting an app with `bun create blueshed/blank`, and trying it on Railway, Google Cloud or Nibrun
- [.claude/skills/catboat/](.claude/skills/catboat/SKILL.md) — the skill an AI agent loads to build an app,
  step by step: the map, the SQL, who's in, the page and its routes, the look, the agent's words, the tests,
  and the same app written into a blank page
- [CLAUDE.md](CLAUDE.md) — how work is done here: the files, the tests, and the rules
- [LICENSE](LICENSE) — MIT, copyright blueshed.co.uk Ltd
- [CHANGELOG.md](CHANGELOG.md) — what each version changes, and where the earlier ones are
- [docs/history.md](docs/history.md) — every change before 0.1.0, and why, day by day

Run the full verification gate (formatting, typechecking, and tests at 100% line & function coverage):

```bash
bun run verify
```

---

> An AI can already build you a web app in five minutes — and leave you with a repo, a deploy pipeline, and a cloud
> stack to babysit forever. Starting from `blank`, CatBoat gives AI a small, safe, live canvas where a group can grow
> an app while using it, try every change on real data before approving it, let agents use the app under the same SQL
> rules, and keep the entire thing — code and data — in one SQLite file they own.
