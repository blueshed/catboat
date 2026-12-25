---
name: reviewing-catboat
description: Reviews catboat's code, specs and examples through five lenses (spec, approach, diff, size, delete), says whether the work is fit to publish as an example, measures what it claims, and writes the result as a numbered review in feedback/, each finding a todo in todo.jsonl or answered on one. Use when asked to review a commit, a spec, a change plan or the library, or to look for what catboat could do better.
---

# Reviewing catboat

A review asks one kind of question at a time: a lens. Name one (`spec`, `approach`, `diff`, `size`, `delete`), or
pick by when it's run. Any reviewer reads this, Claude or Gemini or another.

**The principles behind the lenses:** keep it simple; build nothing for an imagined future; share code on its
second real use, not before; use what Bun, SQLite/PostgreSQL, HTML, CSS and the browser already do; leave nothing that
can be taken away.

**A review starts from what the work makes possible**, in the spec's terms, and only then says what it needs to
keep that promise. A fault the idea needs mended is written as part of the idea, not as a verdict on it (Peter, 9
Dec 2026: "if you cannot see the vision you cannot help develop it!"). It judges the library and its examples alike, as
people and agents copy both: what each decision buys, what it costs, measured, and where that bites. Note that
`examples/cafe/` is also published as a public Nibrun preset
([nibrun.com/apps/catboat-cafe](https://nibrun.com/apps/catboat-cafe)), so changes to it or to `src/` affecting it are
reviewed for restart and SQLite upgrade compatibility as well.

| Lens       | When to run it                                                   | Who runs it                          |
| ---------- | ---------------------------------------------------------------- | ------------------------------------ |
| `spec`     | a spec or change plan is written, before anyone builds it        | anyone but its author                |
| `approach` | a new layer or example starts, or a pattern appears a second time | the reviewer, before the build       |
| `diff`     | the work is finished and `bun run verify` passes                 | the reviewer, never the coder        |
| `size`     | at the end of each milestone                                     | the coder reports; the reviewer checks |
| `delete`   | each release, before new work                                    | someone who didn't write the code    |

## The review, step by step

Copy this and tick it as you go:

```
- [ ] 1. Lens chosen; the commit (git rev-parse --short HEAD) or the spec named
- [ ] 2. Read README.md, docs/spec.md and CLAUDE.md, then the whole of each example or module under review, as it is now (of a change, git diff --name-only says which)
- [ ] 3. An ordinary change followed through it: where it was expected to go, and each file it has to touch
- [ ] 4. The straight answer written down (below)
- [ ] 5. Only then read git diff, CHANGELOG.md, todo.jsonl and earlier reviews
- [ ] 6. Each finding checked against the code, with file:line
- [ ] 7. Each claim of cost measured (a script, named) or marked [reasoned]
- [ ] 8. Written as feedback/NNN-<commit>.md (next number across feedback/ and feedback/archive/, per CLAUDE.md), naming who wrote it and the commit
- [ ] 9. Each finding that isn't mended named as a todo (an open one, or the next number), with its `phase`
```

Where nothing is built yet (a spec, a plan), 3 and 4 are left out.

Rank findings by the threat model: a trusted group of friends and family, light security, and untrusted callers on
any route that needs no link. A finding is mended or made a todo by whoever acts on it, and the CHANGELOG says
which; the reviewer doesn't mend. A "no" to the straight answer is settled only as it says.

To answer another reviewer, write your own numbered review and name theirs: what you agree with, what you
measured, what you would do. Change nobody else's words. `todo.jsonl` is the one list of what isn't done.

## The straight answer

Would we publish this as an example of how to write software? It is asked of the whole example or module, what was there
before the change included, and answered yes or no. It is about the code, not the idea. Say what is worth copying.

- **If it is no**, show the simpler design. The author writes it, and it is reviewed again. A todo records the work, and
  its `note` says the answer is no. It doesn't settle it: a release waits (`releasing-catboat`).
- **Where the ordinary change has to touch a file that shouldn't know of it**, the work goes back.
- **Where two copies of a rule disagree, the finding is the second copy**, not the difference. Tests that hold them to the
  same answers don't settle it: the two copies become one, or a comment beside the code says why two are clearer. Tests
  that run one rule on both stores stay, as they show that one copy works on both.
- **How long a file is, or how many names two files share, says where to look.** It isn't a reason for the answer.

## `spec`: is it buildable and lean?

- Does it say **what**, and leave **how** to the coder? Internal names only where the contract needs them (the
  `docs` view, the `link` table, the kinds).
- Is every "X or Y" settled?
- Is anything there for a future need? It goes to `todo.jsonl` instead.
- Are its tests about behaviour, including what must not happen, for every role acting on others and on itself?
- Does it keep `src/` small, with nothing of one example in it?
- Does it contradict `README.md`, `CLAUDE.md`, `src/door.md`, or itself?
- Which phase of `docs/spec.md` does it change? Does that phase still give what it gave, and does it ask nothing
  new of an earlier phase or of the app?

## `approach`: is it the way the platform does it?

- What do Bun (`Bun.serve`, `bun:sqlite`, `Bun.SQL`, `Bun.s3`, HTML imports, WebSockets), SQLite/PostgreSQL (views,
  `instead of` triggers, named `check` constraints, `json_patch`/`jsonb`, `LISTEN`/`NOTIFY`, expression indexes) and the
  browser (shadow DOM, `::part()`, `:state()`, forms and focus) already give?
- Is it built by hand in a script where SQL or CSS says it in a line?
- What would it look like with half the code?
- For an example or a public API: the lines a newcomer should copy, written first, from a blank file. What is there that
  they don't need?
- A pattern in two examples moves into `src/` only when both uses are real.

## `diff`: is it correct, and true to catboat?

- Once the straight answer is written, read the change against `docs/spec.md` (its phase, and the rule), then
  `README.md`, `CLAUDE.md`, `src/door.md`, `todo.jsonl`, and the review or spec it answers.
- The contract, as the `catboat` skill's references say it: each doc's view, `link`, refusals in the app's own
  words, never SQLite's or PostgreSQL's (and on PostgreSQL, `LINK_KEY` never sent to the database).
- Look for silent failures, lost updates, seams between layers (a trigger, a websocket's link, a cookie, a
  stylesheet), the page's websocket states (`in`, `lost`, `out`, 4401), `!` that could be null, and `innerHTML` with
  words a person wrote.
- Every role on every target, itself included, tested as the `catboat` skill's `reference/tests-and-walk.md`
  says; `bun run verify` at 100%; `bun run lighthouse` when HTML or CSS changed.
- `src/` never names an example, and `examples/lists` holds only what `CLAUDE.md` says it may.

## `size`: did it get smaller?

- Lines before and after, for `src/`, each example in `examples/` (its SQL, CSS, elements) and `tests/`: `git diff
  --stat`, and `wc -l` on each file.
- What was taken away, or merged?
- If it only adds, why can't the addition be smaller?

## `delete`: what can go?

- Code nobody calls, or called once and wrapped; a helper with one caller; triggers, rules or options nothing uses;
  tests that test the same thing twice.
- What could be one: two triggers, two elements, two helpers, two ways to the same end.
- Anything said twice (it is said once, and linked), or stale, in `README.md`, `CLAUDE.md`, `src/door.md`, `CHANGELOG.md`, `todo.jsonl`, `docs/` or the skills.
- The result is a review that takes things away and adds nothing new.
