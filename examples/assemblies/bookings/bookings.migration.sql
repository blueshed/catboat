-- Bookings: spaces anyone may book, each booking from one wall clock to another, saying if it clashes with another.
create table if not exists space (id integer primary key,
  name text not null constraint "a space has a name" check (trim(name) <> ''));
create table if not exists booking (id integer primary key, space integer not null references space on delete cascade,
  by integer references member on delete set null,
  starts text not null constraint "a booking starts at a day and a time" check (starts is not null and strftime('%Y-%m-%dT%H:%M', starts, '+0 minutes') is starts),
  ends text not null constraint "a booking ends at a day and a time" check (ends is not null and strftime('%Y-%m-%dT%H:%M', ends, '+0 minutes') is ends),
  constraint "a booking ends after it starts" check (ends > starts));
create index if not exists booking_space on booking (space, starts);
