# The query: docs in SQL

## Contents

- [An app's SQL file](#an-apps-sql-file)
- [Who sees what](#who-sees-what)
- [A doc's view](#a-docs-view)
- [A thing's fields](#a-things-fields)
- [Things inside things](#things-inside-things)
- [Speed](#speed)

Shown working in `examples/northwind/northwind.sql`. The smallest is `examples/lists/lists.sql`.

## An app's SQL file

`members()` runs it at every start, so everything in it must be able to run twice:

- Tables and indexes are `create … if not exists`.
- Every `doc_` view is dropped by lightsail before this file runs, its triggers with it, so say each again here.
  Any other view is dropped first (`drop view if exists sees;`), and its triggers made again after it. A trigger
  on a table (Northwind's `member_employee`) is dropped by name.
- A change to a table that already holds rows is a step, run once by the server, never this file.

A rule a row must keep is a named check on its table. Its name is the refusal's words:

```sql
price integer not null default 0 constraint "a price can't be negative" check (price >= 0),
```

Only a check's name and a trigger's `raise` reach the person. A `not null`, `unique` or foreign key that fails
says only "that couldn't be written". So say "needs a name" as a check
(`check (name is not null and trim(name) <> '')`), and "already here" in the trigger.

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

Each doc's query is a view of its own, named `doc_` and the first word of its name (its what): `orders` is
`doc_orders`, and `order/10248`, `order/10249`… are all `doc_order`. Its columns are a who, the doc's what, the
kind, the key (`id` in the code, todo 91), and the fields as JSON (`body` in the code, todo 91); several kinds are
branches, `union all`. lightsail joins every `doc_` view into one, `document`, at each start: never make
`document` yourself.

```sql
create view doc_orders (who, doc, kind, id, body) as
select * from (
  select s.who, 'orders', 'an-order', o.id, json_object('company', o.company, 'total', o.total)
  from sees s join an_order o on o.employee = s.employee order by o.id desc
);

create view doc_order (who, doc, kind, id, body) as
select r.who, 'order/' || o.id, 'the-order', o.id, json_object(…, 'us', r.us, 'open', r.us and o.shipped is null)
  from order_reader r join orders o on o.id = r.ord
union all
…;
```

- A doc's what is its route: `order/10248` opens at `#/order/10248`.
- A list and a thing's own are two docs, and a thing can be in both: an order is in `orders` and in
  `customer/VINET`. Say it alike in each, and a write to it is heard in both.
- A list in order is a subquery with its own `order by`, as `orders` is above.
- Who's in is the doc `members`: lightsail says it as `doc_members`, from the view `members`. To say more of each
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
  acts as that attribute: Northwind's `title` shows as a tooltip (not yet: todo 76).

## Things inside things

A thing that holds others says them in its fields, as a list of things:

```sql
select u.who, 'products', 'a-category', c.id,
  json_object('name', c.name, 'products', (select json_group_array(json_object('kind', 'a-product',
    'id', p.id, 'body', json(p.body))) from a_product p where p.category = c.id))
from us u join category c
union all
select u.who, 'products', 'a-product', p.id, p.body from us u join a_product p
```

- Each thing held is a row of the doc too, so a write finds it.
- Say it exactly as its own row does. Northwind uses one view, `a_product`, for both. If they differ, the page
  shows whichever came first, and an assembly that does so fails its trial.
- Wrap fields that come from a subquery in `json(…)`, or they arrive as text.

## Speed

A doc is asked for one who at a time. Someone with three or more docs open is asked for all of them at once. So
each branch must be quick for one `who` alone:

- Let `who` reach the tables by joins, so each branch reads only that person's rows.
- Type the columns that hold keys `integer`, and index what the view joins by (Northwind's `orders_employee`).
- Make a part the view uses twice a view of its own, not a `with`. A view is read for one who alone; a `with`
  used twice is built whole.
- `bun run bench` shows what a write costs.
