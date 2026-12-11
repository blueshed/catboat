# Lightsail — Architecture & Achievement

> **SQL is the transaction. The doc is the communication. Lightsail is the join between them.**

Between **8 and 10 December 2026** (53 commits, 13 peer reviews, by Claude, Fable and Gemini where they name their author, **zero runtime dependencies**), Lightsail grew from a **329-line** experiment (`961495a`) into a zero-build platform for multiplayer, human-and-agent, self-modifying applications on **Bun + SQLite + the browser**.

At `11dd1dc`, the entire library is **3,507 lines across 28 files in `src/`**, backed by **165 tests (6,778 lines)** at **100% line and function coverage** and **100 / 100 / 100 / 100 Lighthouse** scores on `lists` (desktop and mobile; `blank`'s page not yet checked).

---

## 1. The Core Thesis

Most web stacks split truth across four or five layers: a database schema, an ORM/API authorization layer, a realtime pub/sub layer, a frontend state manager, and a separate tool layer for AI agents.

Lightsail says each **doc as a SQLite view of its own**, named `doc_` and the first word of its what, and joins them
into one, `document`, for what is read across docs:

```sql
create view doc_lists (who, doc, kind, id, body) as …
create view doc_list (who, doc, kind, id, body) as …   -- list/1, list/2, …
```

- **Read** is `SELECT` filtered by `who` and `doc`.
- **Write (add, edit, remove)** is `INSERT`, `UPDATE`, or `DELETE` on the doc's own view, interpreted by its `INSTEAD OF` triggers (no other doc's hear it) and guarded by named table `CHECK` constraints (`constraint "a list needs a name" check (…)`). A refusal is spoken in the app's own words, by the named check or trigger that refused it.
- **Authorization ("who can")** is simply which rows `document` yields for `who` and what its triggers permit.
- **Reactivity ("who hears")** is the exact delta of `document` across a write, computed per open `(who, doc)` pair.
- **AI collaboration ("the door")** exposes the exact same message model over stateless MCP (`POST /mcp/:link`), so people at a browser page and agents at the door sit at the same table under the exact same SQL rules.
- **Living software ("code kept in the store", `lightsail/views` in the code, todo 90)** turns the application itself — its SQL tables/views/triggers, HTML structure, CSS, web components, and agent instructions — into a `drafts` / `views` doc that agents propose, humans test in a sandboxed preview against a real in-memory copy of the store, and approve atomically into production without a build or redeploy.

---

## 2. System Architecture

```mermaid
flowchart TB
  subgraph Clients["Clients (Zero Runtime Frameworks)"]
    Browser["Browser Page\nSSR HTML + Web Components\nlightsail-doc · Thing · the-members"]
    Frame["Sandboxed Try Frame\niframe sandbox=allow-scripts\nOpaque origin · Relay over postMessage"]
    Agent["AI Agent\nMCP JSON-RPC 2.0\n6 verbs + file_path"]
  end

  subgraph Server["Bun Process (Zero Runtime Dependencies)"]
    Join["Core Join (src/lightsail.ts)\nSSR HTMLRewriter + rev handshake\nWS /live · /in/:link · /out\naround() middleware · holds()"]
    Door["MCP Door (src/door.ts + door.md)\nStateless POST /mcp/:link\nDynamic skill words"]
    Files["Files (src/files.ts)\nContent-addressed PUT/GET /file/:name\nSigned 10-min agent passes"]
    Views["Views Engine (src/views.ts)\nIn-memory WAL copy · tried() report\nAtomic step.sql + remake()"]
    Members["Trust Network (src/members.ts)\nmembers.sql + members.rules.sql\nOptional SIV sealing (src/seal.ts)"]
    Forward["Steps (src/forward.ts)\nNamed transactional steps\nbrought_forward + FK & rename checks"]
  end

  subgraph Storage["State & Blobs"]
    SQLite[("SQLite (WAL + FK ON)\nApp tables · member · view_*\ndocument view · link view · heard temp")]
    Copy[("Per-Trier In-Memory Copy\ndb.serialize() -> deserialize()\nScrubbed copy.* tokens")]
    Blobs[("File Store\nLocal folder() or Bun.s3")]
  end

  Browser -- "GET / (SSR) · WS /live · /in · /out" --> Join
  Browser <-. "postMessage (try: draftId)" .-> Frame
  Browser -- "PUT/GET /file" --> Files
  Agent -- "POST /mcp/:link" --> Door
  Agent -- "Signed /file pass" --> Files

  Join --> SQLite
  Door --> Join
  Files --> Join
  Files --> Blobs
  Views --> Join
  Views --> SQLite
  Views --> Copy
  Members --> SQLite
  Forward --> SQLite
```

---

## 3. Codebase Layering & Module Map

Every optional capability plugs cleanly around the core kernel (`lightsail`, `lightsail-doc`, `door`, `attrs`) using standard SQLite views/triggers, `around()` hooks, and `package.json` subpath exports. Line counts below sum to the exact **3,109 lines** in `src/`.

```mermaid
flowchart TB
  subgraph Kernel["Core Kernel (857 lines · Zero app knowledge)"]
    K1["src/lightsail.ts (394)\nJoin, SSR, WebSockets, diff engine"]
    K2["src/lightsail-doc.ts (211)\nlightsail-doc custom element & DOM diff"]
    K3["src/door.ts + door.md (181)\nStateless MCP server & agent skill"]
    K4["src/attrs.ts + *.d.ts (71)\nFlat/nested thing mapping, guards, types"]
  end

  subgraph Modules["Composable Server Modules (1,040 lines)"]
    M1["lightsail/members (238)\nTrust network, invites, agent links, expiry"]
    M2["lightsail/views (551)\nAtomic SQL+UI changes, tried(), frame relay"]
    M3["lightsail/files (119)\nContent-addressed local/S3 blobs + agent passes"]
    M4["lightsail/forward (51)\nTransactional schema steps"]
    M5["lightsail/seal (81)\nOptional deterministic SIV link encryption"]
  end

  subgraph UI["Shared Web Component Kit (1,212 lines)"]
    U1["lightsail/thing\nShadow DOM base, one render per change, fields kept while typed in, modal dialog, icons"]
    U2["lightsail/the-members + a-member + a-link (184)\nAvatar / strip / list flavours via native popover"]
    U3["lightsail/a-view + a-draft + frame + relay (243)\nLive view loader & sandboxed preview runtime"]
    U4["lightsail/page.css (668)\nResponsive layout, light/dark tokens, 6 member hues"]
  end

  subgraph Apps["Five Proof Applications (examples/)"]
    A1["lists (596)\nShared lists + file attachments"]
    A2["spec (597)\nMulti-party human + agent agreement"]
    A3["cafe (1,290)\nRoles (FOH/Kitchen) + carried customer links"]
    A4["blank (1,371)\nEmpty shell -> lists + aisles + DAG tasks wall"]
    A5["northwind (5,108, most of it its data)\nEmployees down ReportsTo + one doc per order"]
  end

  Modules --> Kernel
  UI --> Kernel
  Apps --> Modules
  Apps --> UI
```

---

## 4. The Reactive Read / Write / Delta Loop

What each phase of this loop takes and gives is the [specification](spec.md); this section is how it is built.

Every page loads **server-side filled** via `Bun`'s `HTMLRewriter` with a `rev` hash (`Bun.hash`) on each doc's element (`<lightsail-doc>`). When the websocket connects and sends `{ open, rev }`, an unchanged `rev` skips resending the doc; a stale `rev` sends `{ clear: true }` followed by the doc's top as it stands (`tops()`).

On every write — whether from a browser event, a custom element, or an MCP tool call — Lightsail runs one synchronous write and pushes only what actually changed:

```mermaid
sequenceDiagram
  autonumber
  participant C as Client / Agent
  participant L as lightsail.write()
  participant A as around() Hooks
  participant DB as SQLite (document view)
  participant T as tell() + changed()
  participant P as Open Pages (WS)

  C->>L: { doc, kind, id?, body? }
  L->>A: Wrap write (e.g. views.serve)
  A->>DB: INSERT / UPDATE (json_patch) / DELETE on doc_<first word>
  DB-->>DB: INSTEAD OF trigger + table CHECK constraints
  alt Refused or total_changes() == 0
    DB-->>C: { doc, no: "app's own refusal words" }
  else Committed
    L->>T: tell(writerSocket)
    T->>DB: Re-check every open socket's link
    Note over T,P: Revoked/removed links closed (4401) before broadcast; self-replaced link stays open on new token
    T->>DB: For each person in temp table heard: their open docs asked (one by one under three, else in one query)
    T-->>T: Compare tops() & flat(); skip unchanged docs
    T->>P: publish(pair(who, doc), gone / put / held:1)
    P-->>P: LightsailDoc.hear() -> draw() DOM reconciliation
  end
```

### Client Connection State Machine (`<lightsail-doc>`)

Every `<lightsail-doc>` exposes CSS Custom States (`:state(in)`, `:state(lost)`, `:state(out)`) so stylesheets drive connection feedback — including the green/red connection dot on the user's avatar — with no extra page script:

```mermaid
stateDiagram-v2
  [*] --> Connecting: initial mount
  Connecting --> In: ws.onopen -> :state(in)
  Connecting --> Out: close 4401 -> :state(out), inert, empty docs
  Connecting --> Lost: close/error -> :state(lost), inert, backoff 1s..30s
  In --> Lost: socket drops -> :state(lost), inert
  In --> Out: link revoked (4401) -> :state(out), inert, empty docs
  Lost --> In: reconnect succeeds -> re-open docs, :state(in)
  Lost --> Out: reconnect refused (4401) -> :state(out)
```

---

## 5. Things in Things (Flat Writes, Nested Rendering)

Nested rendering (`636b435` + `58e3281`) solved hierarchical UIs (such as **items inside aisles**) without sacrificing flat SQL writes:

```mermaid
flowchart LR
  subgraph SQL["A doc's SQL view (Flat Rows + Nested JSON)"]
    R1["Row: an-item 1 (milk)"]
    R2["Row: an-item 2 (matches)"]
    R3["Row: an-aisle 1 (dairy)\nbody.items = [ {kind:'an-item', id:1, body:...} ]"]
  end

  subgraph Diff["Server Diff (src/lightsail.ts + src/attrs.ts)"]
    Tops["tops(): filter held things\nout of top level -> [an-aisle 1, an-item 2]"]
    Flat["flat(): diff each thing once\nby (kind, id) at any depth"]
    Check["Safety guards:\nkind = custom element regex\nattr != on* · body required · twice() check"]
  end

  subgraph DOM["Browser DOM (src/lightsail-doc.ts)"]
    TopDOM["lightsail-doc"]
    Aisle["an-aisle key=1 (slot)"]
    Milk["an-item key=1 (child)"]
    Matches["an-item key=2 (top)"]
  end

  SQL --> Tops --> Flat --> Check --> TopDOM
  TopDOM --> Aisle --> Milk
  TopDOM --> Matches
  Milk -. "write event bubbles by own (kind, key)" .-> SQL
```

- **Writes stay flat:** `edit_thing` or a click on a held `<an-item>` still targets `(doc: "list/1", kind: "an-item", id: 1)`.
- **Minimal wire updates:** Editing held `milk` emits `{ kind: "an-item", id: 1, body: …, held: 1 }` without re-sending the entire `an-aisle`.
- **DOM identity preserved:** Moving `matches` from the doc's top into `dairy` moves the exact existing DOM element into `<an-aisle>` without emitting `body: null` or firing a spurious `gone` event, and newly created children are attached to the DOM _before_ their attributes are set so components reading `this.doc` (like file attachments) always resolve cleanly.

---

## 6. Identity, Trust Network & Security Boundaries

Lightsail models all authentication through one `link (token, who, label)` view with zero passwords or OAuth flows, designed for trusted groups of friends and family (with strict isolation on anonymous/untrusted edges):

```mermaid
flowchart LR
  subgraph Entry["Entry Routes"]
    In["GET /in/:link\nSets HttpOnly SameSite=Lax cookie\nRedirects to / (no-referrer)"]
    Carried["GET /order?link=:token\nOpt-in { carried: true } route\nNo cookie · no-referrer · /_live socket"]
    MCP["POST /mcp/:link\nStateless MCP Door\nlabel IS NOT NULL required"]
    FileRoute["PUT / GET /file/:name\nCSP: sandbox; default-src 'none'\nnosniff · holds() view check"]
  end

  subgraph Principals["Resolved Principals (asks view)"]
    Human["Human Member\nwho = member.id · agent = 0\nSees own & invited links\nMay approve changes"]
    AgentP["Agent (Delegated or Member)\nwho = 'agent/' || id or agent = 1\nSees NO links · cannot invite\nCannot approve changes"]
    Guest["Carried-Link Bearer\ne.g. who = 'order/1'\nReads only own doc\nNever touches browser cookie"]
    Sandbox["Sandboxed Try Frame\nOpaque origin (null)\nNo cookie · no /live\nBlocks members & drafts"]
  end

  In --> Human
  Carried --> Guest
  MCP --> AgentP
  Human -. "Click Try on a-draft" .-> Sandbox
  Human --> FileRoute
  AgentP -- "10-min signed pass" --> FileRoute
```

- **Optional sealing at rest (`src/seal.ts`):** When `LINK_KEY` is omitted, stores remain 100% plain SQLite (views don't wrap tokens in custom functions, so `sqlite3` reads them directly). When `LINK_KEY` is provided once for a store, links are sealed deterministically via synthetic-IV AEAD (`HMAC-SHA256-128` + `AES-256-CTR`, keys derived via `scryptSync`), enforced by a `link_sealed` trigger and verified on every startup.
- **Instant revocation:** Every websocket message and every write re-checks open sockets against `link`. A removed member or rotated link closes affected pages with `4401` _before_ any delta is published (sparing only a page that rotated its own link so it can navigate to the new one).
- **Composable Members UI (`<the-members>`):** One custom element renders the trust network in three flavours (`as="avatar"`, `as="strip"`, `as="list"`) placed by a page with no script of its own, using the native HTML Popover API (`popover="auto"` + `popoverTargetElement`), projecting light-DOM `<lightsail-doc doc="members">` through a `<slot>` so all `page.css` rules apply untouched. On `blank`, a fallback top-right avatar hides automatically whenever an app places its own `<the-members>`.

---

## 7. Living Apps: Atomic Changes & the Sandboxed `Try` Frame

The culminating achievement on `main` (`lightsail/views` + `examples/blank`) lets people and AI agents evolve a running application's **SQL schema, views, triggers, HTML, CSS, web components, and agent instructions** as one atomic change — safely:

```mermaid
sequenceDiagram
  autonumber
  participant Ag as AI Agent (/mcp)
  participant V as views.serve (Server)
  participant Mem as In-Memory Copy DB
  participant Hu as Human (Browser Shell)
  participant Fr as Sandboxed iframe (frame.ts)
  participant Live as Live SQLite DB

  Ag->>V: add_thing(drafts, { says, code: { *.step.sql, *.sql, *.html, *.css, *.js, *.md } })
  V->>Live: Insert view_draft (v1) + view_code
  V->>Mem: copy(db) (WAL bytes patched, tokens scrubbed to copy.*)
  V->>Mem: Parse *.js · run *.step.sql · remake() · restart check · twice() · members/views check · row diff
  V->>Live: Store tried report on view_draft
  V-->>Ag: Return draft with tried report
  V-->>Hu: Drafts pill updates live

  Hu->>Fr: Click "Try" on a-draft (opens modal dialog + opaque srcdoc iframe)
  Fr->>V: Relay postMessage -> WS { open, try: draftId }
  V->>Mem: Serve personal copyFor(me, draftId) (blocks members & drafts)
  V-->>Fr: Stream docs + { opened: 1 }
  Fr->>Hu: First idle -> "It runs on the page." (or deduplicated runtime errors)

  Hu->>V: Click "Approve" -> { approved: version }
  Note over V,Live: Refused if agent, stale version, failed tried, or combined with edit
  V->>Live: Single TX: approve_draft + view_live + *.step.sql + remake(db) + FK check
  V->>Live: Invalidate & re-run tried() on remaining pending drafts
  V-->>Hu: Live pages update in realtime; dynamic door skill updates
```

### Why this holds together

1. **Unapproved code never executes in the human's origin:** Drafts are **never** rendered in the live page (`view_try` was removed). Clicking **Try** opens a modal `<iframe sandbox="allow-scripts">` with an opaque origin (`null`), no cookies, no `/live` access, and a `Relay` WebSocket shim over `postMessage`.
2. **Real data, on a copy:** The preview runs against a per-user in-memory clone of the live store, in WAL (`db.serialize()` → `bytes[18]=bytes[19]=1` → `Database.deserialize()`) with all links scrubbed to `copy.*`, and the server blocks `members` and `drafts` inside the preview channel.
3. **End-to-end verification before approval:**
   - **Server-side (`tried()`):** syntax-checks every `.js` web component, runs `*.step.sql` + `remake()` + a second restart `remake()`, verifies `pragma foreign_key_check`, checks `twice()`, checks that `document` still exposes `members` and `views`, and reports exactly what changes in tables and rows (`No row is lost. New tables: task, brick, waits.`).
   - **Browser-side (`ran`):** the frame waits until every opened doc emits `opened: 1` and reports at first idle whether the rendered page ran cleanly or threw runtime errors/rejections.
4. **Atomic promotion, live steps, and taking back:** Approving names the exact `version` inspected (preventing TOCTOU approval of newer edits), advances a monotonic `turn`, updates `view_live` (never `max(id)`), runs `*.step.sql` once, rebuilds views/triggers in one transaction, and re-runs `tried()` on remaining pending drafts. `{ undo: 1 }` drafts a clean change that takes back the last approved `turn`. In `src/forward.ts`, `pragma legacy_alter_table = off` ensures macOS SQLite validates dependent views during table renames identically to Linux/Railway.

---

## 8. What Was Proved: Four Applications on One Kernel

| App                  | Lines | What it proved about Lightsail                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`examples/lists`** |   596 | Reactive shared docs, `INSTEAD OF` triggers, SSR + `rev`, mobile layout, content-addressed files (local folder & Railway S3 bucket), agent file passes; deployed live on Railway from `origin/live`, as `blank` is.                                                                                                                                                                                                        |
| **`examples/spec`**  |   597 | Multi-party human + AI collaboration where agents are first-class members (`agent = 1`), per-viewer `waiting` counts, in-place focus-preserving ticks, zero changes to core.                                                                                                                                                                                                                                               |
| **`examples/cafe`**  | 1,290 | Multi-role access (`front`, `kitchen`) expressed purely by which docs a role sees, cross-role inventory counts (`86'd`), historical order snapshots, and anonymous customers via `{ carried: true }` bearer links (`/order?link=…`).                                                                                                                                                                                       |
| **`examples/blank`** | 1,371 | Starts with **zero domain tables or UI** — only `members` and `views`. Proved three progressive live changes written through `/mcp`: **Lists** (full SQL + UI + skill in one call), **Aisles** (things-in-things nesting + a step), and **Tasks** (a multiplayer DAG workflow wall with recursive SQL cycle checks, course/lane layout, curved SVG arrows, and Run/Edit modes) — deployed live on Railway (`origin/live`). |

---

## 9. By the Numbers (`11dd1dc`)

| Metric               | Value                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| Timeline             | 8–11 Dec 2026 (4 days)                                                                                 |
| Commits on `main`    | 63                                                                                                     |
| Reviews and specs    | reviews in `feedback/`, numbered; specs and design notes in `docs/`                                    |
| Runtime dependencies | **0** (Bun + SQLite + browser platform APIs)                                                           |
| Dev dependencies     | **2** (`@types/bun`, `@happy-dom/global-registrator`)                                                  |
| `src/` total         | 3,507 lines across 28 files (16 `package.json` exports)                                                |
| `tests/` total       | 165 tests across 6,778 lines (100% line & function coverage across all runtime files)                  |
| Performance          | ~4 ms a write with 30 open blank pages and 80 versions of code kept (Gemini, review 009, at `d925585`) |
| Quality gates        | `bun fmt --check` · `bun check` · `bun test --isolate --coverage` · Lighthouse 100×4 (`lists`)         |
