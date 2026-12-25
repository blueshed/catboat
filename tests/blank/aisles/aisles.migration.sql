-- A list taken away takes its aisles; an item taken out of one stays in its list.
create table aisle (
  id integer primary key,
  list integer references list on delete cascade,
  name constraint "an aisle needs a name" check (name is not null and trim(name) <> ''),
  unique (list, name)
);
alter table item add column aisle integer references aisle;
