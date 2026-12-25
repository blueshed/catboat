-- The café, as one migration: its tables, who sees what (the views), and what a write means (the triggers). It is run once on
-- a store and never changed: a change is another migration, after it.
-- Who's in, and their links, are catboat's (`members`). A member's role is what their invitation said
-- (`said`: front, kitchen), read as `staff`.

-- A rule a row must keep is on its table, named in the words a refusal says. A café open since before it had migrations has
-- these tables already: `if not exists` leaves them as they are.
create table if not exists dish (
  id integer primary key,
  name unique constraint "a dish needs a name" check (name is not null and trim(name) <> ''),
  price integer
    constraint "a price must be a whole number of pence" check (typeof(price) = 'integer')
    constraint "a price can't be negative" check (price >= 0),
  count integer
    constraint "a count must be a whole number" check (typeof(count) = 'integer')
    constraint "a count can't be negative" check (count >= 0)
);
create table if not exists orders (
  id integer primary key,
  label not null default '',
  status not null default 'open'
    constraint "an order has no such status" check (status in ('open', 'in', 'fired', 'up', 'run', 'paid', 'void')),
  -- the customer's link, encrypted by the insert trigger (`open_order`)
  token unique
);
create table if not exists order_line (
  id integer primary key,
  ord integer references orders,
  dish integer references dish on delete set null,
  name not null,
  price integer not null,
  qty integer constraint "quantity must be at least one" check (typeof(qty) = 'integer' and qty >= 1),
  unique (ord, dish)
);

-- What the view joins by: a doc is asked for one who at a time.
create index if not exists orders_status on orders (status);
create index if not exists order_line_ord on order_line (ord);
create index if not exists order_line_dish on order_line (dish);

-- Public named files (e.g. a downloadable menu PDF), readable by anyone through doc_brochure.
create table if not exists brochure (
  id integer primary key,
  name unique constraint "a brochure needs a name" check (name is not null and trim(name) <> ''),
  file not null
);

-- A who is a bearer: a member's own link, a member's agent link, or an order's own link (not a member).
create view link (token, who, agent) as
select token, who, agent from member_links
union all
select token, 'order/' || id, 0 from orders;

-- A member with their roles: each 0 unless their invitation said otherwise.
create view staff (id, name, front, kitchen, inviter) as
select id, name, coalesce(said ->> 'front', 0), coalesce(said ->> 'kitchen', 0), inviter from member;

-- Only front of house invites, and whoever is invited has a role.
create trigger member_role before insert on member begin
  select raise(abort, 'only front of house invites')
    where new.inviter is not null and not exists (select 1 from staff where id = new.inviter and front);
  select raise(abort, 'a member has a role')
    where 1 not in (coalesce(new.said ->> 'front', 0), coalesce(new.said ->> 'kitchen', 0));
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
when new.doc = 'menu' and new.kind = 'a-dish'
  and exists (select 1 from asks a join staff m on m.id = a.member where a.who = new.who and (m.front or m.kitchen)) begin
  select raise(abort, 'a dish with that name is already on the menu')
    where exists (select 1 from dish where name = trim(new.fields ->> 'name'));
  insert into dish (name, price, count)
    values (trim(new.fields ->> 'name'), coalesce(new.fields ->> 'price', 0), coalesce(new.fields ->> 'count', 0));
end;

create trigger change_dish instead of update on doc_menu begin
  select raise(abort, 'a dish with that name is already on the menu')
    where exists (select 1 from dish where name = trim(new.fields ->> 'name') and id <> old.key);
  update dish set name = trim(new.fields ->> 'name'), price = new.fields ->> 'price', count = new.fields ->> 'count'
    where id = old.key and (
      name is not trim(new.fields ->> 'name') or price is not new.fields ->> 'price' or count is not new.fields ->> 'count'
    );
end;

create trigger drop_dish instead of delete on doc_menu begin
  select raise(abort, 'that dish is on an order')
    where exists (
      select 1 from order_line l join orders o on o.id = l.ord
      where l.dish = old.key and o.status not in ('paid', 'void')
    );
  delete from dish where id = old.key;
end;

-- Orders: front of house alone.
create trigger open_order instead of insert on doc_orders
when new.doc = 'orders' and new.kind = 'an-order'
  and exists (select 1 from asks a join staff m on m.id = a.member where a.who = new.who and m.front) begin
  -- its link is said here, not left to the table: a store from before sealed nothing by itself
  insert into orders (label, token) values (coalesce(trim(new.fields ->> 'label'), ''), encrypt(lower(hex(randomblob(16)))));
end;

-- Why an order is no longer to be changed: from when the kitchen fires it, or it is void.
create view shut (ord, why) as
select id, case status
    when 'void' then 'that order is void'
    when 'paid' then 'that order is already paid'
    else 'that order is already fired'
  end
from orders where status not in ('open', 'in');

-- An order is worked in `order/<id>`, by front of house: its customer reads theirs in `order`.
create trigger name_order instead of update on doc_order
when old.doc like 'order/%' and old.kind = 'the-order'
  and coalesce(trim(new.fields ->> 'label'), '') is not old.fields ->> 'label' begin
  select raise(abort, why) from shut where ord = old.key;
  update orders set label = coalesce(trim(new.fields ->> 'label'), '') where id = old.key;
end;

-- An order goes one way: opened, rung in, fired and up (which are the kitchen's to say), run to the table, and paid. It is
-- voided before it is fired, or not at all, and every dish on it is back in the count.
create trigger move_order instead of update on doc_order
when old.doc like 'order/%' and old.kind = 'the-order'
  and new.fields ->> 'status' is not old.fields ->> 'status' begin
  select raise(abort, why) from shut
    where ord = old.key and (new.fields ->> 'status' = 'void' or old.fields ->> 'status' in ('void', 'paid'));
  select raise(abort, 'an order doesn''t go back')
    where new.fields ->> 'status' = 'open' or (new.fields ->> 'status' = 'in' and old.fields ->> 'status' <> 'open');
  select raise(abort, 'an order needs at least one dish')
    where new.fields ->> 'status' = 'in' and not exists (select 1 from order_line where ord = old.key);
  select raise(abort, 'it isn''t up yet') where new.fields ->> 'status' = 'run' and old.fields ->> 'status' <> 'up';
  select raise(abort, 'run it first') where new.fields ->> 'status' = 'paid' and old.fields ->> 'status' <> 'run';
  update dish set count = count + l.qty from order_line l
    where new.fields ->> 'status' = 'void' and l.ord = old.key and l.dish = dish.id;
  update orders set status = new.fields ->> 'status'
    where id = old.key and new.fields ->> 'status' in ('in', 'run', 'paid', 'void');
end;

-- A dish put on an order is taken from its count at once, and keeps the name and price it was ordered at. The line is
-- written first, as its table says what a quantity is.
create trigger add_order_line instead of insert on doc_order
when new.kind = 'an-order-line'
  and exists (select 1 from doc_order where who = new.who and doc = new.doc and doc like 'order/%') begin
  select raise(abort, why) from shut where 'order/' || ord = new.doc;
  select raise(abort, 'no such dish') where not exists (select 1 from dish where id = new.fields ->> 'dish');
  select raise(abort, 'that''s 86''d') from dish where id = new.fields ->> 'dish' and count = 0;
  insert into order_line (ord, dish, name, price, qty)
    select o.id, d.id, d.name, d.price, coalesce(new.fields ->> 'qty', 1)
    from orders o join dish d where 'order/' || o.id = new.doc and d.id = new.fields ->> 'dish'
    on conflict (ord, dish) do update set qty = qty + excluded.qty;
  select raise(abort, 'not enough left')
    from dish where id = new.fields ->> 'dish' and count < coalesce(new.fields ->> 'qty', 1);
  update dish set count = count - coalesce(new.fields ->> 'qty', 1) where id = new.fields ->> 'dish';
end;

-- Fewer of a dish is never refused, 86'd or not; more is only what's left.
create trigger change_order_line instead of update on doc_order
when old.doc like 'order/%' and old.kind = 'an-order-line'
  and new.fields ->> 'qty' is not old.fields ->> 'qty' begin
  select raise(abort, why) from shut where 'order/' || ord = old.doc;
  update order_line set qty = new.fields ->> 'qty' where id = old.key;
  select raise(abort, iif(count = 0, 'that''s 86''d', 'not enough left'))
    from dish where id = old.fields ->> 'dish' and new.fields ->> 'qty' > old.fields ->> 'qty'
      and count < new.fields ->> 'qty' - old.fields ->> 'qty';
  update dish set count = count + old.fields ->> 'qty' - new.fields ->> 'qty' where id = old.fields ->> 'dish';
end;

create trigger drop_order_line instead of delete on doc_order
when old.doc like 'order/%' and old.kind = 'an-order-line' begin
  select raise(abort, why) from shut where 'order/' || ord = old.doc;
  select raise(abort, 'void the order instead')
    from orders o where 'order/' || o.id = old.doc and o.status = 'in'
      and (select count(*) from order_line l where l.ord = o.id) = 1;
  update dish set count = count + old.fields ->> 'qty' where id = old.fields ->> 'dish';
  delete from order_line where id = old.key;
end;

-- Kitchen: fire a waiting ticket, or bump a fired one.
create trigger change_ticket instead of update on doc_kitchen
when old.kind = 'a-ticket' and new.fields ->> 'status' is not old.fields ->> 'status' begin
  select raise(abort, 'that ticket isn''t waiting')
    where new.fields ->> 'status' = 'fired' and old.fields ->> 'status' <> 'in';
  select raise(abort, 'fire it first')
    where new.fields ->> 'status' = 'up' and old.fields ->> 'status' <> 'fired';
  update orders set status = new.fields ->> 'status' where id = old.key and new.fields ->> 'status' in ('fired', 'up');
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
when exists (select 1 from asks a join staff m on m.id = a.member where a.who = old.who and m.front) begin
  delete from brochure where id = old.key;
end;
