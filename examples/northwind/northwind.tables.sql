-- Northwind's tables and indexes, created once by `examples/northwind/server.ts` (and `examples/assemblies/northwind.ts`).
-- A rule a row must keep is on its table, named in the words a refusal says.
-- Money is whole cents; a discount a whole percent.
create table if not exists employee (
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
create table if not exists category (id integer primary key, name not null, description);
create table if not exists supplier (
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
create table if not exists product (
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
create table if not exists customer (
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
create table if not exists shipper (id integer primary key, name not null, phone);
create table if not exists orders (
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
create table if not exists order_line (
  ord integer references orders,
  product integer references product,
  price integer not null,
  qty integer constraint "quantity must be at least one" check (typeof(qty) = 'integer' and qty >= 1),
  discount integer not null default 0
    constraint "a discount is a whole percent, 0 to 100" check (typeof(discount) = 'integer' and discount between 0 and 100),
  primary key (ord, product)
);

-- What the view joins by: a doc is asked for one who at a time.
create index if not exists employee_reports_to on employee (reports_to);
create index if not exists orders_employee on orders (employee);
create index if not exists orders_customer on orders (customer);
create index if not exists order_line_product on order_line (product);
create index if not exists product_supplier on product (supplier);
create index if not exists product_category on product (category);
