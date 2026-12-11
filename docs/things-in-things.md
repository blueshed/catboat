# A thing in a thing: the page as nested as what it shows (Fable with Peter, 9 Dec 2026)

A proposal, from a conversation about web components at e9a8b9f. **Not built, and not to be built
beside mend 1b**: both change `src/lightsail-doc.ts` (see "When"). Nothing here is checked against
code; the line counts are guesses.

Peter: "I would like the dom to be as flexible as the data we wish to map - since json queries can be
heterogeneous collections. But I realize we'd need an example. Having the aisle as an element inside
the item would have been a way to do it". Then: "it would make sense since it was a surrogate(fkey) to
another document", and "It also becomes a target for update!"

## What was found

- **The page is flatter than what it shows.** A document is a list of things; a thing is one element,
  its body the element's attributes (`src/attrs.ts`). A body's field is words or a number. So a view
  that follows a key can only copy what it finds: a list says `"by": "Root"`, the member's name with
  the member gone from it. The door's skill has to warn of it ("some fields follow from others … read,
  never written").
- **Aisles showed the cost.** Written into the live blank page as views alone, an aisle had nowhere to
  be: it was kept at the end of an item's words (`milk @dairy`), and the grouping was faked on the
  page. Each item sorted its siblings by CSS `order` and worked out whether it was the first of its
  aisle, to say the aisle's name. With 1a an aisle can be a column, or a table; the page still has no
  way to draw one thing inside another.
- **A custom element already holds others.** `<slot>` is the platform's own way for an element to
  hold children it knows nothing of, of any kinds. Nothing in lightsail uses it.

## The rule

One more line in the mapping from a body to an element, followed all the way down:

- a field that is words or a number is an attribute, as now;
- a field that is a thing (it says its `kind` and `id`) is a child element;
- a field that is a list is children, in the list's order, of whatever kinds they are.

A view says it with what SQLite has (`json_object`, `json_group_array`):

```json
{
  "kind": "an-aisle",
  "id": 3,
  "body": {
    "name": "dairy",
    "items": [
      { "kind": "an-item", "id": 7, "body": { "text": "milk", "done": 0 } },
      { "kind": "a-note", "id": 2, "body": { "text": "the blue one" } }
    ]
  }
}
```

```html
<an-aisle key="3" name="dairy">
  <an-item key="7" text="milk" done="0"></an-item>
  <a-note key="2" text="the blue one"></a-note>
</an-aisle>
```

The aisle's display is its name and a `<slot>`. No element sorts, and none asks what its neighbours
are.

## What follows

- **Nesting is what a key looks like on the page.** A key followed and said as a thing keeps its kind
  and its id. The aisle inside an item is the aisle in the `aisles` document, as a list is already
  `a-list` among my lists and `the-list` in its own. Which holds which (an item its aisle, or an aisle
  its items) is the view's to say: the same key, read from either end.
- **It is written where it stands.** A thing inside another is still a thing: it asks by its own kind
  and id, through the document it is in, and the app's trigger for that kind answers. The write stays
  as flat as it is; nesting is only how the view says things. For an agent, `edit_thing an-aisle 3` is
  one call wherever the aisle was read.
- **It is told once.** The difference can say a nested thing by itself, as it says a thing now:

  ```json
  { "doc": "list/2", "kind": "an-aisle", "id": 3, "body": { "name": "chilled" } }
  ```

  and the page puts it on every `an-aisle` of key 3 in that document, wherever it stands. So:
  - a thing's own fields are told by who it is, and land wherever it is drawn;
  - a holder is told again only when what it holds changes (an item moves, comes or goes).

  That is finer than today. A member's name copied into twenty rows is twenty bodies changed; said as
  a thing it is one.

- **A stylesheet reaches it plainly.** `an-item > an-aisle` is CSS with no part to go through: some of
  the 1,140 lines that reach into shadow DOM by `::part()` are there for want of this.

## The example to build

Aisles, again, as one change on a blank page that has lists (1a's way: a step, SQL, components, look):

- `aisle (id, list, name)`, and `item.aisle` a key to it (a step);
- an `aisles` thing for each of a list's aisles, in `list/<id>`, holding its items; items with no aisle
  stand in the list as they do now;
- `an-aisle`: its name, written where it stands, and a slot;
- an item says its aisle by a write of its own (`{ aisle: 3 }`, or a name that makes one).

Seen in a browser: an item moved between aisles is one message; an aisle renamed is one message; no
item's words hold an `@`.

## What it would change, and what it costs

| Where                  | What                                                                                                                                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/attrs.ts`         | a body's fields that are things are left out of its attributes, and given as children                                                                                                                                         |
| `src/lightsail.ts`     | the filled page (`tag`) draws children; the difference (`changed`) reads each thing a document says at any depth, tells a thing's own fields by its kind and id, and a holder's holdings apart                                |
| `src/lightsail-doc.ts` | `hear` puts a thing's fields on every element of its kind and key, and keeps a holder's children as they are told (by kind and key, in order); a `write` is heard from a thing at any depth, not only a child of the document |
| `src/door.md`          | a body may hold things; the "read, never written" warning narrows to what is still copied                                                                                                                                     |

- **It is in the part every app takes.** Members, files, forward and views were all things an app may
  take. This is the join, the page's element and the one mapping between them: perhaps 40 lines, and
  the message a page hears means more than it did.
- **What is on the wire changes.** A page and a server of different ages would disagree. Lists and the
  café say no nested thing, so they would read as they do; that should be a test, not a hope.
- **Not measured.** `bun run bench` before and after, since the difference does more for each document
  (todo 1's ground, and todo 43's).

## To settle before it is built

1. **One thing, one body, in a document.** If a view says `an-aisle 3` twice with different fields,
   which is it? Proposed: it is a fault in the view, said at the start and when a change is tried on
   the copy (1a's `tried`), never settled by whichever came last.
2. **Gone from a holder, or gone.** A thing no longer in one holder's list may still be in another's.
   The page is told a holder's holdings; a thing is `gone` only when the document says it nowhere.
3. **A thing inside itself.** A view could say it (a comment on a comment on …). Proposed: a depth the
   join won't go past, said in words.
4. **What the door answers.** `read_doc` nested as the view says it (what an agent would expect), or
   flat with holdings beside? Proposed: as the view says it.
5. **Slots and the filled page.** The server draws children as light DOM inside their holder; they show
   when the holder's element is defined and has a slot. A holder with no slot shows none of them:
   worth a warning where a change is tried.
6. **Whether a thing that is only a value should nest.** `{ "price": { "amount": 3, "in": "GBP" } }` has
   no kind and no id. Proposed: not a thing, so not an element; written as JSON text in its attribute,
   as joined does for a bag of pairs. Only what says `kind` and `id` nests.

## Built (10 Dec 2026, Peter: "do thing in thing")

The rule is as above, with one thing found in the building: **every thing is still a row of the document
of its own.** A write finds a thing by its row (`update document … where kind = ? and id = ?`); a thing said
only inside another has none, so it can't be written. So a view says each thing as a row, and a holder says
again the things it holds. The page's top is what no thing in the document holds. Nesting is how a view says
things; what a thing is, and how it is written, stay as they were.

The six questions, as built:

1. **Said twice.** A thing said twice in a document, with bodies that differ, is a fault in the view: a
   change that makes one fails on the copy ("an-aisle 3 is said twice in list/1, differently"), and a store
   whose views say one already is said at the start (`console.warn`). Said alike, it is one thing.
2. **Gone from a holder, or gone.** A holder is told whole when what it holds changes, and its element keeps
   only those it says; a thing gone from the top is taken from the top alone. A thing moved from the top
   into a holder is drawn anew there (a new element, not the old one moved).
3. **A thing inside itself.** A document is JSON, which is finite, so no depth is needed: nothing is
   followed that isn't written out.
4. **The door** answers as the view says it, nested; `door.md` says a thing held is edited by its own kind
   and id.
5. **No slot.** Said in `views.md`, not checked where a change is tried: a script's element isn't run on
   the copy. Todo 60.
6. **A value that isn't a thing** (`{ "amount": 3 }`, a list of words) is an attribute of its JSON text; an
   empty list holds nothing and is no attribute.

Measured (`bun run bench`, before and after): where nothing is held, the difference takes the old path,
after one more read of each document's text; the largest shared case went from 113 to 123 ms a write, the
rest within a few percent. Where things are held, each is told by itself.

Seen: aisles, as one change (`examples/blank/aisles.ts`), on blank with lists: an item put in an aisle by
its name, ticked and renamed where it stands, read and edited by an agent.

## When

After mend 1b. 1b's files are `src/a-view.ts`, `src/lightsail-doc.ts` and `src/page.css`; this needs
`hear` and the `write` listener in `src/lightsail-doc.ts`. Two changes to how a document's element
hears, written at once by different hands, is the conflict to avoid. And 1b's frame is where the
example should first be seen: a change that nests, tried on the copy, drawn in the frame.

## Beside it, from the same conversation (not part of this)

- **A name is defined once.** A changed `.js` loads every page again (todos 46 and 52). `define` could
  name a thin element that stays, and hands on to whatever was written last: a change redraws, and
  nothing is loaded again.
- **The class is not the least a component can be.** Most of lists' elements are a display and "put
  these attributes in those parts". A component that is a display and a look, drawn by one element of
  lightsail's, with a script only where something is done, would run nothing, need no reload, and ask
  less of whoever approves it. With slots, more of them would be just that.
- **Shadow DOM is paid for in the stylesheet.** Light DOM with `@scope` may keep enough apart, for less.
