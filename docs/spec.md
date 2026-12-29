# The catboat specification

> The dom is build from a sql query and displayed by a web component, while a websocket keeps the dom upto date
> and the web component listens for and reflects those changes.
>
> — Peter, 10 December 2026

catboat is built around **two loops** over a `DocStore` (SQLite, SQLite snapshots in object storage, or PostgreSQL):

- **The runtime loop, 12 phases:** how a database query becomes live HTML and web components in a browser, and how a write from a person or an AI agent reaches every open page showing that doc.
- **The building loop, 6 phases:** how a running app is grown from Blank, one assembly at a time — tried in isolation, previewed in a sandboxed frame, and approved only by a person.

Alongside the loops sit identity and links, the MCP door for agents, per-member compute, content-addressed files, audit trail and undo, and routes.

This document specifies the **contracts** between phases: what each takes, what it gives, and what never changes without a breaking release. Operational behaviour, tuning limits, and version-upgrade steps live in [the guide](guide.md). How to build an app lives in [the skill](../.claude/skills/catboat/SKILL.md).

## The rule

- **Say each thing once.** An app writes its queries, triggers and table rules, web components, and styles — nothing else, and never in two places. Grown from Blank, it writes them in assemblies.
- **Respect the boundaries.** Components never talk to the server directly; delta asks nothing extra of the app; AI agents read and write through the same views and triggers as browsers; only a person approves an assembly.
- **Update incrementally, never by brute force.** Over a live websocket, send only the things and fields that changed (never flood the wire with whole docs unless a page is genuinely out of step), patch the DOM in place, and keep focus, active typing, open dialogs, and scroll intact. When an app grows live, update styles in place and hot-import new components — reload a page only when an already-loaded module is replaced, removed, or reordered.
- **No silent breaks.** A phase may get faster, be corrected, or accept more input without a breaking release, as long as what it gives stays the same or grows and it asks nothing new of an earlier phase or of the app. Changing what a phase gives, what an app supplies, or what crosses the wire requires a breaking release: updated here first, naming the databases and clients it supports, with a documented upgrade path for existing databases and apps.

## The runtime loop

![catboat, phase by phase: the runtime loop's twelve phases and the building loop's six, and the open todos on each](spec.svg)

**Core invariant: a live doc must agree with a fresh read.** Once all published updates arrive, an open page holds the exact same things, fields, and specified sort order as opening that doc anew for the same `who`.

| #   | Phase                    | `phase`           | Takes                                                                                             | Gives                                                                                                                                             |
| --- | ------------------------ | ----------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The subscribe            | `subscribe`       | a page naming each doc it shows, for the person who opened it                                     | the `who` and each doc for the query, and the page's websocket subscribed to each doc                                                             |
| 2   | The query                | `query`           | a `who` and a doc                                                                                 | the doc as they may see it: its things, each a kind, a key, and its fields as JSON, in order                                                      |
| 3   | Its JSON                 | `json`            | the query's answer                                                                                | the doc's top-level things, with each parent holding its nested children in its fields                                                            |
| 4   | The DOM                  | `dom`             | the JSON                                                                                          | an element per thing: tag named by its kind, `key` attribute, `data-*` attributes for fields, children nested in order                            |
| 5   | The web component        | `component`       | its element (`data-*` attributes and child elements)                                              | what a person sees and uses, rendered in its own shadow root and styled via `::part()`                                                            |
| 6   | The write                | `write`           | a person's action on a component (or a form's `submit`)                                           | a `write` event (fields or `null`) or `patch` event (RFC 6902 ops), turned by the doc element into a message keyed by doc, kind, and key          |
| 7   | The websocket            | `socket`          | the message: doc, kind, optional key (omitted on add), and `fields` (`null` on remove) or `patch` | the message delivered to the server as the page's `who`, presence in `catboat_present` (when present), and published updates returned to the page |
| 8   | The triggers             | `triggers`        | the message and its `who`                                                                         | the tables changed; or a refusal in the app's own words, or no-op (and nothing further)                                                           |
| 9   | The delta                | `delta`           | a write that changed tables, the open docs (1), and what each was last sent (10)                  | per open doc: new things (all fields), changed things (only changed fields), and removed things                                                   |
| 10  | The publish              | `publish`         | the delta                                                                                         | to each subscribed page: one message per thing — all fields if new, changed fields if edited, or `null` if gone                                   |
| 11  | The DOM change           | `dom-change`      | those messages                                                                                    | the same elements updated in place: inserted, moved, `data-*` attributes and children patched, or removed                                         |
| 12  | The web component, again | `component-again` | changed `data-*` attributes and children                                                          | a single batched re-render per update, preserving any input currently being edited until the user leaves it                                       |

### 1. The subscribe

A page names each doc it shows. The server fills every doc during the initial render by running phases 2–4 for the page's `who` (7), attaching each doc's `rev`. The page's websocket then subscribes to each doc with that `rev`:

- If the `rev` still matches, nothing more is sent.
- If it does not, the doc's top-level things are sent whole in one message and reconciled in place (11).

When a websocket reconnects, it resubscribes with the last `rev` it received. Leaving a doc or closing the websocket unsubscribes it.

### 2. The query

The query is the **only** place an app says what is in a doc, who may see it, and in what order. Each doc's query is a view named `doc_` plus the first segment of the doc's name (`doc_order` answers `order/10248`, `order/10249`, …).

Queried for one `who` and one doc, it returns the rows that `who` is allowed to see. An optional sixth column, `sort`, sets each thing's order; without `sort`, no order is promised.

### 3. Its JSON

Every nested child is also a row of the doc in its own right so writes address it directly by `(kind, key)`. A parent references a child in its fields as `{ kind, key }` with `key` of the same JSON type as the child's row; phase 3 resolves each reference to the child's fields.

- References that match no row or form a cycle are dropped.
- A child supplied inline as `{ kind, key, fields }` is accepted and must match its row.
- Nesting depth and expansion limits are defined in [the guide](guide.md#things-in-things); rows beyond either limit remain top-level and log a warning.
- The doc's top-level things are those with no parent in the doc.

### 4. The DOM

One shared mapping builds elements from JSON both on the server (SSR) and in the browser (live updates):

- Tag name is `kind`; identity is the `key` attribute.
- Each field that is not a thing or a list of things becomes a lowercase `data-<name>` attribute (strings, numbers, and booleans verbatim; objects and arrays serialized as JSON text; a `null` field has no attribute). Because fields always use `data-*`, no field can overwrite an HTML attribute.
- A field whose value is a thing or list of things becomes nested child elements.
- A `kind` that is not a valid custom-element name produces no element.
- A thing that is said twice in one place, as where two parts of a view give it, is one element: what the last of them says, where that one is.

### 5. The web component

An app's web component renders from its `data-*` attributes inside its own shadow root, exposing `::part()` names for styling and `<slot>` for nested children. A component never talks to the server directly.

### 6. The write

A component requests a write by dispatching an event:

- `write`: the fields to change, or `null` to remove the thing.
- `patch`: an RFC 6902 JSON Patch array against the thing's own fields.

The enclosing `<catboat-doc>` element listens for these events (and form `submit` events) and constructs the wire message using the doc name, `kind`, and `key`. Adding a new thing is requested on the doc element (`doc.add()`), with no `key`.

Every write carries a page-local `mark` and receives a reply for that page alone — either done or a refusal in words (forwarded back to the requesting component). "Done" means the write is committed and its delta has been published (10) to the writer's own open docs (and to all other subscribers up to the synchronous fan-out threshold in [the guide](guide.md#one-message-both-ways); any remaining subscribers receive it immediately after). Changed data is never returned in the write reply; it always arrives via publish.

While the websocket is disconnected or shut out (7), the doc element cannot be used: writes are refused immediately and never queued.

### 7. The websocket

One websocket carries all of a page's docs in both directions.

From the page:

```json
{ "open": "list/1", "rev": "~k2f" }
{ "close": "list/1" }
{ "doc": "list/1", "kind": "an-item", "fields": { "text": "bread" }, "mark": 1 }
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": { "done": 1 }, "mark": 2 }
{ "doc": "list/1", "kind": "an-item", "key": 2, "patch": [{ "op": "replace", "path": "/done", "value": 1 }], "mark": 3 }
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": null, "mark": 4 }
```

To the page (whole doc, new thing, changed fields, removed thing, write done, write refused):

```json
{ "doc": "list/1", "rev": "~k2f", "things": [{ "kind": "an-item", "key": 2, "fields": { "text": "bread", "done": 0 } }] }
{ "doc": "list/1", "kind": "an-item", "key": 3, "fields": { "text": "milk", "done": 0 }, "after": null, "rev": "~9ab" }
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": { "done": 1 }, "some": 1, "rev": "~c07" }
{ "doc": "list/1", "kind": "an-item", "key": 2, "fields": null, "rev": "~d11" }
{ "doc": "list/1", "done": 1 }
{ "doc": "list/1", "no": "only its maker names a list", "mark": 2 }
```

- **Identity:** Determined from the browser's sign-in link cookie or [provider](guide.md#signing-in-with-an-account) session cookie — never from a page URL, except on a **guest page** (`<catboat-doc guest>`, `s.page(..., { guest: true })`), which accepts `?link=…` with `referrer-policy: no-referrer` (or falls back to the browser's cookie). Identity is verified on open, on every incoming message, and before every publish.
- **Revocation and reconnect:** A page whose access is revoked or whose session signs out is closed with `4401` (with the reason) before receiving any further delta, and does not reconnect. The single exception is the page whose own write rotated its own sign-in link; it continues on the new link. On any other disconnect, the page reconnects and resubscribes (1). A disconnect says nothing about whether an in-flight write committed.
- **Presence:** When the database has `catboat_present (who)` (created by `members`), catboat inserts a `who` when their first websocket opens, removes them when their last closes, clears the table at server start, and publishes changes to open docs whose queries read it.

### 8. The triggers

A write executes as an `insert`, `update`, or `delete` on the doc's `doc_*` view. The view's `instead of` triggers define what the write means on the underlying tables and refuse invalid writes in the app's own words. Table `check` constraints enforce row invariants and refuse using the constraint's name. A write that changes nothing stops here: the writer is answered `nothing changed`, and no delta follows.

An edit supplies either `fields` or `patch`, never both:

- **`fields`**: merged into the existing fields; provided keys overwrite existing ones, and `null` removes a key.
- **`patch`**: RFC 6902 (`add`, `remove`, `replace`, `move`, `copy`, `test`), applied atomically to the thing's own row (where children appear only as `{ kind, key }` references — edit a child via its own kind and key). A failed `test` refuses with `it changed since you read it`. Operation, depth, and copy-size limits are in [the guide](guide.md#json-patch-writes).

Writes execute one at a time, in the order they reach a server: a page's as it is heard, code's as it is asked for, an agent's once its doc is read. A page's write waits for what the page said before it, such as a doc to open, and for an app that hears it first (`s.hear`): others may be made meanwhile, on every store. Replicas on PostgreSQL take turns, each in its own order. Concurrent edits to different fields of the same thing both stand; edits to the same field are last-write-wins unless guarded by a `patch` `test` or a trigger.

### 9. The delta

After a write commits, catboat re-queries every open doc the write could have affected (phases 2–3) and compares against what was last sent:

- **Scope:** Derived automatically from the SQL views — nothing extra is asked of the app. A view is split at top-level `union all` into parts, and only parts reading a table touched by the write are re-queried. Parts reading the clock re-check every minute while open; external database writes trigger a full re-check.
- **Fields:** For a changed thing, the delta contains only the fields whose values changed (`null` when a field was removed).
- **Children:** Because child elements do not record which parent field produced them, whenever a parent gains, loses, or reorders children, the delta resends all of that parent's child-holding fields whole. When only a child's own fields change, the child is sent on its own.
- **Field order:** If a thing's fields arrive in a different order than before, the thing is sent whole so child order stays consistent.

### 10. The publish

Each doc's delta is published only to pages subscribed to that doc as that `who` (1), one message per changed thing:

- **New**: all fields.
- **Changed**: only changed fields, with `some: 1` (and `holds: 1` when child-holding fields are included).
- **Gone**: `fields: null`.

A nested child is marked `held: 1` and updated in place. A new or re-sorted top-level thing includes `after` (`null` for first, omitted for last). The final message of a delta carries the doc's new `rev`.

### 11. The DOM change

Incoming messages patch the matching elements in place:

- A new thing is inserted at `after` (or at the end); an existing thing whose position changed is moved.
- A changed thing updates only the `data-*` attributes sent (removing any sent as `null`) and replaces its children if sent; other `data-*` attributes stay untouched.
- A gone thing is removed.

Non-`data-*` attributes owned by the page (`class`, `style`, `hidden`) are left alone. If a delta names a thing not present in the DOM, the page is out of step: it requests the whole doc and ignores further deltas until it arrives. A whole-doc message reconciles elements by `key` in place, preserving focus, active typing, open dialogs, and scroll position.

### 12. The web component, again

A component re-renders once per batch of `data-*` attribute changes without needing to declare `observedAttributes`. A component that needs per-field reactions implements `changed(name, was, now)`. An input the user is currently typing in keeps their draft text until they leave it, then reflects the doc's value.

## The building loop

> an assembly is a migration, web component and an agent description
>
> — Peter, 12 December 2026

| #   | Phase                | `phase`     | Takes                                                                                                                                                                                | Gives                                                                                                                                                                                               |
| --- | -------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The app as it stands | `stands`    | blank, and every assembly approved, in order                                                                                                                                         | the live web components, styles, instructions (`.md`), and compute needs (`.needs.json`), plus the database's live tables, views, triggers, and functions                                           |
| 2   | The assembly         | `assembly`  | the app as it stands, and what someone wants of it                                                                                                                                   | an assembly with its files, human summary, compute needs (if any), and base version — written in one write to `assemblies` by a member or their agent                                               |
| 3   | The trial            | `trial`     | the assembly                                                                                                                                                                         | results of applying the assembly to an isolated copy of the database and restarting: pass/fail in words, table/row diffs, query plans and timings, and compute-need validation                      |
| 4   | The frame            | `frame`     | a passing assembly and a person who asks to preview it                                                                                                                               | the app rendered in a sandboxed iframe against a private database copy, reporting load success or errors and component load order, and recording that this person previewed this `(draft, version)` |
| 5   | The approval         | `approve`   | a person's confirmation naming `{ draft, version }` for a passing assembly (previewed on the current app whenever `draft > 1` or the app has moved past the assembly's base version) | atomically: `*.sql` migrations run once and recorded in `catboat_forward`, live `.js`/`.css`/`.md`/`.needs.json` updated, and `version` incremented; or a refusal in words and no change            |
| 6   | The app, again       | `app-again` | what is live now                                                                                                                                                                     | updated styles, components, and plan to every open page; updated instructions to MCP agents; updated compute needs to each member; and every waiting assembly re-tried against the new version      |

The building loop rides on the runtime loop: writing an assembly (2) and approving it (5) are writes to `assemblies` (runtime 6–8), and live updates reach open pages through publishes of `code` (runtime 10–12). Everything an assembly adds is what the runtime loop already takes from any app: queries, triggers, table rules, web components, and styles.

### 1. The app as it stands

At version 0, the app is Blank. At every version after, it is Blank plus all approved assemblies in approval order: each live `.js`, `.css`, `.md`, and `.needs.json` file (the latest approved of that name), together with the database's live tables, views, triggers, and (on PostgreSQL) functions. Whoever writes the next assembly reads this state from the `code` doc.

- **SQL migrations.** Every `*.sql` file in an assembly runs **once** on approval in alphabetical order and is recorded in `catboat_forward`. Tables, indexes, `alter table`, seed rows, views, triggers, and (on PostgreSQL) functions stay in the database and are never dropped or rebuilt on subsequent approvals or restarts. Changing or dropping any of them later is another `*.sql` migration. `code` exposes the live database schema directly (`a-table`, `a-view`, `a-trigger`, and `a-function` on PostgreSQL). A migration may replace `link`, `doc_members`, `approvers`, or `auditors`, but not catboat's other start-made views, triggers, or functions.
- **File order.** Styles, web components, and `.md` instructions keep the order their names first appeared (alphabetical within a single version unless the assembly specified an order). Replacing a file keeps its position; removing and later re-adding it places it last; reverting restores its prior position.
- **Module loading.** Pages load web components as browser ES modules according to the `plan` (`scripts` and `version`) from `/code/v/<version>/<name>` (or `/code/p/<pass>/v/<version>/<name>` for guest pages). `catboat/*` resolves via `/_catboat/*.js` in the page's import map, and relative imports such as `./fields.js` resolve to the live file of that name regardless of which assembly introduced it.

### 2. The assembly

An assembly bundles files by name:

- **SQL (`*.sql`)**: run-once migrations defining tables, indexes, seed rows, views, triggers, and (on PostgreSQL) functions. For role-specific agent instructions, a migration may also define `doc_instructions` (filtered by `who`, runtime 2).
- **Web components (`*.js`)**: ES modules that may import `catboat/*` or other live app modules. Pages are web components too (`/` renders `<home-page>`, `/customer` renders `<customer-page>`).
- **Styles (`*.css`)**, **agent instructions (`*.md`)** (read via `read_instructions`), and **compute needs (`*.needs.json`)**.

An assembly is written whole in one write to `assemblies`, along with a plain-language summary for the approver. It receives a unique ID and records the app `version` it was written against. Only its author may edit or delete it.

Editing an assembly increments its `draft` and updates its base `version` to the current app version. Its `code` field is a JSON object merged like any other field: setting a filename updates it, setting `null` drops it from the draft, and setting `""` marks a live `.js`, `.css`, `.md`, or `.needs.json` file for removal on approval (`""` is refused for `*.sql`, since SQL runs once and stays). The assembly's row summarizes what it adds, replaces, removes, and runs once, and flags any files that changed in the live app since the draft was written.

Writing `{ "revert": 1 }` creates an assembly that restores the live `.js`, `.css`, `.md`, and `.needs.json` files from before the previous approval (preserving file order), approved through the same gate. Because SQL migrations stay once run, reverting a SQL-only assembly is refused.

### 3. The trial

Whenever an assembly is created or its code changes, it is tried in a separate process on an isolated copy of the database: applied as approval would, then started again. No live sign-in link or secret works inside a trial. An assembly cannot be approved until its trial passes (`fails = 0`; `null` while running, `1` on failure, with diagnostics in `tested`).

The trial reports (informational, never failing on their own): table and row count diffs, entries removed from `doc_instructions`, and for each changed doc, its query plan and timed write costs per table.

The trial fails on:

- a web component that fails to parse, imports a missing file or unexported symbol, or introduces a new import cycle;
- SQL that reaches outside the database, breaks its transaction, leaves an unclosed comment, or drops/replaces a protected catboat view, trigger, or function (approval enforces the same guards);
- broken foreign-key references;
- a doc returning two conflicting things with the same kind and key;
- a change that removes `members` or `code` from the page, or hides waiting drafts from `assemblies`;
- a compute need that cannot be configured as declared.

Trial output never leaks row values from the database; constraint or SQL error text is shown only where the SQL itself wrote it. A trial does not render the browser UI or test per-member write permissions, and states that clearly.

### 4. The frame

A person may preview an assembly as the running app would look with it. If the trial is still running, the preview waits for it and reports any failure.

- **Sandbox:** `<iframe sandbox="allow-scripts allow-forms">` with an opaque origin and a strict Content Security Policy: scripts only from `/_catboat/`, `/code/`, and the import map; styles via `<link>`; media from `/file/` or `data:`; workers only from Blobs; `connect-src 'none'`, `form-action 'none'`, and `frame-src 'none'` (any navigation attempt closes the preview).
- **Private copy:** Backed by a dedicated copy of the database with the assembly applied, running the normal runtime loop relayed over the host page's websocket. Writes stay in the copy. `members` is read-only, `assemblies` is absent, and undo starts empty.
- **Agent in preview:** The preview displays a `trial` ID that the viewer's own agent can pass on MCP calls to read and write the same preview copy (still barred from writing `assemblies` or `members`, and from storing files).
- **Lifecycle:** A preview ends when the frame or page closes, the viewer's/agent's link is revoked, the assembly is edited (which restarts the preview), or another assembly is approved.

Once all docs open and all modules load without error (a refused doc or an undefined page element counts as a failure), the database records that this person previewed this `draft` on this `version`.

### 5. The approval

Only a person approves — never an agent. Who may approve is defined by the app's `approvers` view. Approval is a write `{ approve: { draft, version } }` naming the exact draft and app version the person reviewed. It is refused if:

- the assembly was edited since, or another assembly was approved since;
- its trial has not passed;
- the same write also modifies the assembly;
- the assembly was edited (`draft > 1`) or the app has moved past the version it was written against, and this person has not previewed that `draft` on the current `version` (4).

In a single transaction: the assembly's `*.sql` migrations run once in alphabetical order and are recorded in `catboat_forward`, catboat rebuilds its own views and triggers (including `docs`), its `.js`, `.css`, `.md`, and `.needs.json` files become live, and the app's `version` increments. If any step fails, the entire transaction rolls back and returns a refusal in words.

### 6. The app, again

Every open page receives the new live state:

- Styles update in place; newly added stylesheets append after existing ones.
- Web components appended after all modules the page has loaded are imported live without reloading. If any already-loaded module was replaced, removed, or reordered, the page reloads once without running new modules first.
- MCP agents see the updated instructions; each member sees updated compute needs and whether theirs are met; every waiting assembly is re-tried (3) against the new version.

### Taking a change back

| What to take back                                 | Mechanism                                            | Guarantee                                                                                                                                                           |
| ------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A data write                                      | **Undo** (if enabled)                                | Replays the inverse write through the current triggers; refuses if someone else changed that field since.                                                           |
| Live `.js`, `.css`, `.md`, or `.needs.json` files | **Revert** (`{"revert": 1}`)                         | Drafts an assembly restoring the non-SQL files from before the previous approval (through trial and approval); SQL migrations stay. Refused for SQL-only approvals. |
| A schema or view change                           | **Another `*.sql` migration**                        | Explicitly alters or drops the objects and decides what becomes of existing data.                                                                                   |
| Data deleted by a migration                       | **[Backup restore](guide.md#backing-up-a-database)** | Restores the database, file store, and `LINK_KEY` together.                                                                                                         |

## Beside the loops

These capabilities plug into the loops at the phases noted without adding new inputs to any phase.

- **Who and links** (`who`): A sign-in link (`link (token, who, agent)`) or identity provider determines `who` (runtime 1, 7). The query decides who may read (runtime 2), triggers decide who may write (runtime 8), and `approvers` decides who may approve (building 5). Person links (`agent = 0`) open pages; agent links (`agent = 1`) open the MCP endpoint — neither opens the other. Guest links (`agent = 0`) travel only in guest page URLs (runtime 7). Agents never see, create, or rotate sign-in links and never invite members. catboat's own internal objects are prefixed `catboat_`, except the shared app tables and views: `member`, `asks`, `member_links`, `link`, `members`, `approvers`, `auditors`, and `trail`.
- **The door** (`door`): The stateless HTTP MCP endpoint (`/mcp/<token>`). An agent reads a doc's JSON (runtime 2–3), writes the same messages to triggers (runtime 8) — receiving each changed thing whole, since it has no DOM to patch — and drafts assemblies (building 2), but never approves one (building 5).
- **Compute** (`compute`): The database never calls external networks or exposes per-user secrets — Compute is the per-member boundary where external APIs, schedules, and credentials enter the app as ordinary docs (`cells`, `cells/<id>`, `cells/*`, `credentials`). It provides reactive cells, pure formulas, host-scoped credentials, and server-side sources (`cron`, `bag`, `fetch`, `doc`, `post`) that run even when no browser is open. Failed formulas or sources keep the cell's last value alongside `error` or `trouble` (and propagate `trouble` to dependent cells); editing or removing a source or credential discards superseded in-flight answers; `post` records each dispatch before sending and never auto-retries across failures or restarts; credentials are sent only to their declared host over HTTPS with no redirects and never appear in reads, Preview, undo, or the audit trail. Assemblies may declare required cells, sources, or credentials in `*.needs.json` (building 2, 3, 6), which each member sets up or shares from another member.
- **Files** (`files`): Content-addressed blobs named `file:<sha256>.<ext>` in doc fields, `catboat_file`, and `/file/<name>`. Uploaded by authenticated users and served to anyone who holds a doc referencing the file — or publicly when a doc exposes it to `anyone` (runtime 2). Agents upload and read files via short-lived passes (`file_path`).
- **The trail** (`trail`): Optional audit log recording every database-changing write in the same transaction (runtime 8), capturing who wrote it and through which agent, readable as the `trail` doc by members allowed by `auditors`. Paired with per-member undo/redo, which replays inverse writes through the same doc triggers.
- **Routes** (`routes`): Maps URL paths to the doc and `<*-page>` element a page opens (runtime 1).
- **Apps and process** (`apps`, `process`): The example apps (Blank among them), the verification gate, deployment, and `todo.jsonl` (each open item names its `phase` from this specification and is held to it before being built).

## Words

> If we overlap browser terms or sql terms we need to be distinct so that we can understand what we are talking
> about. First law of language - distinct!
>
> — Peter, 11 December 2026

A word belonging to SQL, the browser, MCP, or Bun means here only what it means there. catboat's own words are distinct — except _sign-in link_ and _guest link_, which never mean HTML `<a>` or `<link>`.

### Docs, writes & storage

| Word              | Is                                                                                                                                     | Not                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| doc               | what a page opens, named like `order/10248` (view prefix + id): a list of things as seen by one `who`                                  | the browser's `document`              |
| thing             | one item in a doc: a `kind`, a `key`, and its `fields`                                                                                 |                                       |
| kind              | what type of thing it is, and its custom element tag name                                                                              | a SQL or JS type                      |
| key               | the identifier saying which one of its kind a thing is                                                                                 | HTML's `id`                           |
| sort order        | where a thing stands in its doc: the query's optional sixth column, `sort`                                                             | SQL's `order by`                      |
| fields            | a thing's data as JSON: strings, numbers, objects, a child thing, or a list of child things                                            | `<body>`; an HTTP body                |
| top-level         | the things of a doc with no parent in that doc                                                                                         |                                       |
| parent / children | a thing holding other things in its fields (nested), and the things it holds                                                           |                                       |
| rev               | short fingerprint of a doc's state: sum of every thing's hash (`kind`, `key`, `sort`, `fields`), and which part of its view says it                                        |                                       |
| the write         | an add, edit (`fields` or RFC 6902 `patch`), or remove (`null`) sent by a person or their agent                                        | `document.write()`                    |
| the delta         | the minimal update bringing an open doc back in step with its query                                                                    | a generic diff                        |
| refusal           | a validation or rule rejection in the app's own words (distinct from an unexpected `error`)                                            | an unexpected error                   |
| database          | an app's SQLite file or PostgreSQL database (`catboat/postgres`)                                                                       | `catboat/files`'s blob `Store`        |
| DocStore          | the storage interface (`catboat/store`): SQLite, SQLite snapshots in a bucket (`catboat/snapshot`), or PostgreSQL (`catboat/postgres`) | `database`; `catboat/files`'s `Store` |
| migration         | SQL run once on a database and recorded by name: tables, indexes, seed rows, views, triggers, and (on PostgreSQL) functions            | catboat's own start-made views        |
| the library       | catboat's own TypeScript and SQL                                                                                                       | an app's code                         |

### Blank & assemblies

| Word         | Is                                                                                                                                                                | Not                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| blank        | catboat with nothing of an app's own: members and an empty page where assemblies are written                                                                      |                                   |
| assembly     | a unit of app growth from Blank: SQL migrations, web components, styles, agent instructions (`.md`), and compute needs (`.needs.json`), tried and approved as one | the delta; the browser's `change` |
| code         | the live files (`.js`, `.css`, `.md`, `.needs.json`) and live database schema (`a-table`, `a-view`, `a-trigger`, `a-function`), exposed as the `code` doc         | the library                       |
| plan         | the ordered list of live web components and current `version` (one thing in `code`) by which pages load modules                                                   | SQLite's query plan               |
| draft        | an assembly's revision number, incremented on every edit                                                                                                          | the app's `version`               |
| version      | the app's revision number, incremented on every approval (`0` on Blank)                                                                                           | an assembly's `draft`             |
| approve      | what only a person does to make a passing assembly live                                                                                                           | accept                            |
| instructions | an app's words for agents: each assembly's `*.md` file, plus optional `doc_instructions` for member-scoped words (read via `read_instructions`)                   |                                   |

### Who, links & sessions

| Word              | Is                                                                                                                                    | Not                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| who               | the user identity established by a sign-in link, guest link, or provider                                                              |                          |
| anyone            | public `who` used only when a doc exposes a file to unauthenticated callers; reads files and nothing else                             | a member; a link's `who` |
| members           | the people in the app (the `members` doc), managed by whoever the app allows                                                          |                          |
| owner             | the first member, whose sign-in link is `ROOT_TOKEN`                                                                                  |                          |
| sign-in link      | a link mapping `token -> (who, agent)` that authenticates a person (`agent = 0`) or agent (`agent = 1`)                               | `<a>`, `<link>`          |
| token             | the secret carried by a sign-in link or guest link                                                                                    | a session cookie         |
| secret            | the external key (`LINK_KEY`) encrypting tokens and credentials in the database                                                       | a `key`                  |
| guest page        | a page (`<catboat-doc guest>`, `s.page(..., { guest: true })`) opened by a guest link (`?link=…`) with `referrer-policy: no-referrer` | a member's sign-in link  |
| identity provider | what `AUTH` names: routes signing people in with an external account while catboat manages per-browser sessions                       |                          |
| provider          | a custom session authenticator replacing person sign-in links with its own cookie and sign-in routes                                  |                          |
| account           | an external `(issuer, subject)` identity bound to a member when they open their invitation link and sign in                           |                          |
| MCP endpoint      | the HTTP endpoint (`/mcp/<token>`) where an agent reads docs, writes, and drafts assemblies                                           |                          |

### Compute

| Word       | Is                                                                                                                                                                  | Not                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| compute    | per-member reactive cells kept by the server and shareable between members, exposed as docs (`cells`, `cells/<id>`, `cells/*`, `credentials`)                       | a doc                          |
| cell       | one named entry in a member's compute (`guests`; `{~/guests}` in a formula, `{/2/guests}` another's): a value or a formula over other cells                         | a thing; a table row or column |
| formula    | a pure expression over named cells (`{~/guests} * 2`) with no access to clock, network, or host                                                                     | SQL; a web component           |
| source     | a cell under `sources/` declaring server-side input into a target cell: `cron` (time), `bag` (history), `fetch` (HTTP GET), `doc` (doc rows), or `post` (HTTP POST) | an assembly's code             |
| credential | a secret (API key or token) stored per member by name, sent only to its declared host, and never read back                                                          | `secret`; `token`              |
| need       | a compute requirement declared by an assembly (`*.needs.json`): a cell (value, formula, or source) or a credential with its host                                    | a package dependency           |
| type       | a cell's media type (`text/plain`, `text/markdown`, `application/json`, or `text/javascript` for view-only renderers) plus optional `shows=`                        |                                |
| way        | how a cell renders (`shows=`): `text`, `number`, `money`, `markdown`, `tree`, or `line`, with reader parameters (e.g. `currency=EUR`)                               |                                |
| card       | a cell displayed in the Compute panel or standalone (`<the-cell name="guests">`): front renders in its way; Edit flips to the back to modify it                     |                                |

### Borrowed, in their owner's sense

- **SQL's:** the query (the `select` inside a doc's `doc_` view), view, table, trigger, row, database.
- **The browser's:** the page (in JavaScript, `document`), the DOM, element, attribute, web component, shadow root, part, stylesheet, input, event, frame, render.
- **Bun's:** the websocket, message, subscribe, publish, topic.

In prose, a query _returns_, the server _sends_ or _publishes_, and the database _stores_.
