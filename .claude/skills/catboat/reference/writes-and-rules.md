# Writes and refusals

## Contents

- [A write](#a-write)
- [Who may](#who-may)
- [Say what is refused](#say-what-is-refused)
- [Nothing changed](#nothing-changed)
- [Undo](#undo)
- [Two people at once](#two-people-at-once)
- [Trying the rules](#trying-the-rules)

In catboat's repository, this is shown working in the triggers of `examples/northwind/northwind.migration.sql`, tested in
`tests/northwind/story.test.ts`. There, test each rule as each writer with `await s.write(who, { doc, kind, key, fields })` before
there is a page. Where SQL can't make a rule alone, `s.around((me, write, run, db) => …)` wraps each write, and `throw new
No("…")` refuses in words; read and write on the `db` it is given, which on a snapshot store is the copy that is saved. On PostgreSQL it is the
store's `around`, given its transaction. An app without assemblies has no
view `approvers`: below, for the owner alone, ask `member = 1`.

## A write

A write to a doc is an `insert`, `update` or `delete` on its view, and an `instead of` trigger says what it means. A page
and an agent write the same way, so a rule is written once, here.

| | It has | The trigger reads |
| --- | --- | --- |
| add | no key | `new.who`, `new.doc`, `new.kind`, `new.fields` |
| edit | a key, and some fields | `new.fields`: the old fields with the new ones put in. `old.key`, `old.fields` |
| remove | a key | `old.who`, `old.doc`, `old.kind`, `old.key` |

```sql
create trigger add_line instead of insert on doc_order when new.kind = 'a-line' begin
  select raise(abort, 'that order isn''t yours to change')
    where not exists (select 1 from sees s where s.who = new.who and 'order/' || s.ord = new.doc);
  select raise(abort, 'a shipped order can''t be changed')
    from orders o where 'order/' || o.id = new.doc and o.shipped is not null;
  insert into line (ord, product, qty)
    select o.id, new.fields ->> 'product', new.fields ->> 'qty' from orders o where 'order/' || o.id = new.doc;
end;
```

- One trigger for each kind and each verb, with `when new.kind = '…'` (`old.kind` to remove). Where two hold, both run.
- An edit or a removal reaches only a thing the writer can read. An add has no such check: its trigger must ask whether
  this writer may add here.
- Find what a doc is about as above, by building the name and comparing. `order/1x` then names nothing.
- A field given as `null` is taken out, and reads as `null`. Use only the fields the writer may set, and ignore the rest.
- A kind with no trigger for a verb refuses it. A thing may be added with no fields, where its trigger needs none.
- In a subquery, say each column's table: `where l.ord = old.key`. A bare `id` may be the wrong table's.

## Who may

Only who added it. Put this first in the edit's trigger (with `new.who`) and the removal's:

```sql
select raise(abort, 'only who added a job takes it away')
  where not exists (select 1 from job j join asks a on a.member = j.by where j.id = old.key and a.who = old.who);
```

One takes it, and only they give it up. The page writes `{ mine: 1 }` or `{ mine: 0 }`, and the view says `mine` of whose it is:

```sql
create trigger bring_dish instead of update on doc_menu when new.kind = 'a-dish' begin
  select raise(abort, 'someone else is bringing that')
    from dish d join asks a on a.who = new.who where d.id = old.key and d.bringer <> a.member;
  update dish set bringer = iif(new.fields ->> 'mine' = 1, (select member from asks where who = new.who), null)
    where id = old.key and (bringer is not null) <> (new.fields ->> 'mine' is 1);
end;
```

Only the owner of the app:

```sql
select raise(abort, 'only the club''s captain adds an outing')
  where not exists (select 1 from asks a join approvers p on p.member = a.member where a.who = new.who);
```

People, and not their agents:

```sql
select raise(abort, 'a person says yes to this, not their agent')
  where (select agent from asks where who = new.who) = 1;
```

An agent may do what its member may, unless you refuse it so. Say in the thing's fields what this person may do (`mine`),
so that the page hides what would be refused. The refusal is for what slips past.

## Say what is refused

`raise(abort, '…')` and the name of a `check` are what the person or the agent reads. Use the words the people of the app
would use. The words may be worked out: `select raise(abort, name || ' is taken') from seat where …`. A write that is
refused changes nothing, in any table.

Something already there is refused here too, as a `unique` alone gives no words:

```sql
select raise(abort, 'that dish is on the menu already')
  where exists (select 1 from dish d where d.name = trim(new.fields ->> 'name'));
```

## Nothing changed

A write that changes no row is refused, as `nothing changed`. So an `update` must leave alone a row that is already as asked:

```sql
update product set price = new.fields ->> 'price', stock = new.fields ->> 'stock'
  where id = old.key and (price is not new.fields ->> 'price' or stock is not new.fields ->> 'stock');
```

The trigger runs first, so where it refuses, its words are what is said. An edit may also make the row it is the first to need:

```sql
insert into coat (member, below) select old.key, new.fields ->> 'below' where true
  on conflict (member) do update set below = excluded.below where below is not excluded.below;
```

## Undo

A person may undo what they and their agents did. An undo writes the opposite through these same triggers, as that person, so
what a trigger refuses stays done. To make a step final, as the closing of a vote, refuse every edit of what is closed.

A rule that must hold whichever doc a row is changed by goes in a trigger on its table: `before update on vote`.

## Two people at once

Writes happen one after another, and each trigger sees what the last one left. So check again in the trigger what the page
showed: the seat was free when it was drawn, and may not be now. Where order decides (first come, a waiting list), keep the
rows and work the order out from their ids, and nothing needs moving when somebody leaves:

```sql
create view place (id, outing, member, n) as
select id, outing, member, row_number() over (partition by outing order by id) from seat;
```

Those with `n` up to the number of seats are in, and the rest are waiting. Someone who taps for the last seat a moment too late
would then be waiting, unasked. So have the page write which of the two it offered, and refuse a seat that has gone.

## Trying the rules

The trial runs your SQL. It doesn't write as anyone, so a trigger's mistake shows only when it is used. Read each through
as each writer: who added it, someone else, the owner, an agent. In Preview, with its `trial` ID, you can write as
yourself. What one person's write does for another is seen once it is live.
