# The query: docs in SQL

## Contents

- [A doc is a view](#a-doc-is-a-view)
- [Who is asking](#who-is-asking)
- [Tables](#tables)
- [A thing's fields](#a-things-fields)
- [Things inside things](#things-inside-things)
- [Members](#members)
- [Dates and times](#dates-and-times)
- [Files](#files)
- [Speed](#speed)

In catboat's repository, this is shown working in `examples/northwind/northwind.migration.sql`, and the smallest is
`examples/lists/lists.migration.sql`. An app of its own is its migrations, its tables, views and triggers together:
`app(db, { lists: migration })` runs each once on a database, and a change is another (server.md, Migrations). It has no view
`approvers` unless it has assemblies: for the owner alone, ask `a.member = 1`. `bun run bench` says what a write costs.

## A doc is a view

Each doc is read from a view named `doc_` and the first word of the doc's name. `orders` is `doc_orders`. `order/1`,
`order/2` and the rest are all `doc_order`. Its columns are `who`, `doc`, `kind`, `key` and `fields`, a JSON object. A row
is one thing, for one person who may see it.

```sql
create view doc_orders (who, doc, kind, key, fields, sort) as
select s.who, 'orders', 'an-order', o.id, json_object('company', o.company, 'total', o.total), -o.id
  from sees s join orders o on o.id = s.ord;

create view doc_order (who, doc, kind, key, fields) as
select s.who, 'order/' || o.id, 'the-order', o.id, json_object('company', o.company, 'open', o.shipped is null)
  from sees s join orders o on o.id = s.ord
union all
select s.who, 'order/' || l.ord, 'a-line', l.id, json_object('product', p.name, 'qty', l.qty)
  from sees s join line l on l.ord = s.ord join product p on p.id = l.product;
```

- A list and each thing's own page are two docs. A thing may be in both: say it alike in each.
- Several kinds in one doc are branches of a `union all`.
- A sixth column, `sort`, orders the doc. Without it the order is whatever the query gives.
- A `kind` has a hyphen in it: `a-list`, not `list`. A `key` is a number or text.
- A doc that is one thing alone has a fixed key, as `1`.
- Never make a view called `docs`: catboat makes it, from all of these.

## Who is asking

`asks (who, member, agent)` has a row for each who that may ask. A person's `who` is their member id. An agent has a `who`
of its own, `agent` 1, and the `member` it works for. Join `asks` in every doc, never `member`, so that an agent sees what
its member sees. Never take a `who` apart.

Everyone sees everything:

```sql
from asks a join job j
```

You see your own, and those shared with you:

```sql
create view sees (who, ord) as
select a.who, o.id from asks a join orders o on o.by = a.member
union
select a.who, s.ord from asks a join share s on s.member = a.member;
```

Say who sees what once, in a view like `sees`, and join it in every branch.

## Tables

- `id integer primary key`, and `integer` for every column that holds a key. Index what a view joins by.
- A rule about a row is a named `check` on its table. The name is what the person is told:
  `price integer constraint "a price can't be negative" check (price >= 0)`.
- Leave `not null` off a column whose check says it is needed, as SQLite looks at `not null` first, and a failed `not null`,
  `unique` or foreign key tells the person only "that couldn't be written":
  `name text constraint "it needs a name" check (name is not null and trim(name) <> '')`. Refuse a duplicate in the
  trigger (`writes`).
- Foreign keys are enforced. Say what becomes of a member's rows when the member is removed: `references member on delete
cascade` takes them too, `on delete set null` leaves them nobody's. With neither, a member who has rows can't be removed.
- Keep money in whole cents. The page shows it as money.

## A thing's fields

- Say what the page needs to draw the thing, and what tells it what this person may do: `'mine', iif(o.by = a.member, 1, null)`.
- A truth is `1` or `0`, or `iif(x, 1, null)`: a field that is `null` has no attribute on the page, and an agent reads `null`.
- A count, a sum, or a name beside a key is worked out here, and never written.
- A name has letters, digits, `_` and `-`, and starts with a letter. On the page each is a lower-case attribute,
  `data-<field>`.

## Things inside things

A thing holds others by naming their `kind` and `key` in one of its fields. Each held thing is a row of the same doc too.

```sql
select a.who, 'menu', 'a-course', c.id, json_object('name', c.name, 'dishes', json((
    select json_group_array(json_object('kind', 'a-dish', 'key', d.id)) from dish d where d.course = c.id)))
  from asks a join course c
union all
select a.who, 'menu', 'a-dish', d.id, json_object('name', d.name) from asks a join dish d
```

- The held thing's fields come from its own row. A reference that matches no row is left out.
- Put `json(…)` around the subquery, and around JSON you read from a view of your own, or it arrives as text.
- The keys must be alike: `1` is not `"1"`.
- The holder's element shows them through a `<slot>` (`elements`).
- A list of plain values (`json_group_array(t.name)`) is a field like any other, and arrives as JSON text.

## Members

- `member (id, name, inviter, agent)` is the table: everyone who has been invited, whether or not they have come yet.
  `agent` is 1 for a member that is itself an agent, and 0 for a person. The owner is member 1, called "Root" until they
  are renamed.
- To list people, as who hasn't voted, join both: `from asks a join member m on m.agent = 0`.
- `approvers (member)` is who may approve changes: the owner, unless the app says otherwise. For "only I may", where your
  person is the owner, ask it. Otherwise look for `me` in the `members` doc, and use that member's id.
- The doc `members` has an `a-member` for each: `name`, `me`, `colour` (1 to 6), `by` (who invited them), `agent` and
  `present` (1, or `null`). It has an `a-link` too for each of the reader's own agents: take the people by their kind, not
  every child of the doc. Each changes their own name at the top right, in the members' panel.
- To say more of each member there, define your own `doc_members` over the view `members` — inviting and renaming still work.
  In a first migration in code, `doc_members` isn't there yet; in Blank, default `doc_members` already exists, so inspect
  `code`'s live `a-view` `doc_members` first (preserving any custom fields or rules already there) and drop it before
  recreating:
  `drop view if exists doc_members; create view doc_members as select who, doc, kind, key, iif(kind = 'a-member', json_patch(fields, json_object('boats', (select count(*) from boat where by = key))), fields) fields from members;`

## Dates and times

- `date('now')` is today in UTC, which may not be your person's today. A doc that reads the clock, itself or
  through a view, is asked again each minute.
- Keep when something happens as the person says it, `2026-07-04T18:30`, which is what `<input type="datetime-local">`
  gives, and show that. Where a rule depends on the moment (no joining once it has begun), have the page send the moment
  too, `new Date(local).toISOString()`, and compare that with `strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`.

## Files

A field that holds `file:…` names a file, readable by whoever has a doc that says it. Said to the who `anyone`, in a doc of
its own, it is public: `select 'anyone', 'public', 'a-leaflet', id, json_object('file', file) from leaflet` is opened at
`/file/<file:…>?doc=public` with no link.

## Speed

- Each branch must be quick for one `who` alone: reach the rows by joins from `asks`.
- Never put `limit` on a doc's rows, as many people's may be asked together. To say the last 50 of a log:
  `where l.id >= coalesce((select id from line order by id desc limit 1 offset 49), 0)`.
- What is asked twice is a view of its own, not a `with`.
- Keep long words out of a field that changes often. A change sends only the fields that changed, each whole.
- The trial says which docs read every row of a table. For a small table that is no fault. For one that grows, it wants an
  index.
