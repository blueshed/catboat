# The lightsail specification

> The dom is build from a sql query and displayed by a web component, while a websocket keeps the dom upto date
> and the web component listens for and reflects those changes.
>
> — Peter, 10 December 2026

lightsail is one loop of twelve phases. From the query on, they are named as Peter's film names its chambers
(`lightsail-light-movie.html`, kept with his films, not in this repo), but for four: the film's "the change" is the write, its "the
view, again" is the query, again, its "the difference" is the delta, and its "the notification" is the publish.
The loop starts at the subscribe, which the publish answers, and turns on the query. Each phase takes what the
phase before it gives, and gives what the phase after it takes. This page says what each takes and gives, in the
words below. How each is built today is [the guide](guide.md); what an app writes is
[the skill](../.claude/skills/lightsail/SKILL.md).

## The rule

- A phase takes only what the phase before it gives.
- A phase may be made quicker, made right where it was wrong, or let take more than it did.
  What it gives stays what it gave, or more: never less, never different.
- Nothing done to a phase asks an earlier phase, or the app, for anything it doesn't already give.
- An app says each thing once: its queries, its triggers and the rules on its tables, and its web components.
  Nothing else is asked of it.

Each todo in `todo.jsonl` names its phase (`phase`). A todo's direction is held to this page before it is built.

## Words

> If we overlap browser terms or sql terms we need to be distinct so that we can understand what we are talking
> about. First law of language - distinct!
>
> — Peter, 11 December 2026

A word of SQL's, the browser's or Bun's means here only what it means there. lightsail's own words are none of
theirs.

**lightsail's own**

| Word      | Is                                                                                                          | Not                        |
| --------- | ----------------------------------------------------------------------------------------------------------- | -------------------------- |
| doc       | a query answered for one who and one what: its things, as JSON. Two people with one what open have two docs | the browser's `document`   |
| what      | a doc's name, `order/10248`: its query's word, then which one                                               |                            |
| who       | the person a link says someone is                                                                           |                            |
| thing     | one item of a doc: a kind, a key and its fields                                                             |                            |
| kind      | what sort of thing it is, and its element's name                                                            | a type                     |
| key       | which one of its kind it is                                                                                 | HTML's `id`                |
| fields    | what a thing says, as JSON: words, a number, a bag of pairs, a thing, or a list of things                   | `<body>`, a request's body |
| top       | the things of a doc that nothing in it holds                                                                |                            |
| secret    | what seals links in the store, kept where the store isn't (`LINK_KEY`)                                      | a key                      |
| rev       | the hash of a doc's JSON                                                                                    |                            |
| the write | a person's edit of a thing: some of its fields, or `null` to take it away                                   | `document.write()`         |
| the delta | what is needed to put a doc someone has open back in sync with its query                                    | a difference               |
| store     | an app's SQLite file                                                                                        | a database                 |
| step      | a change to the store's tables, run once and kept with its record                                           | a migration                |
| code      | an app's page, SQL, steps, web components, stylesheets and skill, kept in the store                         | views                      |
| approve   | what only a person does, to make code everyone's                                                            | accept                     |

**Still to be named** (Peter's to choose)

| What it is                                                                                | Word now | Clashes with                | Proposed    |
| ----------------------------------------------------------------------------------------- | -------- | --------------------------- | ----------- |
| code written together as one: drafted, tried on a copy of the store, approved, taken back | a change | the browser's `change`      | a revision  |
| one named piece of it, `lists.css`                                                        | a view   | SQL's view; HTML `<source>` |             |
| what lets someone in, and says who they are                                               | a link   | `<a>`, `<link>`             | a pass      |
| lightsail's own TypeScript and SQL                                                        | the code | an app's code, above        | the library |

**Borrowed, in their owner's sense**

- SQL's: the query (the `select` a doc's `doc_` view holds), a view, a table, a trigger, a row.
- The browser's: the page (in JavaScript, `document`), the DOM, an element, an attribute, a web component, a shadow
  root, a part, a stylesheet, an input, an event.
- Bun's: the websocket, a message, subscribe, publish, a topic.

lightsail itself still says `id` and `body`, `key` for the secret, and `document` for the view joining every doc's (todo 91),
and `views` (todo 90).

## The loop

![lightsail, phase by phase: the twelve phases, and the open todos on each](spec.svg)

| #   | Phase                    | `phase`           | Takes                                                  | Gives                                                                                                                    |
| --- | ------------------------ | ----------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 1   | The subscribe            | `subscribe`       | a page naming its docs, for the who its link says      | the who and each what, for the query; and the page's websocket subscribed to each doc                                    |
| 2   | The query                | `query`           | a who and a what                                       | the doc: its things, each a kind, a key and its fields, as JSON, in order                                                |
| 3   | Its JSON                 | `json`            | the query's answer                                     | the doc's top, each thing holding its own in its fields                                                                  |
| 4   | The DOM                  | `dom`             | the JSON                                               | an element for each thing: named by its kind, its key `key`, its fields attributes, what it holds its children, in order |
| 5   | The web component        | `component`       | its element: attributes and children                   | what a person sees and uses, drawn in its own shadow root, styled by its parts                                           |
| 6   | The write                | `write`           | a person's action on a component                       | a `write` event: some of its fields, or `null`; the doc's element makes it a message by the thing's kind and key         |
| 7   | The websocket            | `socket`          | the message: what, kind, key and fields                | the message at the server, as the who the page's link says; and back, whatever is published to the page                  |
| 8   | The query, again         | `query-again`     | the message, and its who                               | the tables changed, or a refusal in the app's own words                                                                  |
| 9   | The delta                | `delta`           | the docs people have open, and what each was last sent | for each doc: the things new, changed and gone                                                                           |
| 10  | The publish              | `publish`         | the delta                                              | to each page subscribed to the doc: a message for each thing, all its fields, or `null` when it has gone                 |
| 11  | The DOM change           | `dom-change`      | those messages                                         | the same elements, changed in place: added, their attributes and children set, or removed                                |
| 12  | The web component, again | `component-again` | its attributes and children changed                    | drawn again, once for all that changed together, leaving an input someone is in until they leave it                      |

### 1. The subscribe

A page names the docs it shows. It arrives with each of them filled, phases 2 to 4 run on the server for the who
its link says, and each carries its `rev`. Its websocket then subscribes to each doc, a topic of Bun's own: from
then on whatever is published to it reaches that page. A `rev` that still matches is sent nothing more. Leaving a
doc, or closing the websocket, unsubscribes it.

### 2. The query

The query is the only place an app says what is in a doc, who may see it, and in what order. Asked for one who and
one what, it answers that doc's things as JSON.

### 3. Its JSON

A thing held inside another is said in its holder's fields, and is also a thing of the doc in its own right, so a
write finds it by its kind and key. The doc's top is the things nothing holds. The JSON's text is what is
compared, hashed and published: nothing else stands for it.

### 4. The DOM

One mapping makes elements from the JSON, on the server for the page that arrives filled and on the page for each
message published. A field that is words or a number is an attribute; one that is a thing, or a list of them, is
children; any other is an attribute of its JSON text. A kind that isn't a custom element's name makes no element,
and a field named as a handler (`on…`) makes no attribute.

### 5. The web component

An app's own element draws its thing from its attributes, in its own shadow root, named by parts that a
stylesheet styles. What it holds shows where its display has a `<slot>`. It never writes to the server itself.

### 6. The write

A component asks for a write by a `write` event: the fields to change, or `null` to take the thing away. The doc's
element it is in hears the event, and makes the message from the thing's kind, its `key`, and the doc's what. An
add is asked of the doc's element itself, with no key.

### 7. The websocket

One websocket carries all of a page's docs, both ways, a message at a time. Who the page is for comes from its
link, asked again at every message. A page that is lost tries again, and subscribes to its docs again (1); one
whose link opens nothing is told so in words and tries no more.

### 8. The query, again

A write goes back through the same doc's query, as an insert, update or delete on its view. Its triggers say what
the write means beneath it, and refuse in the app's words; a rule a row must keep is on its table, and refuses by
its name. A write that changes nothing is answered so, and goes no further.

### 9. The delta

The delta is what is needed to put a doc someone has open back in sync with its query (Peter: "the change
necessary to put the state of the doc back in sync"). After a write, each doc someone has open that the write
could have changed is asked again by its query, and its JSON compared with what was last sent. Which docs a write
could have changed is known from the queries and their JSON alone.

### 10. The publish

A doc's delta is published to the doc, the topic each page that subscribed to it (1) is on, and to no other: a
thing whole, or gone. The topic is the doc, its who as well as its what, because the query answers each who as
they may see it. A thing held inside another is published where it stands. Where a new thing stands among the
others, as its query orders them (2), and the doc's `rev` after the delta, are what the publish may give more of
(todos 68 and 75): each is known from the query, and neither is asked of the app.

### 11. The DOM change

A message changes the elements of its thing wherever they stand in the doc: a new thing is added, a changed one
has its attributes and children set as the mapping (4) says, and one gone is removed. An attribute that says what
it said is not touched. A new thing at the doc's top is put at its end, until the publish says where it stands
(todo 68); a page whose websocket comes back empties its doc and is sent it whole, until it is put right by key in
place (todo 75).

### 12. The web component, again

A component told that its attributes changed draws once, after all that changed together. An input someone is
typing in keeps what they type until they leave it, and then shows what the doc says.

## Beside the loop

These take part in the loop at the phases named, and give no phase anything it doesn't already take.

- **Who and links** (`who`): a link says who someone is (1, 7); who may read is what the query answers (2), and
  who may write is what the triggers allow (8).
- **The door** (`door`): over HTTP, not the websocket, an agent reads a doc's JSON (2, 3), writes the same message
  straight to the query, again (8), and is answered with what was published (10).
- **Code kept in the store** (`code`): an app's code, changed while it runs: any of it written together, tried on
  a copy of the store, approved by a person, and taken back as one (2, 5, 8, 12); it is tried in a frame over the
  page's websocket (1, 7).
- **Files** (`files`): a field holds a file's name; a file is let out to whoever's doc holds it (2).
- **Routes** (`routes`): the page names the doc it opens (1).
- **Apps and process** (`apps`, `process`): the examples, the tests, the gate and deploying.
