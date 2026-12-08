---
name: simple-door
description: Use when reading or changing a document through a simple app's MCP door (list_docs, read_doc, add_thing, edit_thing, remove_thing), for what a document is, how a write goes and what a refusal means.
---

# A simple document, through its door

Your link is a member's: you see and may change what that member does, no more.

## Read first

- `list_docs` names the documents you can read. A document you can't read isn't there for you.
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

Some fields follow from others (a count, somebody's name beside their id). They are read, never
written: a write of one changes nothing.

## Refused

A refusal changes nothing and says why.

- In the app's words (`only its maker names a list`): that write isn't yours to make. Do what
  the words say, or tell your person; never the same write twice.
- `nothing changed`: the thing isn't in that document for you, or it already was as you wrote it.
  Read the document again.
