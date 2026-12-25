-- Northwind, as one migration: its tables, who sees what (the views), and what a write means (the triggers). It is run once on
-- a store and never changed: a change is another migration, after it.
-- Its map is map.svg, beside this: a route is #/ and a doc's name.
-- Who's in, and their links, are catboat's (`members`). A member is one of the employees, by their name;
-- a customer comes in by their own link, to their own company.
-- Money is whole cents; a discount a whole percent.

-- A rule a row must keep is on its table, named in the words a refusal says.
create table employee (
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
create table category (id integer primary key, name not null, description);
create table supplier (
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
create table product (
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
create table customer (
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
  -- the customer's own link, encrypted where LINK_KEY is set
  token unique default (encrypt(lower(hex(randomblob(16)))))
);
create table shipper (id integer primary key, name not null, phone);
create table orders (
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
create table order_line (
  ord integer references orders,
  product integer references product,
  price integer not null,
  qty integer constraint "quantity must be at least one" check (typeof(qty) = 'integer' and qty >= 1),
  discount integer not null default 0
    constraint "a discount is a whole percent, 0 to 100" check (typeof(discount) = 'integer' and discount between 0 and 100),
  primary key (ord, product)
);

-- What the view joins by: a doc is asked for one who at a time.
create index employee_reports_to on employee (reports_to);
create index orders_employee on orders (employee);
create index orders_customer on orders (customer);
create index order_line_product on order_line (product);
create index product_supplier on product (supplier);
create index product_category on product (category);

-- A who is a bearer: a member's own link, a member's agent link, or a customer's own link (not a member).
create view link (token, who, agent) as
select token, who, agent from member_links
union all
select token, 'customer/' || id, 0 from customer;

-- A member is the employee whose name they have.
create view staff (member, employee) as
select m.id, e.id from member m join employee e on e.first || ' ' || e.last = m.name;

-- Who is below whom, down the ReportsTo tree: each is below themself. (`union`, not `union all`, comes to an end
-- though someone were below themself.)
create view below (boss, employee) as
with recursive b (boss, employee) as (
  select id, id from employee
  union
  select b.boss, e.id from b join employee e on e.reports_to = b.employee
)
select boss, employee from b;

-- How far down the tree each of us is, and by whom: a path down it, to list everyone beneath whom they report to.
create view tree (employee, deep, path) as
with recursive t (employee, deep, path) as (
  select id, 0, printf('%06d', id) from employee where reports_to is null
  union all
  select e.id, t.deep + 1, t.path || printf('/%06d', e.id) from t join employee e on e.reports_to = t.employee
)
select employee, deep, path from t;

-- However it is changed, nobody comes to be above themself.
create trigger employee_no_cycle before update of reports_to on employee begin
  select raise(abort, 'nobody reports to someone below them')
    where exists (select 1 from below where boss = old.id and employee = new.reports_to);
end;

-- The rule, in one sentence: you see the orders taken by you or by anyone below you.
create view sees (who, employee) as
select a.who, b.employee from asks a join staff s on s.member = a.member join below b on b.boss = s.employee;

-- Each who that is one of us: which employee, whether they are an agent, whether anyone reports to them (the VP
-- and a manager), and whether they are the top of the tree (the VP).
create view us (who, employee, agent, boss, top) as
select a.who, s.employee, a.agent, exists (select 1 from employee r where r.reports_to = s.employee),
  (select reports_to is null from employee where id = s.employee)
from asks a join staff s on s.member = a.member;

-- Whoever invites someone, invites one of the employees below them, by the employee's name.
create trigger member_employee before insert on member when new.inviter is not null begin
  select raise(abort, 'a member is one of our employees, by their name')
    where not exists (select 1 from employee where first || ' ' || last = new.name);
  select raise(abort, 'you invite only those below you')
    where not exists (
      select 1 from staff s join below b on b.boss = s.employee join employee e on e.id = b.employee
      where s.member = new.inviter and b.employee <> s.employee and e.first || ' ' || e.last = new.name
    );
end;
-- What a member sees goes by that name, so they keep it: changing it would make them someone else. The first member, who
-- nobody invited, may take an employee's.
create trigger member_named before update of name on member
when new.name <> old.name and exists (select 1 from staff where member = old.id)
  or not exists (select 1 from employee where first || ' ' || last = new.name) begin
  select raise(abort, 'a member keeps their employee''s name');
end;

-- A line, and what it comes to: its price times its quantity, less its discount, in whole cents.
create view a_line (ord, product, name, price, qty, discount, subtotal) as
select l.ord, l.product, p.name, l.price, l.qty, l.discount, (l.price * l.qty * (100 - l.discount) + 50) / 100
from order_line l join product p on p.id = l.product;

-- An order's summary, shared by its row and `sales`.
create view an_order (id, customer, company, employee, taken_by, ordered, required, shipped, total) as
select o.id, o.customer, c.name, o.employee, e.first || ' ' || e.last, o.ordered, o.required, o.shipped,
  coalesce((select sum(subtotal) from a_line where ord = o.id), 0)
from orders o left join customer c on c.id = o.customer left join employee e on e.id = o.employee;

-- An order as a row: in `orders`, and among its customer's.
create view an_order_row (id, customer, employee, fields) as
select id, customer, employee,
  json_object('customer', customer, 'company', company, 'employee', employee, 'by', taken_by, 'ordered', ordered,
    'required', required, 'shipped', shipped, 'total', total)
from an_order;

-- Who reads each order: whoever sees whoever took it (and is one of us), and its customer.
create view order_reader (who, ord, us) as
select s.who, o.id, 1 from sees s join orders o on o.employee = s.employee
union all
select 'customer/' || o.customer, o.id, 0 from orders o;

-- A product as a row: in `products`, in its category, and in its supplier's doc.
create view a_product (id, category, supplier, fields) as
select id, category, supplier,
  json_object('name', name, 'per_unit', per_unit, 'price', price, 'stock', stock, 'reorder', reorder,
    'discontinued', discontinued)
from product;

-- Each doc is a view of its own, named by its first word: `orders`, each `order/<id>`, ….
create view doc_orders (who, doc, kind, key, fields) as
-- orders: those I may see, newest first
select * from (
  select s.who, 'orders', 'an-order', o.id, o.fields from sees s join an_order_row o on o.employee = s.employee order by o.id desc
);

create view doc_order (who, doc, kind, key, fields) as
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
from order_reader r join a_line l on l.ord = r.ord join orders o on o.id = l.ord;

create view doc_customers (who, doc, kind, key, fields) as
-- customers: every one of us reads them all
select u.who, 'customers', 'a-customer', c.id,
  json_object('name', c.name, 'contact', c.contact, 'city', c.city, 'country', c.country)
from us u join customer c;

create view doc_customer (who, doc, kind, key, fields) as
-- customer/<id>: the customer, kept by us; their own link is ours to give
select u.who, 'customer/' || c.id, 'the-customer', c.id,
  json_object('name', c.name, 'contact', c.contact, 'title', c.title, 'address', c.address, 'city', c.city,
    'postal', c.postal, 'country', c.country, 'phone', c.phone,
    'path', iif(u.agent, null, '/customer?link=' || decrypt(c.token)))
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
  select s.who, 'customer/' || o.customer, 'an-order', o.id, o.fields from sees s join an_order_row o on o.employee = s.employee order by o.id desc
)
union all
select * from (
  select 'customer/' || o.customer, 'customer', 'an-order', o.id, o.fields from an_order_row o order by o.id desc
);

create view doc_products (who, doc, kind, key, fields) as
-- products: each category referencing its products, and each product as a row of its own
select u.who, 'products', 'a-category', c.id,
  json_object('name', c.name, 'description', c.description,
    'products', json((select json_group_array(json_object('kind', 'a-product', 'key', p.id))
      from product p where p.category = c.id)))
from us u join category c
union all
select u.who, 'products', 'a-product', p.id, p.fields from us u join a_product p;

create view doc_product (who, doc, kind, key, fields) as
-- product/<id>: its price and stock, set by the VP and a manager
select u.who, 'product/' || p.id, 'the-product', p.id,
  json_object('name', p.name, 'category', k.name, 'supplier', p.supplier, 'company', s.name,
    'per_unit', p.per_unit, 'price', p.price, 'stock', p.stock, 'on_order', p.on_order, 'reorder', p.reorder,
    'discontinued', p.discontinued, 'mine', u.boss,
    -- the suppliers to choose from, [id, name] by name, for whoever may set it; json(), as Bun's SQLite
    -- on Linux doesn't carry JSON out of a subquery and would say it as text
    'suppliers', iif(u.boss, json((select json_group_array(json_array(id, name)) from (select id, name from supplier
      order by name))), null))
from us u join product p left join category k on k.id = p.category left join supplier s on s.id = p.supplier;

create view doc_suppliers (who, doc, kind, key, fields) as
-- suppliers
select u.who, 'suppliers', 'a-supplier', s.id,
  json_object('name', s.name, 'city', s.city, 'country', s.country,
    'products', (select count(*) from product where supplier = s.id))
from us u join supplier s;

create view doc_supplier (who, doc, kind, key, fields) as
-- supplier/<id>: kept by the VP and a manager, and what they supply
select u.who, 'supplier/' || s.id, 'the-supplier', s.id,
  json_object('name', s.name, 'contact', s.contact, 'title', s.title, 'address', s.address, 'city', s.city,
    'postal', s.postal, 'country', s.country, 'phone', s.phone, 'homepage', s.homepage, 'mine', u.boss)
from us u join supplier s
union all
select u.who, 'supplier/' || p.supplier, 'a-product', p.id, p.fields from us u join a_product p
where p.supplier is not null;

create view doc_employees (who, doc, kind, key, fields) as
-- employees: each of us whose orders I see, down the tree from me: whose orders they see by the same rule, and how many
select * from (
  select s.who, 'employees', 'an-employee', e.id,
    json_object('name', e.first || ' ' || e.last, 'title', e.title, 'me', e.id = u.employee,
      'deep', t.deep - (select deep from tree where employee = u.employee),
      'sees', json((select json_group_array(employee) from below where boss = e.id)),
      'orders', (select count(*) from below b join orders o on o.employee = b.employee where b.boss = e.id),
      'own', (select count(*) from orders where employee = e.id))
  from sees s join us u on u.who = s.who join employee e on e.id = s.employee join tree t on t.employee = e.id
  order by t.path
);

create view doc_employee (who, doc, kind, key, fields) as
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
from sees s join employee e on e.reports_to = s.employee;

create view doc_sales (who, doc, kind, key, fields) as
-- sales: what each of those I see sold, by month; a sum is read and heard, never written
select * from (
  select s.who, 'sales', 'a-sum', o.employee || '/' || substr(o.ordered, 1, 7),
    json_object('employee', o.employee, 'name', min(o.taken_by), 'month', substr(o.ordered, 1, 7),
      'orders', count(*), 'total', sum(o.total))
  from sees s join an_order o on o.employee = s.employee
  group by s.who, o.employee, substr(o.ordered, 1, 7)
  order by substr(o.ordered, 1, 7) desc, min(o.taken_by)
);

create view doc_instructions (who, doc, kind, key, fields) as
-- instructions: what an agent at the door is told of whom it works for, and what only they may do (before Northwind's
-- words for everyone, northwind.md)
select u.who, 'instructions', 'a-word', 1, json_object('text',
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
select u.who, 'instructions', 'a-word', 2, json_object('text',
  '**Keep products.** `edit_thing` a `the-product` on `product/<id>`: `price` in cents, `stock`, `discontinued` ' ||
  '(`1` or `0`) and `supplier`, an `a-supplier`''s id (its `suppliers` says each, as [id, name]). Add one: `add_thing {"doc": "products", "kind": "a-product", "fields": {"name": "Earl Grey", ' ||
  '"category": 1}}`, where `category` is an `a-category`''s id.' || char(10, 10) ||
  '**Keep suppliers.** `add_thing` an `a-supplier` on `suppliers` with `name` and `country`; `edit_thing` a ' ||
  '`the-supplier` on `supplier/<id>` for their details.')
from us u where u.boss
union all
select u.who, 'instructions', 'a-word', 3, json_object('text',
  '**Say who reports to whom.** `edit_thing` a `the-employee` on `employee/<id>` with `reports_to`, the id of ' ||
  'their new boss. Everyone but the VP reports to someone.')
from us u where u.top;

create view doc_members (who, doc, kind, key, fields) as
-- members: who's in, each as the employee they are, and the links I made for agents
select m.who, m.doc, m.kind, m.key,
  iif(m.kind = 'a-member', json_patch(m.fields, json_object('employee', s.employee,
    'boss', exists (select 1 from employee where reports_to = s.employee))), m.fields)
from members m left join staff s on s.member = m.key and m.kind = 'a-member';

-- Orders: one of us takes one for a customer, and it is theirs; it ships to the customer's address.
create trigger add_order instead of insert on doc_orders
when new.doc = 'orders' and new.kind = 'an-order' and exists (select 1 from us where who = new.who) begin
  select raise(abort, 'no such customer')
    where not exists (select 1 from customer where id = upper(trim(new.fields ->> 'customer')));
  insert into orders (customer, employee, ordered, required, ship_name, ship_address, ship_city, ship_region,
    ship_postal, ship_country)
  select c.id, u.employee, date('now'), date('now', '+28 days'), c.name, c.address, c.city, c.region, c.postal,
    c.country
  from customer c join us u on u.who = new.who where c.id = upper(trim(new.fields ->> 'customer'));
end;

-- The order: how it ships, and when it's wanted; shipped, it is only read.
create trigger change_order instead of update on doc_order
when old.kind = 'the-order' begin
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
      freight = coalesce(new.fields ->> 'freight', ''), shipped = iif(new.fields ->> 'shipped' is null, null, date('now'))
    where id = old.key and (ship_via is not new.fields ->> 'ship_via' or required is not new.fields ->> 'required'
      or freight is not new.fields ->> 'freight' or new.fields ->> 'shipped' is not null);
end;

-- Its lines: a product, by its name or its id, at its price now, until the order ships; a discontinued product isn't sold.
create trigger add_line instead of insert on doc_order
when new.kind = 'an-order-line'
  and exists (select 1 from doc_order where who = new.who and doc = new.doc) begin
  select raise(abort, 'only we change an order')
    where not exists (select 1 from us where who = new.who);
  select raise(abort, 'a shipped order is only read')
    from orders where 'order/' || id = new.doc and shipped is not null;
  select raise(abort, coalesce(new.fields ->> 'product', 'that') || ' isn''t one of our products')
    where not exists (select 1 from product where new.fields ->> 'product' in (id, name));
  select raise(abort, 'a discontinued product can''t be ordered')
    from product where new.fields ->> 'product' in (id, name) and discontinued;
  insert into order_line (ord, product, price, qty)
    select o.id, p.id, p.price, coalesce(new.fields ->> 'qty', 1)
    from orders o join product p where 'order/' || o.id = new.doc and new.fields ->> 'product' in (p.id, p.name)
    on conflict (ord, product) do update set qty = qty + excluded.qty;
end;

create trigger change_line instead of update on doc_order
when old.kind = 'an-order-line' begin
  select raise(abort, 'only we change an order') where not old.fields ->> 'us';
  select raise(abort, 'a shipped order is only read') where not old.fields ->> 'open';
  update order_line set qty = new.fields ->> 'qty', discount = coalesce(new.fields ->> 'discount', '')
    where 'order/' || ord = old.doc and product = old.key
      and (qty is not new.fields ->> 'qty' or discount is not new.fields ->> 'discount');
end;

create trigger drop_line instead of delete on doc_order
when old.kind = 'an-order-line' begin
  select raise(abort, 'only we change an order') where not old.fields ->> 'us';
  select raise(abort, 'a shipped order is only read') where not old.fields ->> 'open';
  delete from order_line where 'order/' || ord = old.doc and product = old.key;
end;

-- Customers: any of us adds one, by a code of five letters and a name.
create trigger add_customer instead of insert on doc_customers
when new.doc = 'customers' and new.kind = 'a-customer' and exists (select 1 from us where who = new.who) begin
  select raise(abort, 'a customer with that code is already here')
    where exists (select 1 from customer where id = upper(trim(new.fields ->> 'code')));
  insert into customer (id, name, country, token) values (upper(trim(new.fields ->> 'code')), trim(new.fields ->> 'name'),
    new.fields ->> 'country', encrypt(lower(hex(randomblob(16)))));
end;

-- A customer's name is ours to say; where they are and who to ask for, theirs and ours.
create trigger change_customer instead of update on doc_customer
when old.kind = 'the-customer' begin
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

-- Products and suppliers: kept by the VP and a manager.
create trigger add_product instead of insert on doc_products
when new.doc = 'products' and new.kind = 'a-product' begin
  select raise(abort, 'only the VP and a manager add a product')
    where not exists (select 1 from us where who = new.who and boss);
  select raise(abort, 'a product with that name is already here')
    where exists (select 1 from product where name = trim(new.fields ->> 'name'));
  select raise(abort, 'no such category')
    where not exists (select 1 from category where id = new.fields ->> 'category');
  insert into product (name, category) values (trim(new.fields ->> 'name'), new.fields ->> 'category');
end;

create trigger change_product instead of update on doc_product begin
  select raise(abort, 'only the VP and a manager change a product') where not old.fields ->> 'mine';
  select raise(abort, 'no such supplier') where new.fields ->> 'supplier' is not null
    and not exists (select 1 from supplier where id = new.fields ->> 'supplier');
  -- what it must have, said to be nothing, is written as '', which the table's own words refuse
  update product set price = coalesce(new.fields ->> 'price', ''), stock = coalesce(new.fields ->> 'stock', ''),
      discontinued = coalesce(new.fields ->> 'discontinued', ''), supplier = new.fields ->> 'supplier'
    where id = old.key and (price is not new.fields ->> 'price' or stock is not new.fields ->> 'stock'
      or discontinued is not new.fields ->> 'discontinued' or supplier is not new.fields ->> 'supplier');
end;

create trigger add_supplier instead of insert on doc_suppliers
when new.doc = 'suppliers' and new.kind = 'a-supplier' begin
  select raise(abort, 'only the VP and a manager add a supplier')
    where not exists (select 1 from us where who = new.who and boss);
  insert into supplier (name, country) values (trim(new.fields ->> 'name'), new.fields ->> 'country');
end;

create trigger change_supplier instead of update on doc_supplier
when old.kind = 'the-supplier' begin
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

-- Who reports to whom: the VP's to say, and never to someone below them.
create trigger change_employee instead of update on doc_employee
when old.kind = 'the-employee'
  and new.fields ->> 'reports_to' is not old.fields ->> 'reports_to' begin
  select raise(abort, 'only the VP says who reports to whom') where not old.fields ->> 'top';
  select raise(abort, 'everyone but the VP reports to someone') where new.fields ->> 'reports_to' is null;
  select raise(abort, 'no such employee')
    where not exists (select 1 from employee where id = new.fields ->> 'reports_to');
  update employee set reports_to = new.fields ->> 'reports_to' where id = old.key;
end;
