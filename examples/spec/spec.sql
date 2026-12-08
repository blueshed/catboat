-- Spec: something worked out by several, a point at a time. A point is its sayer's; a tick on it is
-- somebody else's agreement. Lists, but for whose a point is, and whose a tick.
create table if not exists member (
  id integer primary key,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  inviter integer references member
);
-- a member has one link: a person's own opens their page, an agent's (label) opens the door, as itself
create table if not exists link (
  token unique default (lower(hex(randomblob(16)))),
  who integer unique references member,
  label
);
create table if not exists spec (
  id integer primary key,
  name constraint "a spec needs a name" check (name is not null and trim(name) <> ''),
  maker integer references member
);
create table if not exists point (
  id integer primary key,
  spec integer not null references spec on delete cascade,
  by integer not null references member,
  text constraint "a point needs words" check (text is not null and trim(text) <> '')
);
create table if not exists tick (
  point integer references point on delete cascade,
  by integer references member,
  primary key (point, by)
);
create index if not exists point_spec on point (spec);

drop view if exists document;
drop view if exists a_point;

-- A point, as anyone sees it: who agrees (`ticks`), and who it still waits for (`waits`: everyone but its
-- sayer who hasn't ticked it). Waiting for nobody, it is agreed.
create view a_point (id, spec, by, text, ticks, waits) as
select p.id, p.spec, p.by, p.text,
  (select group_concat(name, ', ') from (select o.name from tick t join member o on o.id = t.by where t.point = p.id order by o.id)),
  (select group_concat(name, ', ') from (select o.name from member o
    where o.id <> p.by and not exists (select 1 from tick t where t.point = p.id and t.by = o.id) order by o.id))
from point p;

create view document (who, doc, kind, id, body) as
-- a spec among the specs says how many of its points wait for me
select m.id, 'specs', 'a-spec', s.id, json_object('name', s.name, 'waiting', nullif((select count(*) from point p
    where p.spec = s.id and p.by <> m.id and not exists (select 1 from tick t where t.point = p.id and t.by = m.id)), 0))
  from member m join spec s
union all
select m.id, 'spec/' || s.id, 'the-spec', s.id, json_object('name', s.name, 'mine', s.maker = m.id)
  from member m join spec s
union all
select m.id, 'spec/' || p.spec, 'a-point', p.id, json_object('text', p.text, 'by', b.name, 'mine', p.by = m.id,
    'ticked', exists (select 1 from tick t where t.point = p.id and t.by = m.id), 'ticks', p.ticks, 'waits', p.waits)
  from member m join a_point p join member b on b.id = p.by
union all
-- everyone sees who's in, each with a colour (one of six, by the order they joined); `yours` are those I may remove (those I invited; anyone, for the first member); a
-- link is seen by whose it is and by whoever invited them
select me.id, 'members', 'a-member', m.id, json_object('name', m.name, 'me', m.id = me.id,
    'agent', iif(l.label is null, null, 1), 'colour', (m.id - 1) % 6 + 1,
    'yours', m.id <> me.id and m.inviter is not null and (m.inviter = me.id or me.inviter is null),
    'path', iif(me.id in (m.id, m.inviter), iif(l.label is null, '/in/', '/mcp/') || l.token, null))
  from member me join member m join link l on l.who = m.id;

-- Members. An invitation is a link: a person's, or (agent) an agent's, which is then a member itself. People
-- invite; an agent doesn't.
create trigger invite instead of insert on document when new.doc = 'members' and new.kind = 'a-member' begin
  select raise(abort, 'an agent doesn''t invite') where exists (select 1 from link where who = new.who and label is not null);
  select raise(abort, 'somebody has that name') where exists (select 1 from member where name = trim(new.body ->> 'name'));
  insert into member (name, inviter) values (trim(new.body ->> 'name'), new.who);
  insert into link (who, label) values (last_insert_rowid(), iif(new.body ->> 'agent', 'agent', null));
end;

create trigger name_member instead of update on document
when new.kind = 'a-member' and trim(new.body ->> 'name') is not old.body ->> 'name' begin
  select raise(abort, 'you name only yourself') where old.id <> old.who;
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.body ->> 'name') and id <> old.id);
  update member set name = trim(new.body ->> 'name') where id = old.id;
end;

-- Removed, their link opens nothing, and their points and ticks go with them. Those they invited, and the
-- specs they made, pass to whoever invited them.
create trigger remove_member instead of delete on document when old.kind = 'a-member' begin
  select raise(abort, 'you remove only those you invited') where not old.body ->> 'yours';
  delete from tick where by = old.id;
  delete from point where by = old.id;
  update spec set maker = (select inviter from member where id = old.id) where maker = old.id;
  update member set inviter = (select inviter from member where id = old.id) where inviter = old.id;
  delete from link where who = old.id;
  delete from member where id = old.id;
end;

-- Specs: made by anyone, named and deleted by their maker. A spec deleted takes its points and their ticks.
create trigger make_spec instead of insert on document when new.doc = 'specs' and new.kind = 'a-spec' begin
  insert into spec (name, maker) values (trim(new.body ->> 'name'), new.who);
end;

create trigger name_spec instead of update on document when new.kind = 'the-spec' begin
  select raise(abort, 'only its maker names a spec') where not old.body ->> 'mine';
  update spec set name = trim(new.body ->> 'name') where id = old.id and name is not trim(new.body ->> 'name');
end;

create trigger drop_spec instead of delete on document when old.kind = 'the-spec' begin
  select raise(abort, 'only its maker deletes a spec') where not old.body ->> 'mine';
  delete from spec where id = old.id;
end;

-- Points. Said by anyone, and then theirs: the spec comes from what the sayer sees in the document.
create trigger say_point instead of insert on document when new.kind = 'a-point' begin
  insert into point (spec, by, text)
    select id, new.who, trim(new.body ->> 'text') from document
    where who = new.who and doc = new.doc and kind = 'the-spec';
end;

-- Its words are its sayer's to change, and changed it loses its ticks: what was agreed was what it said
-- before. Its tick (`ticked`: mine) is anyone's but its sayer's.
create trigger change_point instead of update on document when new.kind = 'a-point' begin
  select raise(abort, 'ticked is 0 or 1')
    where typeof(new.body ->> 'ticked') <> 'integer' or new.body ->> 'ticked' not in (0, 1);
  select raise(abort, 'only who said a point changes it')
    where not old.body ->> 'mine' and trim(new.body ->> 'text') is not old.body ->> 'text';
  select raise(abort, 'nobody ticks their own point')
    where old.body ->> 'mine' and new.body ->> 'ticked' <> old.body ->> 'ticked';
  delete from tick where point = old.id and trim(new.body ->> 'text') is not old.body ->> 'text';
  update point set text = trim(new.body ->> 'text') where id = old.id and text is not trim(new.body ->> 'text');
  insert into tick (point, by) select old.id, old.who where new.body ->> 'ticked' and not old.body ->> 'ticked';
  delete from tick where point = old.id and by = old.who and not new.body ->> 'ticked';
end;

create trigger drop_point instead of delete on document when old.kind = 'a-point' begin
  select raise(abort, 'only who said a point takes it away') where not old.body ->> 'mine';
  delete from point where id = old.id;
end;
