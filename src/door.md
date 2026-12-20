# A catboat doc, through its door

Your link is a member's: you see and may change what that member does, no more.

## Read first

- `read_instructions` ends with what this app says, and may list more, each with a name (`query`):
  `read_instructions` with `{"name": "query"}` reads that one. Read the one for what you're asked to do.
- `list_docs` names the docs you can read. A doc you can't read isn't there for you:
  `read_doc` of it answers `[]`, as an empty one does. A name that is no doc's is refused.
- `read_doc` answers a doc's things. Each is a `kind`, a `key` and its `fields`:
  `{"kind": "an-item", "key": 2, "fields": {"text": "bread", "done": 0}}`.
- A thing can hold others: a field that is a thing, or a list of them, as an aisle holds its items:
  `{"kind": "an-aisle", "key": 3, "fields": {"name": "dairy", "items": [{"kind": "an-item", "key": 7, …}]}}`.
  A thing held is still a thing of its own: edit it by its own `kind` and `key`, through the doc
  you read it in, wherever it stands.
- The same thing can be in two docs. Others change them while you work, on their pages:
  read again before a write if a while has passed.

## Write through the doc

A write names the doc it goes through, and the kind of thing.

- `add_thing`: its `fields`, those you know. It is given its key.
- `edit_thing`: its `key`, and either `fields` (only those that change) or RFC 6902 `patch` ops (including `test`
  preconditions and exact `null` vs `remove`). A `patch` addresses the thing's own stored fields, with held children
  represented as `{ kind, key }` references rather than filled-in fields — edit a held child by its own `kind` and `key`.
- `remove_thing`: its `key`.

Where the app enables undo, `list_docs` includes `undo` while you have steps to undo or redo (one `the-undo` thing
holding `undo`, `redo`, `last`, and `next`); edit it with `{"step": "undo"}` or `{"step": "redo"}` to step through
your own ledger.

Each answers what changed in that doc, as `read_doc` shows a thing; a thing that has gone
has `"fields": null`. A thing moved into another (an item put in an aisle) isn't gone: it is told
inside what holds it now. Every page open on it has the change at once.

A field that says `file:…` names a file the app keeps (a picture, a letter). A person gives a thing
its file at their page; where the door offers `file_path`, you may too (Files, below). You may write a name you have read into another thing of
the same doc, or take it off by writing `null`.

Some fields follow from others (a count, somebody's name beside their key, the things a thing holds).
They are read, never written: a write of one changes nothing. Change what a thing holds by writing
the things held (an item's `aisle`), not the holder.

## Files

Where the door offers `file_path`, a thing may hold a file: a field of its own that reads
`file:<name>`. `file_path` answers two paths, good for a few minutes:

- `keep`: PUT the file's bytes there, with `NAME` its name (`photo.jpg`). The answer is its name as
  kept (`file:…`): write that into the thing's field with `add_thing` or `edit_thing`.
- `read`: GET it, with `NAME` the name as kept (`file:…`) and `DOC` the doc holding it.

## Compute

Where the door offers `compute`, the app's members keep cells beside its docs: each a value, or a formula over
other cells, kept up as they change. You ask as the member you work for: `~/…` is theirs, `/<member>/…` what
another member shares with them, as `/2/guests`. A call is a verb and its args, in order: `get [path]`,
`set [path, value]`, `def [path, formula]`, `rm [path]`, `ls [path]` (ending `/`, what is under it),
`share [path, member or "*"]`, `unshare [path, member or "*"]`, `credentials []`, `check [name, url]`. A formula reads only the cells it
says, in braces: `{~/guests} * 2`, or `Object.values({/*/guests}).reduce((a, n) => a + n, 0)` for each member's
together; it reaches no clock, network or host, and one that can't work says why.

A cell may say what it is and how it shows, as a media type: `set [path, value, { "type": "…" }]` or
`def [path, formula, { "type": "…" }]`, and `ls` tells each one's. `text/plain` is words, `text/markdown` markdown,
and `application/json` a number, a list or an object; `shows=` is the way the member's page draws it: `text`,
`number`, `money` (with `currency=`, its three letters), `markdown`, `tree` (a value's parts) or `line` (a list of
numbers, as a line). `application/json; shows=money; currency=EUR` is a sum in euros. Say the type a value is: a
postcode set as `"02134"` with `text/plain` stays words, and is never read as a number. Left out, the page draws a
value by what it is.

What a formula can't reach comes in by a source, a cell under `~/sources` that the server runs as the member, into
a cell of their own:

- `{ "kind": "cron", "every": 60000, "into": "~/now" }`: the time, every so many milliseconds (1000 to a day).
- `{ "kind": "cron", "at": "0 9 * * 1", "into": "~/week" }`: the time at each minute a cron schedule says, in UTC.
- `{ "kind": "bag", "from": "~/now", "into": "~/seen", "keep": 10 }`: a cell's last values.
- `{ "kind": "fetch", "url": "https://finnhub.io/api/v1/quote?symbol=AAPL", "every": 60000, "into": "~/aapl", "credential": "finnhub" }`:
  what the address answers, JSON or its text, every so often or `at` a schedule. A formula picks out what is wanted:
  `{~/aapl}.c`. Only a public address is reached, and no redirect is followed. What it answered is kept, and when
  it was fetched is said at `~/sources/<id>/fetched`: a server started again fetches once `every` has passed since,
  not at once, and one that fails keeps what it had.
- `{ "kind": "doc", "doc": "list/1", "into": "~/list" }`: the doc's things, as the member may read them, again each
  time a write changes them.

One that can't run, or a fetch that fails, says why at `~/sources/<id>/error`, and the why goes once it works. A
credential is what a service asks for, as an API key: `credentials []` says the member's, by name, host and where
each goes, never a value; `check [name, url]` says how an address on its host answers it, by its status alone
("finnhub.io answered 401 Unauthorized"), so a mistake in it is found before a source runs on it. The member gives one at their own page, never through the door: if a fetch needs one
they haven't given, ask them to. It is sent to its own host alone, over https. The `compute` tool takes no `trial`: it is the member's live
cells, and a draft's page in Preview has its copy's own.

## Refused

A refusal changes nothing and says why. Never make the same write twice.

- In the app's words (as it might be `only its maker names a list`): that write isn't yours to
  make. Do what the words say, or tell your person.
- `no doc called …`: there is no such doc. `list_docs` names the ones you have. A doc there is, with
  nothing in it for you, reads `[]`.
- `no doc called … is yours to write`: the name is wrong, or it isn't shared with you.
  `list_docs` names the ones you have.
- `there is no <kind> <key> in <doc>`: it has gone, or it was never in that doc. Read it again.
- `nothing was added: <doc> takes no such <kind> from you`: that kind isn't added there (or
  that one is there already). `read_doc` shows the kinds a doc holds.
- `<kind> <key> isn't taken away through <doc>`: the same thing is in another doc, and is
  removed there.
- `nothing changed: it is already so, or those fields are read, not written`.
- `it changed since you read it`: a patch `test` precondition failed. Read the doc again and rebuild the `test` and
  change against the current row's own fields.
- `that can't be undone any more` / `that can't be redone any more`: the top step was blocked (for example, edited by
  someone else or refused by a rule) and has been removed from your ledger.
