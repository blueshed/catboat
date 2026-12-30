---
name: red-pass
argument-hint: "[diff | spec] [range | path ...]"
description: Reviews one finished step of catboat, or a spec before it is built, for what is wrong - correctness, lost writes, who sees what, both databases, documents that say what isn't so. Probes failures with throwaway scripts, tries each fix in a temporary copy, and writes a temporary report, red-AGENT.md. Use when asked for a red pass, or to review a commit, a range, files, a spec or a plan of catboat.
---

# Red pass: what is wrong

Any reviewer follows this, Claude, Codex or Gemini. It finds what is wrong. What works and could be simpler is the
[green pass](../green-pass/SKILL.md)'s. When a pass runs, who runs it, and what becomes of its report are
[CLAUDE.md](../../../CLAUDE.md#a-finished-step-is-reviewed)'s.

**A pass changes nothing but its own report**, `red-<agent>.md` at the root of the repository, which is never committed. Not `src/`, tests or documents. A fix is tried in a temporary copy outside the
repository and suggested: whoever is building decides what to do, and how. Probes, copies, stores and schemas made for the pass are
taken away at its end. A probe runs on `:memory:` or a store of its own, never on one that is there.

## What it covers

- `red-pass`: the current commit and what isn't committed.
- `red-pass <sha>..[<sha>]`: every file that the range changed, as it is at its end. With no second commit, that is the working tree.
- `red-pass <path ...>`: those files or folders, changed or not. A feature is one folder of `src/`.
- `red-pass spec [path ...]`: a spec or plan that nobody has built yet. With no path, the one that has changed; if there are more, or
  none, ask which.

## A finished step

1. **Say where it stands.** `git rev-parse --short HEAD`, whether the tree is dirty, and `bun run verify`, without `POSTGRES_URL` and with it.
   If PostgreSQL couldn't be tried, say so. `bun run test:browser` too where a page, an element or a stylesheet changed. Name any test that fails
   only because a sandbox lets nothing listen or connect.
2. **Read it whole.** `CLAUDE.md`, `docs/spec.md`, the parts of `docs/contracts.md` and `docs/guide.md` that it touches, then every file covered in full,
   and whatever calls it. Not the diff alone.
3. **Look for two copies of one rule.** Where two disagree, the finding is the second copy, not the difference. A rule run once
   on both databases is one copy, and so are the tests that run it on both. `src/cells/formula.ts` is shinko's: it is changed there.
4. **Probe how it fails.** See first what `tests/` shows already, and probe the rest, on SQLite, on PostgreSQL, and on a snapshot store where it
   touches how a store is written:
   - who may see and change what: a member, their agent, a guest, somebody removed, and each of them acting on themself; through a page, and
     through the door
   - a write refused or failing halfway: nothing of it is kept, and nobody is told
   - what every open page is told: as the view says, once, in order, and again after its socket was lost
   - two things at once: section 5 of `docs/contracts.md` says what may come between two steps, and why each is right
   - words of SQLite's or PostgreSQL's own that reach a person or an agent, in place of the app's
   - words that a person wrote, put in a page as HTML
   - a Preview, a trial and an approval: a copy never reaches the app, and the app's formulas and undo work on it
   - a store from an older version, opened: `tests/before/` has some. `examples/cafe/` is a public app too, whose stores are brought forward
5. **Check the documents.** `README.md`, `CLAUDE.md`, `docs/`, the skills, `CHANGELOG.md`, and what the door serves (`src/mcp/door.md`,
   `src/assemblies/assemblies.md` and `.pg.md`, `src/compute/compute.md`, `src/needs/needs.md`) say what the code does.
   What `docs/open.md` has already isn't found again.
   `tests/core/exports.txt` changes only where the CHANGELOG says so.

## A spec, before it is built

There is no code to run, so try in a temporary copy only what it rests on.

- Can it be built as written? Is every "X or Y" settled? Does it say what, and leave how to whoever builds it?
- Which phase of `docs/spec.md` does it change? Does that phase still give what it gave, and ask nothing new of an earlier phase
  or of the app?
- Is it the smallest that does it? What do Bun, SQL, HTML, CSS and the browser give already? What is there for a future need goes to
  `docs/deferred.md`.
- Do its tests say what must not happen, for each role?
- Does it agree with `docs/contracts.md`, and with itself? What was rejected there stays so, unless something has changed.

## The report

Mark each finding **reproduced**, with what the probe did, or **[reasoned]**, from reading alone.

```markdown
# Red pass over <what>, at `<sha>`

By <agent>, <date>. **Method.** What was covered and read, what was probed and on which stores, and what `bun run verify` said.

## Findings

### 1. [P1] What is wrong, in one line

`file:line`: what happens, to whom, and when. Reproduced by <probe>.

**Closes when:** what has to be true, that anybody can check. Any sound way of getting there will do.

**Suggestion:** the smallest fix, one that takes something away where it can, and what happened when it was tried in a copy.

## Only by a troublemaker

One line each: what somebody let in could do if they meant harm, and nobody would by accident.

## Limits, not findings

What `docs/open.md`, `docs/guide.md`, `docs/deferred.md` and `docs/contracts.md` say already, where a reader of this might ask.
```

- **P1**: a wrong answer, lost data, a page left behind without a word, somebody seeing what isn't theirs, or a store that won't open. It is
  mended before anything else is built.
- **P2**: it fails where it needn't, or a document says what isn't so. It is mended before the next step.
- **P3**: small, and as well done as not. It holds nothing up.

catboat is for people who trust each other (`docs/guide.md`, The trust network), so what only a troublemaker let in could do has no P. But whatever stops the
server, loses data, shows what is hidden, or can be done by somebody with no link, is a finding like any other.

**"Closes when" is what is held to, and the suggestion is only that.** A fix tried on one path may be wrong on another.

**Clean is a good answer.** Where nothing is found, no file is left, and the reply says what was covered and that it is clean, in a few lines. Don't look for
something to fill it with, nor for a failure that no caller, browser or database can bring about.

**A look at mends** asks of each finding whether its "Closes when" is now true, however that was done, and whether the mend broke anything. It
reads what changed since the report, and no more.

End the reply with `Reviewed <what> through <sha>`, and `+ working tree` if it was dirty.
