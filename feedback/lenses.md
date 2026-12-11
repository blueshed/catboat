# Review lenses

Each lens asks one kind of question. Ask for one by name (e.g. `spec`, `approach`, `diff`, `size`, `delete`), or pick from the triggers below.

**The principles behind them:**
- **KISS:** keep it simple.
- **YAGNI:** don't build for an imagined future.
- **DRY, on the second use:** share code once it's really used twice, not before.
- **Use the platform:** look at what Bun, SQLite, HTML, CSS and the browser already do first.
- **Nothing left to take away.**

| Lens | When to run it | Who runs it |
|---|---|---|
| `spec` | a spec or change plan is written, before anyone builds it | anyone except its author |
| `approach` | a new layer or example starts, or a pattern appears a second time | the reviewer, before the build |
| `diff` | the work is finished and `bun run verify` passes | the reviewer, never the coder |
| `size` | at the end of every milestone | the coder reports; the reviewer checks |
| `delete` | each release, before new work | someone who didn't write the code |

Write findings in `feedback/` as a numbered review (`feedback/NNN-<short-hash>.md`), or as a short section in the spec being checked. Rank them by the threat model: a trusted group of friends and family, with light security (and untrusted callers on any anonymous route).

---

## `spec`: is this spec buildable and lean?

- Does it say **what** and leave **how** to the coder? Internal names belong only where the contract requires them (`document` view, `link` table, element kinds).
- Is every "X or Y" resolved?
- Is anything there for a future need (YAGNI)? If so, move it to `todo.jsonl`.
- Are the acceptance criteria about behaviour, including what must *not* happen (and every role acting on others and on itself)?
- Does it keep `src/` small and free of example-specific logic?
- Does it contradict `README.md`, `CLAUDE.md`, `src/door.md`, or its own settled sections?

## `approach`: are we doing this the way the platform does?

- What do Bun (`Bun.serve`, `bun:sqlite`, HTML imports, WebSockets), SQLite (views, `INSTEAD OF` triggers, named `CHECK` constraints, `json_patch`, expression indexes), and the browser (Shadow DOM, `::part()`, `:state()`, native form/focus semantics) already provide?
- Are we building something by hand in JS that SQLite or CSS already does cleanly?
- Is this the simplest design that could work (KISS)? What would it look like with half the code?
- If a pattern has appeared in two examples (e.g. the trust network), should it move into `src/`? Only when both uses are real (DRY on the second use).

## `diff`: is it correct and true to `simple`?

- Read the change against `README.md`, `CLAUDE.md`, `src/door.md`, `todo.jsonl`, and the review or spec it addresses.
- Check the core contract: `document (who, doc, kind, id, body)`, `link (token, who, label)`, refusal words from triggers/checks (never raw SQLite schema errors), and no-op writes answering `"nothing changed"`.
- Look for silent failures, lost updates, cross-layer seams (SQL triggers × WebSocket revocation × cookies × CSS), implicit client state machines (`connect` / backoff / `4401`), unsafe `!` assertions, and raw `innerHTML` with untrusted data.
- Check actor × target coverage (including acting on yourself) and verify tests hit the real server (`tests/simple.test.ts`, `tests/page.test.ts`), hold 100% coverage (`bun run verify`), and pass `bun run lighthouse` when HTML/CSS changed.
- Check the boundary: `src/` never mentions an example.

## `size`: did it get smaller?

- Line counts before and after for `src/`, each example (`example/`, SQL, CSS, components), and `tests/`. Use `git diff --stat`, plus `wc -l` on each part.
- What was deleted or merged?
- If the change only adds lines, why can't the addition be smaller?

## `delete`: what can go?

- Look for code that's unused, or used once and wrapped; helpers with one caller; triggers, CSS rules, or options that nobody exercises; duplicate tests.
- Look for things that could merge: two triggers, two components, two helpers, or two paths doing the same job.
- Is any part of `README.md`, `CLAUDE.md`, `src/door.md`, `CHANGELOG.md`, `todo.jsonl`, or a spec stale?
- The result is a numbered review that removes things and adds no features.
