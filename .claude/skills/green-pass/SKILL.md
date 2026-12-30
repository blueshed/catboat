---
name: green-pass
argument-hint: "[range | path ...]"
description: Reviews one finished step of catboat that works, for what can be taken away, joined or made plainer or quicker, changing nothing that it does. Says whether it is fit to be copied, tries each change in a temporary copy, and writes a temporary report, green-AGENT.md. Use when asked for a green pass, or whether catboat's code or an example could be smaller, simpler, quicker or better to copy.
---

# Green pass: what can go

Any reviewer follows this, Claude, Codex or Gemini. It takes code that works and asks what could be taken away. It changes nothing that
the code does, adds no feature, and gives nothing in `docs/spec.md` another meaning. What is wrong is the
[red pass](../red-pass/SKILL.md)'s: if `bun run verify` fails, stop, and say so. When a pass runs, who runs it, and what becomes
of its report are [CLAUDE.md](../../../CLAUDE.md#a-finished-step-is-reviewed)'s.

**A pass changes nothing but its own report**, `green-<agent>.md` at the root of the repository, which is never committed. Each change is tried in a temporary copy outside the repository, and suggested: whoever is building
decides. What was made for the pass is taken away at its end.

## What it covers

- `green-pass`: the current commit and what isn't committed.
- `green-pass <sha>..[<sha>]`: the files that the range changed, as they are at its end, and whatever calls them. With no second commit, that
  is the working tree.
- `green-pass <path ...>`: those files or folders, and whatever calls them. A feature is one folder of `src/`.

## In this order

1. **Say where it stands.** `git rev-parse --short HEAD`, whether the tree is dirty, `bun run verify` without `POSTGRES_URL` and with it, and the lines
   and files of each folder covered (`wc -l`).
2. **Read it whole, as it is now**: `CLAUDE.md`, `docs/contracts.md` for what was chosen and rejected, then every file covered.
3. **Follow an ordinary change through it**: where it was expected to go, and each file it has to touch.
4. **Write down the straight answer**, below.
5. **Only then** read the diff, `CHANGELOG.md`, `docs/open.md` and `docs/deferred.md`.
6. **Look for what can go:**
   - **Taken away:** code that nothing calls, an option nothing uses, a rule or trigger that another makes needless, a test that says what
     another says, words said twice or no longer so.
   - **Joined:** the same query, check or loop in three places, or in two where both are real; files that are only read together.
   - **Plainer:** what Bun, SQL, HTML, CSS or the browser does already; deep nesting; a name that doesn't say what the thing is. Peter
     reads this code, so fewer lines that are harder to read are no gain. A file is split only where its parts have nothing to do with each other.
   - **Quicker:** only with a measurement before and after (`bun run bench`, or a script that is named), taken twice, on each database it is about.
7. **Keep what is promised:** `tests/core/exports.txt`, what stores hold, a core that names no feature, no runtime dependency, and
   `src/cells/formula.ts` as shinko has it.

## The straight answer

Would we publish this as an example of how to write software? It is asked of the whole feature or example, what was there before the step
included, and answered yes or no. It is about the code, not the idea. Say what is worth copying.

- **If it is no**, show the simpler design, tried. Writing it again is a step of its own, which gets its own passes. A line in `docs/open.md` says that
  the answer is no, and of what, until it is done. What that holds up is the [releasing-catboat](../releasing-catboat/SKILL.md) skill's (Before).
- **Where an ordinary change has to touch a file that shouldn't know of it**, the answer is no.
- **How long a file is says where to look.** It isn't a reason for the answer.

## The report

```markdown
# Green pass over <what>, at `<sha>`

By <agent>, <date>. **Covered.** What was read. **Before.** Tests, lines and files, and times if they are the point.

## The straight answer

Yes or no, why, and what is worth copying.

## Plan

### 1. [High] What to do, in one line

`file:line`, and the other places: what is there twice, for nothing, or hard to follow.

- **Closes when:** what has to be true of the code, that anybody can check. Any sound way of getting there will do.
- **Suggestion:** the change, and what it came to in a copy: lines, `bun run verify`, and times if they are the point.
- **What holds it:** the tests that would fail if it changed what the code does, and what they don't cover.

## Left as it is

What looks as if it could go and shouldn't, and why, in a line each.
```

**High** takes away a whole concept or file. **Medium** makes several places simpler, or something measurably quicker. Anything less isn't worth a
plan. Six at the most, the best first.

**Clean is a good answer.** Where there is no High or Medium, no file is left, and the reply says what was covered and gives the straight answer, in a few
lines. What was
turned down isn't suggested again, unless something has changed.

End the reply with `Reviewed <what> through <sha>`, and `+ working tree` if it was dirty.
