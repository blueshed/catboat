# Writes and refusals

## Contents

- [A write](#a-write)
- [A trigger on its doc's view, per kind](#a-trigger-on-its-docs-view-per-kind)
- [Nothing changed](#nothing-changed)
- [Refusals in words](#refusals-in-words)

In catboat's repository, shown working in the triggers of `examples/northwind/northwind.sql`, tested in
`tests/northwind/story.test.ts`.

## A write

A write is an `insert` (add), `update` (edit) or `delete` (remove) on the doc's view (`doc_` + first word), by
`new.who` (insert) or `old.who` (update/delete). A person's who is their member id; an agent's is `agent/<id>`.
Never parse a who: join `asks (who, member, agent)` (`(select member from asks where who = new.who)`, `agent = 1`
for an agent).

- **Add**: no key. `new.fields` is the fields given.
- **Edit**: a key and either `fields` or an RFC 6902 `patch`. For `fields`, `new.fields` is the thing's old fields with
  those merged in (`json_patch`); a field given as `null` is taken out, so `new.fields ->> 'note'` is null. For `patch`,
  catboat applies the ops atomically to the stored row's fields before updating the view, so `new.fields` is the complete
  patched object (where `replace` with `null` keeps the key with JSON `null`, distinct from `remove`). Read every field
  from `new.fields`, and compare it with `old.fields`. The thing's key is `old.key`.
- **Remove**: a key and no fields.

An edit or a removal finds only a row the writer can read. An add has no row to find, so its trigger must check
the writer itself.

Test each rule as each writer. In an app of its own, through `s.write(who, { doc, kind, key, fields })`, before
there is a page. Grown from blank, an assembly's docs are only on the test copy and in Preview's frame until a
person approves it: then through the MCP endpoint (`add_thing`, `edit_thing`), as each writer would.

## A trigger on its doc's view, per kind

```sql
create trigger add_line instead of insert on doc_order
when new.doc like 'order/%' and new.kind = 'an-order-line'
  -- only for whoever may read the order: anyone else's write finds no trigger, and changes nothing
  and exists (select 1 from doc_order where who = new.who and doc = new.doc and kind = 'the-order') begin
  select raise(abort, 'only we change an order') where not exists (select 1 from us where who = new.who);
  select raise(abort, 'a shipped order is only read')
    from orders where id = cast(substr(new.doc, instr(new.doc, '/') + 1) as integer) and shipped is not null;
  select raise(abort, 'a discontinued product can''t be ordered')
    from product where id = new.fields ->> 'product' and discontinued;
  insert into order_line (ord, product, price, qty) …;
end;
```

- Put a trigger on its doc's own view (`doc_order`), and guard its `when` by kind. A write goes to its doc's view
  alone, so no other doc's triggers hear it. Where one view says several docs (`order/<id>` and a customer's
  `order`), guard by `new.doc` too, and extract the id with `substr(new.doc, instr(new.doc, '/') + 1)` rather than
  counting prefix characters by hand.
- Split the edits of one kind by the field that changed:
  `when … and new.fields ->> 'reports_to' is not old.fields ->> 'reports_to'` (Northwind's `change_employee`). When
  two triggers' `when` both hold, both run.
- A thing is removed only through the docs its delete trigger allows. Northwind's lines are removed only through
  `order/<id>`. Anywhere else the MCP endpoint returns "`an-order-line 11 isn't taken away through …`".
- In a subquery, name each column's table: `where l.ord = old.key`, never a bare `id`. SQLite reads a bare `id` as
  the nearest table's. The café's "void the order instead" counted the wrong rows that way.

## Nothing changed

A write that changes no row is refused as `nothing changed`, before anyone is asked. So an `update` in a trigger
says `is not` for each field it sets:

```sql
update product set price = new.fields ->> 'price', stock = new.fields ->> 'stock'
  where id = old.key and (price is not new.fields ->> 'price' or stock is not new.fields ->> 'stock');
```

At the MCP endpoint, an agent is told more exactly which nothing it was: no such doc, no such thing, or "it is already
so, or those fields are read, not written".

## Refusals in words

- Refuse with `select raise(abort, …) where …`, in the words the business would say; the second argument can be any
  SQL expression (`select raise(abort, name || ' is discontinued') from product where …`). The page and agent see it
  as written, so write for both.
- What a person may do is decided here, never in the page. The page hides what the fields say can't be. A refusal
  is for what slips past.
- Today is `date('now')`, in UTC, not the person's own day. A rule about today goes in a trigger, because a check
  can't call `date('now')`.
- An assembly's rules are its SQL alone. In an app of its own, where SQL can't do it alone (a change to the database's
  shape), `s.around((me, write, run, db) => …)` wraps each write, and `throw new No("…")` refuses in words (`No` is
  from `catboat`). Read and write on the `db` it is given: on a snapshot-backed database that is the staging copy,
  and an outer handle is not the one that is saved.
