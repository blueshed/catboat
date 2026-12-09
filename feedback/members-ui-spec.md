# Spec: `<the-members>` flavours and `blank`'s top bar

Design agreed by Peter and Gemini, 9 Dec 2026, for Claude to implement on `awesome-carson` (after Mend 1a/1b
or alongside Mend 4).

## Goal

Stop forcing every app — and every AI writing into `blank` — to keep a Members sidebar on screen and wire
`a-member`, `#new-member`, and `#new-link` by hand. Provide one composable element, `<the-members>`, with
three predictable visual flavours (`avatar`, `strip`, `list`), and give `blank` a quiet top bar with a
fallback avatar dropdown and Drafts popover.

## 1. Library additions (`src/`)

No example-specific names or wording anywhere in `src/`.

### `lightsail/a-member` (`src/a-member.ts`)

Generic member row, matching `examples/lists/components/a-member.ts` (closing todo 37 for new apps) with
app-neutral remove wording:

> "Remove {name}? Their link will open nothing, and those they invited pass to whoever invited them."

Existing examples (`lists`, `spec`, `cafe`) do not need to migrate in this change.

### `lightsail/the-members` (`src/the-members.ts`)

Imports `lightsail/doc`, `lightsail/a-member`, and `lightsail/a-link`. Exported in `package.json` beside
`lightsail/a-link` and `lightsail/a-member`.

**HTML contract (what an AI or app writes):**

```html
<the-members as="avatar"></the-members>
<!-- default when `as` is omitted -->
<the-members as="strip"></the-members>
<the-members as="list"></the-members>
```

Optional boolean attributes:

- `no-agents` — hides the "Link for an agent" input (for apps like `spec` where agents are members, not
  delegated links).
- `agent-invite` — shows an "Agent" checkbox beside "Invite someone" so an invite writes
  `{ name, agent: 1 }`.

**Three flavours (`as`):**

1. **`avatar` (default):** one circular button (`part="trigger avatar"`) coloured in the signed-in member's
   `--hue` (`colour` from `a-member[me="1"]`) showing the uppercased first character of their trimmed `name`
   (falling back to the `PERSON` icon when empty/not yet loaded). Clicking toggles `<div part="panel"
   popover="auto">`.
2. **`strip`:** a compact horizontal row (`part="trigger strip"`) of circular initial chips (`part="avatar"`,
   each in its member's `--hue` with `title` = member's name, signed-in member first). Clicking opens the same
   `<div part="panel" popover="auto">`.
3. **`list`:** no trigger button and no popover; `<div part="panel">` is rendered inline in normal flow.

**Panel contents (`part="panel"`):**

- `<slot>` projecting `<lightsail-doc doc="members">`, kept in the element's **light DOM** (reusing an
  existing child `lightsail-doc[doc="members"]` if provided — so SSR fills it on first paint — or creating one
  if empty). Keeping `<lightsail-doc>` in the light DOM ensures all existing `src/page.css` rules for
  `a-member`, `a-link`, `--hue`, `:state(lost)`, and `:state(out)` apply with zero duplicated CSS.
- Pin the signed-in member at the top (`a-member[me="1"] { order: -1; }`), other members beneath, and agent
  links at the bottom (`a-link` already has `order: 1`).
- Built-in inputs at the bottom of the panel (zero JS required from the host page):
  - **Invite someone** (`part="invite"`): Enter (when not IME-composing) writes `a-member` `{ name }` (or
    `{ name, agent: 1 }` when `agent-invite` is set and checked), clears the field, and dispatches a bubbling
    `write` so `#no` clears.
  - **Link for an agent** (`part="agent-link"`): hidden when `no-agents` is present; Enter writes `a-link`
    `{ name }`.

**Platform mechanics & responsive layout (`src/page.css`):**

- Use native `popover="auto"` + `popovertarget` (or `togglePopover()`) for click-outside light-dismiss,
  `Escape`, focus restoration, and top-layer stacking.
- Position the popover with CSS Anchor Positioning (`anchor-name`, `position-anchor`, `position-area:
  block-end span-inline-start`) and a fixed top-right fallback (`inset: 3.5rem 1rem auto auto; margin: 0;`).
- On narrow viewports (`@media (max-width: 42rem)`), size the popover to `inline-size: calc(100vw - 2rem);
  max-block-size: 75dvh; overflow: auto;`.
- On coarse pointers (`@media (pointer: coarse)`), keep avatar triggers and panel inputs ≥ `var(--target)`
  (44 px).
- When signed out (`lightsail-doc:state(out)`), hide trigger and inputs cleanly; when lost (`:state(lost)`),
  dim and prevent writes as other documents do.
- Expose `::part(trigger)`, `::part(avatar)`, `::part(strip)`, `::part(panel)`, `::part(invite)`, and
  `::part(agent-link)` so an app's `.css` view can restyle them.

## 2. `examples/blank` and `src/views.md`

- **`examples/blank/index.html` & `blank.css`:**
  - Add a slim, borderless top bar (`<header class="shell">`, right-aligned, never overlapping canvas content
    below) containing:
    1. A Drafts trigger pill (`<button id="drafts-btn" popovertarget="drafts-panel">`, hidden via CSS when
       `#drafts` has no `a-draft` children, displaying the pending count e.g. `"1 draft"` / `"2 drafts"`)
       opening `<aside id="drafts-panel" popover="auto">` around `<lightsail-doc id="drafts" doc="drafts">`.
       This replaces the fixed bottom-right `<aside>` and resolves **todo 49**.
    2. A fallback `<the-members id="shell-members" as="avatar"><lightsail-doc id="members"
       doc="members"></lightsail-doc></the-members>` (nested `<lightsail-doc>` so `members` arrives
       SSR-filled).
  - Hide the fallback automatically whenever a stored view places its own `<the-members>`:
    ```css
    body:has(the-members:not(#shell-members)) #shell-members {
      display: none;
    }
    ```
  - When there are no drafts and no custom `<the-members>`, the entire shell chrome is one small avatar circle
    in the top-right corner.
- **`examples/blank/page.ts`:** import `lightsail/the-members` (which brings `a-member` and `a-link`), keep
  the Drafts pill count synced with `#drafts`, and keep `#no` status handling.
- **`examples/blank/lists.ts`:** stop shipping `a-member.js`, remove the Members `<section>` from `page.html`,
  and remove `#new-member` / `#new-link` wiring from `page.js`. `lists` written into `blank` becomes purely
  lists and items, using the shell's avatar dropdown automatically.
- **`src/views.md`:** add one short paragraph telling agents they can place `<the-members as="avatar">`,
  `<the-members as="strip">`, or `<the-members as="list">` (with optional `no-agents` / `agent-invite`) in
  `page.html` with no script, or omit it to keep the default corner avatar.

## 3. Out of scope (YAGNI)

- Uploaded photo avatars via `lightsail/files` (future todo or live change).
- Migrating `examples/lists`, `examples/spec`, or `examples/cafe` to `<the-members>` in this pass.
- Role-specific invite controls (e.g. café's `front`/`kitchen` checkboxes).

## 4. Acceptance criteria

1. **All three flavours (`avatar`, `strip`, `list`):**
   - `avatar` shows the signed-in member's initial in their `--hue` colour and updates live when they rename
     themselves; clicking opens the popover with the signed-in member pinned first, other members, agent
     links, and Invite / New agent link inputs.
   - `strip` shows every member's initial chip in their `--hue` colour, updates live on invite/remove/rename,
     and opens the same popover on click.
   - `list` renders inline with no trigger button or popover.
   - `no-agents` hides the agent-link input; `agent-invite` allows inviting `{ name, agent: 1 }`.
2. **Zero-JS host contract:** dropping `<the-members>` into a page with no extra script supports inviting a
   member, renaming self, copying a link, replacing a link, removing an invited member, creating/replacing/
   expiring/deleting an agent link, and signing out.
3. **Top-layer dialog inside popover:** opening the remove confirmation `<dialog>` on an `a-member` or
   `a-link` inside an open popover stacks above the popover; pressing `Escape` closes the dialog without
   dismissing the popover; confirming removes the row.
4. **Blank shell fallback & yielding:**
   - On a completely blank page (0 views), the top-right avatar dropdown is usable immediately (invite, copy
     Writer link, rename, sign out).
   - When a view inserts its own `<the-members as="strip">` or `<the-members as="list">`, `#shell-members`
     hides so members are never shown twice.
   - When a draft exists, the Drafts pill shows beside the avatar with the count and opens its popover; with 0
     drafts, the pill is hidden.
5. **What must NOT happen:**
   - The top bar or avatar must not overlap top-right canvas controls (such as `the-list`'s `×`) on desktop or
     at 375 px phone width.
   - Drafts must not cover the open list on narrow viewports (todo 49).
   - Signed-out (`4401`) state must hide the avatar/inputs and empty the popover.
   - Rendering `<the-members>` with no `path` attributes (e.g. inside Mend 1b's preview frame) must not throw
     or leak links.
6. **Gates:** `bun run verify` passes at 100% line and function coverage (core tests for `the-members` and
   `a-member`, plus `tests/blank/story.test.ts`); Lighthouse on desktop and mobile stays 100 / 100 / 100 / 100.
