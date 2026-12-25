# CatBoat Introductory Movie — Script & Production Guide

- **Target runtime:** ~2:38 (158 seconds)
- **Format:** 16:9 (1920×1080, 30 fps), voiceover over live browser/terminal captures and clean motion graphics
- **Visual thread:** The grey cat silhouette from [`docs/artwork/alt-catboat.jpeg`](../artwork/alt-catboat.jpeg) leaps out of the boat in the opening logo, walks and hops across the UI and diagrams to lead the viewer's eye from beat to beat, and leaps back into the empty cockpit at the end.
- **Tone:** Plain, calm, concrete. Show the real running software and let it speak—no hype, no buzzwords, no rapid-fire editing.
- **Narration pace:** ~140 words per minute (~330 words total), leaving short visual breaths for the opening leap, live syncs, the **Preview** frame, **Approve**, and the closing leap back into the boat.

---

## Visual & Brand Assets

Use the existing artwork in [`docs/artwork/`](../artwork/):

- Alternate catboat emblem (opening & closing hero, source of the animated cat): [`docs/artwork/alt-catboat.jpeg`](../artwork/alt-catboat.jpeg)
- Light logo: [`docs/artwork/catboat-logo-light.svg`](../artwork/catboat-logo-light.svg)
- Dark logo: [`docs/artwork/catboat-logo-dark.svg`](../artwork/catboat-logo-dark.svg)
- Icon mark: [`docs/artwork/catboat-icon.svg`](../artwork/catboat-icon.svg)
- Architecture diagram: [`docs/artwork/how-it-works.svg`](../artwork/how-it-works.svg)

**Palette & type** (taken directly from the SVGs and `alt-catboat.jpeg`):

| Role                                 | Hex                   |
| ------------------------------------ | --------------------- |
| Primary navy (hull / CatBoat accent) | `#3e5b84`             |
| Deep navy                            | `#2b4366`             |
| Sail blue-grey (borders / strokes)   | `#a3b2c7`             |
| Card tint                            | `#e8edf4`             |
| Body charcoal                        | `#2b3440`             |
| Cat silhouette / muted grey          | `#666666` / `#7d8590` |
| Page background (light)              | `#ffffff` / `#f8fafc` |

- **Font:** `'Helvetica Neue', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif` (light/regular for titles, semibold for labels); monospace for SQL and terminal commands.

---

## The Cat Guide (Character & Motion Design)

The animated cat comes directly from the charcoal-grey (`#666666`) side-profile silhouette seated in the cockpit of [`docs/artwork/alt-catboat.jpeg`](../artwork/alt-catboat.jpeg).

- **Style:** Keep it a flat, clean vector silhouette matching the logo—no cartoon eyes, no facial expressions, no outlines. Express everything through posture, ear tilt, and tail curve.
- **Small pose set:**
  1. **Seated** — the exact logo silhouette, with a gentle occasional tail sway.
  2. **Walk / Trot** — unhurried 4-legged stride along window titlebars, diagram paths, and card edges.
  3. **Leap / Hop** — clean parabolic arc over the logo ring or across the gap between two windows.
  4. **Look / Peer** — leaning slightly forward with ears perked toward the next UI element or code block.
  5. **Polite sit (paws tucked)** — watching calmly when a human action is required.
- **Restraint rule:** The cat moves _between_ moments to lead the viewer's eye to what happens next, then settles still while the viewer reads UI or SQL. Never bounce or wander continuously over active text.

---

## Recording & Capture Setup

**Important:** Never run captures against `examples/lists/lists.sqlite` or any existing local `.sqlite` database. Always point each example at a temporary folder (e.g. `/tmp/catboat-movie-db/`) using its environment variable:

```bash
mkdir -p /tmp/catboat-movie-db/files

# Scene 1 — Shared Lists (port 3430)
LISTS=/tmp/catboat-movie-db/lists.sqlite FILES=/tmp/catboat-movie-db/files bun run dev

# Scene 4 — Blank grown live via assemblies (port 3433)
BLANK=/tmp/catboat-movie-db/blank.sqlite FILES=/tmp/catboat-movie-db/files bun run blank
# Note the printed login link (http://localhost:3433/in/foo) and MCP endpoint URL (<door>).
# To drive deterministic, clean assembly captures without live LLM latency:
bun run blank:lists <door>
# then its aisles, as `short/stage.ts` writes them (on a Blank of its own)

# Scene 5 — Showcase cuts (each on its own temp database)
bun run blank:in <door> examples/assemblies/dungeon                # /dungeon (on copy of blank.sqlite)
CAFE=/tmp/catboat-movie-db/cafe.sqlite bun run cafe                # port 3450, /in/foo
CALENDAR=/tmp/catboat-movie-db/calendar.sqlite bun run calendar    # port 3480, /in/foo
JAPAN=/tmp/catboat-movie-db/japan.sqlite bun run japan             # port 3470, /in/foo
```

In local development, every example signs in as the owner at `/in/foo`.

---

## Scene-by-Scene Script & Shot List

### Scene 1 — Opening Leap & Hook (0:00 – 0:20)

**Visual**

- **Logo launch:** Open on [`docs/artwork/alt-catboat.jpeg`](../artwork/alt-catboat.jpeg) centered on a clean white background (the boat rocks gently). The grey cat perks its ears, rises in the cockpit, and **leaps cleanly out of the boat and over the blue ring**. As it lands on the top edge of a desktop browser window, the empty boat fades out and two live `examples/lists` windows slide into place—desktop on the left, phone-sized viewport on the right.
- On the left, type `"Sourdough loaf"` and press Enter. Just as the item syncs across to the phone on the right, the cat **hops across the gap** onto the phone's top bezel and looks down at the newly synced item.
- Check off `"Coffee beans (whole)"` on the phone; it updates on the desktop.
- Attach a sourdough loaf photo to the item; the thumbnail appears on both screens while the cat sits quietly watching.
- Subtle lower-third caption: **Bun · SQLite · Web Components**

**Voiceover** _(starts at ~0:03 as the cat lands on the browser window)_

> This is a live, multiplayer web app. There is no React, no build pipeline, no ORM, and no cloud database behind it.
>
> It runs on CatBoat: one Bun process, standard Web Components, and a single SQLite file.

---

### Scene 2 — Invite-Only Multiplayer (0:20 – 0:38)

**Visual**

- The cat trots along the top chrome of the desktop window to the **avatar menu** in the top right, sits beside it, and looks down as the menu opens.
- Invite a new member by name (_Sam_) and click Sam's name to copy their private sign-in link.
- Open a fresh browser window, paste the link, and hit Enter — Sam lands straight in the live app. The cat hops over onto Sam's window edge as presence dots light up on both screens and Sam adds `"Sparkling cider"`.

**Voiceover**

> CatBoat is built for small, trusted groups — families, small teams, clubs — and their AI agents.
>
> There are no passwords or sign-up forms. Invite someone by name, send their private link — or connect Google sign-in — and you share the same live page.

---

### Scene 3 — How It Works: SQL as the Backend (0:38 – 1:05)

**Visual**

- Clean motion-graphic card built from [`docs/artwork/how-it-works.svg`](../artwork/how-it-works.svg).
- Animate the flow left-to-right and back, guided by the cat:
  1. The cat hops down onto the **Browser page** card (as **AI agent — MCP over HTTP** illuminates below it), then walks briskly along the JSON message line across the top of the navy **CatBoat** box.
  2. The cat settles neatly on top of **A doc's SQLite view** and looks down as a compact SQL snippet slides open beneath it (joining `asks` so people and agents share the same rule):
     ```sql
     create view doc_lists (who, doc, kind, key, fields) as
     select a.who, 'lists', 'a-list', l.id, json_object('name', l.name)
     from asks a join list l on l.maker = a.member;
     ```
  3. Highlight a write flowing into `INSERT / UPDATE / DELETE` on the view (`INSTEAD OF` triggers), touching **App tables & triggers**, then pulsing a delta back left over WebSockets—the cat turns its head to follow the delta all the way back to the browser.

**Voiceover**

> Under the hood, SQL is the entire backend.
>
> Each document on a page is a SQLite view that says what each person sees. Writes go back through that same view via `INSTEAD OF` triggers.
>
> When anything changes, CatBoat re-queries only the affected open documents, computes the delta, and updates the DOM in place over WebSockets — leaving whatever you are typing untouched.

---

### Scene 4 — Starting from Blank & Growing Live (1:05 – 1:57) _(Centerpiece)_

**Visual**

1. Terminal runs `bun run blank`, printing the owner sign-in link and MCP endpoint URL. Switch to the browser showing the blank page: an empty white canvas with the avatar menu in the top right and the `claude mcp add --transport http blank <door>` command on screen. The cat walks out onto the empty page, pauses beside the command, and looks curiously across the blank space.
2. Show a terminal connected to the MCP endpoint (`bun run blank:lists <door>`, then the aisles that `short/stage.ts` writes), showing the real assembly files (`lists.migration.sql`, `lists.sql`, `instructions.sql`, `lists.css`, web components). Briefly overlay three clean pills showing what an assembly contains: **SQL migrations & views · Web Components & CSS · Agent instructions**.
3. Back in the browser (split-screen with a second open window). A `1 assembly` badge appears at the top right after its trial passes on a copy of the database. The cat trots up to draw attention to it. Open the **Assemblies** popover and click **Preview** — the sandboxed CSP preview iframe opens over the page with live data while Window 2 stays untouched; the cat perches on the top frame of Preview as items are added and checked off, then perks its ears as the **Agent** popover opens showing the shared trial ID (`Give your agent this trial ID while Preview is open`).
4. Close Preview and focus **Approve** in the Assemblies popover. **Signature beat:** the cat hops down beside the **Approve** button, sits back politely with its paws tucked, and looks up as the _human cursor_ glides in and clicks **Approve**. Both open browser windows transform immediately into the live `Weekly Groceries` app — no rebuild, no redeploy — then snap live into grouped **Bakery**, **Dairy**, and **Produce** grocery aisles.

**Voiceover**

> You can write a CatBoat app in SQL, HTML, and JavaScript. Or you can start from a blank page and let an AI agent grow it while you use it.
>
> Every app exposes an MCP endpoint. Hand it to an agent like Claude, and ask for what you want.
>
> The agent submits an assembly: SQL migrations and views, Web Components, styles, and instructions so agents know how to use it too.
>
> CatBoat tests it on an in-memory copy of your database. Click **Preview** to run it in a sandboxed iframe against your real data — you can even share the preview with your agent.
>
> Nothing changes until a human clicks **Approve** — an agent never can. When you do, the migration runs in a single transaction, and the updated app goes live to everyone.

---

### Scene 5 — Agents Inside the App & Real Examples (1:57 – 2:23)

**Visual**

- Five crisp, unhurried cuts (~5 seconds each) with corner badges, linked by the cat guide:
  1. **Dungeon** (`examples/assemblies/dungeon` — Human hero & AI master): A human hero steps into the torchlit hall, then the AI agent acts live via MCP — spawning a goblin into sight and narrating in the tale (`The master: A cave goblin darts into the torchlight...`) under the same SQL rules.
  2. **The Café** (`examples/cafe`): Split view of kitchen/staff screen and a guest's live order-tracking link flipping from `Preparing` to `Ready` in real time; the cat sits on the top divider looking from kitchen to guest.
  3. **Calendar** (`examples/calendar`): Live Month grid with multi-day spanning events, clicking `Winter offsite` to open the sticky Event side panel, then switching to the 7-day Week view.
  4. **Japan Travel Planner** (`examples/japan`): Switching smoothly between **Deck**, **Timeline**, and **Map** views, flashing a QR pocket link; the cat sits perched beside the view switcher / QR card.
  5. **One SQLite File**: Clean terminal shot running `ls -lh blank.sqlite` and a safe online atomic WAL-mode backup with Bun (`bun -e 'import { Database } from "bun:sqlite"; new Database("blank.sqlite").run("VACUUM INTO ?", ["backup.sqlite"])'`), with the cat seated calmly on the terminal edge.

**Voiceover**

> Once it is running, agents use the app through the same endpoint and the same SQL rules as everyone else — never seeing private links or inviting members.
>
> From live dungeons run by an AI master, to café order trackers, shared calendars, and travel decks with live maps and QR pocket links — it is all one small engine, and one SQLite file you own.

---

### Scene 6 — Return to the Boat & Call to Action (2:23 – 2:38)

**Visual**

- Clean white end card showing the boat from [`docs/artwork/alt-catboat.jpeg`](../artwork/alt-catboat.jpeg) centered — **with the cockpit empty** — above the `catboat` wordmark (from [`docs/artwork/catboat-logo-light.svg`](../artwork/catboat-logo-light.svg)) and two crisp lines:
  - `bun create blueshed/blank my-app`
  - `github.com/blueshed/catboat` · `railway.com/deploy/blank-template`
- As the final sentence finishes, the grey cat trots in from the left, **leaps smoothly back over the blue ring and lands in the cockpit**, settling into its exact original seated silhouette as its tail curls once.
- Hold the completed emblem and links for 3 seconds before fade out.

**Voiceover**

> Zero runtime dependencies. Software a small group can own and shape as they go.
>
> Start locally with one Bun command, or deploy a blank page in one click on Railway.

---

## Full Voiceover Transcript (For TTS / Recording)

> This is a live, multiplayer web app. There is no React, no build pipeline, no ORM, and no cloud database behind it. It runs on CatBoat: one Bun process, standard Web Components, and a single SQLite file.
>
> CatBoat is built for small, trusted groups — families, small teams, clubs — and their AI agents. There are no passwords or sign-up forms. Invite someone by name, send their private link — or connect Google sign-in — and you share the same live page.
>
> Under the hood, SQL is the entire backend. Each document on a page is a SQLite view that says what each person sees. Writes go back through that same view via `INSTEAD OF` triggers. When anything changes, CatBoat re-queries only the affected open documents, computes the delta, and updates the DOM in place over WebSockets — leaving whatever you are typing untouched.
>
> You can write a CatBoat app in SQL, HTML, and JavaScript. Or you can start from a blank page and let an AI agent grow it while you use it. Every app exposes an MCP endpoint. Hand it to an agent like Claude, and ask for what you want. The agent submits an assembly: SQL migrations and views, Web Components, styles, and instructions so agents know how to use it too. CatBoat tests it on an in-memory copy of your database. Click Preview to run it in a sandboxed iframe against your real data — you can even share the preview with your agent. Nothing changes until a human clicks Approve — an agent never can. When you do, the migration runs in a single transaction, and the updated app goes live to everyone.
>
> Once it is running, agents use the app through the same endpoint and the same SQL rules as everyone else — never seeing private links or inviting members. From live dungeons run by an AI master, to café order trackers, shared calendars, and travel decks with live maps and QR pocket links — it is all one small engine, and one SQLite file you own.
>
> Zero runtime dependencies. Software a small group can own and shape as they go. Start locally with one Bun command, or deploy a blank page in one click on Railway.
