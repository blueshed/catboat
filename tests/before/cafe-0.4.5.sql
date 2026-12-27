-- The café's store as catboat 0.4.5 left it: made by examples/cafe at 0906e38, the commit public cafés are created from
-- (its src/ is 0.4.5's), and written out by SQLite's `.dump`. No LINK_KEY, and only made-up words for links: foo is
-- Root's, kit-045 Kit's (in the kitchen), writer-045 Root's agent's, and window-045 the customer's of the one order, rung
-- in, with two croissants on it. `before-compute.test.ts` starts it.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE catboat_forward (name text primary key,
      at text not null default current_timestamp);
INSERT INTO catboat_forward VALUES('a kept file says since when nothing holds it','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('catboat''s own file tables are catboat_file and catboat_sweeping','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('catboat''s file tables','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('members are catboat''s','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('cafe tables','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('cafe brochure','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('links are kept in member_link','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('catboat''s own member tables are catboat_*','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('catboat''s member tables','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('a member may be an agent, and keeps what their invitation said','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('a link may have an end','2026-12-21 23:40:49');
INSERT INTO catboat_forward VALUES('sessions track last use and public id, and store records auth mode','2026-12-21 23:40:49');
CREATE TABLE catboat_file (name text primary key, who not null, size integer not null,
      at integer not null, unheld integer);
CREATE TABLE catboat_sweeping (name text primary key);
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
INSERT INTO dish VALUES(1,'Croissant',320,4);
CREATE TABLE orders (
  id integer primary key,
  label not null default '',
  status not null default 'open' check (status in ('open', 'in', 'fired', 'up', 'run', 'paid', 'void')),
  -- the customer's link, encrypted by the insert trigger (`open_order`)
  token unique
);
INSERT INTO orders VALUES(1,'Window','in','window-045');
CREATE TABLE order_line (
  id integer primary key,
  ord integer references orders,
  dish integer references dish on delete set null,
  name not null,
  price integer not null,
  qty integer constraint "quantity must be at least one" check (typeof(qty) = 'integer' and qty >= 1),
  unique (ord, dish)
);
INSERT INTO order_line VALUES(1,1,1,'Croissant',320,2);
CREATE TABLE brochure (
  id integer primary key,
  name unique constraint "a brochure needs a name" check (name is not null and trim(name) <> ''),
  file not null
);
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
INSERT INTO member VALUES(2,'Kit',1,0,'{"name":"Kit","kitchen":1}');
CREATE TABLE catboat_link (
  id integer primary key autoincrement,
  token unique not null,
  member integer references member,
  -- null for a member's own; a name, for one they made for an agent
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
  -- the moment it ends (2027-01-31T00:00:00Z), or null: it doesn't
  until
);
INSERT INTO catboat_link VALUES(1,'foo',1,NULL,NULL);
INSERT INTO catboat_link VALUES(2,'kit-045',2,NULL,NULL);
INSERT INTO catboat_link VALUES(3,'writer-045',1,'Writer',NULL);
CREATE TABLE catboat_account (
  issuer not null,
  subject not null,
  member integer not null unique references member,
  primary key (issuer, subject)
) without rowid;
CREATE TABLE catboat_session (
  token primary key,
  member integer not null references member,
  made integer not null,
  used integer not null default 0,
  sid not null default ''
) without rowid;
CREATE TABLE catboat_auth (
  mode primary key,
  at integer not null,
  max_age integer not null default 28800000,
  idle integer not null default 1800000
) without rowid;
CREATE TABLE catboat_present (who not null primary key) without rowid;
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('catboat_link',3);
CREATE VIEW member_links (token, who, agent) as
select l.token, iif(l.label is null, l.member, 'agent/' || l.id), iif(l.label is not null or m.agent, 1, 0)
  from catboat_link l join member m on m.id = l.member
  where l.until is null or l.until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now');
CREATE VIEW catboat_agent_name (who, name) as
select id, name from member where agent
union all
select 'agent/' || id, label from catboat_link where label is not null;
CREATE VIEW asks (who, member, agent) as
select id, id, agent from member
union all
select 'agent/' || id, member, 1 from catboat_link where label is not null;
CREATE VIEW catboat_member_colour (member, colour) as
select id, (id - 1) % 6 + 1 from member;
CREATE VIEW members (who, doc, kind, key, fields) as
select a.who, 'members', 'a-member', m.id,
  iif(
    exists (select 1 from catboat_auth where mode = 'accounts') and not a.agent and me.id in (m.id, m.inviter) and acc.member is not null,
    json_patch(
      json_object('name', m.name, 'by', i.name, 'me', m.id = me.id,
        'agent', iif(m.agent, 1, null), 'colour', c.colour,
        'present', iif(p.who is not null, 1, null),
        'yours', not a.agent and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
        'path', null),
      json_object('account', acc.issuer || ':' || acc.subject)
    ),
    json_object('name', m.name, 'by', i.name, 'me', m.id = me.id,
      'agent', iif(m.agent, 1, null), 'colour', c.colour,
      'present', iif(p.who is not null, 1, null),
      'yours', not a.agent and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
      'path', iif(not a.agent and me.id in (m.id, m.inviter), iif(m.agent, '/mcp/', '/in/') || (l.token), null))
  )
  from asks a join member me on me.id = a.member join member m join catboat_member_colour c on c.member = m.id
  left join member i on i.id = m.inviter
  left join catboat_link l on l.member = m.id and l.label is null
  left join catboat_account acc on acc.member = m.id
  left join catboat_present p on p.who = m.id
union all
-- a link a member made for an agent is seen by that member alone; `ended` once it is past its end
select l.member, 'members', 'a-link', l.id, json_object('name', l.label, 'path', '/mcp/' || (l.token),
    'colour', c.colour, 'until', l.until,
    'ended', iif(l.until <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1, null))
  from catboat_link l join catboat_member_colour c on c.member = l.member where l.label is not null
union all
-- a member's own active sessions in account mode (never exposed in link mode or to agents/other members)
select s.member, 'members', 'a-session', s.sid, json_object('made', s.made, 'used', s.used)
  from catboat_session s join catboat_auth a on a.mode = 'accounts'
  where s.sid <> ''
    and s.made > unixepoch('now', 'subsec') * 1000 - a.max_age
    and (a.idle = 0 or s.used > unixepoch('now', 'subsec') * 1000 - a.idle)
;
CREATE VIEW link (token, who, agent) as
select token, who, agent from member_links
union all
select token, 'order/' || id, 0 from orders;
CREATE VIEW staff (id, name, front, kitchen, inviter) as
select id, name, iif(json_type(said, '$.front') is null, 0, said ->> 'front'),
  iif(json_type(said, '$.kitchen') is null, 0, said ->> 'kitchen'), inviter from member;
CREATE VIEW an_order (id, label, status, total, dishes, path) as
select o.id, o.label, o.status,
  coalesce((select sum(l.qty * l.price) from order_line l where l.ord = o.id), 0),
  coalesce((select sum(l.qty) from order_line l where l.ord = o.id), 0),
  '/order?link=' || (o.token)
from orders o;
CREATE VIEW doc_menu (who, doc, kind, key, fields) as
select a.who, 'menu', 'a-dish', d.id, json_object('name', d.name, 'price', d.price, 'count', d.count)
  from asks a join staff m on m.id = a.member join dish d where m.front or m.kitchen;
CREATE VIEW doc_orders (who, doc, kind, key, fields) as
select a.who, 'orders', 'an-order', o.id,
  json_object('label', o.label, 'status', o.status, 'total', o.total, 'dishes', o.dishes, 'path', iif(a.agent, null, o.path))
  from asks a join staff m on m.id = a.member join an_order o where m.front and o.status not in ('paid', 'void');
CREATE VIEW doc_order (who, doc, kind, key, fields) as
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
  from order_line l
;
CREATE VIEW doc_kitchen (who, doc, kind, key, fields, sort) as
select a.who, 'kitchen', 'a-ticket', o.id, json_object('label', o.label, 'status', o.status),
  printf('%010d-0', o.id)
  from asks a join staff m on m.id = a.member join orders o where m.kitchen and o.status in ('in', 'fired', 'up')
union all
select a.who, 'kitchen', 'a-ticket-line', l.id, json_object('ticket', l.ord, 'name', l.name, 'qty', l.qty),
  printf('%010d-1-%010d', l.ord, l.id)
  from asks a join staff m on m.id = a.member join orders o on o.status in ('in', 'fired', 'up')
  join order_line l on l.ord = o.id where m.kitchen;
CREATE VIEW doc_members (who, doc, kind, key, fields) as
select m.who, m.doc, m.kind, m.key,
  iif(m.kind = 'a-member', json_patch(m.fields, json_object('front', s.front, 'kitchen', s.kitchen)), m.fields)
  from members m left join staff s on s.id = m.key and m.kind = 'a-member';
CREATE VIEW doc_brochure (who, doc, kind, key, fields) as
select 'anyone', 'brochure', 'a-brochure', id, json_object('name', name, 'file', file) from brochure
union all
select a.who, 'brochure', 'a-brochure', b.id, json_object('name', b.name, 'file', b.file)
  from asks a join staff m on m.id = a.member join brochure b where m.front or m.kitchen;
CREATE VIEW docs (who, doc, kind, key, fields) as select who, doc, kind, key, fields from "doc_brochure" union all select who, doc, kind, key, fields from "doc_kitchen" union all select who, doc, kind, key, fields from "doc_members" union all select who, doc, kind, key, fields from "doc_menu" union all select who, doc, kind, key, fields from "doc_order" union all select who, doc, kind, key, fields from "doc_orders";
CREATE TRIGGER catboat_member_gone after delete on member begin
  delete from catboat_account where member = old.id;
  delete from catboat_session where member = old.id;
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
  insert into orders (label, token) values (coalesce(trim(new.fields ->> 'label'), ''), (lower(hex(randomblob(16)))));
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
CREATE TRIGGER change_order_line instead of update on doc_order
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
CREATE TRIGGER drop_order_line instead of delete on doc_order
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
CREATE TRIGGER add_brochure instead of insert on doc_brochure
when new.doc = 'brochure' and new.kind = 'a-brochure'
  and exists (select 1 from asks a join staff m on m.id = a.member where a.who = new.who and m.front) begin
  select raise(abort, 'a file is one that was kept here')
    where not exists (select 1 from catboat_file where name = new.fields ->> 'file');
  select raise(abort, 'a brochure with that name is already here')
    where exists (select 1 from brochure where name = trim(new.fields ->> 'name'));
  insert into brochure (name, file) values (trim(new.fields ->> 'name'), new.fields ->> 'file');
end;
CREATE TRIGGER drop_brochure instead of delete on doc_brochure
when old.doc = 'brochure' and old.kind = 'a-brochure'
  and exists (select 1 from asks a join staff m on m.id = a.member where a.who = old.who and m.front) begin
  delete from brochure where id = old.key;
end;
CREATE TRIGGER catboat_invite instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-member' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an agent doesn''t invite') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'somebody has that name') where exists (select 1 from member where name = trim(new.fields ->> 'name'));
  insert into member (name, inviter, agent, said)
    values (trim(new.fields ->> 'name'), new.who, iif(new.fields ->> 'agent', 1, 0), new.fields);
  insert into catboat_link (token, member, until)
    values (
      (lower(hex(randomblob(16)))),
      last_insert_rowid(),
      iif(
        exists (select 1 from catboat_auth where mode = 'accounts') and not iif(new.fields ->> 'agent', 1, 0),
        strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days'),
        null
      )
    );
end;
CREATE TRIGGER catboat_name_member instead of update on doc_members
when old.kind = 'a-member' and trim(new.fields ->> 'name') is not old.fields ->> 'name' begin
  select raise(abort, 'an agent doesn''t name members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you name only yourself') where old.key is not (select member from asks where who = old.who);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.fields ->> 'name') and id <> old.key);
  update member set name = trim(new.fields ->> 'name') where id = old.key;
end;
CREATE TRIGGER catboat_replace_member_link instead of update on doc_members
when old.kind = 'a-member' and new.fields ->> 'replace' is not null begin
  select raise(abort, 'write { replace: 1 } to replace a link')
    where typeof(new.fields ->> 'replace') <> 'integer' or new.fields ->> 'replace' <> 1;
  select raise(abort, 'you replace only your own link, or one you gave')
    where exists (select 1 from asks where who = old.who and agent)
       or not exists (select 1 from member m join asks a on a.who = old.who where m.id = old.key and a.member in (m.id, m.inviter));
  select raise(abort, 'the first link is ROOT_TOKEN') where old.fields ->> 'by' is null;
  update catboat_link set token = (lower(hex(randomblob(16)))),
    until = iif(exists (select 1 from catboat_auth where mode = 'accounts') and not (select agent from member where id = old.key),
      strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days'), null)
    where member = old.key and label is null;
  delete from catboat_session where member = old.key;
end;
CREATE TRIGGER catboat_rebind_member instead of update on doc_members
when old.kind = 'a-member' and new.fields ->> 'rebind' is not null begin
  select raise(abort, 'write { rebind: 1 } to re-invite a member')
    where typeof(new.fields ->> 'rebind') <> 'integer' or new.fields ->> 'rebind' <> 1;
  select raise(abort, 're-inviting needs account sign-in')
    where not exists (select 1 from catboat_auth where mode = 'accounts');
  select raise(abort, 'an agent is not re-invited')
    where (select agent from member where id = old.key);
  select raise(abort, 'you re-invite only those you invited') where not old.fields ->> 'yours';
  delete from catboat_account where member = old.key;
  delete from catboat_session where member = old.key;
  update catboat_link set token = (lower(hex(randomblob(16)))),
    until = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days')
    where member = old.key and label is null;
end;
CREATE TRIGGER catboat_remove_member instead of delete on doc_members
when old.kind = 'a-member' begin
  select raise(abort, 'an agent doesn''t remove members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you remove only those you invited') where not old.fields ->> 'yours';
  update member set inviter = (select inviter from member where id = old.key) where inviter = old.key;
  delete from catboat_link where member = old.key;
  delete from member where id = old.key;
end;
CREATE TRIGGER catboat_agent_link instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-link' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'links are a person''s to give') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  insert into catboat_link (token, member, label, until)
    values ((lower(hex(randomblob(16)))), new.who, coalesce(trim(new.fields ->> 'name'), ''), new.fields ->> 'until');
end;
CREATE TRIGGER catboat_name_link instead of update on doc_members
when old.kind = 'a-link' and coalesce(trim(new.fields ->> 'name'), '') is not old.fields ->> 'name' begin
  update catboat_link set label = coalesce(trim(new.fields ->> 'name'), '') where id = old.key;
end;
CREATE TRIGGER catboat_end_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'until' is not old.fields ->> 'until' begin
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  update catboat_link set until = new.fields ->> 'until' where id = old.key;
end;
CREATE TRIGGER catboat_replace_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'replace' is not null begin
  select raise(abort, 'write { replace: 1 } to replace a link')
    where typeof(new.fields ->> 'replace') <> 'integer' or new.fields ->> 'replace' <> 1;
  update catboat_link set token = (lower(hex(randomblob(16)))) where id = old.key;
end;
CREATE TRIGGER catboat_drop_link instead of delete on doc_members
when old.kind = 'a-link' begin
  delete from catboat_link where id = old.key;
end;
CREATE TRIGGER catboat_drop_session instead of delete on doc_members
when old.kind = 'a-session' begin
  delete from catboat_session where sid = old.key and member = old.who;
end;
CREATE INDEX catboat_file_who on catboat_file (who);
CREATE INDEX orders_status on orders (status);
CREATE INDEX order_line_ord on order_line (ord);
CREATE INDEX order_line_dish on order_line (dish);
CREATE INDEX catboat_link_member on catboat_link (member);
CREATE INDEX catboat_member_inviter on member (inviter);
CREATE UNIQUE INDEX catboat_link_own on catboat_link (member) where label is null;
CREATE INDEX catboat_link_agent on catboat_link ('agent/' || id) where label is not null;
CREATE INDEX catboat_session_member on catboat_session (member);
COMMIT;
