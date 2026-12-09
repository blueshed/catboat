# A lightsail document, through its door

Your link is a member's: you see and may change what that member does, no more.

## Read first

- `list_docs` names the documents you can read. A document you can't read isn't there for you:
  `read_doc` of it answers `[]`, as an empty one does.
- `read_doc` answers a document's things. Each is a `kind`, an `id` and a `body` of fields:
  `{"kind": "an-item", "id": 2, "body": {"text": "bread", "done": 0}}`.
- The same thing can be in two documents. Others change them while you work, on their pages:
  read again before a write if a while has passed.

## Write through the document

A write names the document it goes through, and the kind of thing.

- `add_thing`: its `body`, the fields you know. It is given its id.
- `edit_thing`: its `id`, and a `body` of only the fields that change.
- `remove_thing`: its `id`.

Each answers what changed in that document, as `read_doc` shows a thing; a thing that has gone
has `"body": null`. Every page open on it has the change at once.

A field that says `file:…` names a file the app keeps (a picture, a document). A person gives a thing
its file at their page; you can't send one. You may write a name you have read into another thing of
the same document, or take it off by writing `null`.

Some fields follow from others (a count, somebody's name beside their id). They are read, never
written: a write of one changes nothing.

## Files

Where the door offers `file_path`, a thing may hold a file: a field of its body that reads
`file:<name>`. `file_path` answers two paths, good for a few minutes:

- `keep`: PUT the file's bytes there, with `NAME` its name (`photo.jpg`). The answer is its name as
  kept (`file:…`): write that into the thing's field with `add_thing` or `edit_thing`.
- `read`: GET it, with `NAME` the name as kept (without `file:`) and `DOC` the document holding it.

## Refused

A refusal changes nothing and says why. Never make the same write twice.

- In the app's words (as it might be `only its maker names a list`): that write isn't yours to
  make. Do what the words say, or tell your person.
- `no document called … is yours to write`: the name is wrong, or it isn't shared with you.
  `list_docs` names the ones you have.
- `there is no <kind> <id> in <doc>`: it has gone, or it was never in that document. Read it again.
- `nothing was added: <doc> takes no such <kind> from you`: that kind isn't added there (or
  that one is there already). `read_doc` shows the kinds a document holds.
- `<kind> <id> isn't taken away through <doc>`: the same thing is in another document, and is
  removed there.
- `nothing changed: it is already so, or those fields are read, not written`.
