---
name: releasing-catboat
description: Releases a catboat version and carries it out: the version and its tag in this repo, the blank template (blueshed/blank) moved to it, which Railway tells every deploy from it, and live blank and lists moved by `live`. Each step is on Peter's word. Use when asked to release, make a version, bump blank, or deploy.
---

# Releasing catboat

A release is four steps, each on Peter's word: asked for together ("commit and release", "release and deploy"), or
one at a time. Say which are done and which are left, and ask for the next by name. Nothing is deployed until step 4.

1. **The version**, in this repo.
2. **Pushed**: `main` and its tag.
3. **The template**, `blueshed/blank`, moved to it: every Railway deploy made from the template is told.
4. **Live**: `live` moved to `main`, which redeploys live blank and lists.

What a version is, its CHANGELOG and its tag, is [CLAUDE.md](../../../CLAUDE.md)'s; how the template is made and what a
visitor walks is [docs/create.md](../../../docs/create.md)'s. This says the order, and what to check at each.

## Before

- The last verify run on `main`, on Linux, passed (`gh run list --branch main --limit 1`). Linux's SQLite is not
  macOS's, and a test can pass on one alone: 0.3.2 and 0.3.3 were tagged while Linux failed (the dungeon's held
  pieces arrived as text there), seen only after.
- `## [Unreleased]` in `CHANGELOG.md` has lines. Every review in `feedback/` is mended or made a todo, and the
  CHANGELOG says which.
- What the version holds has been reviewed (`reviewing-catboat`), and the review mended: a version is made after
  its review, not patched after it. Mends since the review are small and said in the CHANGELOG; anything larger
  waits for another review. If a review is still to come, say so, and wait.
- What blank's door says has been read as it is served. If `src/door.md`, `src/assemblies.md` or the references it
  serves (`query`, `writes-and-rules`, `elements`, `page-and-routes`, `patterns`) changed since the last tag
  (`git diff v<last> -- …`), start blank on a store of its own in the scratchpad, ask its door for `read_skill`,
  and read it whole as an agent with nothing else would. Check each changed sentence against the code: what it
  says can be done, can be, at that point (a doc an assembly makes is written through the door only once it is
  approved); what it names, the door serves (no file of the repository, no command); and an example that is a
  pattern's (`dungeon-page`) says which part is its own.
- `git status` holds only your own changes. Others work in this tree: add files by name, and give `bun fmt` its
  files by name.
- A patch (`0.3.1` → `0.3.2`) unless Peter says otherwise.

## 1. The version

- `CHANGELOG.md`: a heading `## [<n>] - <date>` under `## [Unreleased]`, so the lines below it are the version's,
  and `## [Unreleased]` is left empty.
- `package.json`: `"version": "<n>"`.
- `docs/create.md`: every `v<old>` becomes `v<n>` (three: the pin `catboat#v<n>`, and the checklist's tag and pin).
- `bun run verify` passes.
- Commit those three files: `<n>: <what it brings, short>`, then `On Peter's word: "<his words>".` and the
  co-author line. Tag it annotated, as the others are: `git tag -a v<n> -m "<n>"`.

## 2. Pushed

```bash
git push origin main
```

```bash
git push origin v<n>
```

`git ls-remote origin refs/tags/v<n> refs/heads/main` says both are there. The verify workflow runs on Linux for
`main` (`gh run list --branch main --limit 1`): a failure there is one macOS didn't show (a rename checked by
every view): mend it before step 3.

## 3. The template

The template is `~/Workshop/blank` (`blueshed/blank`). Its version is the catboat it is on, and both move together
(docs/create.md).

- `package.json`: `"version": "<n>"`, and `"catboat": "github:blueshed/catboat#v<n>"`.
- `bun install`: `bun.lock` names the new tag's id.
- `README.md`: the logo read at the tag (`catboat/v<n>/docs/artwork`, three times).
- Walk it as a visitor, before it is pushed: a copy of its tracked files in a fresh folder in the scratchpad,
  `bun install --frozen-lockfile`, and docs/create.md's checklist: catboat at `<n>` and no `@happy-dom` in
  `node_modules`, `bun check`, started on a port of its own (its link and door are secret: never print them),
  the door's `read_skill` saying what this version changed, and an assembly written through it
  (`bun run blank:pattern <name> <door>` from this repo) that is tried and waits for a person. Stop the server you
  started.
- Commit `Blank <n>, on catboat <n>` with Peter's words, tag it `git tag -a v<n> -m "Blank <n>, on catboat <n>"`,
  and push `main` and the tag.
- Walk it again from GitHub: `bun create blueshed/blank try-blank` in a fresh folder gives `"version": "<n>"`,
  catboat `<n>`, and `bun check` passes.

Railway sees the template's `main` change and tells each deploy made from it that an update is there. Each owner
applies it when they choose, and keeps their store on its volume: no one's app changes without them.
`railway.md` is the template's overview on Railway; if it changed, send it as the template's README says.

## 4. Live

`live` is what Railway runs, for live blank and lists (CLAUDE.md). On Peter's word, after the review:

```bash
git push origin main:live
```

Then watch both deploy (Railway: `list-deployments`, then `get-logs` for the new one) until each is running, and
open each as a person would: lists' page, and live blank's page, with the assembly that changed, at a desk and on
a phone. Peter's own lists and his live blank are his: look, don't write.

## After

Say what was done, with commits and tags. Say what is left (a step not asked for, a deploy not applied), and ask
for the next step by name if there is one.
