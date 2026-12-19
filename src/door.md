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
