-- Lists: what is committed. A rule a row must keep is on its table, named in the words a refusal says.
-- A column that holds an id says so (integer): joined to an id, only then can its index be used.
-- Who's in, and their links, are lightsail's (`members`): its tables are made before this is run, and
-- `member`, `asks` and `members` are its.
create table if not exists list (
  id integer primary key,
  name constraint "a list needs a name" check (name is not null and trim(name) <> ''),
  maker integer references member
);
create table if not exists share (
  list integer references list,
  member integer references member,
  primary key (list, member)
);
create table if not exists item (
  id integer primary key,
  list integer references list,
  text constraint "an item needs words" check (text is not null and trim(text) <> ''),
  done integer default 0 constraint "an item is done or it isn't" check (done is not null and done in (0, 1)),
  -- a file it holds, by its name: kept by lightsail's `files`, and let out through the list
  file constraint "a file is one that was kept here" check (file is null or file glob 'file:*.*' and file not glob '*[^0-9a-z:.]*')
);

-- What the view joins by: a document is asked for one person at a time, and these keep that to what is theirs.
create index if not exists list_maker on list (maker);
create index if not exists share_member on share (member);
create index if not exists item_list on item (list);

-- What is said, and to whom. The view and its triggers hold nothing, so they are made anew at
-- each start: what they say is always what this file says.
drop view if exists document;
drop view if exists a_list;
drop view if exists sees;
drop trigger if exists member_leaves;

-- A list is seen by its maker and by those it's shared with. (A view of its own, not a `with` inside the
-- next: asked for one person, a view is read for that person alone; a `with` used twice is built whole.)
create view sees (who, list) as select maker, id from list union select member, list from share;

-- A list says whose it is, and if it's mine. Whoever is named has a colour too, one of six by the order
-- they joined: `colour` says whose.
create view a_list (who, id, body) as
  select s.who, l.id, json_object('name', l.name, 'by', m.name, 'mine', l.maker = s.who, 'colour', (m.id - 1) % 6 + 1)
  from sees s join list l on l.id = s.list join member m on m.id = l.maker;

create view document (who, doc, kind, id, body) as
select a.who, 'lists', 'a-list', l.id, l.body from asks a join a_list l on l.who = a.member
union all
-- among my lists it is a list to open; in its own document it is the list itself, to name
select a.who, 'list/' || l.id, 'the-list', l.id, l.body from asks a join a_list l on l.who = a.member
union all
select a.who, 'list/' || i.list, 'an-item', i.id, json_object('text', i.text, 'done', i.done, 'file', i.file)
  from asks a join sees s on s.who = a.member join item i on i.list = s.list
union all
select a.who, 'list/' || h.list, 'a-share', h.member, json_object('name', m.name, 'mine', l.maker = s.who, 'colour', (m.id - 1) % 6 + 1)
  from asks a join sees s on s.who = a.member join share h on h.list = s.list join member m on m.id = h.member join list l on l.id = h.list
union all
-- tasks, which say themselves (tasks.sql)
select * from tasks_said
union all
-- who's in, and the links I made for agents
select * from members union all select * from views;

-- What a write to a document means beneath it.

-- A member removed: the lists they made, and those they invited, move up to whoever invited them.
create trigger member_leaves before delete on member begin
  delete from share where member = old.id
    or (list in (select id from list where maker = old.id) and member = old.inviter);
  update list set maker = old.inviter where maker = old.id;
end;

-- Lists.
create trigger make_list instead of insert on document when new.doc = 'lists' and new.kind = 'a-list' begin
  insert into list (name, maker) select trim(new.body ->> 'name'), member from asks where who = new.who;
end;

create trigger name_list instead of update on document when new.kind = 'the-list' begin
  select raise(abort, 'only its maker names a list') where not old.body ->> 'mine';
  update list set name = trim(new.body ->> 'name') where id = old.id and name is not trim(new.body ->> 'name');
end;

-- A list deleted takes its items and its shares with it.
create trigger drop_list instead of delete on document when old.kind = 'the-list' begin
  select raise(abort, 'only its maker deletes a list') where not old.body ->> 'mine';
  delete from item where list = old.id;
  delete from share where list = old.id;
  delete from list where id = old.id;
end;

-- Adding is asked of the document: the list comes from what the writer sees there.
create trigger add_item instead of insert on document when new.kind = 'an-item' begin
  insert into item (list, text, file)
    select id, trim(new.body ->> 'text'), new.body ->> 'file' from document
    where who = new.who and doc = new.doc and kind = 'the-list';
end;

-- Written as it already is, an item isn't changed (as a list named what it's named isn't).
create trigger change_item instead of update on document when new.kind = 'an-item' begin
  update item set text = trim(new.body ->> 'text'), done = new.body ->> 'done', file = new.body ->> 'file'
    where id = old.id and (text is not trim(new.body ->> 'text') or done is not new.body ->> 'done'
      or file is not new.body ->> 'file');
end;

create trigger drop_item instead of delete on document when old.kind = 'an-item' begin
  delete from item where id = old.id;
end;

-- Sharing is its maker's.
create trigger share_list instead of insert on document when new.kind = 'a-share' begin
  select raise(abort, 'nobody of that name')
    where not exists (select 1 from member where name = trim(new.body ->> 'name'));
  select raise(abort, 'only its maker shares a list')
    where not exists (select 1 from document where who = new.who and doc = new.doc and kind = 'the-list' and body ->> 'mine');
  select raise(abort, 'it is shared with them already')
    from share h join member m on m.id = h.member
    where m.name = trim(new.body ->> 'name') and h.list = cast(substr(new.doc, 6) as integer);
  insert into share (list, member)
    select cast(substr(new.doc, 6) as integer), id from member
    where name = trim(new.body ->> 'name') and id is not (select member from asks where who = new.who);
end;

create trigger unshare_list instead of delete on document when old.kind = 'a-share' begin
  select raise(abort, 'only its maker stops sharing a list') where not old.body ->> 'mine';
  delete from share where member = old.id and list = cast(substr(old.doc, 6) as integer);
end;
