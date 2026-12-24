# Needs: an app that uses each member's compute

Read `compute` first: it says what cells, formulas, sources and credentials are.

## A doc or a cell

Keep in tables, and say in docs, what the app holds as fact and members share as one. Use a cell for what is worked out
for one member, or comes from outside. A `doc` source brings a doc into a cell. A cell writes no doc: where a worked-out
value decides what others may do, work it out in the doc's query.

## The needs file

`harbour.needs.json` says what the app needs each member to have. It is one of the assembly's files, sent in `code` with the
rest: without it there, Needs has nothing to set up.

```json
{
  "cells": {
    "harbour/max_wind": { "json": 18, "shared": ["*"], "type": "application/json; shows=number" },
    "harbour/wind": { "formula": "{./weather}?.current?.wind" },
    "sources/harbour-weather": {
      "json": {
        "kind": "fetch",
        "url": "https://api.example.com/wind",
        "every": 600000,
        "into": "~/harbour/weather",
        "credential": "weather"
      },
      "example": { "current": { "wind": 12 } }
    }
  },
  "credentials": { "weather": { "host": "api.example.com", "query": "key" } }
}
```

- Name each cell under the app's own word (`harbour/wind`), as a member's cells are one list for every app. In a formula,
  `{./weather}` is the cell beside it.
- A value is written as JSON, not as text. One that says `"optional": true` is offered, with a button of its own for all of
  those, and isn't counted as still to set up, nor set up in Preview.
- The cell a source feeds is made by the source: don't list it. Leave out `credentials` where there are none.
- A source that says `every` runs as soon as it is set up, and then each time that passes.
- Give each source an `example` of what it brings. The trial works every formula out from the examples, and one that can't be
  fails it: put in what could catch a formula out, as a player with no result yet. No source runs in Preview: once the
  source is set up there, the example is shown in its place. Nothing checks an example against the address, so ask the
  address yourself first, if you can.
- A credential says its host and the `header` or `query` it goes in, with `"posts": true` where a source posts with it.
  Never write its value: each member gives their own.
- The trial fails, by name, on one that a member couldn't write themself, or that another file needs by the same name to be
  something else.

One value for everybody, as the weather in one place or a match's results, is one member's, shared: say `"shared": ["*"]` on
the formula that picks it out. One member sets it up. The page shows it to the rest from `cells/*`, and it is kept up with no
page open. A page that writes it into a table instead does so only while it is open.

Once the app is live, each member sets these up in Needs, at their avatar. Changing a formula later offers the new one to
those who took the last.

## On the page

- `<catboat-doc doc="cells">` holds the member's cells, `cells/2` what member 2 shares, and `cells/*` what every other
  member does. Each is an `<a-cell key="guests" data-json="3">`, with `data-error` or `data-trouble` where it isn't up to
  date. Say then that it is the last value, and why.
- Write one through that doc: `cells.write("a-cell", "guests", { json: "4" })`.
- `needs` says what isn't set up: each `a-need` has its `file`, and `met`, which is `true` or `false`
  (`data-met="false"`, not `0`). Say so on the page, with a button that opens Needs: after
  `import "catboat/the-needs"`, `document.getElementById("needs").show()`. The page itself sets up none of them.
- `<the-cell name="harbour/wind"></the-cell>`, after `import "catboat/the-cell"`, is one cell's card: its value, why it isn't
  up to date, and Edit to change it or its formula. With `of="2"` it is member 2's, to read.
- The avatar's panel has each member's Compute and Credentials already. A page needs neither.

## What the approver is told

Beside your code they see each cell it needs, where each source reaches and with whose credential. They are warned of SQL
that names `catboat_cell` or `doc_cells` (every member's cells), `catboat_undo`, `decrypt`, `catboat_compute_credential` or
`catboat_link`. Read `cells`, `cells/<id>` and `cells/*` as docs instead.
