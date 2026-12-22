# Deferred: parameterized queries

Written down while `src/` is small, and not built until a real app hits it.

## 1. What `doc_` views already cover

`catboat` asks one thing of an app: a SQLite view `doc_<name> (who, doc, kind, key, fields)` for
each kind of doc, queried one person and one doc at a time (`where who = ? and doc = ?`). That
already covers two kinds of filtered reads with no new concept:

- **Named buckets:** `orders/open`, `orders/today`, `kitchen` — fixed `where` clauses inside the
  SQL view.
- **Resource-addressed docs:** `order/12`, `table/4`, `list/1` — the `doc` string _is_
  the parameter, because the SQL view can enumerate every finite resource that exists.

Two deferred todos sit right at this edge: 14, revisited as §A says, and 26, as §4 says.

- **Todo 14 (`examples/lists/lists.sql`):** `doc = 'list/' || id` can't always be pushed into an
  index on `id` (expression indexes help for child tables; keeping it inside the SQL view matches
  `docs/spec.md`'s rule).
- **Todo 26 (`src/catboat.ts`):** the open list is named after `#`, which the server
  never sees. Moving it into the URL path (`/list/1`, `/order/12`) lets `s.page()` fill it on the
  server too.

## 2. Where a SQL view hits its wall

**Arbitrary query parameters** — free-text search (`?q=oat`), date ranges
(`?from=2026-12-01&to=2026-12-08`), sorting, or pagination (`?limit=20&offset=40`).

A SQL view has to produce every valid `doc` value before `where doc = ?` filters it. It can
enumerate every `order/12` in the table; it cannot enumerate every possible `(q, from, to)` tuple.

## 3. Three shapes, when an app actually needs it

1. **Keep `catboat` for named live docs; serve ad-hoc reads beside it.**
   A plain `Bun.serve` route (`GET /search?q=…`, gated by `s.who(req.cookies.get("link"))`) runs a
   parameterized SQLite query and returns JSON or HTML.
   - **Pro:** zero growth in `src/`; one-off searches and reports don't add live diff cost to
     `heard` (todo 12).
   - **Con:** not live over the WebSocket, and not automatically exposed through `mcp.ts`.

2. **Keep the viewer's filter in SQL.**
   A `filter` row per `who` (e.g. `q = 'oat'`), written like any other thing; a `search` doc joins
   against `who`'s filter row (`where name like '%' || f.q || '%'`).
   - **Pro:** pure `catboat`, zero changes to `src/`, live updates and SSR included.
   - **Con:** shared across a viewer's open tabs unless scoped per tab, and every write re-evaluates
     the search while it's open.

3. **Parameterized doc queries.**
   Allow named parameterized queries alongside `doc_` SQL views, keyed by `(who, doc, params)` —
   e.g. `open(me, "orders", { status: "open", since })`.
   - **Pro:** solves arbitrary parameters directly, and pairs naturally with URL-path SSR
     (todo 26).
   - **Con:** breaks `docs/spec.md`'s rule (each doc is a `doc_` SQL view, with nothing declared
     beside it); requires parameter validation, canonical keying in `heard`, and bounds against a
     client opening many distinct parameterized queries (raising `todo 12` write cost).

## 4. When to revisit

Not yet. `lists`, `cafe` (`menu`, `orders`, `order/<id>`, `order`, `kitchen`, `members`), `northwind`, and `japan` all
live inside §1. `examples/calendar` (`window/<tab>`, `todo 306`, review 066) now exercises §3.2 in pure SQL with zero
changes to `src/` over 3,659 seeded events (2025–2028), measured on `:memory:` under Bun 1.4.5: month `2027-01` (with
neighbouring-month spill-over days `2026-12-28`–`31`) 94 rows in 4.14 ms, month `2028-12` 89 rows in 2.46 ms (10× /
36,590 events: 21.40 ms, because the overlap predicate bounds `starts < range_end` with no index on `ends`), week
`2027-01-11` 22 rows in 0.89 ms, agenda page 1 and page 5 (keyset `(starts, id) > (?, ?)`, single metadata subquery
plus list query) 26 rows in 0.27 ms and 0.23 ms, no-match search 1.33 ms (10×: 10.41 ms), empty member 0.14 ms (10×:
0.09 ms). An event write takes 0.31 ms with no windows open and 37.98 ms with 20 open `2028-12` month windows (because
`touched` re-asks every open window). `EXPLAIN QUERY PLAN` on `doc_window` uses `event_calendar_starts_id` without
scanning `e2`. Revisit §3.3 only when a real story cannot live inside §3.2 (or if `todo 304` needs a canonical query
shape across SQLite and Postgres).

---

# Addendum (9 Dec 2026): what else was weighed against PocketBase

Peter asked what would change the answer to "how is this not PocketBase?". Eight things were named.
Five are built: the trust network as something an app takes (`catboat/members`), links sealed at
rest with an end (`catboat/seal`), files (`catboat/files`), migrations (`catboat/forward`), and the
audit trail (`catboat/trail`, todo 6 — [the guide](guide.md#the-audit-trail)). These are the remaining
three (§A, §B, §D), written down and not built. Where a todo already says it, the todo is named.

## A. A write's cost that doesn't grow with what's open (todos 12, 14)

- **Which docs a changed row reaches, not which parts its table does (12).** A write asks again each part of a doc's
  view that reads a table it changed (`src/touched.ts`), and asking a view once for many open docs (`joined` and
  `"by who"` batched queries, chosen dynamically against per-doc asking by `costs`, todo 122) is built in
  `src/catboat.ts` — answered in 1 to 2 ms with 1,000 people each holding a list open (0.3.1). What isn't built is
  asking only the docs the changed row is in; asking only the changed thing for 1,000 people was measured at 1.6 ms
  (`docs/12/fable-view.md`, in git at `v0.3.14`).
- **A doc's name split into a name and a key column (14)** is ruled out by `docs/spec.md`'s rule (§1 says what it
  would mend).

**When:** an app with more than a few hundred pages open at once, or a doc that many share.

## B. May I, asked beforehand (todos 2, 10, 50)

A refusal is a trigger's, in words, so a page learns it by trying, and an agent by guessing. The
apps answer it one field at a time (`mine`, `yours`), which the stylesheet reads.

1. **Go on saying it in the body.** A field for each thing a page would hide.
   - **Pro:** nothing new; it is already how × is offered only to who may.
   - **Con:** said twice, once in the SQL view and once in the trigger, and they can part.
2. **Try it, and take it back.** A write made inside a savepoint that is rolled back answers
   whether it would be refused, and why (the direction recorded in todos 2, 10, and 50).
   - **Pro:** said once: the trigger is the answer, holding `docs/spec.md`'s rule.
   - **Con:** extra work for each button; and "would this be refused" depends on what's written.

Ruled out by `docs/spec.md`'s rule: a `may` column on the SQL view repeating trigger rules.

**When:** an agent spends real turns on refusals, or a page shows buttons that only refuse.

## D. Something to start from

A new app starts on blank, outside this repo, with `bun create blueshed/blank` or Railway's template
(`docs/create.md`), and takes catboat from GitHub by its tag. It isn't on npm: `package.json` says `private`.
Whoever chooses between this and PocketBase weighs that against a single binary and a dashboard.

1. **Publish it** (`bun add catboat`): the exports are already said in `package.json`.

Not weighed: an admin screen, or a REST API for each table. Those would make it a smaller
PocketBase. The store is one file, and SQLite's own tools read it (its links apart, when sealed).

**When:** somebody other than Peter is to build on it.

---

# Addendum (12 Dec 2026): external side effects and background work (todo 25)

A write in catboat is local and synchronous: SQLite triggers never call out over the network, and
an assembly in `blank` intentionally carries no server-side scripts.

What comes in is compute's to fetch (`src/sources.ts`): a member's fetch source asks an address the server reaches
for them, every so often or at a schedule, and puts what it answers in a cell. A credential it names
(`src/credentials.ts`) is given at the member's own page, sealed as sign-in tokens are (encrypted with `LINK_KEY`,
kept as given without it), and sent to the host it was given for alone, over https; it is never said again, to a
page, a cell or an agent. A fetch reaches only a public address, never the server's own or its network's, follows no
redirect, and says what went wrong by its host alone. It reaches the address its name was looked up as and found
public, its name sent as the `Host` and checked against its certificate (todo 325). What goes out, and has an
effect there, still goes by the outbox:

When an app needs external side effects — payments, email, webhooks, retries on transient `503`s,
or waking an agent when it is its turn (todo 25) — the boundary is an **outbox**:

1. **The write records intent in the store** (e.g. a row with `status = 'pending'`), committed
   atomically like any other write.
2. **An external actor performs the call** — a `Bun.serve` route or background worker in a static
   app, or an AI agent through the MCP door — handles retries and transient failures outside
   SQLite, and writes the outcome back into the store (`status = 'done'` or `'failed'`) as an
   ordinary write.

What is deferred is a built-in notification or webhook hook so catboat itself can wake a worker
or an agent when a doc changes, instead of polling or waiting for a person to say go.

**When:** a real app needs unattended retries, scheduled work, or agents woken automatically on a
write.

---

# Addendum (12 Dec 2026): limits kept, and the examples' polish

Each is said here alone, under the number it was given, and isn't in `todo.jsonl`. None is built until what its
**When** says happens.

## E. The socket and the browser (todos 3, 17, 19, 20)

- **`bun --hot` loses what's open (3).** What's open is `heard`, a temp table on the store's connection. A hot
  reload makes a new connection while sockets stay, so their writes land and nobody is told. The examples run
  with `--watch`, where sockets drop and pages open again.
- **A socket's `Origin` is held to its host, not to http or https (17).** A page on http of the same host may
  open a socket to the https site; a browser that counts them as two sites doesn't send the cookie, so it is
  refused as nobody. Comparing them needs the proxy to say what the request was (`x-forwarded-proto`), and one
  that doesn't would lock every page out.
- **"Not connected" is words from the stylesheet (19).** `#no` is given them by `::before` while a doc is lost,
  to keep the page's words in one place without script (Peter's word). A screen reader may not say them.
- **Signing out by link leaves the browser's other tabs in (20).** Under plain links, `/out` forgets the browser's
  cookie while another tab keeps its socket until it loads again or loses it (with a sign-in provider such as
  `catboat/sign-in`, `POST /out` closes every open page holding that session in `src/catboat.ts`).

**When:** a reader on a screen reader (19), a proxy that says the scheme (17), or someone signing out by link on a
shared machine (20).

## F. Files and links at rest (todos 34, 36, 39, 40, 41, 135, 191, 193, 195)

- **A file is read whole to be kept, and given whole (34).** It is held in memory to be named by its content, so
  it is only so big (`max`); and no part of it can be asked for (a `Range`), so a film can't be moved about in.
- **The key links are sealed with can't be changed (36).** A start with another key says so and stops. Lost or
  replaced, its links are taken out by hand and everyone is sent a new one; keeping them needs both keys at once.
  A key is only for whoever says one.
- **A link's end is told at the next write to who's in, not at its moment (39).** Past its end a link opens
  nothing at once, but the page that shows it struck through hears so only when something is next written to a
  table the members' view reads (review 021).
- **A dropped connection to the bucket isn't tried again (40).** Railway's bucket dropped S3 connections under
  load on 27 Oct 2026, seen on another app; lists, live on one, gave forty 200s of forty. A dropped read is an
  error to whoever asked; a dropped `exists` writes the file again, harmlessly.
- **A file's name is a key to it, for whoever once saw it (41).** A file is let out through any doc that holds its
  name in any field, so whoever saw a name (on a list since unshared) can write it into a thing of their own and
  go on reading it: unsharing doesn't take a file back. Where a doc says its things' files to `anyone`, writing it
  into one of those makes it public. Fair among people who trust each other. (The pass the
  door gives now ends with its agent's link.)
- **Each agent's link has a limit of its own (135, from 115).** What a keeper has kept that no doc holds is counted
  by who kept it, and an agent's who is its link's (`agent/<id>`), so a member with three agents may keep four
  times as much. Counted by member instead, catboat would read members' `asks`, which it doesn't ask of an app
  (it asks for `link (token, who, label)` alone), and it would fence agents where nothing has gone wrong.
- **`doc_code` has rows for `anyone`, where an app's `link` view says a link is `anyone`'s (191).** They are the web
  components and styles a guest's page is drawn with. Nothing reaches them: such a link opens nothing, and the one way
  in as `anyone`, a file's address, gives only a file a field names whole (review 032).
- **Whoever asks for a file has a view asked, with a link or none (193).** `GET /file/…?doc=…` asks the doc it names
  whether it says the file to `anyone`, on an app with nothing public too: which views say any is in their SQL alone.
  Northwind's slowest, `orders`, takes 0.2 ms for 830 orders (review 032).
- **A PDF is taken down, not shown (195).** The policy a file is served with (`sandbox; default-src 'none'`) isn't what
  stops it: Chrome shows a PDF served with it, and saves it from there, as it does one with none (tried 15 Dec 2026;
  Safari and Firefox weren't). It is taken down because whoever is sent one is sent it to keep, and has it by its name.
  Shown, it would be so for every app at once, or need a word for an app to ask by. Nothing but `SHOWN`
  (`src/files.ts`) decides it.

**When:** films or files too big to be held in memory (34), a key that has got out (36), a page where an end must show
at its moment (39), a dropped read seen in production (40), a file that must be taken back from someone (41), a store
filled by agents' files no doc holds (135), a way for `anyone` to read more than files (191), strangers' asking seen to
slow an app (193), people who would read a PDF and not keep it (195).

## G. Assemblies and the code a store keeps (todos 44, 46, 52, 60, 105, 106)

- **Whoever approves an assembly runs it as themself to see it (44).** Try puts another's draft on my page, as
  me: among people who trust each other, the look before yes. Not built: a link that reads and can't write to try
  by, or the change shown beside what it replaces.
- **What is run and then taken away stays until a reload (46), and a web component changed loads every open
  page again (52).** A browser can't take back a custom element it defined; so what's typed in a field is lost
  when one changes.
- **A holder with no `<slot>` shows none of what it holds, and nothing says so (60).** A trial doesn't run an
  assembly's scripts, so it can't see. `src/assemblies.md` says it.
- **Whether a draft runs on the copy says one bit of any row (105).** A step that fails only where a row says
  something tells its writer so, one bit a draft (todo 88 took out the values). Better: a trial on a copy that
  holds only what the writer's member may read, where the app can say which. Accepted among people who trust
  each other.
- **A trial checks every doc for a thing said twice (106).** Blank with Northwind: 64 ms of a trial's 71, after
  the write is answered (todo 77). Better: only the docs of the views the assembly makes or changes, and those
  that read them.

**When:** people who don't trust each other write assemblies (44, 105), long forms on a page that changes (52),
or a trial that holds up a server (106).

## H. A trick kept (todo 87)

`tops()` (`src/delta.ts`) finds whether anything is held by counting `"kind":` in a doc's JSON text: correct, since a field can't
say it unescaped, and quick, but a trick to know. **When:** a reading of the JSON itself is shown quicker.

## I. The examples (todos 21, 24, 83)

What the examples could do better, and none of it the library's:

- **Review 004's leftovers (21):** a page test signed in as an invited member, and `on delete cascade` in
  lists' SQL, which an existing store takes only by a migration.
- **spec (24):** retired with `examples/spec` for 0.4.0 (review 046, finding 19). Its point editing, and a changed point
  losing its ticks, are in git at `5947203`.
- **Joins in the page (83, tracked in `todo 282`):** Northwind's datalist is made again at any change in products.
  Better: a join in the query. (spec's half, its points reading their sayer's colour from another doc's elements, went
  with spec.)

**When:** the example is shown to someone for what it lacks.

## J. Functions on the server (todos 130, 131)

What a doc works out is its query's: a total or a count is SQL in its view, and after a write each open doc whose view
reads a changed table is asked again (runtime 8–9), so it stays right with nothing more. limakilo built `src/through.ts` to find which records a
change reaches; catboat gets that from the delta. Two ways past plain SQL were weighed (12 Dec 2026):

- **A function in TypeScript, called from SQL (130).** Bun's `db.function()` gives SQL a function of the server's;
  the library has two already, `seal` and `unseal` (`src/seal.ts`). An app's own would be code on the server, which
  the spec's rule doesn't ask of an app and an assembly doesn't carry (the addendum on side effects, above). It must
  be deterministic: a doc is asked again only after a write, so one that reads the clock is stale until the next
  write, and nobody is told when it changes. Time is the page's: the store keeps a date, and a web component
  compares it with now.
- **A formula kept as data (131).** A row holds an expression and a view works it out, by one function the library
  gives, `formula(text, json)`: shinko's language, pure, bounded in steps, with no clock, network or host; a
  function the host passes in (`sum`, `count`, `days`) takes plain values and gives one. The one form of code as
  data that needs no approval, since it can reach nothing; and it lets a person, not a developer, say a computed
  field. Sources: blueshed/shinko `src/formula.ts` (run's host functions, its todo 104); blueshed/limakilo
  `docs/plans/formulas.md` (§3, the language; phase 4, host functions), `src/formulas.ts` and `src/through.ts`.

pips (blueshed/pips) is where the idea began: a node's code, run where it says (`@browser`), a generator yielding a
value and when to yield again (`yield { value, delay }`); its Swiss clock is one, in `pears.db` at `/swiss_clock`.
blueshed/apples_pears `pears.md` says it as a rule: "A value only ever changes by a yield", and a node that yields
unprompted is a source. In catboat such a generator is a web component's own, in an assembly: what it draws is the
page's, and nothing of it crosses the socket.

**When:** a computed field SQL can't say readably (130, 131), or people who aren't developers want to write one
(131).

# Addendum (13 Dec 2026): the page, alive

Gemini's wish list (`docs/12/wish-list.md`, taken away once said here: in git at f17b21f), at Peter's asking ("surely we can wow with a better web somehow?"), reviewed by Claude, and put
here by Peter's word ("i think they can all go into deferred.md?"). Each keeps the DOM the only thing between
`<catboat-doc>` and an element. Each is said here alone, under the number it was given, and isn't in `todo.jsonl`.

## K. What a page could do (todos 160, 161, 162, 163)

- **Point at a thing to change the app (160).** Peter: "I personally think 4 is good". An element on the page is
  in a `<catboat-doc>`, whose doc names its view; the page already holds the `code` doc (`src/code.ts`), each
  `a-migration`, `a-component` and `a-style` the store's rules let in. So a click can say, with no new server
  work, the migration that makes the element's view, the component that draws its kind, and its style, and give
  them with a person's words to their agent; the frame tries what the agent makes, and a person approves it. What
  isn't there: a way for a page to reach an agent. Agents come in at the door, and nothing carries a page's ask
  to one, so the first step is words copied for the person to give.
- **A component changed in place, without a reload (161, with 52 in G).** A custom element is defined once. Its
  display is made in its constructor (`Thing`'s template, and its parts' listeners), which a new class put under
  an element already made doesn't run; and `observedAttributes` is read once, at its definition, so a new
  version that draws a new field never hears it change. Changing one in place needs a way for an element to be
  taken down and made again that keeps what is typed in it. Beside it, View Transitions
  (`document.startViewTransition`): a thing that moves glides there. Only for the page's own writes and its
  routes, with `prefers-reduced-motion` kept: a transition draws the page from pictures of itself while it runs,
  so others' writes arriving every second would keep it moving while someone types (to be seen in a browser
  first).
- **Who's here (162).** Member-level online presence (`present (who)` kept by catboat on socket open/close and
  exposed as `present` on `members`) is built. Still deferred: per-doc presence and focus (`present (who, doc, at)`),
  so two people in one doc see which thing the other is in, and an agent's live work while it is at the door.
- **A write shown before the store answers it, and a doc kept for when there's no network (163).** A page that
  shows what it wrote at once guesses what the trigger makes of it (trimmed, or refused); taken back on a
  refusal, put right by the delta on a trim, but for a moment it shows what the store never said, where the spec's
  page shows what the store says. A doc kept in the browser (IndexedDB, by its `rev`) is shown with no network,
  and is still on the device after its link is taken away.

**When:** an agent a person would point at the page for (160); long forms on a page that changes, or 160 built
(161); two people in one doc at once who want to see each other, or an agent's work that should be seen (162); a
page used where the network is slow or gone, on Peter's word, since it changes what the page promises and what a
device keeps (163).

# Addendum (16 Dec 2026): people who don't trust each other

## L. Signing in (196)

A link is who you are, and whoever has it is in. An app whose people don't trust each other needs them
to sign in with a second factor for a limited time.

Someone can now [sign in with another's account](guide.md#a-link-is-who-you-are): `AUTH` names a sign-in, a
package or a file of the app's own, whose routes prove the account; catboat binds it to a member when their
invitation is opened, and keeps each browser's session in the store. Apps still use links, and no sign-in is built
but a stand-in. Active work is in `todo.jsonl` (todos 208 to 210, 212, and 213: invitations and store lock-in, guests, Google, idle
limit, and member sessions; todo 211's `/sign-in` redirect, close wording, and `4401` navigation are built). Deferred in the [sign-in plan](sign-in.md) until an organisation
needs them: a separate sign-in file unreachable by assembly SQL, authenticating-proxy sign-in (`catboat/iap`), fresh
sign-in and freezing live assembly approvals, revocable agent keys, Microsoft Entra, and an independent security
review.

**When:** an app is to keep something about a person who could be harmed by it, or is used by people who don't trust
each other.

---

# Addendum (17 Dec 2026): an app's own words at the door

## M. Named app instructions at the door (239)

`read_instructions` takes a `name` for references the server gives (`door(s, { said, named })`), which blank uses for
`modelling`, `query`, `writes`, `elements`, `page` and `patterns` while keeping `src/assemblies.md` in its first
answer. An app's own `instructions` doc stays inline, every row of it, as before: Northwind's is the largest at 5.5 KB,
leaving more than 20 KB of headroom in a 40 KB budget.

When an app grown across many assemblies has words of its own that no longer fit in one `read_instructions` answer, each
`a-word` row in `doc_instructions` already has a key (`lists`, `tasks`, …) that could be listed by a short summary and
fetched on demand through `read_instructions`, read as the caller on each call so per-who SQL rules hold.

**When:** an app's own words in `doc_instructions` no longer fit in one `read_instructions()` answer beside `src/door.md` and
`src/assemblies.md`.

---

# Addendum (18 Dec 2026): what is known only by an error's words

## N. SQLite's words, and Bun's, for an error (256)

Two things are known only by the words of an error. A write to a doc whose view has no trigger for it is answered
as nothing changed, by SQLite's "cannot modify doc\_… because it is a view" (`src/catboat.ts`, where a write is
run); and a store closed with docs still open is passed by, by Bun's "Database has closed" (`stored`). SQLite gives
the first the code it gives a table that isn't there (`SQLITE_ERROR`), and Bun gives the second none (review 044,
finding 9), so the words are all that tells them apart. The gate runs both lines on the SQLite and the Bun it is
given, so a wording changed fails it before a release.

**When:** SQLite or Bun gives either a code of its own, or a write is found that says the view's words for another
reason.

---

# Addendum (18 Dec 2026): composable app instructions across assemblies

## O. A doc read from every view that says it (268)

Each assembly that adds words to an app's `instructions` currently edits `instructions.sql` (`doc_instructions`), and
the trial checks whether any previously present `instructions` keys disappeared (`instructions no longer says: …`).
An alternative is letting multiple assemblies each define their own `doc_instructions_<feature>` view and having
catboat union every view that says `doc = 'instructions'` into `docs`, so features never touch a shared
`instructions.sql` file.

**When:** apps routinely compose many independent assemblies that each contribute instructions and editing one shared
`instructions.sql` causes frequent merge friction despite the trial's lost-instructions notice.

---

# Addendum (18 Dec 2026): preview iframe self-navigation

## P. Preview iframe top-level navigation (review 060, finding 3)

Preview renders an unapproved draft inside `<iframe sandbox="allow-scripts allow-forms">` with a strict CSP
(`connect-src 'none'`, `form-action 'none'`, `img-src <origin>/file/ data:`), blocking programmatic `fetch`/`XHR`/
`WebSocket` calls and form submissions. Browsers currently provide no CSP directive or `sandbox` flag that prevents
a script inside an iframe from navigating the iframe itself (`location = "https://…"`, clicking a link, or injecting
`<meta http-equiv="refresh">`). `catboat/an-assembly` tears down the preview frame on any `load` event after its
initial `srcdoc` load so the preview cannot remain live after navigating, but an initial outbound navigation request
cannot be prevented solely in browser CSP.

**When:** browsers add a CSP directive or `sandbox` restriction that blocks same-frame navigation while still allowing
`srcdoc` scripts and forms.

---

# Addendum (18 Dec 2026): transform patterns for JSON Patch and semantic elements

## Q. Four small transform patterns (and two avoided)

Four patterns from a side-by-side semantic-component prototype are worth weighing when revisiting `todo 294` (JSON
Patch writes) and a backend-independent element layer:

1. **Placement separate from `fields` (`parent`, `position`):** Carrying `parent` and `position` alongside `{ kind, key, fields }` lets a move between containers update one element by `(position, key)` binary search instead of rewriting both containers' child lists.
2. **One pure helper module for server and client (`attributes`, `order`, `checkKeys`):** Sharing the exact attribute, ordering, and duplicate-identity check functions between `HTMLRewriter` and live DOM patching catches `kind/key` collisions (e.g. numeric `1` vs string `"1"`) explicitly instead of silently merging nodes.
3. **Collect touched keys across a batch, project after state settles:** Folding a batch of patch ops into distinct `(collection, key)` pairs and projecting once the doc commits handles delete + re-add in one batch and falls back cleanly to a full snapshot on open/resync.
4. **Semantic `intent` with `(saved, failed)` callbacks:** Emitting `{ change, saved, failed }` behind a small adapter lets the same semantic elements run unchanged across different backends without coupling UI code to storage field names.

Patterns deliberately avoided:

- **App-side table-to-thing projection duplicated in TypeScript:** repeats what the doc query already declares once.
- **Query-shape-specific SQLite micro-optimisations:** tied to one ownership/table shape and work against a uniform snapshot → SQLite → Postgres progression ([store-contract.md](store-contract.md)).

**When:** revisiting `todo 294` (outgoing/incoming patch shape) or adding a backend-independent semantic element layer.

---

# Addendum (19 Dec 2026): three ideas from outside catboat

## R. A doc drawn in an agent's chat, a passkey, and a page kept on a phone

1. **A doc drawn where its agent talks (MCP Apps).** MCP's first official extension, `io.modelcontextprotocol/ui`,
   lets a tool name a page of its own (`_meta.ui.resourceUri`, a `ui://` resource served as
   `text/html;profile=mcp-app`). A client that takes the extension draws that page in a sandboxed frame beside the
   chat. The page talks to the client by `postMessage` in MCP's JSON-RPC: it may call the server's tools, and the
   client hands it each tool result as it comes. The MCP endpoint declares tools alone (`capabilities: { tools: {} }`,
   `src/mcp.ts`) and keeps no session, so it serves no resource. What such a page would show is already the
   library's: a doc filled on the server and drawn by its web components, in a frame of no origin of its own, as the
   preview frame is (`src/frame.ts`). So `read_doc` could answer with the doc as the agent's link may see it, and what is
   written from it would go through `add_thing`, `edit_thing` and `remove_thing` under the same triggers. Not known:
   whether the frame may hold a websocket to the server (`_meta.ui.csp` names the origins it may reach) or must be
   told each change by the client, and which clients draw it (Claude on the web and on the desktop did at its launch,
   26 Jan 2026). The extension: [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview).
2. **A passkey for each member.** A sign-in link is who someone is, and the identity providers built are accounts
   elsewhere (L). A passkey would be an identity provider the library gives, as it gives `catboat/google`: kept on the
   member's own device and bound to them when their invitation is opened, with no account at another service. The
   browser gives a new passkey's public key ready for WebCrypto (`getPublicKey()`), and Bun's WebCrypto checks each
   signature, so nothing is added to run it. `docs/sign-in.md` weighs passkeys first if local accounts are added.
3. **A page kept on a phone, and told when it is someone's turn.** No page has a web app manifest or a service
   worker, so none is installed on a phone's home screen, and nothing reaches a person whose page is closed. Web Push
   would: the browser gives a subscription, the store keeps it for its member, and the server signs (VAPID, RFC 8292)
   and encrypts (RFC 8291) each message with WebCrypto alone, for the browser's push service to carry. Sending one is
   a call out over the network, so it is the outbox's (the addendum on side effects, todo 25): a write records that
   someone is to be told, and a worker sends it. On an iPhone, a page is sent pushes only once it is on the home
   screen.

**When:** 1 is to be the next of the three made a todo. 2, when an app's people have no Google or Microsoft account,
or a link alone is too little for them (L). 3, when people wait on each other from their phones (the task wall, the
dungeon), or the outbox (todo 25) is built.

## S. JavaScript called from SQL (review 080)

A single SQLite function, `js(source,input)`, would let an assembly's SQL call a reviewed JavaScript function on one
JSON value, in a fresh QuickJS context. It was tried over 100 successive changes to a sailing club and a radio station.
The sailing club, given a JSON record for each job and a worked example from its own domain, used it in 72 of 100
checks. Two radio stations, built independently and free to choose their schema, first reached for it at change 65,
for Unicode case conversion: SQLite's `upper()` and `lower()` convert ASCII only. Review 080 found costs in
correctness (a snapshot write can't find the function, and its answer depends on load), portability (a store that
calls it fails on a host without it), performance (77 µs a call, once per row in a view) and a runtime dependency. A
Unicode-aware function registered with `db.function`, as `seal.ts` registers its own, would meet the radio stations'
need without an interpreter.

**When:** a real app, free to choose its own schema, meets rules that are demonstrably easier to write, understand
and change correctly in JavaScript than in SQL.

## T. Cells of the app's own (todo 360)

Every cell is a member's (`catboat_cell.member`): one shared with everyone (`shared: ["*"]`) is still under their name,
and only they change it. An app-wide total or rate is kept so by a member, and an app's needs (`<app>.needs.json`) let
each other member set theirs up to read it, by using that member's (`a-need`, `use`). Cells with no
owner would need their own rule for who may write them, and their own place in undo and in the door's `cells` doc.

**When:** an app's total or rate must outlive, or be beyond, every member who could keep it.

## U. A code cell that reads other cells

A `text/javascript` cell yields numbers its card draws, from nothing but itself: it reads no cell, and no formula reads
its numbers (one that names it reads its code). Reading cells, it would be handed their values as it is run, and drawn
again as they change.

**When:** someone wants to draw what a formula can't work out.

## V. Compute on PostgreSQL

Compute works a write's formulas out inside the write, in JavaScript called between SQLite's statements, and one server
runs each member's sources. On PostgreSQL a write is a transaction awaited over a connection, and several servers share
the store: formulas would be worked out in that transaction, and each source run by one server at a time, as one tries a
draft (`trying_until`). So `catboat/postgres` has none, and says so: Blank's page leaves its parts out, a
`.needs.json` is refused, and so is a web component that imports what shows compute, an agent is told in
`read_instructions`, and a move from SQLite says what it leaves behind.

**When:** an app that needs more than one server also wants what its members work out.
