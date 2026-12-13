# Changelog

What each version of lightsail changes, newest first; how a line is written is [CLAUDE.md](CLAUDE.md)'s. Before
0.1.0, each change was kept day by day: that record is [docs/history.md](docs/history.md).

## [Unreleased]

- The README's How It Works is a drawing of its own (`docs/artwork/how-it-works.svg`), one look on a light page and a
  dark one, in place of the Mermaid chart GitHub drew with its words over its lines (Peter: "this looks aweful? Can
  we do anything?").
- Zero-dependency inline SVG QR code encoder (`src/qr.ts`, exported as `catboat/qr` and available to blank assemblies),
  wired into `examples/cafe/` so front of house can open a scannable QR code `<dialog>` for any customer's live
  carried order link (Peter: "your qr code idea should be implemented in our cafe example!").
- New `examples/japan/` example (`bun run japan`, port 3470, map in `docs/japan/map.svg`, and `bun run blank:japan`
  assembly) modelled on Peter's November Japan card decks (Kyoto, Osaka, and the Osaka Harbour Ferry Cycle Loop):
  one `<catboat-doc>` per deck switches live between photo card Deck, chronological Timeline, and zero-dependency
  OpenStreetMap Map views, alongside a spatial Week & Month Calendar (`<japan-calendar>`), photo uploads, QR pocket
  links (`/deck?link=…`), and an MCP agent skill.

## [0.2.0] - 2026-12-12

- lightsail is catboat (Peter: "If I were to rename lightsail to CatBoat - since AWS use lightsail - could we rename
  everyting?", "let's still use railway and bun create - and change blueshed/lightsail to blueshed/catboat - the
  artwork is in the folder", "and remove the lightsail artwork - leaving it in git history."): the repo is
  `blueshed/catboat`, the package `catboat` (`catboat/thing`, `catboat/said`…), the element `<catboat-doc>`, the
  door says `catboat`, and the skills are `catboat` and `reviewing-catboat`. The logo and icon are catboat's, and
  lightsail's are taken out. What a store kept from before, written as lightsail (`lightsail/thing`, `lightsail`,
  `<lightsail-doc>`), runs as it was approved, and links sealed before open as they did. The history, the reviews
  and the todos say lightsail, as they were written.

## [0.1.1] - 2026-12-12

Review 024 mended, and blank moved onto it (Peter: "as part of our release we need to update blank too").

- blank is a Railway template, `blank` at [railway.com/deploy/blank-template](https://railway.com/deploy/blank-template),
  with blueshed's mark (Peter: "Use the CLI", "can we use the blueshed svg logo with it?", "Yes, publish it"), and
  [docs/create.md](docs/create.md) says how it was made: from a project of its own, with the plain values and
  descriptions set in Railway's editor, kept only once **Apply** is clicked. Walked from its Deploy button: it
  signs in with its own token, shows Claude's way in, and keeps its store across a redeploy (Peter: "So you are
  giving up", "are you throwing away your work or doing properly now?", "Yes, write them").
- Review 024's nine findings are mended, todos 145–153 (Peter: "perhaps address feedback 024", "Yes, mend all
  nine"). With no LINK_KEY, `plain()` no longer hangs on a `seal(` left open, and leaves strings and comments as
  they are (145). Blank's `WRITER_TOKEN` is its writer's link at every start: an end given it is taken away, one
  said before opens nothing, and `#start` shows a link that hasn't ended (146); its carried pages have their files
  (147). A change that runs a component again has its notice said by the page loaded (148). A store, and an
  assembly's steps, check every view on a rename on a Mac as on Linux (149). LINK_KEY seals every member link,
  ended ones too (150). Copy with no clipboard says so; a notice isn't held on a phone, empty, or kept without an
  animation (151). A process that ends takes its `.pid` away, and a failed fetch of the frame's script or a page's
  shell is asked again (152). And four sentences 0.1.0 moved past; the door says its version (153).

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
