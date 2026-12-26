-- A list taken away takes its aisles; an item taken out of one stays in its list.
create table aisle (
  id integer primary key,
  list integer references list on delete cascade,
  name constraint "an aisle needs a name" check (name is not null and trim(name) <> ''),
  unique (list, name)
);
alter table item add column aisle integer references aisle;

-- Replace `doc_list` (dropping and restoring Lists' triggers on `doc_list`) with aisles included.
drop view if exists doc_list;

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

-- Lists' triggers on `doc_list`.
create trigger name_list instead of update on doc_list
  when new.kind = 'the-list' and new.fields ->> 'name' is not old.fields ->> 'name' begin
  select raise(abort, 'only its maker names a list') where not old.fields ->> 'mine';
  update list set name = trim(new.fields ->> 'name') where id = old.key and name is not trim(new.fields ->> 'name');
end;

create trigger reset_list instead of update on doc_list when new.kind = 'the-list' and new.fields ->> 'reset' begin
  update item set done = 0 where list = old.key and done;
end;

create trigger drop_list instead of delete on doc_list when old.kind = 'the-list' begin
  select raise(abort, 'only its maker deletes a list') where not old.fields ->> 'mine';
  delete from item where list = old.key;
  delete from share where list = old.key;
  delete from list where id = old.key;
end;

create trigger add_item instead of insert on doc_list when new.kind = 'an-item' begin
  select raise(abort, 'a file is one that was kept here')
    where new.fields ->> 'file' is not null
      and not exists (select 1 from catboat_file where name = new.fields ->> 'file');
  insert into item (list, text, file)
    select key, trim(new.fields ->> 'text'), new.fields ->> 'file' from doc_list
    where who = new.who and doc = new.doc and kind = 'the-list';
end;

create trigger change_item instead of update on doc_list when new.kind = 'an-item' begin
  select raise(abort, 'a file is one that was kept here')
    where new.fields ->> 'file' is not null
      and not exists (select 1 from catboat_file where name = new.fields ->> 'file');
  update item set text = trim(new.fields ->> 'text'), done = new.fields ->> 'done', file = new.fields ->> 'file'
    where id = old.key and (text is not trim(new.fields ->> 'text') or done is not new.fields ->> 'done'
      or file is not new.fields ->> 'file');
end;

create trigger drop_item instead of delete on doc_list when old.kind = 'an-item' begin
  delete from item where id = old.key;
end;

create trigger share_list instead of insert on doc_list when new.kind = 'a-share' begin
  select raise(abort, 'nobody of that name')
    where not exists (select 1 from member where name = trim(new.fields ->> 'name'));
  select raise(abort, 'only its maker shares a list')
    where not exists (select 1 from doc_list where who = new.who and doc = new.doc and kind = 'the-list' and fields ->> 'mine');
  select raise(abort, 'it is shared with them already')
    from share h join member m on m.id = h.member
    where m.name = trim(new.fields ->> 'name') and 'list/' || h.list = new.doc;
  insert into share (list, member)
    select l.id, m.id from list l join member m
    where 'list/' || l.id = new.doc and m.name = trim(new.fields ->> 'name') and m.id <> l.maker;
end;

create trigger unshare_list instead of delete on doc_list when old.kind = 'a-share' begin
  select raise(abort, 'only its maker stops sharing a list') where not old.fields ->> 'mine';
  delete from share where member = old.key and 'list/' || list = old.doc;
end;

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
