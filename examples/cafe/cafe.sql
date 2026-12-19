-- The café: views and triggers remade at every start (its tables are created once from cafe.tables.sql).
-- Who's in, and their links, are catboat's (`members`). A member's role is what their invitation said
-- (`said`: front, kitchen), read as `staff`.

-- A who is a bearer: a member's own link, a member's agent link, or an order's own link (not a member).
create view link (token, who, agent) as
select token, who, agent from member_links
union all
select token, 'order/' || id, 0 from orders;

-- A member with their roles: each 0 unless their invitation said otherwise.
create view staff (id, name, front, kitchen, inviter) as
select id, name, iif(json_type(said, '$.front') is null, 0, said ->> 'front'),
  iif(json_type(said, '$.kitchen') is null, 0, said ->> 'kitchen'), inviter from member;

-- Only front of house invites, and whoever is invited has a role.
create trigger member_role before insert on member begin
  select raise(abort, 'only front of house invites')
    where new.inviter is not null and not exists (select 1 from staff where id = new.inviter and front);
  select raise(abort, 'a member has a role') from (
    select iif(json_type(new.said, '$.front') is null, 0, new.said ->> 'front') front,
      iif(json_type(new.said, '$.kitchen') is null, 0, new.said ->> 'kitchen') kitchen
  ) where typeof(front) is not 'integer' or front not in (0, 1) or typeof(kitchen) is not 'integer'
    or kitchen not in (0, 1) or not (front or kitchen);
end;

-- An order's summary, shared across `orders`, `order/<id>`, and the customer's `order`.
create view an_order (id, label, status, total, dishes, path) as
select o.id, o.label, o.status,
  coalesce((select sum(l.qty * l.price) from order_line l where l.ord = o.id), 0),
  coalesce((select sum(l.qty) from order_line l where l.ord = o.id), 0),
  '/order?link=' || decrypt(o.token)
from orders o;

-- Each doc is a view of its own.
-- menu: front of house and kitchen both read and write it
create view doc_menu (who, doc, kind, key, fields) as
select a.who, 'menu', 'a-dish', d.id, json_object('name', d.name, 'price', d.price, 'count', d.count)
  from asks a join staff m on m.id = a.member join dish d where m.front or m.kitchen;

-- orders: front of house sees orders not yet paid or void
create view doc_orders (who, doc, kind, key, fields) as
select a.who, 'orders', 'an-order', o.id,
  json_object('label', o.label, 'status', o.status, 'total', o.total, 'dishes', o.dishes, 'path', iif(a.agent, null, o.path))
  from asks a join staff m on m.id = a.member join an_order o where m.front and o.status not in ('paid', 'void');

-- order/<id>: front of house works one order
create view doc_order (who, doc, kind, key, fields) as
select a.who, 'order/' || o.id, 'the-order', o.id,
  json_object('label', o.label, 'status', o.status, 'total', o.total, 'path', iif(a.agent, null, o.path))
  from asks a join staff m on m.id = a.member join an_order o where m.front
union all
select a.who, 'order/' || l.ord, 'an-order-line', l.id,
  json_object('dish', l.dish, 'name', l.name, 'qty', l.qty, 'price', l.price, 'subtotal', l.qty * l.price)
  from asks a join staff m on m.id = a.member join order_line l where m.front
union all
-- order: the customer sees only their own order (without its path), read-only
select 'order/' || o.id, 'order', 'the-order', o.id,
  json_object('label', o.label, 'status', o.status, 'total', o.total)
  from an_order o
union all
select 'order/' || l.ord, 'order', 'an-order-line', l.id,
  json_object('dish', l.dish, 'name', l.name, 'qty', l.qty, 'price', l.price, 'subtotal', l.qty * l.price)
  from order_line l;

-- kitchen: tickets rung in, fired, or up; lines flat and grouped by their ticket via sort
create view doc_kitchen (who, doc, kind, key, fields, sort) as
select a.who, 'kitchen', 'a-ticket', o.id, json_object('label', o.label, 'status', o.status),
  printf('%010d-0', o.id)
  from asks a join staff m on m.id = a.member join orders o where m.kitchen and o.status in ('in', 'fired', 'up')
union all
select a.who, 'kitchen', 'a-ticket-line', l.id, json_object('ticket', l.ord, 'name', l.name, 'qty', l.qty),
  printf('%010d-1-%010d', l.ord, l.id)
  from asks a join staff m on m.id = a.member join orders o on o.status in ('in', 'fired', 'up')
  join order_line l on l.ord = o.id where m.kitchen;

-- members: who's in, each with their roles, and the links I made for agents
create view doc_members (who, doc, kind, key, fields) as
select m.who, m.doc, m.kind, m.key,
  iif(m.kind = 'a-member', json_patch(m.fields, json_object('front', s.front, 'kitchen', s.kitchen)), m.fields)
  from members m left join staff s on s.id = m.key and m.kind = 'a-member';

-- Menu: shared by front of house and kitchen.
create trigger add_dish instead of insert on doc_menu
when new.doc = 'menu' and new.kind = 'a-dish' and exists (select 1 from asks a join staff m on m.id = a.member where a.who = new.who and (m.front or m.kitchen)) begin
  select raise(abort, 'a dish with that name is already on the menu')
    where exists (select 1 from dish where name = trim(new.fields ->> 'name'));
  insert into dish (name, price, count) values (
    trim(new.fields ->> 'name'),
    iif(json_type(new.fields, '$.price') is null, 0, new.fields ->> 'price'),
    iif(json_type(new.fields, '$.count') is null, 0, new.fields ->> 'count')
  );
end;

create trigger change_dish instead of update on doc_menu
when old.doc = 'menu' and old.kind = 'a-dish' begin
  select raise(abort, 'a dish with that name is already on the menu')
    where exists (select 1 from dish where name = trim(new.fields ->> 'name') and id <> old.key);
  update dish set name = trim(new.fields ->> 'name'), price = new.fields ->> 'price', count = new.fields ->> 'count'
    where id = old.key and (
      name is not trim(new.fields ->> 'name') or price is not new.fields ->> 'price' or count is not new.fields ->> 'count'
    );
end;

create trigger drop_dish instead of delete on doc_menu
when old.doc = 'menu' and old.kind = 'a-dish' begin
  select raise(abort, 'that dish is on an order')
    where exists (
      select 1 from order_line l join orders o on o.id = l.ord
      where l.dish = old.key and o.status not in ('paid', 'void')
    );
  delete from dish where id = old.key;
end;

-- Orders: front of house alone.
create trigger open_order instead of insert on doc_orders
when new.doc = 'orders' and new.kind = 'an-order' and exists (select 1 from asks a join staff m on m.id = a.member where a.who = new.who and m.front) begin
  -- its link is said here, not left to the table: a store from before sealed nothing by itself
  insert into orders (label, token) values (coalesce(trim(new.fields ->> 'label'), ''), encrypt(lower(hex(randomblob(16)))));
end;

-- A write changes one thing: label or status, never both. Front of house rings in, runs, takes money, or voids.
create trigger change_order instead of update on doc_order
when old.doc like 'order/%' and old.kind = 'the-order' begin
  select raise(abort, 'change the label or the status, not both')
    where coalesce(trim(new.fields ->> 'label'), '') is not old.fields ->> 'label'
      and new.fields ->> 'status' is not old.fields ->> 'status';

  -- naming the order
  select raise(abort, 'that order is void')
    where coalesce(trim(new.fields ->> 'label'), '') is not old.fields ->> 'label' and old.fields ->> 'status' = 'void';
  select raise(abort, 'that order is already paid')
    where coalesce(trim(new.fields ->> 'label'), '') is not old.fields ->> 'label' and old.fields ->> 'status' = 'paid';
  select raise(abort, 'that order is already fired')
    where coalesce(trim(new.fields ->> 'label'), '') is not old.fields ->> 'label'
      and old.fields ->> 'status' not in ('open', 'in');
  update orders set label = coalesce(trim(new.fields ->> 'label'), '')
    where id = old.key and label is not coalesce(trim(new.fields ->> 'label'), '');

  -- status transitions owned by front of house (fired and up are kitchen's, so ignored here -> nothing changed)
  select raise(abort, 'that order is void')
    where old.fields ->> 'status' = 'void' and new.fields ->> 'status' in ('open', 'in', 'run', 'paid');
  select raise(abort, 'an order doesn''t go back')
    where (new.fields ->> 'status' = 'open' and old.fields ->> 'status' in ('in', 'fired', 'up', 'run', 'paid'))
       or (new.fields ->> 'status' = 'in' and old.fields ->> 'status' in ('fired', 'up', 'run', 'paid'))
       or (new.fields ->> 'status' = 'run' and old.fields ->> 'status' = 'paid');
  select raise(abort, 'an order needs at least one dish')
    where new.fields ->> 'status' = 'in' and old.fields ->> 'status' = 'open'
      and not exists (select 1 from order_line where ord = old.key);
  select raise(abort, 'it isn''t up yet')
    where new.fields ->> 'status' = 'run' and old.fields ->> 'status' in ('open', 'in', 'fired');
  select raise(abort, 'run it first')
    where new.fields ->> 'status' = 'paid' and old.fields ->> 'status' in ('open', 'in', 'fired', 'up');
  select raise(abort, 'that order is already paid')
    where new.fields ->> 'status' = 'void' and old.fields ->> 'status' = 'paid';
  select raise(abort, 'that order is already fired')
    where new.fields ->> 'status' = 'void' and old.fields ->> 'status' in ('fired', 'up', 'run');

  -- voiding gives every dish's count back
  update dish set count = count + (select qty from order_line where ord = old.key and dish = dish.id)
    where new.fields ->> 'status' = 'void' and old.fields ->> 'status' in ('open', 'in')
      and id in (select dish from order_line where ord = old.key);
  update orders set status = new.fields ->> 'status'
    where id = old.key and (
      (old.fields ->> 'status' = 'open' and new.fields ->> 'status' = 'in')
      or (old.fields ->> 'status' = 'up' and new.fields ->> 'status' = 'run')
      or (old.fields ->> 'status' = 'run' and new.fields ->> 'status' = 'paid')
      or (old.fields ->> 'status' in ('open', 'in') and new.fields ->> 'status' = 'void')
    );
end;

-- Order lines: putting a dish on an order takes from its count at once, and keeps its name and price as ordered.
create trigger add_order_line instead of insert on doc_order
when new.doc like 'order/%' and new.kind = 'an-order-line'
  and exists (select 1 from doc_order where who = new.who and doc = new.doc and kind = 'the-order') begin
  select raise(abort, 'that order is void')
    from orders where id = cast(substr(new.doc, instr(new.doc, '/') + 1) as integer) and status = 'void';
  select raise(abort, 'that order is already paid')
    from orders where id = cast(substr(new.doc, instr(new.doc, '/') + 1) as integer) and status = 'paid';
  select raise(abort, 'that order is already fired')
    from orders where id = cast(substr(new.doc, instr(new.doc, '/') + 1) as integer) and status not in ('open', 'in');
  select raise(abort, 'quantity must be at least one')
    where typeof(iif(json_type(new.fields, '$.qty') is null, 1, new.fields ->> 'qty')) <> 'integer'
       or iif(json_type(new.fields, '$.qty') is null, 1, new.fields ->> 'qty') < 1;
  select raise(abort, 'no such dish')
    where not exists (select 1 from dish where id = new.fields ->> 'dish');
  select raise(abort, 'that''s 86''d')
    from dish where id = new.fields ->> 'dish' and count = 0;
  select raise(abort, 'not enough left')
    from dish where id = new.fields ->> 'dish' and count < iif(json_type(new.fields, '$.qty') is null, 1, new.fields ->> 'qty');
  update dish set count = count - iif(json_type(new.fields, '$.qty') is null, 1, new.fields ->> 'qty')
    where id = new.fields ->> 'dish';
  insert into order_line (ord, dish, name, price, qty)
    select cast(substr(new.doc, instr(new.doc, '/') + 1) as integer), id, name, price,
      iif(json_type(new.fields, '$.qty') is null, 1, new.fields ->> 'qty')
    from dish where id = new.fields ->> 'dish'
    on conflict (ord, dish) do update set qty = qty + excluded.qty;
end;

-- Reducing a dish is never refused, 86'd or not; increasing checks what's left.
create trigger change_order_line instead of update on doc_order
when old.doc like 'order/%' and old.kind = 'an-order-line' and new.fields ->> 'qty' is not old.fields ->> 'qty' begin
  select raise(abort, 'that order is void')
    from orders where id = cast(substr(old.doc, instr(old.doc, '/') + 1) as integer) and status = 'void';
  select raise(abort, 'that order is already paid')
    from orders where id = cast(substr(old.doc, instr(old.doc, '/') + 1) as integer) and status = 'paid';
  select raise(abort, 'that order is already fired')
    from orders where id = cast(substr(old.doc, instr(old.doc, '/') + 1) as integer) and status not in ('open', 'in');
  select raise(abort, 'quantity must be at least one')
    where typeof(new.fields ->> 'qty') <> 'integer' or new.fields ->> 'qty' < 1;
  select raise(abort, 'that''s 86''d')
    from dish where id = old.fields ->> 'dish' and new.fields ->> 'qty' > old.fields ->> 'qty' and count = 0;
  select raise(abort, 'not enough left')
    from dish where id = old.fields ->> 'dish' and new.fields ->> 'qty' > old.fields ->> 'qty'
      and count < (new.fields ->> 'qty' - old.fields ->> 'qty');
  update dish set count = count - (new.fields ->> 'qty' - old.fields ->> 'qty') where id = old.fields ->> 'dish';
  update order_line set qty = new.fields ->> 'qty' where id = old.key;
end;

create trigger drop_order_line instead of delete on doc_order
when old.doc like 'order/%' and old.kind = 'an-order-line' begin
  select raise(abort, 'that order is void')
    from orders where id = cast(substr(old.doc, instr(old.doc, '/') + 1) as integer) and status = 'void';
  select raise(abort, 'that order is already paid')
    from orders where id = cast(substr(old.doc, instr(old.doc, '/') + 1) as integer) and status = 'paid';
  select raise(abort, 'that order is already fired')
    from orders where id = cast(substr(old.doc, instr(old.doc, '/') + 1) as integer) and status not in ('open', 'in');
  select raise(abort, 'void the order instead')
    from orders where id = cast(substr(old.doc, instr(old.doc, '/') + 1) as integer) and status = 'in'
      and (select count(*) from order_line l where l.ord = orders.id) = 1;
  update dish set count = count + old.fields ->> 'qty' where id = old.fields ->> 'dish';
  delete from order_line where id = old.key;
end;

-- Kitchen: fire a waiting ticket, or bump a fired one.
create trigger change_ticket instead of update on doc_kitchen
when old.doc = 'kitchen' and old.kind = 'a-ticket' and new.fields ->> 'status' is not old.fields ->> 'status' begin
  select raise(abort, 'that ticket isn''t waiting')
    where new.fields ->> 'status' = 'fired' and old.fields ->> 'status' <> 'in';
  select raise(abort, 'fire it first')
    where new.fields ->> 'status' = 'up' and old.fields ->> 'status' <> 'fired';
  update orders set status = new.fields ->> 'status'
    where id = old.key and (
      (old.fields ->> 'status' = 'in' and new.fields ->> 'status' = 'fired')
      or (old.fields ->> 'status' = 'fired' and new.fields ->> 'status' = 'up')
    );
end;

-- brochure: public files (who = 'anyone') downloadable by their human name (?doc=brochure);
-- staff read rows under their own who, and front of house adds/deletes them
create view doc_brochure (who, doc, kind, key, fields) as
select 'anyone', 'brochure', 'a-brochure', id, json_object('name', name, 'file', file) from brochure
union all
select a.who, 'brochure', 'a-brochure', b.id, json_object('name', b.name, 'file', b.file)
  from asks a join staff m on m.id = a.member join brochure b where m.front or m.kitchen;

create trigger add_brochure instead of insert on doc_brochure
when new.doc = 'brochure' and new.kind = 'a-brochure'
  and exists (select 1 from asks a join staff m on m.id = a.member where a.who = new.who and m.front) begin
  select raise(abort, 'a file is one that was kept here')
    where not exists (select 1 from catboat_file where name = new.fields ->> 'file');
  select raise(abort, 'a brochure with that name is already here')
    where exists (select 1 from brochure where name = trim(new.fields ->> 'name'));
  insert into brochure (name, file) values (trim(new.fields ->> 'name'), new.fields ->> 'file');
end;

create trigger drop_brochure instead of delete on doc_brochure
when old.doc = 'brochure' and old.kind = 'a-brochure'
  and exists (select 1 from asks a join staff m on m.id = a.member where a.who = old.who and m.front) begin
  delete from brochure where id = old.key;
end;
