-- A list's doc, as Lists says it, with its aisles: an aisle holds its items, and an item says its aisle by name. An aisle
-- is said while it holds something. Lists' triggers on this doc stay as they are, in `lists.sql`.
create view doc_list (who, doc, kind, key, fields) as
select a.who, 'list/' || l.id, 'the-list', l.id, l.fields from asks a join a_list l on l.who = a.member
union all
select a.who, 'list/' || h.list, 'a-share', h.member,
    json_object('name', m.name, 'mine', l.maker = s.who, 'colour', (m.id - 1) % 6 + 1)
  from asks a join sees s on s.who = a.member join share h on h.list = s.list join member m on m.id = h.member
  join list l on l.id = h.list
union all
select a.who, 'list/' || x.list, 'an-aisle', x.id, json_object('name', x.name, 'items', json((
    select json_group_array(json_object('kind', 'an-item', 'key', i.id))
    from (select id from item where aisle = x.id order by id) i)))
  from asks a join sees s on s.who = a.member join aisle x on x.list = s.list
  where exists (select 1 from item where aisle = x.id)
union all
select a.who, 'list/' || i.list, 'an-item', i.id,
    json_object('text', i.text, 'done', i.done, 'file', i.file, 'aisle', (select name from aisle where id = i.aisle))
  from asks a join sees s on s.who = a.member join item i on i.list = s.list;

-- An item is put in an aisle by its name, which makes one where the list has none of that name. Named nothing, the item is
-- in none. Written with the aisle it has, it stays where it is.
create trigger aisle_item instead of update on doc_list
  when new.kind = 'an-item' and new.fields ->> 'aisle' is not old.fields ->> 'aisle' begin
  insert into aisle (list, name)
    select list, trim(new.fields ->> 'aisle') from item where id = old.key and trim(new.fields ->> 'aisle') <> ''
    on conflict do nothing;
  update item set aisle = (select id from aisle where list = item.list and name = trim(new.fields ->> 'aisle'))
    where id = old.key;
end;

-- An aisle is named where it stands. Two of a list's aisles never have one name.
create trigger name_aisle instead of update on doc_list when new.kind = 'an-aisle' begin
  select raise(abort, 'this list has an aisle of that name')
    from aisle x join aisle other on other.list = x.list and other.id <> x.id
    where x.id = old.key and other.name = trim(new.fields ->> 'name');
  update aisle set name = trim(new.fields ->> 'name') where id = old.key and name is not trim(new.fields ->> 'name');
end;
