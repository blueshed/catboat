-- The aisles, and the groceries already in the list put in them.
create table aisle (
  id integer primary key,
  list integer references list on delete cascade,
  name constraint "an aisle needs a name" check (name is not null and trim(name) <> ''),
  unique (list, name)
);
alter table item add column aisle integer references aisle;

insert into aisle (list, name) values (1, 'Bakery'), (1, 'Dairy'), (1, 'Produce');
update item set aisle = (select id from aisle where list = 1 and name = case
  when item.text in ('Croissants', 'Sourdough') then 'Bakery'
  when item.text in ('Milk', 'Butter') then 'Dairy'
  when item.text in ('Pears', 'Tomatoes') then 'Produce' end) where list = 1;
