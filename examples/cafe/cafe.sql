-- The café: front of house, kitchen, and each customer's own order.
-- A rule a row must keep is on its table, named in the words a refusal says.
create table if not exists member (
  id integer primary key,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  front integer default 0 constraint "a member has a role" check (
    typeof(front) = 'integer' and front in (0, 1) and typeof(kitchen) = 'integer' and kitchen in (0, 1) and (front or kitchen)
  ),
  kitchen integer default 0,
  inviter integer references member
);
create table if not exists member_link (
  id integer primary key,
  token unique default (lower(hex(randomblob(16)))),
  member integer references member,
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> '')
);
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
  status not null default 'open' check (status in ('open', 'in', 'fired', 'up', 'run', 'paid', 'void')),
  token unique default (lower(hex(randomblob(16))))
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

-- What the view joins by: a document is asked for one who at a time.
create index if not exists member_inviter on member (inviter);
create index if not exists member_link_member on member_link (member);
create unique index if not exists member_link_own on member_link (member) where label is null;
create index if not exists orders_status on orders (status);
create index if not exists order_line_ord on order_line (ord);
create index if not exists order_line_dish on order_line (dish);

-- Views and triggers hold nothing, so they are made anew at each start.
drop view if exists document;
drop view if exists an_order;
drop view if exists asks;
drop view if exists link;

-- A who is a bearer: a member's own link, a member's agent link, or an order's own link (not a member).
create view link (token, who, label) as
select token, iif(label is null, member, 'agent/' || id), label from member_link
union all
select token, 'order/' || id, null from orders;

-- An order's summary, shared across `orders`, `order/<id>`, and the customer's `order`.
create view an_order (id, label, status, total, dishes, path) as
select o.id, o.label, o.status,
  coalesce((select sum(l.qty * l.price) from order_line l where l.ord = o.id), 0),
  coalesce((select sum(l.qty) from order_line l where l.ord = o.id), 0),
  '/order?link=' || o.token
from orders o;

-- Who asks, and for which member: a member for themself, an agent for the member whose link it has. An
-- agent sees and does what its member may, but for links: it is told none, and deals in none.
create view asks (who, member, agent) as
select id, id, 0 from member
union all
select 'agent/' || id, member, 1 from member_link where label is not null;

create view document (who, doc, kind, id, body) as
-- menu: front of house and kitchen both read and write it
select a.who, 'menu', 'a-dish', d.id, json_object('name', d.name, 'price', d.price, 'count', d.count)
  from asks a join member m on m.id = a.member join dish d where m.front or m.kitchen
union all
-- orders: front of house sees orders not yet paid or void
select a.who, 'orders', 'an-order', o.id,
  json_object('label', o.label, 'status', o.status, 'total', o.total, 'dishes', o.dishes, 'path', o.path)
  from asks a join member m on m.id = a.member join an_order o where m.front and o.status not in ('paid', 'void')
union all
-- order/<id>: front of house works one order
select a.who, 'order/' || o.id, 'the-order', o.id,
  json_object('label', o.label, 'status', o.status, 'total', o.total, 'path', o.path)
  from asks a join member m on m.id = a.member join an_order o where m.front
union all
select a.who, 'order/' || l.ord, 'an-order-line', l.id,
  json_object('dish', l.dish, 'name', l.name, 'qty', l.qty, 'price', l.price, 'subtotal', l.qty * l.price)
  from asks a join member m on m.id = a.member join order_line l where m.front
union all
-- order: the customer sees only their own order (without its path), read-only
select 'order/' || o.id, 'order', 'the-order', o.id,
  json_object('label', o.label, 'status', o.status, 'total', o.total)
  from an_order o
union all
select 'order/' || l.ord, 'order', 'an-order-line', l.id,
  json_object('dish', l.dish, 'name', l.name, 'qty', l.qty, 'price', l.price, 'subtotal', l.qty * l.price)
  from order_line l
union all
-- kitchen: tickets rung in, fired, or up; lines flat and grouped by their ticket
select a.who, 'kitchen', 'a-ticket', o.id, json_object('label', o.label, 'status', o.status)
  from asks a join member m on m.id = a.member join orders o where m.kitchen and o.status in ('in', 'fired', 'up')
union all
select a.who, 'kitchen', 'a-ticket-line', l.id, json_object('ticket', l.ord, 'name', l.name, 'qty', l.qty)
  from asks a join member m on m.id = a.member join orders o on o.status in ('in', 'fired', 'up')
  join order_line l on l.ord = o.id where m.kitchen
union all
-- members: as in lists, with each member's roles
select a.who, 'members', 'a-member', m.id,
  json_object('name', m.name, 'front', m.front, 'kitchen', m.kitchen, 'by', i.name, 'me', m.id = me.id,
    'colour', (m.id - 1) % 6 + 1,
    'yours', m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
    'path', iif(not a.agent and me.id in (m.id, m.inviter), '/in/' || l.token, null))
  from asks a join member me on me.id = a.member join member m left join member i on i.id = m.inviter
  left join member_link l on l.member = m.id and l.label is null
union all
-- agent links: seen by their member alone
select l.member, 'members', 'a-link', l.id,
  json_object('name', l.label, 'path', '/mcp/' || l.token, 'colour', (l.member - 1) % 6 + 1)
  from member_link l where l.label is not null;

-- Members. Only front of house invites; otherwise as in lists.
create trigger invite instead of insert on document
when new.doc = 'members' and new.kind = 'a-member' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an agent doesn''t invite') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'only front of house invites')
    where not exists (select 1 from member where id = new.who and front);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.body ->> 'name'));
  insert into member (name, front, kitchen, inviter) values (
    trim(new.body ->> 'name'),
    iif(json_type(new.body, '$.front') is null, 0, new.body ->> 'front'),
    iif(json_type(new.body, '$.kitchen') is null, 0, new.body ->> 'kitchen'),
    new.who
  );
  insert into member_link (member) values (last_insert_rowid());
end;

create trigger name_member instead of update on document
when old.doc = 'members' and old.kind = 'a-member' and trim(new.body ->> 'name') is not old.body ->> 'name' begin
  select raise(abort, 'you name only yourself') where old.id is not (select member from asks where who = old.who);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.body ->> 'name') and id <> old.id);
  update member set name = trim(new.body ->> 'name') where id = old.id;
end;

create trigger replace_member_link instead of update on document
when old.doc = 'members' and old.kind = 'a-member' and new.body ->> 'path' is not old.body ->> 'path' begin
  select raise(abort, 'you replace only your own link, or one you gave') where old.body ->> 'path' is null;
  select raise(abort, 'the first link is ROOT_TOKEN') where old.body ->> 'by' is null;
  delete from member_link where member = old.id and label is null;
  insert into member_link (member) values (old.id);
end;

create trigger remove_member instead of delete on document
when old.doc = 'members' and old.kind = 'a-member' begin
  select raise(abort, 'you remove only those you invited') where not old.body ->> 'yours';
  update member set inviter = (select inviter from member where id = old.id) where inviter = old.id;
  delete from member_link where member = old.id;
  delete from member where id = old.id;
end;

-- Agent links: any member may make links of their own for agents.
create trigger agent_link instead of insert on document
when new.doc = 'members' and new.kind = 'a-link' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'links are a person''s to give') where exists (select 1 from asks where who = new.who and agent);
  insert into member_link (member, label) values (new.who, coalesce(trim(new.body ->> 'name'), ''));
end;

create trigger name_link instead of update on document
when old.doc = 'members' and old.kind = 'a-link' and coalesce(trim(new.body ->> 'name'), '') is not old.body ->> 'name' begin
  update member_link set label = coalesce(trim(new.body ->> 'name'), '') where id = old.id;
end;

create trigger replace_link instead of update on document
when old.doc = 'members' and old.kind = 'a-link' and new.body ->> 'path' is not old.body ->> 'path' begin
  insert into member_link (member, label)
    select member, coalesce(trim(new.body ->> 'name'), '') from member_link where id = old.id;
  delete from member_link where id = old.id;
end;

create trigger drop_link instead of delete on document
when old.doc = 'members' and old.kind = 'a-link' begin
  delete from member_link where id = old.id;
end;

-- Menu: shared by front of house and kitchen.
create trigger add_dish instead of insert on document
when new.doc = 'menu' and new.kind = 'a-dish' and exists (select 1 from asks a join member m on m.id = a.member where a.who = new.who and (m.front or m.kitchen)) begin
  select raise(abort, 'a dish with that name is already on the menu')
    where exists (select 1 from dish where name = trim(new.body ->> 'name'));
  insert into dish (name, price, count) values (
    trim(new.body ->> 'name'),
    iif(json_type(new.body, '$.price') is null, 0, new.body ->> 'price'),
    iif(json_type(new.body, '$.count') is null, 0, new.body ->> 'count')
  );
end;

create trigger change_dish instead of update on document
when old.doc = 'menu' and old.kind = 'a-dish' begin
  select raise(abort, 'a dish with that name is already on the menu')
    where exists (select 1 from dish where name = trim(new.body ->> 'name') and id <> old.id);
  update dish set name = trim(new.body ->> 'name'), price = new.body ->> 'price', count = new.body ->> 'count'
    where id = old.id and (
      name is not trim(new.body ->> 'name') or price is not new.body ->> 'price' or count is not new.body ->> 'count'
    );
end;

create trigger drop_dish instead of delete on document
when old.doc = 'menu' and old.kind = 'a-dish' begin
  select raise(abort, 'that dish is on an order')
    where exists (
      select 1 from order_line l join orders o on o.id = l.ord
      where l.dish = old.id and o.status not in ('paid', 'void')
    );
  delete from dish where id = old.id;
end;

-- Orders: front of house alone.
create trigger open_order instead of insert on document
when new.doc = 'orders' and new.kind = 'an-order' and exists (select 1 from asks a join member m on m.id = a.member where a.who = new.who and m.front) begin
  insert into orders (label) values (coalesce(trim(new.body ->> 'label'), ''));
end;

-- A write changes one thing: label or status, never both. Front of house rings in, runs, takes money, or voids.
create trigger change_order instead of update on document
when old.doc like 'order/%' and old.kind = 'the-order' begin
  select raise(abort, 'change the label or the status, not both')
    where coalesce(trim(new.body ->> 'label'), '') is not old.body ->> 'label'
      and new.body ->> 'status' is not old.body ->> 'status';

  -- naming the order
  select raise(abort, 'that order is void')
    where coalesce(trim(new.body ->> 'label'), '') is not old.body ->> 'label' and old.body ->> 'status' = 'void';
  select raise(abort, 'that order is already paid')
    where coalesce(trim(new.body ->> 'label'), '') is not old.body ->> 'label' and old.body ->> 'status' = 'paid';
  select raise(abort, 'that order is already fired')
    where coalesce(trim(new.body ->> 'label'), '') is not old.body ->> 'label'
      and old.body ->> 'status' not in ('open', 'in');
  update orders set label = coalesce(trim(new.body ->> 'label'), '')
    where id = old.id and label is not coalesce(trim(new.body ->> 'label'), '');

  -- status transitions owned by front of house (fired and up are kitchen's, so ignored here -> nothing changed)
  select raise(abort, 'that order is void')
    where old.body ->> 'status' = 'void' and new.body ->> 'status' in ('open', 'in', 'run', 'paid');
  select raise(abort, 'an order doesn''t go back')
    where (new.body ->> 'status' = 'open' and old.body ->> 'status' in ('in', 'fired', 'up', 'run', 'paid'))
       or (new.body ->> 'status' = 'in' and old.body ->> 'status' in ('fired', 'up', 'run', 'paid'))
       or (new.body ->> 'status' = 'run' and old.body ->> 'status' = 'paid');
  select raise(abort, 'an order needs at least one dish')
    where new.body ->> 'status' = 'in' and old.body ->> 'status' = 'open'
      and not exists (select 1 from order_line where ord = old.id);
  select raise(abort, 'it isn''t up yet')
    where new.body ->> 'status' = 'run' and old.body ->> 'status' in ('open', 'in', 'fired');
  select raise(abort, 'run it first')
    where new.body ->> 'status' = 'paid' and old.body ->> 'status' in ('open', 'in', 'fired', 'up');
  select raise(abort, 'that order is already paid')
    where new.body ->> 'status' = 'void' and old.body ->> 'status' = 'paid';
  select raise(abort, 'that order is already fired')
    where new.body ->> 'status' = 'void' and old.body ->> 'status' in ('fired', 'up', 'run');

  -- voiding gives every dish's count back
  update dish set count = count + (select qty from order_line where ord = old.id and dish = dish.id)
    where new.body ->> 'status' = 'void' and old.body ->> 'status' in ('open', 'in')
      and id in (select dish from order_line where ord = old.id);
  update orders set status = new.body ->> 'status'
    where id = old.id and (
      (old.body ->> 'status' = 'open' and new.body ->> 'status' = 'in')
      or (old.body ->> 'status' = 'up' and new.body ->> 'status' = 'run')
      or (old.body ->> 'status' = 'run' and new.body ->> 'status' = 'paid')
      or (old.body ->> 'status' in ('open', 'in') and new.body ->> 'status' = 'void')
    );
end;

-- Order lines: putting a dish on an order takes from its count at once, and keeps its name and price as ordered.
create trigger add_order_line instead of insert on document
when new.doc like 'order/%' and new.kind = 'an-order-line'
  and exists (select 1 from document where who = new.who and doc = new.doc and kind = 'the-order') begin
  select raise(abort, 'that order is void')
    from orders where id = cast(substr(new.doc, 7) as integer) and status = 'void';
  select raise(abort, 'that order is already paid')
    from orders where id = cast(substr(new.doc, 7) as integer) and status = 'paid';
  select raise(abort, 'that order is already fired')
    from orders where id = cast(substr(new.doc, 7) as integer) and status not in ('open', 'in');
  select raise(abort, 'quantity must be at least one')
    where typeof(iif(json_type(new.body, '$.qty') is null, 1, new.body ->> 'qty')) <> 'integer'
       or iif(json_type(new.body, '$.qty') is null, 1, new.body ->> 'qty') < 1;
  select raise(abort, 'no such dish')
    where not exists (select 1 from dish where id = new.body ->> 'dish');
  select raise(abort, 'that''s 86''d')
    from dish where id = new.body ->> 'dish' and count = 0;
  select raise(abort, 'not enough left')
    from dish where id = new.body ->> 'dish' and count < iif(json_type(new.body, '$.qty') is null, 1, new.body ->> 'qty');
  update dish set count = count - iif(json_type(new.body, '$.qty') is null, 1, new.body ->> 'qty')
    where id = new.body ->> 'dish';
  insert into order_line (ord, dish, name, price, qty)
    select cast(substr(new.doc, 7) as integer), id, name, price,
      iif(json_type(new.body, '$.qty') is null, 1, new.body ->> 'qty')
    from dish where id = new.body ->> 'dish'
    on conflict (ord, dish) do update set qty = qty + excluded.qty;
end;

-- Reducing a dish is never refused, 86'd or not; increasing checks what's left.
create trigger change_order_line instead of update on document
when old.doc like 'order/%' and old.kind = 'an-order-line' and new.body ->> 'qty' is not old.body ->> 'qty' begin
  select raise(abort, 'that order is void')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'void';
  select raise(abort, 'that order is already paid')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'paid';
  select raise(abort, 'that order is already fired')
    from orders where id = cast(substr(old.doc, 7) as integer) and status not in ('open', 'in');
  select raise(abort, 'quantity must be at least one')
    where typeof(new.body ->> 'qty') <> 'integer' or new.body ->> 'qty' < 1;
  select raise(abort, 'that''s 86''d')
    from dish where id = old.body ->> 'dish' and new.body ->> 'qty' > old.body ->> 'qty' and count = 0;
  select raise(abort, 'not enough left')
    from dish where id = old.body ->> 'dish' and new.body ->> 'qty' > old.body ->> 'qty'
      and count < (new.body ->> 'qty' - old.body ->> 'qty');
  update dish set count = count - (new.body ->> 'qty' - old.body ->> 'qty') where id = old.body ->> 'dish';
  update order_line set qty = new.body ->> 'qty' where id = old.id;
end;

create trigger drop_order_line instead of delete on document
when old.doc like 'order/%' and old.kind = 'an-order-line' begin
  select raise(abort, 'that order is void')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'void';
  select raise(abort, 'that order is already paid')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'paid';
  select raise(abort, 'that order is already fired')
    from orders where id = cast(substr(old.doc, 7) as integer) and status not in ('open', 'in');
  select raise(abort, 'void the order instead')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'in'
      and (select count(*) from order_line where ord = id) = 1;
  update dish set count = count + old.body ->> 'qty' where id = old.body ->> 'dish';
  delete from order_line where id = old.id;
end;

-- Kitchen: fire a waiting ticket, or bump a fired one.
create trigger change_ticket instead of update on document
when old.doc = 'kitchen' and old.kind = 'a-ticket' and new.body ->> 'status' is not old.body ->> 'status' begin
  select raise(abort, 'that ticket isn''t waiting')
    where new.body ->> 'status' = 'fired' and old.body ->> 'status' <> 'in';
  select raise(abort, 'fire it first')
    where new.body ->> 'status' = 'up' and old.body ->> 'status' <> 'fired';
  update orders set status = new.body ->> 'status'
    where id = old.id and (
      (old.body ->> 'status' = 'in' and new.body ->> 'status' = 'fired')
      or (old.body ->> 'status' = 'fired' and new.body ->> 'status' = 'up')
    );
end;
