---
name: releasing-catboat
description: >-
  Releases a catboat version and carries it out: the version and its tag in this repo, the blank template (blueshed/blank)
  moved to it, and the public preset check for Nibrun's catboat-cafe when cafe or src changed. Each step is on Peter's
  word. Use when asked to release, make a version, bump blank, or recommend a new catboat-cafe pin.
---

# Releasing catboat

A release is three steps (plus a fourth when recommending a new pin for the public `catboat-cafe` preset), each on
Peter's word: asked for together ("commit and release"), or one at a time. Say which are done and which are left, and
ask for the next by name. Nothing is deployed directly from this repository's `main`, though `blueshed/blank` and
Nibrun's `catboat-cafe` preset pin refs in it.

1. **The version**, in this repo.
2. **Pushed**: `main` and its tag.
3. **The template**, `blueshed/blank`, moved to it: every Railway deploy made from the template is told.
4. **Public preset (`catboat-cafe`)**, when `src/` or `examples/cafe/` changed and a new pin is being recommended to
   [Nibrun](https://nibrun.com/apps/catboat-cafe).

What a version is, its CHANGELOG, its tag, and the archive's rules are
[CLAUDE.md](../../../CLAUDE.md)'s; how the template is made and what a visitor walks is
[docs/create.md](../../../docs/create.md)'s. This says the order, and what to check at each.

## Before

- The last verify run on `main`, on Linux, passed (`gh run list --branch main --limit 1`). Linux's SQLite is not
  macOS's, and a test can pass on one alone. What isn't pushed yet can be run on Linux first, in Docker
  ([CLAUDE.md](../../../CLAUDE.md#the-tests-and-the-stores)).
- `## [Unreleased]` in `CHANGELOG.md` has lines. `docs/open.md` has been read: say how many faults it holds, and any that this version made.
  No `red-*.md` or `green-*.md` is left at the root, as each is deleted once it is dealt with.
- Each step that the version holds has had its red and its green pass, and its mends their one look
  ([CLAUDE.md](../../../CLAUDE.md#a-finished-step-is-reviewed)): a version is made after its reviews, not patched after them. What was
  written since that is more than a mend is a step of its own. If a pass is still to come, say so, and wait.
- No "no" stands (`green-pass`, The straight answer) in `docs/open.md`.
  Being on the list doesn't settle it: the release waits until the work is written again and reviewed. Where one stands, say what
  it is of, and wait. Only Peter can release with it standing, told so, and the CHANGELOG then says what was left.
- What blank's door says has been read as it is served. If one of them changed since the last tag (`git diff v<last> -- …`),
  start blank on a store of its own in the scratchpad, ask its door for `read_instructions`, and read it whole as an agent with
  nothing else would: `src/mcp/door.md`, `src/assemblies/assemblies.md` (and `.pg.md`), `src/compute/compute.md`, `src/needs/needs.md`, the
  `modelling-catboat` skill, and the `catboat` skill's `query`, `writes-and-rules`, `elements`, `page-and-routes`, `patterns` and
  `postgres`. Check each changed sentence against the code: what it
  says can be done, can be, at that point (a doc an assembly makes is written through the door only once it is
  approved); what it names, the door serves (no file of the repository, no command); and an example that is a
  pattern's (`dungeon-page`) says which part is its own.
- `git status` holds only your own changes. Others work in this tree: add files by name, and give `bun fmt` its
  files by name.
- Whether the last version still opens a store this one has opened: start the last tag on a copy of a store, then this
  version, then the last tag again. Where it doesn't, the way back is a copy made before, and the CHANGELOG, the guide
  (A database is brought forward) and the template's README, `railway.md`, `google.md` and `NIBRUN.md` say so.
- A Railway service tracking `blueshed/blank` `main` with no commit pinned deploys on the push itself — copy any store
  with assemblies before pushing a version that changes the store's shape.
- A patch (`0.3.1` → `0.3.2`) unless Peter says otherwise.

## 1. The version

- `CHANGELOG.md`: a heading `## [<n>] - <date>` under `## [Unreleased]`, so the lines below it are the version's,
  and `## [Unreleased]` is left empty.
- The first of a new minor (0.6.0): the versions before it move from `CHANGELOG.md` to `docs/archive/changelog-<minor>.md`,
  and its opening lines link that.
- `package.json`: `"version": "<n>"`.
- `docs/create.md`: every `v<old>` becomes `v<n>` (three: the pin `catboat#v<n>`, and the checklist's tag and pin).
- `bun run verify` passes.
- Commit those files: `<n>: <what it brings, short>`, and nothing more. Tag it annotated, as the others are:
  `git tag -a v<n> -m "<n>"`.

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
- `README.md`: the logo read at the tag (`catboat/v<n>/docs/artwork`, three times). In the Nibrun button,
  update both the archive tag (`v<n>.tar.gz`) and the extracted path (`catboat-<n>/examples/blank/main.ts`).
  Check that the deploy form opens with both values and an empty `ROOT_TOKEN`. If the Bun version changes,
  update its binary URL and the matching SHA-256 from Bun's release together.
- If the Bun version changes, update the `npx` commands under “Railway without an account” in blank’s README
  to match its `packageManager` and try them in a fresh directory.
- `main.ts`: the two lines docs/create.md gives, and no start of its own.
- `google.md`, `railway.md` and `NIBRUN.md`: what they say of updating, of compute (on; a host that sleeps stops its
  timed sources; `LINK_KEY` seals the credentials people give it as well as their links) and of settings, still so.
- `.env.example`: each setting docs/create.md lists for it, said as this repo's `.env.example` says it.
- Walk it as a visitor, before it is pushed: a copy of its tracked files in a fresh folder in the scratchpad,
  `bun install --frozen-lockfile`, and docs/create.md's checklist: catboat at `<n>` and no `@happy-dom` in
  `node_modules`, `bun check`, started on a port of its own (its link and door are secret: never print them),
  the door's `read_instructions` saying what this version changed, and an assembly written through it
  (`bun run blank:in <door> examples/assemblies/<name>` from this repo) that is tried and waits for a person. Stop the server you
  started.
- Commit `Blank <n>, on catboat <n>` and nothing more (Railway shows it on every deploy made from the template), tag it `git tag -a v<n> -m "Blank <n>, on catboat <n>"`,
  and push `main` and the tag.
- Walk it again from GitHub: `bun create blueshed/blank try-blank` in a fresh folder gives `"version": "<n>"`,
  catboat `<n>`, and `bun check` passes.

Railway sees the template's `main` change and tells each deploy pinned to a commit that an update is there. Each owner
applies it when they choose, and keeps their store on its volume.
`railway.md` is the template's overview on Railway; if it changed, send it as the template's README says.

## 4. Public preset (`catboat-cafe` on Nibrun)

[Nibrun's `catboat-cafe` preset](https://nibrun.com/apps/catboat-cafe) ([preset metadata](https://nibrun.com/apps/catboat-cafe.md))
pins a source commit of this repository and imports `examples/cafe/` when a user creates an app. A new preset pin does
not replace source on an existing disk.

- Check whether `examples/cafe/` or `src/` changed since the preset's pinned commit (`git diff <pin>..v<n> -- src examples/cafe`).
  If not, leave the pin alone and say so.
- If they changed and a new pin is being recommended, run three disposable local walks with the preset's Bun Linux
  x64 binary (`<pin>` restart, `<pin>` → `<n>` on the same SQLite store, and fresh `<n>` restart): owner front-of-house,
  kitchen-only invite, and customer phone link, restarting mid-order and confirming all three reconnect without
  refreshing, finish service, and check SQLite integrity. Then repeat on a disposable live Nibrun instance (published
  button, HTTPS, sign-in path, live updates, sleep/wake, and persistent-disk restart) before recommending the new pin.
- Keep sign-in links, exports, and claim links private; record only the pinned commit, candidate tag/commit, Bun
  version, and outcomes.

### Cafés already on Nibrun

A café keeps the source it was created with, so neither a release nor a new pin reaches it. Its owner replaces the
program it runs: Bun, with the café as one file. The address, the disk and the settings stay. Build it at the tag, by
this name (the name is in the file: the same commit, Bun and name give the same bytes):

```bash
bun build examples/cafe/main.ts --compile --minify --target=bun-linux-x64-baseline --outfile catboat-cafe-linux-x64
```

- Walk it before it is published, on a Linux x64 machine as small as Nibrun's (1 CPU, 256 MiB, not root, only
  `/app/data` writable): the published café in service, stopped mid-order, and the file in its place on the same store
  with the same arguments and settings. Then the way back.
- Publish it, with its SHA-256 in the notes: `gh release create v<n> catboat-cafe-linux-x64 --verify-tag --notes-file <notes>`.
- The notes tell an owner, in Nibrun's dashboard: **Export** the app first, and keep the export private (it holds the
  settings, `ROOT_TOKEN` with them). Then **Update**, **From a url**,
  `https://github.com/blueshed/catboat/releases/download/v<n>/catboat-cafe-linux-x64`, and change nothing else. The
  arguments name the old source, and the file doesn't read them. `CAFE`, `FILES` and `ROOT_TOKEN` are still needed.
- The way back is **Update** again with the preset's Bun URL, and the arguments as they were.

## After

Say what was done, with commits and tags. Say what is left (a step not asked for, a deploy not applied), and ask
for the next step by name if there is one.
