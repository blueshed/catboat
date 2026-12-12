create table aisle (
  id integer primary key,
  list integer references list,
  name constraint "an aisle needs a name" check (name is not null and trim(name) <> '')
);
alter table item add column aisle integer references aisle;
