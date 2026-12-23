-- The harbour: who of the members is aboard the boat, each saying it for themself.
create table if not exists sailor (member integer primary key references member on delete cascade,
  aboard integer not null default 0 constraint "aboard is 1 or 0" check (aboard in (0, 1)));
