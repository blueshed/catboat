# Changelog

What each version of lightsail changes, newest first; how a line is written is [CLAUDE.md](CLAUDE.md)'s. Before
0.1.0, each change was kept day by day: that record is [docs/history.md](docs/history.md).

## [Unreleased]

- blank is a Railway template, `blank` at [railway.com/deploy/blank-template](https://railway.com/deploy/blank-template),
  with blueshed's mark (Peter: "Use the CLI", "can we use the blueshed svg logo with it?", "Yes, publish it"), and
  [docs/create.md](docs/create.md) says how it was made: from a project of its own, with the plain values and
  descriptions set in Railway's editor, kept only once **Apply** is clicked. Walked from its Deploy button: it
  signs in with its own token, shows Claude's way in, and keeps its store across a redeploy (Peter: "So you are
  giving up", "are you throwing away your work or doing properly now?", "Yes, write them").

## [0.1.0] - 2026-12-12

The first version with a number: lightsail as the [README](README.md), [docs/spec.md](docs/spec.md) and
[docs/guide.md](docs/guide.md) say it at this tag. What is deferred is [docs/deferred.md](docs/deferred.md); todo
12 (a write asks again every open doc whose view reads a table it changed) is open.

- An app starts on blank with `bun create blueshed/blank my-app` (Peter: "so are we ready for version 0.1.0? And
  should we implement create.md first?", "Build it into 0.1.0"). The library gives blank as `lightsail/blank`,
  and the template repo is a `main.ts` that starts it with its store beside the app, and lightsail at this tag.
  [docs/create.md](docs/create.md) says how it is made, and how a visitor tries it on Railway.
- Blank, with nothing approved, shows the first member the command that gives Claude its door, and the door's words
  have Claude say what can be made there, and ask, before it writes (Peter: "I don't think lists is right - I think
  we need the link to claude and then claude explains what can be done?").
- lightsail is MIT licensed, copyright blueshed.co.uk Ltd (Peter: "but I would like blueshed to own it", "legal name
  is blueshed.co.uk - a uk registered limited company", "Yes, add MIT"): `LICENSE`, and `license` and `author` in
  `package.json`.
- The changelog until now is [docs/history.md](docs/history.md), and this one starts here (Peter: "I would
  suggest moving the changelog to feedback and creating a new changelog from here on", "docs/history.md").
