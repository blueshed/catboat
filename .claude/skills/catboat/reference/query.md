# The query: docs in SQL

## Contents

- [An app's SQL file](#an-apps-sql-file)
- [Who sees what](#who-sees-what)
- [A doc's view](#a-docs-view)
- [A thing's fields](#a-things-fields)
- [Things inside things](#things-inside-things)
- [Speed](#speed)

In catboat's repository, shown working in `examples/northwind/northwind.sql`. The smallest is
`examples/lists/lists.sql`.

## An app's SQL file

`members()` runs it at every start, so everything in it must be able to run twice:

- Tables and indexes are `create … if not exists`.
- catboat drops every view and trigger before this file runs, so define each again here (an undone assembly's go
  with it). Tables and their rows stay.
- A change to a table that already holds rows is a step, run once by the server, never this file.

A rule a row must keep is a named check on its table. Its name is the refusal's words:

```sql
price integer not null default 0 constraint "a price can't be negative" check (price >= 0),
```

Only a check's name and a trigger's `raise` reach the person; a failing `not null`, `unique` or foreign key says
only "that couldn't be written". So guard a missing name with a named check alone — leave `not null` off the
column, as SQLite checks it first (`name text constraint "needs a name" check (name is not null and trim(name) <> '')`)
— and "already here" in the trigger.

Keep money as whole cents and a discount as a whole percent. The page turns them into dollars.

## Who sees what

Who sees what is a view of its own, said in one sentence. Every doc's branch joins it:

```sql
-- you see the orders taken by you or by anyone below you
create view sees (who, employee) as
select a.who, b.employee from asks a join staff s on s.member = a.member join below b on b.boss = s.employee;
```

Join `asks`, never `member`, so an agent sees what its member sees.

## A doc's view

Each doc's query is a view of its own, named `doc_` and the first word of its name: `orders` is
`doc_orders`, and `order/10248`, `order/10249`… are all `doc_order`. Its columns are `who`, `doc`, `kind`, `key`
and JSON `fields`; several kinds are `union all` branches. catboat joins every `doc_` view into `docs` at each
start: never make `docs` yourself.

```sql
create view doc_orders (who, doc, kind, key, fields) as
select * from (
  select s.who, 'orders', 'an-order', o.id, json_object('company', o.company, 'total', o.total)
  from sees s join an_order o on o.employee = s.employee order by o.id desc
);

create view doc_order (who, doc, kind, key, fields) as
select r.who, 'order/' || o.id, 'the-order', o.id, json_object(…, 'us', r.us, 'open', r.us and o.shipped is null)
  from order_reader r join orders o on o.id = r.ord
union all
…;
```

- A doc's name is its route: `order/10248` opens at `#/order/10248`.
- A list and a thing's own are two docs, and a thing can be in both: an order is in `orders` and in
  `customer/VINET`. Say it alike in each, and a write to it is heard in both.
- Order a list in a subquery (`orders` above), or add a sixth column `sort`: the doc opens and fills in `sort` order
  across branches, and a thing whose `sort` changes moves on the page. Without `sort`, order is whatever the branches give.
- A file a doc says to `anyone` is public: with a `doc_public` of `select 'anyone', 'public', 'a-leaflet', id,
  json_object('file', file) from leaflet`, whoever has the address `/file/<its name, without file:>?doc=public` opens
  it, with no link. No member sees that doc: say the address in one of theirs.
- Who's in is the doc `members`: catboat says it as `doc_members`, from the view `members`. To say more of each
  member, make your own `doc_members` reading `members`: Northwind's adds each member's `employee` and `boss` with
  `json_patch`.

## A thing's fields

- A thing's fields say what the page needs to draw and what a trigger needs to decide. Northwind's `us` (one of
  our staff) and `open` (ours, and not shipped) say whether an order can be changed, and by whom.
- A truth is `1` or `0`: `r.us and o.shipped is null`. Use `iif(x, 1, null)` to leave a field out instead.
- A sum, a count, or a name beside a key is read, never written. Say it in the fields, and write what it comes
  from.
- Name a field plainly (`ship_via`). The page drops a field named as a handler, `on` and letters only (`onclick`):
  Northwind's `on_order` reaches its element. The page also drops a field called `key`, because `key` is the
  thing's key.
- Don't name a field after an HTML attribute (`title`, `hidden`, `style`, `slot`, `inert`). On the element it
  acts as that attribute, and stays so: Northwind's `title` shows as a tooltip.

## Things inside things

A thing that holds others says them in its fields, as a list of things:

```sql
select u.who, 'products', 'a-category', c.id,
  json_object('name', c.name, 'products', (select json_group_array(json_object('kind', 'a-product',
    'key', p.id, 'fields', json(p.fields))) from a_product p where p.category = c.id))
from us u join category c
union all
select u.who, 'products', 'a-product', p.id, p.fields from us u join a_product p
```

- Each thing held is a row of the doc too, so a write finds it.
- Say it exactly as its own row does. Northwind uses one view, `a_product`, for both. If they differ, the page
  shows whichever came first, and an assembly that does so fails its trial.
- Wrap fields that come from a subquery in `json(…)`, or they arrive as text.

## Speed

A view is asked for every open doc of it together, or for each alone, whichever has cost less: so
each branch must be quick for one `who` alone, and is never cut by `limit`, which would cut across them:

- Let `who` reach the tables by joins, so each branch reads only that person's rows.
- Type the columns that hold keys `integer`, and index what the view joins by (Northwind's `orders_employee`).
- Make what the view reads twice a view of its own, not a `with`. A view is read for one who alone; a `with`
  used twice is built whole.
- An assembly's `tried` says what a write to each of its tables costs, on the copy.

In catboat's repository, `bun run bench` says what a write costs.
