# Working on catboat

For an agent working on the library. Read three documents first: `docs/spec.md`, what each phase of catboat's two loops
(runtime and building) takes and gives; `docs/guide.md`, how catboat behaves, its limits and its upgrades; and
`docs/contracts.md`, what the parts of the library promise each other, why, and what was rejected. What it gives people is the
README. A change holds to the spec's rule: it keeps what its phase gives, and asks nothing new of an earlier phase or of
the app.

Asked for an app, start it from blank, by the `starting-on-catboat` skill. To build one in code instead, load the `catboat`
skill (`.claude/skills/catboat/`) and take its steps in order.

An agent that comes in through an app's door (its MCP endpoint) is another reader, and has only what the door serves:

- every app's door: `src/features/door/door.md`, in `read_instructions`, and `src/features/compute/compute.md` by name where the app keeps compute;
- blank's too: `src/building/assemblies.md`, in `read_instructions`, and by name the `modelling-catboat` skill, the `catboat` skill's
  query, writes, elements, page and patterns references (postgres too, on PostgreSQL) and `src/features/compute/needs/needs.md`.

So those are written for a reader who has nothing else, in JavaScript. What only the repository holds goes in their one
paragraph that begins "In catboat's repository, ", which the door leaves out. The two readers' documents aren't merged. The
tests run the app in `src/building/assemblies.md` (and `src/building/postgres/assemblies.pg.md`) as it is written.

## How work is done here

- **Each document has its reader.** A README is for people: what they get, and how to start. `CLAUDE.md`, `docs/` and
  the skills are for agents. An app's page speaks to whoever uses it, and its door to an agent already in it: an
  example's `README.md` is for people, and the file of its own name (`lists.md`) is what its door tells an agent. The
  `starting-on-catboat` skill is for an agent asked for an app in any folder, so it says what it needs itself; the
  template it starts is `docs/create.md`'s. A README says where an agent starts, and no more to it.
- **Each fact is said in one place**, and everything else links to it: the words and the phases are
  `docs/spec.md`'s, how catboat behaves, its limits and its upgrades `docs/guide.md`'s, how an app is built the `catboat`
  skill's references.
  A copy is how they drift.
- **Code here is copied, by people and by agents, so all of it is fit to copy.** Whoever changes an example or a module
  answers for the whole of what they leave, what was there before included; what a review asks of it is the
  `reviewing-catboat` skill's (The straight answer). A change to an example or a public API starts from a blank file: the
  lines a newcomer should copy, then compared with what is there. Each rule is written once, where a reader would look for
  it. A new feature is proved in `tests/`, and an upgrade that one store needs stays with that store: neither goes in
  `examples/lists`. `src/` never names an example, in its code or its comments.
- **Bun only.** Bun and its SQLite run it, and nothing else: no runtime dependency is added. To develop
  it, Bun's types and happy-dom. Scripts are `bun run …`; files are written as files, not by the shell.
- **The gate is `bun run verify`**: the format, the lint (`[lint]` in `bunfig.toml`, type-aware), the types, each layer without those above it, and the tests at every line and function of what runs. Not
  `bun test --coverage`, which skips format, lint, and types.
  It passes before a commit, and runs again on Linux for `main` (`.github/workflows/verify.yml`).
- **The [bench](#the-tests-and-the-stores) is a tool, not a step.** It measures what a write costs as the
  workload grows. A change doesn't wait on a baseline from it, and the gate doesn't run it; what scale would
  build is deferred (`docs/deferred.md`, A). Run it to look. Tests hold behaviour and deterministic counts.
- **Every commit carries its CHANGELOG line**, under `## [Unreleased]`, in plain words: what changed and
  why, said of the code. A version, on Peter's word, puts them under its number and date, with `package.json`'s
  `version` and a tag `v<number>`. How a version is released, to the blank template and public presets too, is the
  `releasing-catboat` skill (`.claude/skills/releasing-catboat/SKILL.md`). What isn't done is a todo: a line in `todo.jsonl` with its number, and the CHANGELOG says the number. Nothing is "not yet" without one. Each todo names its `phase` (`docs/spec.md`).
  A todo in `todo.jsonl` is `open` (the spec's picture shows it). The commit that does it, or finds it no longer so, marks
  it `fixed` with a note and moves it to `docs/archive/todo-closed.jsonl`; a new todo takes the next number after the
  highest in either file. What is deferred (a limit kept, or an idea not built until an app needs it) isn't a todo: it is
  in `docs/deferred.md`, which says how it is kept.
- **What is finished is archived, so what is open is all there is to read.** `CHANGELOG.md` holds the versions of one
  minor (0.5.0, 0.5.1…): the next minor's release moves them to `docs/archive/changelog-<minor>.md`. A closed todo, a
  settled review, a deferred entry since built or dropped and a plan since built each go in the commit that closes them. A link in what is
  moved is made to work from where it now is.
- **`feedback/` is reviews, and only reviews.** A review is `feedback/NNN-<commit>.md`, numbered continuously across
  `feedback/` and `feedback/archive/` (a new review takes the next number after the highest in either folder), naming
  who wrote it and the commit it reviewed. What it found is mended or made a todo, and the CHANGELOG says which.
  What a "no" to its straight answer holds up is the `releasing-catboat` skill's (Before).
  `feedback/` keeps the last review, and any with something found that is neither yet, or a "no" that stands; the rest are
  in `feedback/archive/` (flat). How to review is the `reviewing-catboat` skill
  (`.claude/skills/reviewing-catboat/SKILL.md`, a plain file any reviewer reads, Claude or Gemini). Specs, stories and design notes are in `docs/`, and in
  `docs/movie/` the films' page (`index.html`), words and posters: the films themselves (`*.mp4`) aren't in the
  repository, so the page plays them only where they have been put beside it.
- **Commits, pushes and deploys are on Peter's word**, each time. Work lands on `main`.
- **What is written down is about the code, not the conversation.** Commit messages, the CHANGELOG, docs, todos
  and reviews say what changed and why. They don't quote Peter or anyone else, say whose word a change was made
  on, or record how a conversation went: praise, frustration, a mistake owned up to, a disagreement. A commit
  carries no `Co-Authored-By` or other attribution line, and a pull request no "Generated with" line: who made
  catboat is the README's to say. A review's findings are named by its number (review 026, finding 2), not by
  what its reviewer said.
- **Nothing is deployed directly from this repository's `main`, though public presets pin it.** Railway deploys run
  from the blank template (`blueshed/blank`), which a release moves; the Nibrun `catboat-cafe` preset
  ([nibrun.com/apps/catboat-cafe](https://nibrun.com/apps/catboat-cafe)) pins a source commit of `examples/cafe/`
  (imported when an app is created). Treat changes to `examples/cafe/` as changes to a public app: verify restart and
  SQLite upgrade compatibility (`.claude/skills/releasing-catboat/SKILL.md`, step 4) before recommending a new pin.
- **A store is brought forward by migrations** (`src/store/sqlite/migrations.ts`), each run once, by its name, on stores that exist.
  macOS SQLite has `legacy_alter_table` on, so a rename there checks no view; Linux, where it runs live, checks every one.
  catboat turns it off, so both are as strict. A change to a store's shape is started on a copy of an old store before it
  goes live.
- **A change to a running app is an assembly** (`docs/spec.md`) written
  through its door (`add_thing` on `assemblies`), tried on a copy of the store. Only a person approves it: an
  agent whose only way in is the door never does, and never clicks Approve for them. An agent developing catboat with
  Peter, in his own session, acts as him, and may approve on a development store (`:memory:`, or a copy), never on a
  live one.
- **A page asks in a `<dialog>`** of its own, never by the browser's `confirm`, `alert` or `prompt`:
  those aren't shown everywhere (a WebView, a browser pane), and there they answer no, unseen. A test
  holds `src/` and `examples/` to it.
- **A page is looked at, at a desk and on a phone,** before it is said to work.
- **A control is tried as a person tries it**: a real click away from its words and at its edge, and a key
  press. A script's `click()` proves the handler, not the page.
- **Peter's own lists are in `examples/lists/lists.sqlite`.** A walk runs on a store of its own
  (`:memory:`, or a copy), never on his.
- **Every sentence about catboat is checked against the code** before anyone reads it, and a "try it" is
  walked on a fresh clone, as a visitor, before a push is asked for. A test holds the README's `bun run`
  commands to the scripts.
- **Docs describe Peter's idea, not only today's code.** His ideas are said as he means them, in the doc's own
  words. He is quoted only where he asks to be. Prose names a part and what it does: no simile, no selling. A new name is checked against
  `docs/spec.md`'s Words first.
- **An agent's change is helped, not fenced** (Peter, 9 Dec 2026: "we need to facilitate the realtime agent
  not constrain them - give them tools not to make mistakes"). It gets ways to try, look, read and undo; a
  person's approval is the gate. A refusal is added only when something went wrong without it.
- **Others work in this tree.** `bun fmt` is given its files by name, never run bare (it rewrites files that
  aren't yours). Branches are compared in a `git worktree` outside the repo, never by `git stash`.

## The tests and the stores

The tests are sorted by what they test: `tests/core`, `tests/lists`, `tests/cafe`,
`tests/northwind`, `tests/japan`, `tests/calendar` and `tests/blank`, and each holds its own alone (core every line of `src/`, an example's all of that
example). `tests/shinko` holds shinko's formula language (`src/features/compute/cells/shinko/`) with shinko's own tests, which
`bun run shinko <checkout>` brings with it. The page's side runs in happy-dom.

```bash
bun run verify
```

While a change is being made, `bun run test --changed` runs the tests that its files reach, `bun run test tests/lists` those of a
folder, and `bun run layers core` a layer's. `bun run test` is all of them, side by side (`tests/run.ts`).

PostgreSQL's tests are skipped where `POSTGRES_URL` says none, and Bun's coverage leaves out a file no test loaded, so 100% there is
of the rest: the run says so, and fails where a file left out isn't PostgreSQL's. GitHub runs them for each pull request. To run
them here, in Docker, with connections enough for ten workers:

```bash
docker run -d --rm --name catboat-pg -p 5433:5432 -e POSTGRES_USER=catboat -e POSTGRES_PASSWORD=catboat postgres:17 -c max_connections=400
```

```bash
POSTGRES_URL=postgres://catboat:catboat@127.0.0.1:5433/catboat bun run verify
```

`docker stop catboat-pg` takes it away.

`bun run bench` measures writes in Lists and live pages. `bun tests/bench/run.ts` measures
[application patterns](tests/bench/results.md) and live pages. For [presence and notifications](tests/bench/presence.md)
alone, run `bun run bench presence`, optionally with `--people 16,64,256`.

`tests/core/exports.txt` is what an app can import, each name with how it is declared: a test fails where one goes or
changes. `bun run exports` writes it again, after a change that is meant, and the file's difference is said in the
CHANGELOG.

`docs/uml/` says files and the agent's door in UML: which part asks which, and what happens in order. Each diagram is Mermaid text,
which GitHub draws. `tests/core/uml/` reads that text and compares it with the code as it runs, so a diagram is changed with the
code. The test knows the few kinds of line that those docs use (`tests/core/uml/mermaid.ts`), and refuses another.

`bun run phases` draws the spec's picture again after a todo or a
phase changes; the tests fail while it is behind. `bun run test:browser` runs the real-browser smoke suite
(`tests/browser/smoke.ts`) in `Bun.WebView` (WKWebView on macOS, Chrome on Linux; `WEBVIEW_BACKEND=chrome|webkit`
overrides) across Blank Preview and all six examples at desk and phone widths, and Preview on PostgreSQL where
`POSTGRES_URL` says one. Then one table there uses each example, started by its `main.ts`, and each assembly in
`examples/assemblies/`: a new one is given its line. `bun run lighthouse` checks lists'
page in Chrome (100 on all four is the bar).

To see before a push whether the gate passes on Linux, run it in Docker, in Bun's own image at `package.json`'s
`packageManager` version, on a copy of what the push would carry: the tracked files and the new ones, and nothing
`.gitignore` leaves out, so no store and no `.env`. Run it on the machine's own chip (`linux/arm64` on Apple silicon).
An emulated chip runs too slowly, and assembly trials and 5 s tests time out. Ubuntu's runner has the `sqlite3` command
and the image hasn't, so it is installed first. This checks Linux's SQLite, not the runner's chip, and not the
`browser` job.

```bash
D=$(mktemp -d) && git ls-files -co --exclude-standard -z | tar --null -T - -cf - | tar -xf - -C "$D" && echo "$D"
```

```bash
docker run --rm --platform linux/arm64 -v "$D":/app -w /app oven/bun:1.5.0 sh -c 'apt-get update -qq && apt-get install -y -qq sqlite3 && bun install --frozen-lockfile && bun run verify'
```

Each example keeps its store beside its own code (`examples/lists/lists.sqlite`), unless its variable says where (`LISTS`,
`CAFE`, `NORTHWIND`, `JAPAN`, `CALENDAR` or `BLANK`). `.env.example` says each setting. A store, its link tokens and
`ROOT_TOKEN` are never printed or committed.

## The files in `src/`

Each file's opening lines say what it is. `package.json`'s `exports` say what `src/` gives (`catboat`, `catboat/mcp`,
`catboat/thing`, `catboat/page.css`…), and an app imports by those names, wherever it is.

`src/` is five modules, and one feature laid out by itself, `undo/`. It is read in this order, as each stands on those before it:

| Module      | What it is                                                                                                | Start at                       |
| ----------- | --------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `store/`    | A database, and what is asked of one: SQLite; PostgreSQL and a snapshot in a bucket stand on all the rest | `store.ts`, `sqlite/sqlite.ts` |
| `runtime/`  | The runtime loop: a doc read, opened, written and told                                                    | `loop.ts`                      |
| `features/` | What an app adds: people and how they come in, files, the door, the trail, compute. `catboat()` is here   | `people/catboat.ts`            |
| `undo/`     | A member's changes undone and redone. PostgreSQL's half is beside SQLite's, with `.pg` in its name        | `undo.ts`                      |
| `building/` | The building loop: an assembly written, tried on a copy, approved and made                                | `assemblies.ts`                |
| `app/`      | All of it put together for an app, and a store moved to PostgreSQL                                        | `app.ts`                       |

They are ten layers, said in `tests/core/layers.ts`, each standing on those before it alone: the core (`store/`, but
for `postgres/` and `snapshot/`, and `runtime/`), a snapshot in a bucket, people, files, history, compute, the door, building,
an app, and PostgreSQL. The core runs by itself, everyone let through. `bun run layers` runs each layer's tests on a copy of
the repository that has nothing above it (`bun run layers core` the one), and the gate runs it. `tests/core/layout.test.ts` holds
each file to its layer and to an opening line, and a folder to six files and five folders (`undo/` is one folder, with none inside). A test in `tests/core/` is in the
folder of what it tests, and uses that and what it stands on: a store with that feature alone is made by the helper beside the
tests (`household.ts` for people, `holding` for files, `keeping` for history, `computing` for compute, `growing` for building).
Only `tests/core/app/` and PostgreSQL's use an example. A test in `tests/core/` itself is about the whole repository.

What the loop asks about who someone is, is one type, `Auth` (`src/runtime/who/auth.ts`): `everyone` answers it for the core,
and `byLinks` and `byProvider` in `src/features/people/`.

The runtime loop's steps on the server (`docs/spec.md`) are in `src/runtime/`, and `loop()` puts them together:

| Step                            | File                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 1, the subscribe                | `socket/subscribe.ts`                                                                                   |
| 2 and 3, the query and its JSON | `read/query.ts`, `read/parts.ts` and `read/json.ts`                                                     |
| 6, the write                    | `socket/write.ts`                                                                                       |
| 7, the websocket                | `socket/socket.ts`, and the pages that are here in `who/pages.ts`                                       |
| 8, the triggers                 | each database's own: `src/store/sqlite/write/write.ts`, `src/store/postgres/write/write.ts`             |
| 9, the delta                    | `tell/delta.ts`, and how two readings of a doc are compared in `tell/open-doc.ts` and `tell/compare.ts` |
| 10, the publish                 | `tell/publish.ts`, and when a write is told in `tell/tell.ts`                                           |

Phases 4, 5, 11 and 12 are the page's, in `src/runtime/page/`: `attrs.ts` and `dom.ts` (shared with the server),
`catboat-doc.ts` and `thing.ts`.

The loop is plain async: every store answers a promise, and the loop doesn't ask which store it has to read that answer. What
is written from one server is kept one write at a time, in the order it was asked for (`socket/write.ts`), and told one telling at a
time (`tell/turns.ts`).
The one place that isn't async is what is kept inside a write, as SQLite's transaction can't wait: `src/store/in-write.ts`
says why, and how it is written.

A step is tried alone with a store that isn't one (`tests/core/runtime/fake.ts`), answering
at once and later; what a page is told, with a store of its own and nothing else (`tests/core/runtime/alone.ts`).
