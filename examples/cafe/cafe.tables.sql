-- The café's tables and indexes, created once by `examples/cafe/server.ts`.
-- A rule a row must keep is on its table, named in the words a refusal says.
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
