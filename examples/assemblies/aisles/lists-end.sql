-- An item is put in an aisle by the aisle's name, which makes it if its list has none of that name; named
-- nothing, it is in none.
drop trigger if exists aisle_item;
create trigger aisle_item instead of update on doc_list when new.kind = 'an-item' and new.fields ->> 'aisle' is not null
begin
  insert into aisle (list, name)
    select i.list, trim(new.fields ->> 'aisle') from item i
    where i.id = old.key and trim(new.fields ->> 'aisle') <> ''
      and not exists (select 1 from aisle where list = i.list and name = trim(new.fields ->> 'aisle'));
  update item set aisle = (select id from aisle where list = item.list and name = trim(new.fields ->> 'aisle'))
    where id = old.key and aisle is not (select id from aisle where list = item.list and name = trim(new.fields ->> 'aisle'));
end;

-- An aisle is named where it stands.
drop trigger if exists name_aisle;
create trigger name_aisle instead of update on doc_list when new.kind = 'an-aisle' begin
  update aisle set name = trim(new.fields ->> 'name') where id = old.key and name is not trim(new.fields ->> 'name');
end;
