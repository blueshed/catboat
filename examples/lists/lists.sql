-- Lists: what is committed. A rule a row must keep is on its table, named in the words a refusal says.
-- A column that holds an id says so (integer): joined to an id, only then can its index be used.
create table if not exists member (
  id integer primary key,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  inviter integer references member
);
create table if not exists member_link (
  id integer primary key,
  token unique default (lower(hex(randomblob(16)))),
  who integer references member,
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> '')
);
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
  done integer default 0 constraint "an item is done or it isn't" check (done is not null and done in (0, 1))
);

-- What the view joins by: a document is asked for one person at a time, and these keep that to what is theirs.
create index if not exists list_maker on list (maker);
create index if not exists share_member on share (member);
create index if not exists item_list on item (list);
create index if not exists link_who on member_link (who);
create index if not exists member_inviter on member (inviter);
-- a member has one link of their own
create unique index if not exists link_own on member_link (who) where label is null;

-- What is said, and to whom. The view and its triggers hold nothing, so they are made anew at
-- each start: what they say is always what this file says.
drop view if exists document;
drop view if exists a_list;
drop view if exists sees;
drop view if exists asks;
drop view if exists link;

-- Whose each link is. A person's own is theirs. One made for an agent is the agent's: a who of its own,
-- who stands for the member that made it.
create view link (token, who, label) as
select token, iif(label is null, who, 'agent/' || id), label from member_link;

-- Who asks, and for which member: a member for themself, an agent for the member whose link it has. An
-- agent sees and does what its member may, but for links: it is told none, and deals in none.
create view asks (who, member, agent) as
select id, id, 0 from member
union all
select 'agent/' || id, who, 1 from member_link where label is not null;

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
select a.who, 'list/' || i.list, 'an-item', i.id, json_object('text', i.text, 'done', i.done)
  from asks a join sees s on s.who = a.member join item i on i.list = s.list
union all
select a.who, 'list/' || h.list, 'a-share', h.member, json_object('name', m.name, 'mine', l.maker = s.who, 'colour', (m.id - 1) % 6 + 1)
  from asks a join sees s on s.who = a.member join share h on h.list = s.list join member m on m.id = h.member join list l on l.id = h.list
union all
-- everyone sees who's in, and who invited them; `yours` are those I may remove; `path` is their link, seen
-- by whose it is and by whoever invited them
select a.who, 'members', 'a-member', m.id, json_object('name', m.name, 'by', i.name, 'me', m.id = me.id, 'colour', (m.id - 1) % 6 + 1,
    'yours', m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
    'path', iif(not a.agent and me.id in (m.id, m.inviter), '/in/' || l.token, null))
  from asks a join member me on me.id = a.member join member m left join member i on i.id = m.inviter
  left join member_link l on l.who = m.id and l.label is null
union all
-- a link a member made for an agent is seen by that member alone
select l.who, 'members', 'a-link', l.id, json_object('name', l.label, 'path', '/mcp/' || l.token, 'colour', (l.who - 1) % 6 + 1)
  from member_link l where l.label is not null;

-- What a write to a document means beneath it.

-- The trust network: you invite as yourself, and the invitation is a link.
create trigger invite instead of insert on document when new.doc = 'members' and new.kind = 'a-member' begin
  select raise(abort, 'somebody has that name') where exists (select 1 from member where name = trim(new.body ->> 'name'));
  select raise(abort, 'an agent doesn''t invite') where exists (select 1 from asks where who = new.who and agent);
  insert into member (name, inviter) values (trim(new.body ->> 'name'), new.who);
  insert into member_link (who) values (last_insert_rowid());
end;

create trigger name_member instead of update on document
when new.kind = 'a-member' and trim(new.body ->> 'name') is not old.body ->> 'name' begin
  select raise(abort, 'you name only yourself') where old.id is not (select member from asks where who = old.who);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.body ->> 'name') and id <> old.id);
  update member set name = trim(new.body ->> 'name') where id = old.id;
end;

-- Any change to a member's link replaces it: the old one opens nothing.
create trigger replace_member_link instead of update on document
when new.kind = 'a-member' and new.body ->> 'path' is not old.body ->> 'path' begin
  select raise(abort, 'you replace only your own link, or one you gave') where old.body ->> 'path' is null;
  select raise(abort, 'the first link is ROOT_TOKEN') where old.body ->> 'by' is null;
  delete from member_link where who = old.id and label is null;
  insert into member_link (who) values (old.id);
end;

-- Those they invited, and the lists they made, move up to whoever invited them.
create trigger remove_member instead of delete on document when old.kind = 'a-member' begin
  select raise(abort, 'you remove only those you invited') where not old.body ->> 'yours';
  delete from share where member = old.id
    or (list in (select id from list where maker = old.id) and member = (select inviter from member where id = old.id));
  update list set maker = (select inviter from member where id = old.id) where maker = old.id;
  update member set inviter = (select inviter from member where id = old.id) where inviter = old.id;
  delete from member_link where who = old.id;
  delete from member where id = old.id;
end;

-- A link of your own for an agent: it acts as you.
create trigger agent_link instead of insert on document when new.doc = 'members' and new.kind = 'a-link' begin
  select raise(abort, 'links are a person''s to give') where exists (select 1 from asks where who = new.who and agent);
  insert into member_link (who, label) values (new.who, coalesce(trim(new.body ->> 'name'), ''));
end;

-- Its name is changed as any name is; a change to its path replaces it; and it can be taken away.
-- Both in one write: whichever of the two is done first, the new link has the new name.
create trigger name_link instead of update on document
when new.kind = 'a-link' and coalesce(trim(new.body ->> 'name'), '') is not old.body ->> 'name' begin
  update member_link set label = coalesce(trim(new.body ->> 'name'), '') where id = old.id;
end;

create trigger replace_link instead of update on document
when new.kind = 'a-link' and new.body ->> 'path' is not old.body ->> 'path' begin
  insert into member_link (who, label) select who, coalesce(trim(new.body ->> 'name'), '') from member_link where id = old.id;
  delete from member_link where id = old.id;
end;

create trigger drop_link instead of delete on document when old.kind = 'a-link' begin
  delete from member_link where id = old.id;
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
  insert into item (list, text)
    select id, trim(new.body ->> 'text') from document where who = new.who and doc = new.doc and kind = 'the-list';
end;

-- Written as it already is, an item isn't changed (as a list named what it's named isn't).
create trigger change_item instead of update on document when new.kind = 'an-item' begin
  update item set text = trim(new.body ->> 'text'), done = new.body ->> 'done'
    where id = old.id and (text is not trim(new.body ->> 'text') or done is not new.body ->> 'done');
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
