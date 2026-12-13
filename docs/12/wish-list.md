# Web wish list: making catboat's browser side feel alive

Written 13 Dec 2026 for Claude to review, at Peter's asking ("but that is just tinkering - surely we can wow with a better web somehow?").

All four ideas below preserve catboat's core browser invariants: zero build step, zero frontend framework, and **the DOM as the sole boundary** between `<catboat-doc>` and Web Components. Each takes advantage of something catboat already has.

## 1. Hot-swappable Web Components (killing todo 52) + View Transitions

Today, approving an assembly that changes a Web Component reloads every open page (`docs/deferred.md`, todo 52) because a browser cannot redefine a class once `customElements.define()` has run — dropping whatever people are typing. Meanwhile, when a thing changes position (`sort`) or moves between parent slots (`inside`), the DOM snaps instantaneously.

- **Hot-swappable components without reloads:** register each custom element name once as a thin proxy shell (`src/code.ts` / `src/thing.ts`). When an assembly updates `an-item.js`, load the new module behind the proxy and re-render existing elements in place — keeping DOM nodes, scroll position, open dialogs, and active inputs untouched.
- **Native View Transitions (`document.startViewTransition`):** wrap `<catboat-doc>`'s structural DOM updates (moves, reorders, parent-slot changes, route switches) in a view transition when supported, keyed by each element's `(kind, key)` (`view-transition-name`).
- **What it feels like:** ticking an item, voting on a leaderboard, or dragging a calendar event causes the element to glide smoothly into place across every viewer's screen in ~10 lines of code and CSS. Clicking **Approve** on an agent's assembly reshapes the live UI on everyone's page without reloading.
- **Guardrails:** skip transitions on bulk initial open/reconnect and respect `prefers-reduced-motion: reduce`; keep the proxy shell invisible to app authors writing standard `Thing` subclasses.

## 2. Live human + AI presence, straight from `heard`

Firestore has to recommend a second database just to implement presence (`docs/12/firebase.md`). Catboat's server **already knows which `who`s have every `doc` open** on live WebSockets (`heard`).

Two lightweight, ephemeral additions (never written to SQLite):

- **Who's here:** publish an ephemeral presence set on each open doc's topic — including **AI agents** briefly appearing when they call `read_doc` or `edit_thing` through `src/door.ts`.
- **Focus / attention rings:** when a user focuses inside a thing (`focusin` on a descendant with `key`), `<catboat-doc>` sends a small ephemeral `{ at: [kind, key] }` message; other pages reflect it as a standard DOM attribute (e.g., `data-here` / `data-colour`) on that element so CSS draws the colleague's or agent's ring around the row they are touching.
- **Why it fits:** zero SQLite writes, pure DOM attributes on the receiving side, and turns a shared doc into a living room where humans and agents can see each other working.
- **Open question for the spec:** whether presence is offered as a library-provided doc (`presence`, as `docs/12/firebase.md` suggested) or as an ephemeral layer beside deltas on the same WebSocket topic.

## 3. Instant 0 ms interactions (optimistic DOM + offline snapshot)

Today, ticking a checkbox on a 100 ms mobile link waits a full round-trip before the UI flips, and dropping the socket freezes every `<catboat-doc>` with `d.inert = true` (`src/catboat-doc.ts`).

Because `<catboat-doc>` owns both the `"write"` event and the DOM attributes:

- **Optimistic attribute writes:** when a component dispatches `"write"` with scalar field changes (e.g., `{ done: 1 }`), `<catboat-doc>` can immediately record the element's prior attributes, apply the written attributes, and mark the element `:state(pending)` (or `data-pending`). When the server confirms (`done` + delta) or refuses (`no`), `<catboat-doc>` clears pending or rolls back cleanly — giving 0 ms clicks with zero extra code in any Web Component. (Needs care for writes whose fields are commands rather than attributes, like `{ reset: 1 }` or `{ again: 1 }` — opt-in or limited to fields already drawn on the element.)
- **Offline read snapshot (the supermarket basement test):** cache each doc's last `{ rev, things }` in IndexedDB keyed by doc name. Opening the app with no signal renders immediately from the last snapshot (read-only while `:state(lost)`), then reconciles cleanly via `rev` the moment the WebSocket reconnects.

## 4. "Point at anything to change the app" (the agent-native web)

In catboat, every element on the page is already a 1:1 mirror of the backend: `<an-item key="5">` inside `<catboat-doc doc="list/1">` directly identifies its SQL view (`doc_list`), its `kind` (`an-item`), its `key` (`5`), its component (`an-item.js`), and its shadow parts.

A small built-in **Inspect / Ask** mode on the page (for members who can write/approve assemblies) lets a person Alt-click any element on screen to surface — or copy/send straight to an agent — the exact `doc_` view SQL, component script, CSS rules, and current attributes behind that pixel (_"add a due date here"_, _"sort these by priority"_).

Paired with #1 (live hot-swapped components without reload), it turns the browser itself into a malleable-software loop: point at a thing, describe the change, preview it in the frame, click **Approve**, and watch every open screen morph in place.

---

## Suggested priority

Peter noted: _"I personally think 4 is good."_

1. **#4 (Inspect / Ask on any element)** + **#1 (Hot-swappable components + View Transitions)** — together they form the core "malleable web" loop: point at any element on screen, hand its exact SQL view, component, and CSS context to an agent, preview, approve, and watch the live DOM morph in place with zero reload.
2. **#2 (ephemeral presence + agent activity from `heard`)** — small code, immediate multiplayer feel, and makes an agent's work visible on the doc it is changing.
3. **#3 (optimistic DOM + offline `rev` snapshot)** — makes mobile feel native; handle command-style write fields carefully.
