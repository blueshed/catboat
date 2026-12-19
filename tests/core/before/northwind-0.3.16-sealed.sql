-- Authentic catboat v0.3.16 (c40da02) sealed Northwind store generated with LINK_KEY=test-0316-secret (strictly synthetic test data).
-- Trimmed to 1 row per table; customer VINET holds a real v0.3.16 seal()ed token (plain: c526e134fe4bec57128b4fa15997bc82).
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE brought_forward (step text primary key, at text not null default (datetime('now')));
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
INSERT INTO member VALUES(1,'Andrew Fuller',NULL,0,'{}');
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
CREATE TABLE employee (
  id integer primary key,
  last not null,
  first not null,
  title,
  courtesy,
  hired,
  city,
  country,
  phone,
  extension,
  notes,
  reports_to integer references employee constraint "nobody reports to themself" check (reports_to is not id)
);
INSERT INTO employee VALUES(2,'Fuller','Andrew','Vice President, Sales','Dr.','1992-08-14','Tacoma','USA','(206) 555-9482','3457','Andrew received his BTS commercial in 1974 and a Ph.D. in international marketing from the University of Dallas in 1981.  He is fluent in French and Italian and reads German.  He joined the company as a sales representative, was promoted to sales manager in January 1992 and to vice president of sales in March 1993.  Andrew is a member of the Sales Management Roundtable, the Seattle Chamber of Commerce, and the Pacific Rim Importers Association.',NULL);
CREATE TABLE category (id integer primary key, name not null, description);
INSERT INTO category VALUES(4,'Dairy Products','Cheeses');
CREATE TABLE supplier (
  id integer primary key,
  name constraint "a supplier needs a name" check (name is not null and trim(name) <> ''),
  contact,
  title,
  address,
  city,
  region,
  postal,
  country,
  phone,
  homepage
);
INSERT INTO supplier VALUES(5,'Cooperativa de Quesos ''Las Cabras''','Antonio del Valle Saavedra','Export Administrator','Calle del Rosal 4','Oviedo','Asturias','33007','Spain','(98) 598 76 54',NULL);
CREATE TABLE product (
  id integer primary key,
  name unique constraint "a product needs a name" check (name is not null and trim(name) <> ''),
  supplier integer references supplier,
  category integer references category,
  per_unit,
  price integer not null default 0
    constraint "a price is a whole number of cents" check (typeof(price) = 'integer')
    constraint "a price can't be negative" check (price >= 0),
  stock integer not null default 0
    constraint "stock is a whole number" check (typeof(stock) = 'integer')
    constraint "stock can't be negative" check (stock >= 0),
  on_order integer not null default 0,
  reorder integer not null default 0,
  discontinued integer not null default 0 constraint "discontinued is 0 or 1" check (discontinued in (0, 1))
);
INSERT INTO product VALUES(11,'Queso Cabrales',5,4,'1 kg pkg.',2100,22,30,30,0);
CREATE TABLE customer (
  id text primary key constraint "a customer's code is five capital letters"
    check (length(id) = 5 and id = upper(id) and id glob '[A-Z][A-Z][A-Z][A-Z][A-Z]'),
  name constraint "a customer needs a name" check (name is not null and trim(name) <> ''),
  contact,
  title,
  address,
  city,
  region,
  postal,
  country,
  phone,
  -- the customer's own link, kept sealed as a member's is
  token unique default (seal(lower(hex(randomblob(16)))))
);
INSERT INTO customer VALUES('VINET','Vins et alcools Chevalier','Paul Henriot','Accounting Manager','59 rue de l''Abbaye','Reims',NULL,'51100','France','26.47.15.10','sealed.Z5fTpQA0LAzrWAmNoek72mhyFDa7Lj6oM6_Qmv6QJoGx1kQLNnJFwATzFiC0msF5');
CREATE TABLE shipper (id integer primary key, name not null, phone);
INSERT INTO shipper VALUES(3,'Federal Shipping','(503) 555-9931');
CREATE TABLE orders (
  id integer primary key,
  customer text references customer,
  employee integer references employee,
  ordered,
  required,
  shipped,
  ship_via integer references shipper,
  freight integer not null default 0
    constraint "freight is a whole number of cents" check (typeof(freight) = 'integer')
    constraint "freight can't be negative" check (freight >= 0),
  ship_name,
  ship_address,
  ship_city,
  ship_region,
  ship_postal,
  ship_country
);
INSERT INTO orders VALUES(10248,'VINET',2,'1996-07-04','1996-08-01','1996-07-16',3,3238,'Vins et alcools Chevalier','59 rue de l''Abbaye','Reims',NULL,'51100','France');
CREATE TABLE order_line (
  ord integer references orders,
  product integer references product,
  price integer not null,
  qty integer constraint "quantity must be at least one" check (typeof(qty) = 'integer' and qty >= 1),
  discount integer not null default 0
    constraint "a discount is a whole percent, 0 to 100" check (typeof(discount) = 'integer' and discount between 0 and 100),
  primary key (ord, product)
);
INSERT INTO order_line VALUES(10248,11,1400,12,0);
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
select token, 'customer/' || id, null from customer;
CREATE VIEW staff (member, employee) as
select m.id, e.id from member m join employee e on e.first || ' ' || e.last = m.name;
CREATE VIEW below (boss, employee) as
with recursive b (boss, employee) as (
  select id, id from employee
  union all
  select b.boss, e.id from b join employee e on e.reports_to = b.employee
)
select boss, employee from b;
CREATE VIEW sees (who, employee) as
select a.who, b.employee from asks a join staff s on s.member = a.member join below b on b.boss = s.employee;
CREATE VIEW us (who, employee, boss, top) as
select a.who, s.employee, exists (select 1 from employee r where r.reports_to = s.employee),
  (select reports_to is null from employee where id = s.employee)
from asks a join staff s on s.member = a.member;
CREATE VIEW a_line (ord, product, name, price, qty, discount, subtotal) as
select l.ord, l.product, p.name, l.price, l.qty, l.discount, (l.price * l.qty * (100 - l.discount) + 50) / 100
from order_line l join product p on p.id = l.product;
CREATE VIEW an_order (id, customer, company, employee, taken_by, ordered, shipped, total) as
select o.id, o.customer, c.name, o.employee, e.first || ' ' || e.last, o.ordered, o.shipped,
  coalesce((select sum(subtotal) from a_line where ord = o.id), 0)
from orders o left join customer c on c.id = o.customer left join employee e on e.id = o.employee;
CREATE VIEW order_reader (who, ord, us) as
select s.who, o.id, 1 from sees s join orders o on o.employee = s.employee
union all
select 'customer/' || o.customer, o.id, 0 from orders o;
CREATE VIEW a_product (id, category, supplier, fields) as
select id, category, supplier,
  json_object('name', name, 'per_unit', per_unit, 'price', price, 'stock', stock, 'discontinued', discontinued)
from product;
CREATE VIEW doc_orders (who, doc, kind, key, fields) as
-- orders: those I may see, newest first
select * from (
  select s.who, 'orders', 'an-order', o.id,
    json_object('customer', o.customer, 'company', o.company, 'by', o.taken_by, 'ordered', o.ordered,
      'shipped', o.shipped, 'total', o.total)
  from sees s join an_order o on o.employee = s.employee order by o.id desc
)
;
CREATE VIEW doc_order (who, doc, kind, key, fields) as
-- order/<id>: its head, edited by us until it ships
select r.who, 'order/' || o.id, 'the-order', o.id,
  json_object('customer', o.customer, 'company', c.name, 'employee', o.employee, 'by', e.first || ' ' || e.last,
    'ordered', o.ordered, 'required', o.required, 'shipped', o.shipped, 'ship_via', o.ship_via,
    'shipper', h.name, 'freight', o.freight, 'ship_name', o.ship_name, 'ship_city', o.ship_city,
    'ship_country', o.ship_country, 'total', coalesce((select sum(subtotal) from a_line where ord = o.id), 0),
    'us', r.us, 'open', r.us and o.shipped is null,
    'shippers', iif(r.us, json((select json_group_array(json_object('id', id, 'name', name)) from shipper)), null))
from order_reader r join orders o on o.id = r.ord left join customer c on c.id = o.customer
  left join employee e on e.id = o.employee left join shipper h on h.id = o.ship_via
union all
-- and its lines, each by its product
select r.who, 'order/' || l.ord, 'an-order-line', l.product,
  json_object('name', l.name, 'price', l.price, 'qty', l.qty, 'discount', l.discount, 'subtotal', l.subtotal,
    'us', r.us, 'open', r.us and o.shipped is null)
from order_reader r join a_line l on l.ord = r.ord join orders o on o.id = l.ord
;
CREATE VIEW doc_customers (who, doc, kind, key, fields) as
-- customers: every one of us reads them all
select u.who, 'customers', 'a-customer', c.id,
  json_object('name', c.name, 'contact', c.contact, 'city', c.city, 'country', c.country)
from us u join customer c
;
CREATE VIEW doc_customer (who, doc, kind, key, fields) as
-- customer/<id>: the customer, kept by us; their own link is ours to give
select u.who, 'customer/' || c.id, 'the-customer', c.id,
  json_object('name', c.name, 'contact', c.contact, 'title', c.title, 'address', c.address, 'city', c.city,
    'postal', c.postal, 'country', c.country, 'phone', c.phone,
    'path', iif(u.who glob 'agent/*', null, '/customer?link=' || unseal(c.token)))
from us u join customer c
union all
-- and to the customer, by their own link, as `customer`: they keep their own address
select 'customer/' || c.id, 'customer', 'the-customer', c.id,
  json_object('name', c.name, 'contact', c.contact, 'title', c.title, 'address', c.address, 'city', c.city,
    'postal', c.postal, 'country', c.country, 'phone', c.phone)
from customer c
union all
-- its orders: those I may see; the customer sees all of theirs
select * from (
  select s.who, 'customer/' || o.customer, 'an-order', o.id,
    json_object('customer', o.customer, 'company', o.company, 'by', o.taken_by, 'ordered', o.ordered,
      'shipped', o.shipped, 'total', o.total)
  from sees s join an_order o on o.employee = s.employee order by o.id desc
)
union all
select * from (
  select 'customer/' || o.customer, 'customer', 'an-order', o.id,
    json_object('customer', o.customer, 'company', o.company, 'by', o.taken_by, 'ordered', o.ordered,
      'shipped', o.shipped, 'total', o.total)
  from an_order o order by o.id desc
)
;
CREATE VIEW doc_products (who, doc, kind, key, fields) as
-- products: each category holding its products, and each product as a row of its own, so a write finds it
select u.who, 'products', 'a-category', c.id,
  json_object('name', c.name, 'description', c.description, 'mine', u.boss,
    'products', json((select json_group_array(json_object('kind', 'a-product', 'key', p.id, 'fields', json(p.fields)))
      from a_product p where p.category = c.id)))
from us u join category c
union all
select u.who, 'products', 'a-product', p.id, p.fields from us u join a_product p
;
CREATE VIEW doc_product (who, doc, kind, key, fields) as
-- product/<id>: its price and stock, set by the VP and a manager
select u.who, 'product/' || p.id, 'the-product', p.id,
  json_object('name', p.name, 'category', k.name, 'supplier', p.supplier, 'company', s.name,
    'per_unit', p.per_unit, 'price', p.price, 'stock', p.stock, 'on_order', p.on_order, 'reorder', p.reorder,
    'discontinued', p.discontinued, 'mine', u.boss,
    -- the suppliers to choose from, [id, name] by name, for whoever may set it (todo 69); json(), as Bun's SQLite
    -- on Linux doesn't carry JSON out of a subquery and would say it as text
    'suppliers', iif(u.boss, json((select json_group_array(json_array(id, name)) from (select id, name from supplier
      order by name))), null))
from us u join product p left join category k on k.id = p.category left join supplier s on s.id = p.supplier
;
CREATE VIEW doc_suppliers (who, doc, kind, key, fields) as
-- suppliers
select u.who, 'suppliers', 'a-supplier', s.id,
  json_object('name', s.name, 'city', s.city, 'country', s.country,
    'products', (select count(*) from product where supplier = s.id))
from us u join supplier s
;
CREATE VIEW doc_supplier (who, doc, kind, key, fields) as
-- supplier/<id>: kept by the VP and a manager, and what they supply
select u.who, 'supplier/' || s.id, 'the-supplier', s.id,
  json_object('name', s.name, 'contact', s.contact, 'title', s.title, 'address', s.address, 'city', s.city,
    'postal', s.postal, 'country', s.country, 'phone', s.phone, 'homepage', s.homepage, 'mine', u.boss)
from us u join supplier s
union all
select u.who, 'supplier/' || p.supplier, 'a-product', p.id, p.fields from us u join a_product p
where p.supplier is not null
;
CREATE VIEW doc_employee (who, doc, kind, key, fields) as
-- employee/<id>: read by them and those above them; who reports to whom is the VP's
select s.who, 'employee/' || e.id, 'the-employee', e.id,
  json_object('name', e.first || ' ' || e.last, 'title', e.title, 'hired', e.hired, 'city', e.city,
    'country', e.country, 'phone', e.phone, 'extension', e.extension, 'notes', e.notes,
    'reports_to', e.reports_to, 'boss', (select first || ' ' || last from employee where id = e.reports_to),
    -- their boss is a way to go only for whoever may read the boss
    'up', exists (select 1 from sees x where x.who = s.who and x.employee = e.reports_to),
    'me', e.id = u.employee, 'top', u.top,
    'member', exists (select 1 from staff where employee = e.id),
    'bosses', iif(u.top, json((select json_group_array(json_object('id', id, 'name', first || ' ' || last))
      from employee where id <> e.id)), null))
from sees s join us u on u.who = s.who join employee e on e.id = s.employee
union all
select s.who, 'employee/' || e.reports_to, 'a-report', e.id, json_object('name', e.first || ' ' || e.last, 'title', e.title)
from sees s join employee e on e.reports_to = s.employee
;
CREATE VIEW doc_sales (who, doc, kind, key, fields) as
-- sales: what each of those I see sold, by month; a sum is read and heard, never written
select * from (
  select s.who, 'sales', 'a-sum', o.employee || '/' || substr(o.ordered, 1, 7),
    json_object('employee', o.employee, 'name', min(o.taken_by), 'month', substr(o.ordered, 1, 7),
      'orders', count(*), 'total', sum(o.total))
  from sees s join an_order o on o.employee = s.employee
  group by s.who, o.employee, substr(o.ordered, 1, 7)
  order by substr(o.ordered, 1, 7) desc, min(o.taken_by)
)
;
CREATE VIEW doc_skill (who, doc, kind, key, fields) as
-- skill: what an agent at the door is told of whom it works for, and what only they may do (before Northwind's
-- words for everyone, northwind.md)
select u.who, 'skill', 'a-word', 1, json_object('text',
  'You work at Northwind, a trading company''s order desk: it sells food and drink to shops and restaurants. You ' ||
  'work there for ' || e.first || ' ' || e.last || ', ' || e.title || ' (`employee/' || e.id || '`). What you do ' ||
  'is done as ' || e.first || ': an order you take is taken by ' || e.first || ' ' || e.last || ', and you are ' ||
  'refused what ' || e.first || ' would be.' || char(10, 10) ||
  iif(u.top, e.first || ' is the VP, and reports to no one.',
    e.first || ' reports to ' || r.first || ' ' || r.last || '.') || char(10, 10) ||
  iif(u.boss,
    'You see ' || (select count(*) from orders o join below b on b.employee = o.employee where b.boss = e.id) ||
    ' orders: ' || e.first || '''s own, and those of the people below them:' || char(10, 10) ||
    (select group_concat(line, char(10)) from (
      select '- ' || x.first || ' ' || x.last || ', ' || x.title ||
        iif(x.reports_to = e.id, '', ', reports to ' || y.first || ' ' || y.last) ||
        ' (`employee/' || x.id || '`): ' || (select count(*) from orders where employee = x.id) || ' orders' line
      from below b join employee x on x.id = b.employee join employee y on y.id = x.reports_to
      where b.boss = e.id and x.id <> e.id order by x.reports_to, x.id)),
    'You see ' || e.first || '''s own ' || (select count(*) from orders where employee = e.id) || ' orders.') ||
  char(10, 10) || e.first || ' takes orders and works on them until they ship, and keeps the customers.' ||
  iif(u.boss, ' They keep the products and the suppliers too.',
    ' Products and suppliers they read but don''t change: a change to one is for ' || r.first || ' ' || r.last ||
    ' to make.') ||
  iif(u.top, ' And they say who reports to whom.', ''))
from us u join employee e on e.id = u.employee left join employee r on r.id = e.reports_to
union all
select u.who, 'skill', 'a-word', 2, json_object('text',
  '**Keep products.** `edit_thing` a `the-product` on `product/<id>`: `price` in cents, `stock`, `discontinued` ' ||
  '(`1` or `0`) and `supplier`, an `a-supplier`''s id (its `suppliers` says each, as [id, name]). Add one: `add_thing {"doc": "products", "kind": "a-product", "fields": {"name": "Earl Grey", ' ||
  '"category": 1}}`, where `category` is an `a-category`''s id.' || char(10, 10) ||
  '**Keep suppliers.** `add_thing` an `a-supplier` on `suppliers` with `name` and `country`; `edit_thing` a ' ||
  '`the-supplier` on `supplier/<id>` for their details.')
from us u where u.boss
union all
select u.who, 'skill', 'a-word', 3, json_object('text',
  '**Say who reports to whom.** `edit_thing` a `the-employee` on `employee/<id>` with `reports_to`, the id of ' ||
  'their new boss. Everyone but the VP reports to someone.')
from us u where u.top
;
CREATE VIEW doc_members (who, doc, kind, key, fields) as
-- members: who's in, each as the employee they are, and the links I made for agents
select m.who, m.doc, m.kind, m.key,
  iif(m.kind = 'a-member', json_patch(m.fields, json_object('employee', s.employee,
    'boss', exists (select 1 from employee where reports_to = s.employee))), m.fields)
from members m left join staff s on s.member = m.key and m.kind = 'a-member'
;
CREATE VIEW docs (who, doc, kind, key, fields) as select who, doc, kind, key, fields from "doc_customer" union all select who, doc, kind, key, fields from "doc_customers" union all select who, doc, kind, key, fields from "doc_employee" union all select who, doc, kind, key, fields from "doc_members" union all select who, doc, kind, key, fields from "doc_order" union all select who, doc, kind, key, fields from "doc_orders" union all select who, doc, kind, key, fields from "doc_product" union all select who, doc, kind, key, fields from "doc_products" union all select who, doc, kind, key, fields from "doc_sales" union all select who, doc, kind, key, fields from "doc_skill" union all select who, doc, kind, key, fields from "doc_supplier" union all select who, doc, kind, key, fields from "doc_suppliers";
CREATE TRIGGER link_sealed before insert on member_link when new.token is not seal(unseal(new.token)) begin
  select raise(abort, 'a link is kept sealed');
end;
CREATE TRIGGER member_gone after delete on member begin
  delete from member_account where member = old.id;
  delete from member_session where member = old.id;
end;
CREATE TRIGGER member_employee before insert on member when new.inviter is not null begin
  select raise(abort, 'a member is one of our employees, by their name')
    where not exists (select 1 from employee where first || ' ' || last = new.name);
  select raise(abort, 'you invite only those below you')
    where not exists (
      select 1 from staff s join below b on b.boss = s.employee join employee e on e.id = b.employee
      where s.member = new.inviter and b.employee <> s.employee and e.first || ' ' || e.last = new.name
    );
end;
CREATE TRIGGER member_named before update of name on member
when not exists (select 1 from employee where first || ' ' || last = new.name) begin
  select raise(abort, 'a member keeps their employee''s name');
end;
CREATE TRIGGER add_order instead of insert on doc_orders
when new.doc = 'orders' and new.kind = 'an-order' and exists (select 1 from us where who = new.who) begin
  select raise(abort, 'no such customer')
    where not exists (select 1 from customer where id = upper(trim(new.fields ->> 'customer')));
  insert into orders (customer, employee, ordered, required, ship_name, ship_address, ship_city, ship_region,
    ship_postal, ship_country)
  select c.id, u.employee, date('now'), date('now', '+28 days'), c.name, c.address, c.city, c.region, c.postal,
    c.country
  from customer c join us u on u.who = new.who where c.id = upper(trim(new.fields ->> 'customer'));
end;
CREATE TRIGGER change_order instead of update on doc_order
when old.doc like 'order/%' and old.kind = 'the-order' begin
  select raise(abort, 'only we change an order') where not old.fields ->> 'us';
  select raise(abort, 'a shipped order is only read') where old.fields ->> 'shipped' is not null;
  select raise(abort, 'no such shipper')
    where new.fields ->> 'ship_via' is not old.fields ->> 'ship_via' and new.fields ->> 'ship_via' is not null
      and not exists (select 1 from shipper where id = new.fields ->> 'ship_via');
  select raise(abort, 'an order needs a line before it ships')
    where new.fields ->> 'shipped' is not null and not exists (select 1 from order_line where ord = old.key);
  select raise(abort, 'say who ships it first')
    where new.fields ->> 'shipped' is not null and new.fields ->> 'ship_via' is null;
  update orders set ship_via = new.fields ->> 'ship_via', required = new.fields ->> 'required',
      freight = new.fields ->> 'freight', shipped = iif(new.fields ->> 'shipped' is null, null, date('now'))
    where id = old.key and (ship_via is not new.fields ->> 'ship_via' or required is not new.fields ->> 'required'
      or freight is not new.fields ->> 'freight' or new.fields ->> 'shipped' is not null);
end;
CREATE TRIGGER add_line instead of insert on doc_order
when new.doc like 'order/%' and new.kind = 'an-order-line'
  and exists (select 1 from doc_order where who = new.who and doc = new.doc and kind = 'the-order') begin
  select raise(abort, 'only we change an order')
    where not exists (select 1 from us where who = new.who);
  select raise(abort, 'a shipped order is only read')
    from orders where id = cast(substr(new.doc, 7) as integer) and shipped is not null;
  select raise(abort, 'no such product')
    where not exists (select 1 from product where id = new.fields ->> 'product');
  select raise(abort, 'a discontinued product can''t be ordered')
    from product where id = new.fields ->> 'product' and discontinued;
  insert into order_line (ord, product, price, qty)
  select cast(substr(new.doc, 7) as integer), id, price, iif(json_type(new.fields, '$.qty') is null, 1, new.fields ->> 'qty')
  from product where id = new.fields ->> 'product'
  on conflict (ord, product) do update set qty = qty + excluded.qty;
end;
CREATE TRIGGER change_line instead of update on doc_order
when old.doc like 'order/%' and old.kind = 'an-order-line' begin
  select raise(abort, 'only we change an order') where not old.fields ->> 'us';
  select raise(abort, 'a shipped order is only read') where not old.fields ->> 'open';
  update order_line set qty = new.fields ->> 'qty', discount = new.fields ->> 'discount'
    where ord = cast(substr(old.doc, 7) as integer) and product = old.key
      and (qty is not new.fields ->> 'qty' or discount is not new.fields ->> 'discount');
end;
CREATE TRIGGER drop_line instead of delete on doc_order
when old.doc like 'order/%' and old.kind = 'an-order-line' begin
  select raise(abort, 'only we change an order') where not old.fields ->> 'us';
  select raise(abort, 'a shipped order is only read') where not old.fields ->> 'open';
  delete from order_line where ord = cast(substr(old.doc, 7) as integer) and product = old.key;
end;
CREATE TRIGGER add_customer instead of insert on doc_customers
when new.doc = 'customers' and new.kind = 'a-customer' and exists (select 1 from us where who = new.who) begin
  select raise(abort, 'a customer with that code is already here')
    where exists (select 1 from customer where id = upper(trim(new.fields ->> 'code')));
  insert into customer (id, name, country) values (upper(trim(new.fields ->> 'code')), trim(new.fields ->> 'name'),
    new.fields ->> 'country');
end;
CREATE TRIGGER change_customer instead of update on doc_customer
when old.doc like 'customer%' and old.kind = 'the-customer' begin
  select raise(abort, 'only we rename a customer')
    where old.doc = 'customer' and new.fields ->> 'name' is not old.fields ->> 'name';
  update customer set name = trim(new.fields ->> 'name'), contact = new.fields ->> 'contact',
      title = new.fields ->> 'title', address = new.fields ->> 'address', city = new.fields ->> 'city',
      postal = new.fields ->> 'postal', country = new.fields ->> 'country', phone = new.fields ->> 'phone'
    where id = old.key and (name is not trim(new.fields ->> 'name') or contact is not new.fields ->> 'contact'
      or title is not new.fields ->> 'title' or address is not new.fields ->> 'address'
      or city is not new.fields ->> 'city' or postal is not new.fields ->> 'postal'
      or country is not new.fields ->> 'country' or phone is not new.fields ->> 'phone');
end;
CREATE TRIGGER add_product instead of insert on doc_products
when new.doc = 'products' and new.kind = 'a-product' begin
  select raise(abort, 'only the VP and a manager add a product')
    where not exists (select 1 from us where who = new.who and boss);
  select raise(abort, 'a product with that name is already here')
    where exists (select 1 from product where name = trim(new.fields ->> 'name'));
  select raise(abort, 'no such category')
    where not exists (select 1 from category where id = new.fields ->> 'category');
  insert into product (name, category) values (trim(new.fields ->> 'name'), new.fields ->> 'category');
end;
CREATE TRIGGER change_product instead of update on doc_product
when old.doc like 'product/%' and old.kind = 'the-product' begin
  select raise(abort, 'only the VP and a manager change a product') where not old.fields ->> 'mine';
  select raise(abort, 'no such supplier') where new.fields ->> 'supplier' is not null
    and not exists (select 1 from supplier where id = new.fields ->> 'supplier');
  update product set price = new.fields ->> 'price', stock = new.fields ->> 'stock',
      discontinued = new.fields ->> 'discontinued', supplier = new.fields ->> 'supplier'
    where id = old.key and (price is not new.fields ->> 'price' or stock is not new.fields ->> 'stock'
      or discontinued is not new.fields ->> 'discontinued' or supplier is not new.fields ->> 'supplier');
end;
CREATE TRIGGER add_supplier instead of insert on doc_suppliers
when new.doc = 'suppliers' and new.kind = 'a-supplier' begin
  select raise(abort, 'only the VP and a manager add a supplier')
    where not exists (select 1 from us where who = new.who and boss);
  insert into supplier (name, country) values (trim(new.fields ->> 'name'), new.fields ->> 'country');
end;
CREATE TRIGGER change_supplier instead of update on doc_supplier
when old.doc like 'supplier/%' and old.kind = 'the-supplier' begin
  select raise(abort, 'only the VP and a manager change a supplier') where not old.fields ->> 'mine';
  update supplier set name = trim(new.fields ->> 'name'), contact = new.fields ->> 'contact',
      title = new.fields ->> 'title', address = new.fields ->> 'address', city = new.fields ->> 'city',
      postal = new.fields ->> 'postal', country = new.fields ->> 'country', phone = new.fields ->> 'phone',
      homepage = new.fields ->> 'homepage'
    where id = old.key and (name is not trim(new.fields ->> 'name') or contact is not new.fields ->> 'contact'
      or title is not new.fields ->> 'title' or address is not new.fields ->> 'address'
      or city is not new.fields ->> 'city' or postal is not new.fields ->> 'postal'
      or country is not new.fields ->> 'country' or phone is not new.fields ->> 'phone'
      or homepage is not new.fields ->> 'homepage');
end;
CREATE TRIGGER change_employee instead of update on doc_employee
when old.doc like 'employee/%' and old.kind = 'the-employee'
  and new.fields ->> 'reports_to' is not old.fields ->> 'reports_to' begin
  select raise(abort, 'only the VP says who reports to whom') where not old.fields ->> 'top';
  select raise(abort, 'everyone but the VP reports to someone') where new.fields ->> 'reports_to' is null;
  select raise(abort, 'nobody reports to someone below them')
    where exists (select 1 from below where boss = old.key and employee = new.fields ->> 'reports_to');
  select raise(abort, 'no such employee')
    where not exists (select 1 from employee where id = new.fields ->> 'reports_to');
  update employee set reports_to = new.fields ->> 'reports_to' where id = old.key;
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
CREATE INDEX employee_reports_to on employee (reports_to);
CREATE INDEX orders_employee on orders (employee);
CREATE INDEX orders_customer on orders (customer);
CREATE INDEX order_line_product on order_line (product);
CREATE INDEX product_supplier on product (supplier);
CREATE INDEX product_category on product (category);
COMMIT;
