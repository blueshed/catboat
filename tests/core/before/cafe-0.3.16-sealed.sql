-- Authentic catboat v0.3.16 (c40da02) sealed Cafe store generated with LINK_KEY=test-0316-secret (strictly synthetic test data).
-- Order 1 ("Window") holds a real v0.3.16 seal()ed token (plain: ebcbaa28f36d05d78d778b1f0c0a0b52).
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE brought_forward (step text primary key, at text not null default (datetime('now')));
INSERT INTO brought_forward VALUES('members are catboat''s','2026-12-19 11:05:33');
INSERT INTO brought_forward VALUES('links are kept in member_link','2026-12-19 11:05:33');
INSERT INTO brought_forward VALUES('a member may be an agent, and keeps what their invitation said','2026-12-19 11:05:33');
INSERT INTO brought_forward VALUES('a link may have an end','2026-12-19 11:05:33');
CREATE TABLE member (
  id integer primary key,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  inviter integer references member,
  -- 1 for an agent that is a member itself: its own link opens the door, not a page
  agent integer default 0,
  -- the invitation, as it was said: what an app makes of it (a role, as it might be) is the app's
  said default '{}'
);
INSERT INTO member VALUES(1,'Root',NULL,0,'{"front":1}');
CREATE TABLE member_link (
  id integer primary key,
  token unique not null,
  who integer references member,
  -- null for a member's own; a name, for one they made for an agent
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
  -- the moment it ends (2027-01-31T00:00:00Z), or null: it doesn't
  until
);
INSERT INTO member_link VALUES(1,'sealed.j_jt1JUZyMfJhZ4E-YrrAiBnUQ',1,NULL,NULL);
CREATE TABLE member_account (
  issuer not null,
  subject not null,
  member integer not null unique references member,
  primary key (issuer, subject)
) without rowid;
CREATE TABLE member_session (
  token primary key,
  member integer not null references member,
  made integer not null
) without rowid;
CREATE TABLE present (who not null primary key) without rowid;
CREATE TABLE dish (
  id integer primary key,
  name unique constraint "a dish needs a name" check (name is not null and trim(name) <> ''),
  price integer
    constraint "a price must be a whole number of pence" check (typeof(price) = 'integer')
    constraint "a price can't be negative" check (price >= 0),
  count integer
    constraint "a count must be a whole number" check (typeof(count) = 'integer')
    constraint "a count can't be negative" check (count >= 0)
);
INSERT INTO dish VALUES(1,'Espresso',250,8);
CREATE TABLE orders (
  id integer primary key,
  label not null default '',
  status not null default 'open' check (status in ('open', 'in', 'fired', 'up', 'run', 'paid', 'void')),
  -- the customer's link, kept sealed as a member's is
  token unique default (seal(lower(hex(randomblob(16)))))
);
INSERT INTO orders VALUES(1,'Window','open','sealed.t6unufIHn7wA2SblP8KEm8-yhFNv7ATQ9GVcYzha7PDZPp5kSczBddH0LRj7VY0p');
CREATE TABLE order_line (
  id integer primary key,
  ord integer references orders,
  dish integer references dish on delete set null,
  name not null,
  price integer not null,
  qty integer constraint "quantity must be at least one" check (typeof(qty) = 'integer' and qty >= 1),
  unique (ord, dish)
);
INSERT INTO order_line VALUES(1,1,1,'Espresso',250,2);
CREATE VIEW member_links (token, who, label) as
select l.token, iif(l.label is null, l.who, 'agent/' || l.id), iif(l.label is null and m.agent, m.name, l.label)
  from member_link l join member m on m.id = l.who
  where l.until is null or l.until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now');
CREATE VIEW asks (who, member, agent) as
select id, id, agent from member
union all
select 'agent/' || id, who, 1 from member_link where label is not null;
CREATE VIEW member_colour (member, colour) as
select id, (id - 1) % 6 + 1 from member;
CREATE VIEW members (who, doc, kind, key, fields) as
select a.who, 'members', 'a-member', m.id, json_object('name', m.name, 'by', i.name, 'me', m.id = me.id,
    'agent', iif(m.agent, 1, null), 'colour', c.colour,
    'present', iif(p.who is not null, 1, null),
    'yours', not a.agent and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
    'path', iif(not a.agent and me.id in (m.id, m.inviter), iif(m.agent, '/mcp/', '/in/') || unseal(l.token), null))
  from asks a join member me on me.id = a.member join member m join member_colour c on c.member = m.id
  left join member i on i.id = m.inviter
  left join member_link l on l.who = m.id and l.label is null
  left join present p on p.who = m.id
union all
-- a link a member made for an agent is seen by that member alone; `ended` once it is past its end
select l.who, 'members', 'a-link', l.id, json_object('name', l.label, 'path', '/mcp/' || unseal(l.token),
    'colour', c.colour, 'until', l.until,
    'ended', iif(l.until <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1, null))
  from member_link l join member_colour c on c.member = l.who where l.label is not null
;
CREATE VIEW link (token, who, label) as
select token, who, label from member_links
union all
select token, 'order/' || id, null from orders;
CREATE VIEW staff (id, name, front, kitchen, inviter) as
select id, name, iif(json_type(said, '$.front') is null, 0, said ->> 'front'),
  iif(json_type(said, '$.kitchen') is null, 0, said ->> 'kitchen'), inviter from member;
CREATE VIEW an_order (id, label, status, total, dishes, path) as
select o.id, o.label, o.status,
  coalesce((select sum(l.qty * l.price) from order_line l where l.ord = o.id), 0),
  coalesce((select sum(l.qty) from order_line l where l.ord = o.id), 0),
  '/order?link=' || unseal(o.token)
from orders o;
CREATE VIEW doc_menu (who, doc, kind, key, fields) as
select a.who, 'menu', 'a-dish', d.id, json_object('name', d.name, 'price', d.price, 'count', d.count)
  from asks a join staff m on m.id = a.member join dish d where m.front or m.kitchen;
CREATE VIEW doc_orders (who, doc, kind, key, fields) as
select a.who, 'orders', 'an-order', o.id,
  json_object('label', o.label, 'status', o.status, 'total', o.total, 'dishes', o.dishes, 'path', o.path)
  from asks a join staff m on m.id = a.member join an_order o where m.front and o.status not in ('paid', 'void');
CREATE VIEW doc_order (who, doc, kind, key, fields) as
select a.who, 'order/' || o.id, 'the-order', o.id,
  json_object('label', o.label, 'status', o.status, 'total', o.total, 'path', o.path)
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
  from order_line l
;
CREATE VIEW doc_kitchen (who, doc, kind, key, fields) as
select a.who, 'kitchen', 'a-ticket', o.id, json_object('label', o.label, 'status', o.status)
  from asks a join staff m on m.id = a.member join orders o where m.kitchen and o.status in ('in', 'fired', 'up')
union all
select a.who, 'kitchen', 'a-ticket-line', l.id, json_object('ticket', l.ord, 'name', l.name, 'qty', l.qty)
  from asks a join staff m on m.id = a.member join orders o on o.status in ('in', 'fired', 'up')
  join order_line l on l.ord = o.id where m.kitchen;
CREATE VIEW doc_members (who, doc, kind, key, fields) as
select m.who, m.doc, m.kind, m.key,
  iif(m.kind = 'a-member', json_patch(m.fields, json_object('front', s.front, 'kitchen', s.kitchen)), m.fields)
  from members m left join staff s on s.id = m.key and m.kind = 'a-member';
CREATE VIEW docs (who, doc, kind, key, fields) as select who, doc, kind, key, fields from "doc_kitchen" union all select who, doc, kind, key, fields from "doc_members" union all select who, doc, kind, key, fields from "doc_menu" union all select who, doc, kind, key, fields from "doc_order" union all select who, doc, kind, key, fields from "doc_orders";
CREATE TRIGGER link_sealed before insert on member_link when new.token is not seal(unseal(new.token)) begin
  select raise(abort, 'a link is kept sealed');
end;
CREATE TRIGGER member_gone after delete on member begin
  delete from member_account where member = old.id;
  delete from member_session where member = old.id;
end;
CREATE TRIGGER member_role before insert on member begin
  select raise(abort, 'only front of house invites')
    where new.inviter is not null and not exists (select 1 from staff where id = new.inviter and front);
  select raise(abort, 'a member has a role') from (
    select iif(json_type(new.said, '$.front') is null, 0, new.said ->> 'front') front,
      iif(json_type(new.said, '$.kitchen') is null, 0, new.said ->> 'kitchen') kitchen
  ) where typeof(front) is not 'integer' or front not in (0, 1) or typeof(kitchen) is not 'integer'
    or kitchen not in (0, 1) or not (front or kitchen);
end;
CREATE TRIGGER add_dish instead of insert on doc_menu
when new.doc = 'menu' and new.kind = 'a-dish' and exists (select 1 from asks a join staff m on m.id = a.member where a.who = new.who and (m.front or m.kitchen)) begin
  select raise(abort, 'a dish with that name is already on the menu')
    where exists (select 1 from dish where name = trim(new.fields ->> 'name'));
  insert into dish (name, price, count) values (
    trim(new.fields ->> 'name'),
    iif(json_type(new.fields, '$.price') is null, 0, new.fields ->> 'price'),
    iif(json_type(new.fields, '$.count') is null, 0, new.fields ->> 'count')
  );
end;
CREATE TRIGGER change_dish instead of update on doc_menu
when old.doc = 'menu' and old.kind = 'a-dish' begin
  select raise(abort, 'a dish with that name is already on the menu')
    where exists (select 1 from dish where name = trim(new.fields ->> 'name') and id <> old.key);
  update dish set name = trim(new.fields ->> 'name'), price = new.fields ->> 'price', count = new.fields ->> 'count'
    where id = old.key and (
      name is not trim(new.fields ->> 'name') or price is not new.fields ->> 'price' or count is not new.fields ->> 'count'
    );
end;
CREATE TRIGGER drop_dish instead of delete on doc_menu
when old.doc = 'menu' and old.kind = 'a-dish' begin
  select raise(abort, 'that dish is on an order')
    where exists (
      select 1 from order_line l join orders o on o.id = l.ord
      where l.dish = old.key and o.status not in ('paid', 'void')
    );
  delete from dish where id = old.key;
end;
CREATE TRIGGER open_order instead of insert on doc_orders
when new.doc = 'orders' and new.kind = 'an-order' and exists (select 1 from asks a join staff m on m.id = a.member where a.who = new.who and m.front) begin
  -- its link is said here, not left to the table: a store from before sealed nothing by itself
  insert into orders (label, token) values (coalesce(trim(new.fields ->> 'label'), ''), seal(lower(hex(randomblob(16)))));
end
;
CREATE TRIGGER change_order instead of update on doc_order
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
end
;
CREATE TRIGGER add_order_line instead of insert on doc_order
when new.doc like 'order/%' and new.kind = 'an-order-line'
  and exists (select 1 from doc_order where who = new.who and doc = new.doc and kind = 'the-order') begin
  select raise(abort, 'that order is void')
    from orders where id = cast(substr(new.doc, 7) as integer) and status = 'void';
  select raise(abort, 'that order is already paid')
    from orders where id = cast(substr(new.doc, 7) as integer) and status = 'paid';
  select raise(abort, 'that order is already fired')
    from orders where id = cast(substr(new.doc, 7) as integer) and status not in ('open', 'in');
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
    select cast(substr(new.doc, 7) as integer), id, name, price,
      iif(json_type(new.fields, '$.qty') is null, 1, new.fields ->> 'qty')
    from dish where id = new.fields ->> 'dish'
    on conflict (ord, dish) do update set qty = qty + excluded.qty;
end;
CREATE TRIGGER change_order_line instead of update on doc_order
when old.doc like 'order/%' and old.kind = 'an-order-line' and new.fields ->> 'qty' is not old.fields ->> 'qty' begin
  select raise(abort, 'that order is void')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'void';
  select raise(abort, 'that order is already paid')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'paid';
  select raise(abort, 'that order is already fired')
    from orders where id = cast(substr(old.doc, 7) as integer) and status not in ('open', 'in');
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
CREATE TRIGGER drop_order_line instead of delete on doc_order
when old.doc like 'order/%' and old.kind = 'an-order-line' begin
  select raise(abort, 'that order is void')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'void';
  select raise(abort, 'that order is already paid')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'paid';
  select raise(abort, 'that order is already fired')
    from orders where id = cast(substr(old.doc, 7) as integer) and status not in ('open', 'in');
  select raise(abort, 'void the order instead')
    from orders where id = cast(substr(old.doc, 7) as integer) and status = 'in'
      and (select count(*) from order_line l where l.ord = orders.id) = 1;
  update dish set count = count + old.fields ->> 'qty' where id = old.fields ->> 'dish';
  delete from order_line where id = old.key;
end;
CREATE TRIGGER change_ticket instead of update on doc_kitchen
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
CREATE TRIGGER invite instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-member' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an agent doesn''t invite') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'somebody has that name') where exists (select 1 from member where name = trim(new.fields ->> 'name'));
  insert into member (name, inviter, agent, said)
    values (trim(new.fields ->> 'name'), new.who, iif(new.fields ->> 'agent', 1, 0), new.fields);
  insert into member_link (token, who) values (seal(lower(hex(randomblob(16)))), last_insert_rowid());
end;
CREATE TRIGGER name_member instead of update on doc_members
when old.kind = 'a-member' and trim(new.fields ->> 'name') is not old.fields ->> 'name' begin
  select raise(abort, 'an agent doesn''t name members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you name only yourself') where old.key is not (select member from asks where who = old.who);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.fields ->> 'name') and id <> old.key);
  update member set name = trim(new.fields ->> 'name') where id = old.key;
end;
CREATE TRIGGER replace_member_link instead of update on doc_members
when old.kind = 'a-member' and new.fields ->> 'path' is not old.fields ->> 'path' begin
  select raise(abort, 'you replace only your own link, or one you gave') where old.fields ->> 'path' is null;
  select raise(abort, 'the first link is ROOT_TOKEN') where old.fields ->> 'by' is null;
  delete from member_link where who = old.key and label is null;
  insert into member_link (token, who) values (seal(lower(hex(randomblob(16)))), old.key);
  delete from member_session where member = old.key;
end;
CREATE TRIGGER remove_member instead of delete on doc_members
when old.kind = 'a-member' begin
  select raise(abort, 'an agent doesn''t remove members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you remove only those you invited') where not old.fields ->> 'yours';
  update member set inviter = (select inviter from member where id = old.key) where inviter = old.key;
  delete from member_link where who = old.key;
  delete from member where id = old.key;
end;
CREATE TRIGGER agent_link instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-link' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'links are a person''s to give') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  insert into member_link (token, who, label, until)
    values (seal(lower(hex(randomblob(16)))), new.who, coalesce(trim(new.fields ->> 'name'), ''), new.fields ->> 'until');
end;
CREATE TRIGGER name_link instead of update on doc_members
when old.kind = 'a-link' and coalesce(trim(new.fields ->> 'name'), '') is not old.fields ->> 'name' begin
  update member_link set label = coalesce(trim(new.fields ->> 'name'), '') where id = old.key;
end;
CREATE TRIGGER end_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'until' is not old.fields ->> 'until' begin
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  update member_link set until = new.fields ->> 'until' where id = old.key;
end;
CREATE TRIGGER replace_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'path' is not old.fields ->> 'path' begin
  insert into member_link (token, who, label, until)
    select seal(lower(hex(randomblob(16)))), who, coalesce(trim(new.fields ->> 'name'), ''), new.fields ->> 'until'
    from member_link where id = old.key;
  delete from member_link where id = old.key;
end;
CREATE TRIGGER drop_link instead of delete on doc_members
when old.kind = 'a-link' begin
  delete from member_link where id = old.key;
end;
CREATE INDEX link_who on member_link (who);
CREATE INDEX member_inviter on member (inviter);
CREATE UNIQUE INDEX link_own on member_link (who) where label is null;
CREATE INDEX link_agent on member_link ('agent/' || id) where label is not null;
CREATE INDEX member_session_member on member_session (member);
CREATE INDEX orders_status on orders (status);
CREATE INDEX order_line_ord on order_line (ord);
CREATE INDEX order_line_dish on order_line (dish);
COMMIT;
