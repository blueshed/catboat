# Transforms from SQL row to DOM and back

Written 13 Dec 2026 in response to Peter asking whether the twelve phases in `docs/spec.md` have unnecessary transforms, and whether the WebSocket (`<catboat-doc>`) and Web Components stay completely decoupled through the DOM.

## First: yes, `<catboat-doc>` and Web Components are genuinely decoupled

Checked in `src/catboat-doc.ts` and `src/thing.ts`:

- **`src/catboat-doc.ts` knows nothing about `Thing` or any app Web Component.** It imports only `src/attrs.ts`.
- **Inbound from the wire (`hear()`):** a message touches only standard DOM (`createElement`, `setAttribute`, `removeAttribute`, `after`, `prepend`, `remove`, and dispatching `gone` / `no`).
- **Outbound to the wire (`write` event):** any descendant element with a `key` attribute dispatches a bubbling `CustomEvent("write", { detail: fields, bubbles: true })`. `<catboat-doc>` catches it, reads `thing.localName` and `thing.getAttribute("key")`, sends the WebSocket message, and attaches the reply promise to `e.answered`. A component does not even need to inherit from `Thing` for live sync (`Thing` only calls `this.closest("catboat-doc")` for file upload helpers `keep()` and `href()`).

**That means my earlier suggestion to pass `el.fields` as a JS property was wrong.** It would create a private JS property contract between `<catboat-doc>` and Web Components, break DevTools Elements-panel visibility, and create two sources of truth (SSR attributes vs live JS properties). Keeping the **DOM itself** as the sole boundary is the right call — and the other three tricks keep that boundary 100% intact.

## The transforms today

A single row currently crosses these hops:

1. **Outbound:** SQLite columns → `json_object()` → `json(fields)` inside `json_group_array()` → `JSON.parse()` in JS → `split()` / `tops()` → `JSON.stringify()` to hash → `JSON.stringify()` into `heard` → `JSON.stringify()` onto the WebSocket → `JSON.parse()` in browser → `attrs()` into HTML attributes → `getAttribute()` / `Number()` / `JSON.parse()` in component → shadow DOM.
2. **Inbound:** shadow DOM → `CustomEvent("write")` → `JSON.stringify()` onto WebSocket → `JSON.parse()` on server → `JSON.stringify()` for SQLite → `UPDATE view SET fields = json_patch(fields, ?)` with `cast(key as text) = cast(? as text)` → `->>` in `INSTEAD OF` trigger.

## Three tricks that preserve the pure DOM boundary

### 1. Zero `JSON.parse` / `JSON.stringify` of `fields` on the server delta path (phases 2, 3, 9, 10)

SQLite already returns `fields` as a JSON string. Today `src/catboat.ts` re-parses it in `json_group_array(..., json(fields))`, `src/delta.ts` `JSON.parse`s the whole doc, then `JSON.stringify`s each thing to hash it, `JSON.stringify`s `heard`, and `JSON.stringify`s the outbound message.

With plain-row queries (`select who, doc, kind, key, fields[, sort]`) and an in-memory JS `Map` for `heard`:

- Hash `r.fields` directly as the string SQLite returns (`Bun.hash(r.fields)`). Unchanged rows are never parsed.
- For changed flat rows, splice `r.fields` directly into the WebSocket frame (`{"doc":...,"kind":...,"key":...,"fields":${r.fields}}`).
- Four parse/stringify cycles on the server collapse to **zero** on the live delta path, with zero change to the wire format or DOM.

### 2. Fix `cast(key as text)` on writes without changing the DOM (phase 8)

Because `<catboat-doc>` reads `thing.getAttribute("key")` (always a string, preserving pure DOM decoupling), `src/catboat.ts` currently runs:

```sql
where who = ? and doc = ? and kind = ? and cast(key as text) = cast(? as text)
```

Verified with `EXPLAIN QUERY PLAN` on `examples/lists/lists.sql` in `bun:sqlite`: **`cast(key as text)` disables every primary-key and secondary index on `key`**, turning every `UPDATE` and `DELETE` into `SCAN i` and `SCAN h` across the table.

**The fix stays 100% on the server:** `heard` already holds the exact native SQLite `key` (`5` as integer vs `'ALFKI'` as text) for every thing in every open doc. On a write, `src/catboat.ts` resolves `(kind, String(key))` against `heard` to recover the native SQLite value and runs plain `key = ?` (falling back to `cast` only if the doc is not open and the typed lookup misses). Verified in `bun:sqlite`: plain `key = ?` restores `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)`, `SEARCH list USING INTEGER PRIMARY KEY (rowid=?)`, and `SEARCH h USING INDEX share_member (member=?)` — with zero changes to `<catboat-doc>`, the DOM, or Web Components.

### 3. Replace double-emitted nested JSON with an optional `inside` column (phases 2, 3, 4, 9, 11)

Today, nested views (`doc_products` in `examples/northwind/northwind.sql`, and `aisles`) serialize every child **twice** — once inside a correlated `json_group_array` in the parent's `fields`, and again as a top-level `UNION ALL` row so writes can find it. That forces `src/delta.ts` to maintain `tops()`, `holding()`, `every()`, `flat()`, `held: 1`, and whole-doc fallback for nested docs.

If a child row instead carries an optional `inside` column naming its holder (e.g., `'a-category/' || p.category`):

- Every thing is emitted **once**, flat.
- The holder branch (`a-category`) stops reading the child table (`product`), so child edits skip the holder branch via branch-`EXPLAIN`.
- `tops()`, `holding()`, `flat()`, and `held: 1` disappear from `src/delta.ts`. Moving a child between holders is just an ordinary update to one row, and `<catboat-doc>` moves the existing DOM element into the new parent's slot via its O(1) element index.
- Structured child lists that used to be stuffed into JSON attributes can instead become real child DOM elements — making the DOM boundary cleaner, not weaker.

## Three transforms to keep

- **`fields` as JSON inside SQLite views:** `UNION ALL` requires fixed columns `(who, doc, kind, key, fields)`; JSON is how one view holds heterogeneous kinds.
- **`UPDATE view SET fields = json_patch(fields, ?)` + `INSTEAD OF` triggers:** once `cast(key as text)` is fixed, this is a single indexed lookup, and it gives catboat partial-field edits, view-enforced write permissions, and refusal messages in the app's own words.
- **Attributes + DOM events as the only contract between `<catboat-doc>` and Web Components:** keeps components generic, framework-free, CSS-selectable (`[done="1"]`, `[mine="1"]`), DevTools-inspectable, and zero-JS SSR compatible.
