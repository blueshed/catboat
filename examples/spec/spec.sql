-- Spec: something worked out by several, a point at a time. A point is its sayer's; a tick on it is
-- somebody else's agreement. Lists, but for whose a point is, and whose a tick.
-- Who's in, and their links, are lightsail's (`members`): here an agent is invited as a member itself.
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
-- What someone agreed a point said, kept when a change took their tick away, until they tick it again (todo 29)
create table if not exists agreed (
  point integer references point on delete cascade,
  by integer references member,
  text not null,
  primary key (point, by)
);
create index if not exists point_spec on point (spec);

drop view if exists a_point;
drop trigger if exists member_leaves;
drop trigger if exists no_link_for_an_agent;

-- A point, as anyone sees it: who agrees (`ticks`), and who it still waits for (`waits`: everyone but its
-- sayer who hasn't ticked it). Waiting for nobody, it is agreed.
create view a_point (id, spec, by, text, ticks, waits) as
select p.id, p.spec, p.by, p.text,
  (select group_concat(name, ', ') from (select o.name from tick t join member o on o.id = t.by where t.point = p.id order by o.id)),
  (select group_concat(name, ', ') from (select o.name from member o
    where o.id <> p.by and not exists (select 1 from tick t where t.point = p.id and t.by = o.id) order by o.id))
from point p;

-- Each doc is a view of its own: `specs`, and each `spec/<id>`.
-- a spec among the specs says how many of its points wait for me
create view doc_specs (who, doc, kind, key, fields) as
select m.id, 'specs', 'a-spec', s.id, json_object('name', s.name, 'waiting', nullif((select count(*) from point p
    where p.spec = s.id and p.by <> m.id and not exists (select 1 from tick t where t.point = p.id and t.by = m.id)), 0))
  from member m join spec s;

create view doc_spec (who, doc, kind, key, fields) as
select m.id, 'spec/' || s.id, 'the-spec', s.id, json_object('name', s.name, 'mine', s.maker = m.id)
  from member m join spec s
union all
select m.id, 'spec/' || p.spec, 'a-point', p.id, json_object('text', p.text, 'by', b.name, 'mine', p.by = m.id,
    'ticked', exists (select 1 from tick t where t.point = p.id and t.by = m.id), 'ticks', p.ticks, 'waits', p.waits,
    'agreed', (select a.text from agreed a where a.point = p.id and a.by = m.id))
  from member m join a_point p join member b on b.id = p.by;

-- Removed, a member's points and ticks go with them, and the specs they made pass to whoever invited them.
create trigger member_leaves before delete on member begin
  delete from tick where by = old.id;
  delete from agreed where by = old.id;
  delete from point where by = old.id;
  update spec set maker = old.inviter where maker = old.id;
end;

-- Here an agent is a member itself, invited as one: nobody makes a link for one to act as them.
create trigger no_link_for_an_agent before insert on member_link when new.label is not null begin
  select raise(abort, 'here an agent is invited, as a member itself');
end;

-- Specs: made by anyone, named and deleted by their maker. A spec deleted takes its points and their ticks.
create trigger make_spec instead of insert on doc_specs when new.doc = 'specs' and new.kind = 'a-spec' begin
  insert into spec (name, maker) values (trim(new.fields ->> 'name'), new.who);
end;

create trigger name_spec instead of update on doc_spec when new.kind = 'the-spec' begin
  select raise(abort, 'only its maker names a spec') where not old.fields ->> 'mine';
  update spec set name = trim(new.fields ->> 'name') where id = old.key and name is not trim(new.fields ->> 'name');
end;

create trigger drop_spec instead of delete on doc_spec when old.kind = 'the-spec' begin
  select raise(abort, 'only its maker deletes a spec') where not old.fields ->> 'mine';
  delete from spec where id = old.key;
end;

-- Points. Said by anyone, and then theirs: the spec comes from what the sayer sees in the doc.
create trigger say_point instead of insert on doc_spec when new.kind = 'a-point' begin
  insert into point (spec, by, text)
    select key, new.who, trim(new.fields ->> 'text') from doc_spec
    where who = new.who and doc = new.doc and kind = 'the-spec';
end;

-- Its words are its sayer's to change, and changed it loses its ticks: what was agreed was what it said
-- before, which each who ticked it is shown (`agreed`) until they tick it again. Its tick (`ticked`: mine) is
-- anyone's but its sayer's.
create trigger change_point instead of update on doc_spec when new.kind = 'a-point' begin
  select raise(abort, 'ticked is 0 or 1')
    where typeof(new.fields ->> 'ticked') <> 'integer' or new.fields ->> 'ticked' not in (0, 1);
  select raise(abort, 'only who said a point changes it')
    where not old.fields ->> 'mine' and trim(new.fields ->> 'text') is not old.fields ->> 'text';
  select raise(abort, 'nobody ticks their own point')
    where old.fields ->> 'mine' and new.fields ->> 'ticked' <> old.fields ->> 'ticked';
  insert or ignore into agreed (point, by, text) select point, by, old.fields ->> 'text' from tick
    where point = old.key and trim(new.fields ->> 'text') is not old.fields ->> 'text';
  delete from tick where point = old.key and trim(new.fields ->> 'text') is not old.fields ->> 'text';
  delete from agreed where point = old.key and by = old.who and new.fields ->> 'ticked';
  update point set text = trim(new.fields ->> 'text') where id = old.key and text is not trim(new.fields ->> 'text');
  insert into tick (point, by) select old.key, old.who where new.fields ->> 'ticked' and not old.fields ->> 'ticked';
  delete from tick where point = old.key and by = old.who and not new.fields ->> 'ticked';
end;

create trigger drop_point instead of delete on doc_spec when old.kind = 'a-point' begin
  select raise(abort, 'only who said a point takes it away') where not old.fields ->> 'mine';
  delete from point where id = old.key;
end;
