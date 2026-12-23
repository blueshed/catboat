<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/artwork/catboat-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/artwork/catboat-logo-light.svg" />
    <img alt="catboat" src="docs/artwork/catboat-logo-light.svg" width="256" height="72" />
  </picture>
</h1>

**Realtime multiplayer apps for small groups and their AI agents, grown while they are used — on SQLite or PostgreSQL.**

Start from a blank page, and an AI agent writes the app while you use it. Each change it writes, tables, rules and page
together, is tried on a copy of your store, previewed there in a sandboxed frame, and live for everyone once a person
clicks **Approve**. Or write the app yourself, in SQL and HTML/JS.

What one person or agent writes, everyone who may see it sees at once. People come in by a link, and everyone, agents
too, reads and writes by the same SQL rules. The store is one SQLite file, or a PostgreSQL database that several servers
share. There is no build pipeline, no ORM, and zero runtime dependencies — just [Bun](https://bun.sh), SQL, and standard
Web Components.

It was named lightsail until 0.2.0.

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

- **Without one:** three scripts write an app in for you, a step at a time. Run each, and click **Approve** before the next:

  ```bash
  bun run blank:lists <door>    # shared lists
  bun run blank:aisles <door>   # their items in aisles
  bun run blank:tasks <door>    # and tasks whose steps wait on each other
  ```

---

## Why CatBoat?

- **Apps grown live, an assembly at a time.** An agent writes a migration (its steps, its SQL views and triggers, and a
  description of the change for agents), Web Components and their styles as one assembly, kept in the store
  (`catboat/assemblies`). CatBoat tries it on a copy of your store, runs its page in an opaque-origin `<iframe>`, and
  applies it in a single transaction when a person approves it — no rebuild or redeploy.
- **SQL is your entire backend.** Define a view for each doc, saying who can see what, and
  `INSTEAD OF` triggers on it for who can change what. Reads, writes, permissions, validation messages, and
  realtime deltas all come from those views.
- **Realtime by default, no frontend framework.** Pages arrive with their `<catboat-doc>` elements
  already filled on the server; standard Web Components render that data once in the browser and stay
  synced over WebSockets, sent only the fields that changed.
- **SQLite or PostgreSQL.** One Bun process and one SQLite file, [backed up](docs/guide.md#backing-up-a-database) while it
  runs or stopped; or [a PostgreSQL database](docs/guide.md#postgresql) and several servers, with the same docs, assemblies,
  Preview, undo and compute. A script moves a Blank from SQLite to PostgreSQL; its views and triggers are then written
  again in PostgreSQL's SQL.
- **Undo, for what your agents did too.** Each member steps back through their own last changes and those of the agents
  whose links they made; the button says whose is next ([Undo and redo](docs/guide.md#undo-and-redo)).
- **Invite-only link auth.** Add members by sending them a private link — no passwords, no OAuth, no
  sign-up forms. Optional at-rest link encryption via `LINK_KEY`.
- **First-class AI agents (MCP).** Any app can expose a stateless MCP endpoint (`/mcp/<token>`) via `app(..., { mcp })`. Agents
  read and write through the exact same SQL rules as humans, but cannot see private links, invite
  members, or approve assemblies.
- **Built-in file uploads.** Attach images and files stored in a local folder or any S3-compatible
  bucket (using Bun's native S3 client). Access is enforced by the same SQL view.
- **Each member's compute.** Each member may keep cells of their own: values, and formulas over other cells, theirs and
  those others share, worked out in the write that changes what they read. Sources bring in what a formula can't reach:
  the time, a doc, what an address answers, or a service such as Claude, with a key the member gave at their own page
  ([Compute](docs/guide.md#compute)). It is on in Blank: [the harbour](examples/assemblies/harbour) and
  [the headcount](examples/assemblies/headcount) are two assemblies made of it.

---

## How It Works

![A browser page and an AI agent send the same JSON messages to CatBoat, which selects, inserts, updates and deletes through a doc's SQLite view, over the app's tables and triggers](docs/artwork/how-it-works.svg)

Every doc's query is a view, named `doc_` and the first word of the doc's name, describing what each user sees (this is
SQLite's; [PostgreSQL's](.claude/skills/catboat/reference/postgres.md) is alike):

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

Six, each showing something the others don't. Between them they are the two loops, people using an app and people changing
it, with their agents in both.

| Example                                        | What it shows                                                                                                                                                                             | Start it                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **[Lists](examples/lists)**                    | **People share something live.** What one writes the others see at once; with pictures, undo, and a link for each one's agent                                                             | `bun run dev`                                                   |
| **[The café](examples/cafe)**                  | **Each sees their own part.** Front of house, the kitchen, and a customer who follows their order by its link, with no account ([try it on Nibrun](https://nibrun.com/apps/catboat-cafe)) | `bun run cafe`                                                  |
| **[Northwind](examples/northwind)**            | **A whole business.** 830 orders and all they lead to; you see those taken by you, or by anyone below you, and a customer sees their own                                                  | `bun run northwind`                                             |
| **[Blank](examples/blank)**                    | **An app grows while it is used.** An agent writes the next piece, you preview it on a copy of your data, and it is live when you approve it                                              | `bun run blank`                                                 |
| **[The harbour](examples/assemblies/harbour)** | **It works things out from what is so now.** The wind at Cowes, who is aboard, and the most wind each will sail in make one answer: do we sail?                                           | in Blank: `bun run blank:in <door> examples/assemblies/harbour` |
| **[The dungeon](examples/assemblies/dungeon)** | **People and an AI agent at one table.** Each person is a hero who sees as far as their light; the agent is the master, moves the monsters and tells the tale                             | in Blank: `bun run blank:dungeon <door>`                        |

In local development you are the first member, at `/in/foo`. [More to look at](examples/README.md).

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
- `BLANK`, or `DATABASE_URL` with `POSTGRES_TRIAL_URL` — for `blank`; the SQLite file on a disk that is kept, or the
  PostgreSQL database and the role its drafts are tried as.
- `FILES` or `S3_BUCKET` — persistent folder or S3 bucket for uploaded files.
- `LINK_KEY` _(optional)_ — encrypts stored links, and the keys members give compute, at rest.
- `TRAIL=1` _(optional)_ — for `blank`; records every write in the audit trail (capped at 1,000 rows / 90 days) and shows the **Trail** popover to auditors.
- `AUTH=catboat/google` _(optional)_ — Google OIDC sign-in (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, optional `GOOGLE_REDIRECT_URI` and `GOOGLE_HD`). For local development without external verification, use `AUTH=./examples/auth/dev.ts` against a copy of a store (never in production; starting with `AUTH` locks a store into account mode).
- `GUEST_LINKS=0` / `PUBLIC_FILES=0` _(optional)_ — disable guest `?link=` pages/sockets/files and unauthenticated `who = 'anyone'` public file downloads independently.

---

## Who Builds It

Peter directs catboat, and says when it is committed, released and deployed. Claude (Claude Code) and Gemini write it, and
they and Codex review it. The last review is in [feedback/](feedback/) and those before it in
[feedback/archive/](feedback/archive/), each naming who wrote it and the commit it reviewed. The CHANGELOG says what was
done about what each found.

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
- [docs/archive/](docs/archive/) — what is finished and kept: plans since built, what is no longer deferred, and
  [every change before 0.1.0](docs/archive/history.md), day by day

Run the full verification gate (formatting, typechecking, and tests at 100% line & function coverage):

```bash
bun run verify
```

---

> An AI can already build you a web app in five minutes — and leave you with a repo, a deploy pipeline, and a cloud
> stack to babysit forever. Starting from `blank`, CatBoat gives AI a small, safe, live canvas where a group can grow
> an app while using it, try every change on real data before approving it, let agents use the app under the same SQL
> rules, and keep the entire thing — code and data — in one store they own: a SQLite file, or a PostgreSQL database.
