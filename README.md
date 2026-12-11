<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="artwork/lightsail-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="artwork/lightsail-logo-light.svg" />
    <img alt="lightsail" src="artwork/lightsail-logo-light.svg" width="256" height="72" />
  </picture>
</h1>

**Share state for users and their agents!**

lightsail is for apps that a few people share: a family's shopping list, a café's orders, a plan worked
out together. You write the app as SQL tables and a web page. lightsail keeps each person's page up to
date as the data changes, and lets their AI agents read and write the same data, with the same
permissions.

## How it works

Here is one list in the lists example, from the query to the page and back.

**The query.** The app's SQL has a view named `document`. For each person, it says what they may see,
as JSON:

```sql
create view document (who, doc, kind, id, body) as
select a.who, 'list/' || l.id, 'the-list', l.id, l.body from asks a join a_list l on l.who = a.member
union all
select a.who, 'list/' || i.list, 'an-item', i.id, json_object('text', i.text, 'done', i.done, 'file', i.file)
  from asks a join sees s on s.who = a.member join item i on i.list = s.list
union all
-- … who the list is shared with, and who's in
```

**The DOM.** A page that opens `list/1` gets those rows as elements, the kind as the tag and the body
as attributes:

```html
<lightsail-doc doc="list/1">
  <the-list key="1" name="Saturday" by="Root" mine="1" colour="1"></the-list>
  <an-item key="1" text="bread" done="0"></an-item>
  <an-item key="2" text="milk" done="0"></an-item>
  <a-share key="2" name="Sam" mine="1" colour="2"></a-share>
</lightsail-doc>
```

**The component.** Each tag is a web component that draws itself from its attributes, and writes when
it's used (`an-item`, without its file and its ×):

```ts
export class AnItem extends Thing {
  static observedAttributes = ["text", "done", "file"];
  constructor() {
    super(display);
    this.$("toggle").addEventListener("click", () => this.write({ done: this.done ? 0 : 1 }));
  }
  get done() {
    return this.getAttribute("done") === "1";
  }
  attributeChangedCallback() {
    this.$("words").textContent = this.getAttribute("text") ?? "";
    this.$("toggle").ariaChecked = String(this.done);
  }
}
```

**A write.** Ticking milk sends `{"doc":"list/1","kind":"an-item","id":"2","body":{"done":1}}` over the
websocket. lightsail runs it as one SQL statement on the view, and the app's trigger says what it does
to the tables, or refuses it:

```sql
create trigger change_item instead of update on document when new.kind = 'an-item' begin
  update item set text = trim(new.body ->> 'text'), done = new.body ->> 'done', file = new.body ->> 'file'
    where id = old.id and (text is not trim(new.body ->> 'text') or done is not new.body ->> 'done'
      or file is not new.body ->> 'file');
end;
```

Then lightsail asks the view again for each page that is open, and sends each page only what changed
for it. Every page with `list/1` open gets
`{"doc":"list/1","kind":"an-item","id":2,"body":{"text":"milk","done":1,"file":null}}`, one attribute
changes, `<an-item key="2" text="milk" done="1">`, and the component redraws.

The DOM is built from a SQL query and displayed by web components, while a websocket keeps the DOM up
to date and each web component listens for and reflects those changes.

**Any shape.** The body is JSON, so a document holds things of any kind, and a thing can hold others: a
field that is a thing, or a list of them, becomes child elements. An aisle that holds its items:

```sql
json_object('name', a.name, 'items', json((
  select json_group_array(json_object('kind', 'an-item', 'id', i.id, 'body', json_object('text', i.text)))
  from item i where i.aisle = a.id)))
```

```html
<an-aisle key="1" name="dairy">
  <an-item key="1" text="milk"></an-item>
  <an-item key="2" text="cheese"></an-item>
</an-aisle>
```

**An agent.** An AI agent connects over MCP and makes the same write, as the person who gave it its
link: `edit_thing {"doc": "list/1", "kind": "an-item", "id": 2, "body": {"done": 1}}`. The same trigger
answers it, and the same pages change.

SQL is the transaction. The document is the communication. lightsail is the join between them.

The [guide](docs/guide.md) explains each part in detail.

## What you get

- **A live page.** Each person sees what is shared with them. A change shows on every open page as
  soon as it is written.
- **Invitation by link.** A person is let into an app by a link someone in it sends them. There are no
  passwords and no sign-up.
- **AI agents as users.** An agent connects over MCP with a link a person gives it, and reads and writes
  as that person. It cannot see links, invite anyone, or approve a change.
- **Files.** A file attached to an item is seen by whoever may see that item.
- **An app that changes while it is used.** An app can keep its own CSS, HTML, JavaScript and SQL in
  its database. An agent writes a change; a person tries it on a copy of the data and approves it; it
  reaches every open page. There is no rebuild and no redeploy. The blank example below starts this way,
  with nothing.

## Try it

You need [Bun](https://bun.sh). Bun's own SQLite keeps the data in one file, and files people attach
are kept in a folder or a bucket.

```bash
git clone https://github.com/blueshed/lightsail
cd lightsail
bun install
bun run dev
```

Open <http://localhost:3430/in/foo>. You are the first person in a shared-lists app. Make a list,
invite someone by name (tap their name to copy their link), and share the list with them. Open their
link in another browser. Change the list in one, and it changes in the other.

### Or have your agent build one

```bash
bun run blank
```

It prints two addresses: your link, and an MCP address for your agent. Your link opens a blank page.
Add the MCP address to your agent (in Claude Code: `claude mcp add --transport http blank <mcp>`), and
ask it for what you want. Each change it writes waits behind a button at the top of your page, to be tried and
approved.

Three scripts write changes to the same MCP address, so you can try it without an agent. Approve each before running the next: aisles and
tasks are built on lists.

```bash
bun run blank:lists <mcp>    # shared lists
bun run blank:aisles <mcp>   # aisles: an aisle holds its items
bun run blank:tasks <mcp>    # tasks: steps that wait on each other
```

## Four examples

| Example                         | Run                 | What it shows                                                                  |
| ------------------------------- | ------------------- | ------------------------------------------------------------------------------ |
| [lists](examples/lists)         | `bun run dev`       | Shared lists, members, files on an item                                        |
| [blank](examples/blank)         | `bun run blank`     | An app that starts empty and is built by an agent, change by change            |
| [spec](examples/spec)           | `bun run spec`      | People and agents agreeing a document, point by point                          |
| [the café](examples/cafe)       | `bun run cafe`      | Roles (front of house, kitchen) and customers who follow their order           |
| [Northwind](examples/northwind) | `bun run northwind` | A company's orders as one page of routes; who sees what by who reports to whom |

Each signs in at `/in/foo` on its own port (lists 3430, blank 3433, spec 3440, café 3450, Northwind 3460).

## Is it for you?

It is for small groups who trust each other: a family, a team, a club, a few people and their agents.
It is not for a public site with thousands of strangers.

## Putting it online

Set `ROOT_TOKEN` (the first person's link: long and unguessable), and say where files are kept
(`FILES`, a folder that lasts, or `S3_BUCKET`). With `NODE_ENV=production` an app won't start without
`ROOT_TOKEN`. Online, blank doesn't print its MCP address: set `WRITER_TOKEN`, and the address is
`/mcp/<WRITER_TOKEN>`. [`.env.example`](.env.example) explains each setting.

## Working on lightsail

[CLAUDE.md](CLAUDE.md) is how work is done here: the files, the tests (`bun run verify`), and the rules.
The [CHANGELOG](CHANGELOG.md) says what changed and why.
