# Working in this app

Your link stands for a member. You see what they see, and may change what they may change.

The app is made of docs. A doc is a list of things, each with a `kind`, a `key` and `fields`:
`{"kind": "an-item", "key": 2, "fields": {"text": "bread", "done": 0}}`. People have the same docs open on their pages,
and a change shows there at once.

## Read

- `read_instructions` is what you are reading. What this app says of itself comes after this, and at the end there may be a
  list of references. Call it with `{"name": "…"}` to read one, when your task comes to what it covers.
- `list_docs` names the docs that hold something for you now. An empty doc isn't named, but you may read it and add to it.
- `read_doc` gives a doc's things. A doc that is empty, or isn't shared with you, gives `[]`.
- A field that is `null` is one that isn't so, or isn't said.
- A field may hold other things: an aisle holds `"items": [{"kind": "an-item", "key": 7, …}]`. Change a held thing by its
  own `kind` and `key`, through the doc you read it in.
- Others write while you work. If a while has passed, read again before you write.

## Write

Each write names the doc it goes through and the kind of thing.

- `add_thing` takes the `fields` you know. The app gives the thing its key.
- `edit_thing` takes the `key`, and either `fields`, with only those that change, or `patch`, a list of RFC 6902
  operations. In a patch, `test` says what must still be so, and a held thing is only its `kind` and `key`.
- `remove_thing` takes the `key`.

The answer is what changed in that doc. A thing that has gone has `"fields": null`. A thing that moved into another is
shown inside it.

Some fields are worked out: a count, a name beside a key, the things a thing holds. Writing one changes nothing. Write
what it comes from: to move an item, its `aisle`, not the aisle's `items`.

Where `list_docs` names `undo`, that doc's one thing says what you can undo and redo. Edit it with `{"step": "undo"}` or
`{"step": "redo"}`. Add `"id"`, from its `lastId` or `nextId`, to mean that step and no newer one. Your member can take
your changes back from their page. If there is a step to redo that you didn't undo, they undid it: leave it unless they
ask.

## Files

A field that reads `file:…` names a file the app keeps. You may write a name you have read into another thing of the same
doc, or `null` to take it off. Where there is a `file_path` tool, it gives two addresses, good for a few minutes:

- `keep`: PUT a file's bytes there, with its name in place of `NAME`. The answer is its name as kept (`file:…`), to write
  into a thing's field.
- `read`: GET a file there, with its kept name in place of `NAME` and the doc that holds it in place of `DOC`.

## When a write is refused

A refusal changes nothing and says why. Don't send the same write again.

- Words of the app's own, such as `only who added a job takes it away`: a rule of the app. Do what it says, or tell your
  person.
- `no doc called …`: there is no doc by that name. `… is yours to write`: or it isn't shared with you. See `list_docs`.
- `there is no <kind> <key> in <doc>`: it has gone, or was never there. Read the doc again.
- `nothing was added: <doc> takes no such <kind> from you`: that kind isn't added there, or that one is there already.
- `<kind> <key> isn't taken away through <doc>`: it is in another doc too, and is removed there.
- `nothing changed: it is already so, or those fields are read, not written`.
- `it changed since you read it`: a patch's `test` failed. Read again, and make the patch from what is there now.
- `that can't be undone any more`, or redone: someone has changed it since, or a rule refuses it.
