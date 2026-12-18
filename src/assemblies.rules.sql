-- What a write to `assemblies` means beneath it, on `doc_assemblies`: run after the app's SQL. `code` is read,
-- never written: an assembly is written as a whole, in `assemblies`. Who may approve is the app's to say, by a
-- view of its own, `approvers (member)`: with none, any person may. The page reads it too (`approves`), so it
-- offers Approve to none it would refuse. What an assembly's migration does to the tables is run by `catboat/assemblies` when it is approved (SQL
-- can't change the shape of a store from within a write), and tried on a copy of the store each time it is
-- written.

-- An assembly written: what it says it does, and its code by name (`code`: `{"an-item.js": "…", "aisles.css": "…"}`):
-- a migration, web components and styles, and nothing else. Its new names come in by name, or in the order it gives
-- (`places`: `["z.css", "a.css"]`, as a folder carried gives it). What a store from before holds of a page's html or an
-- agent's words is taken away by naming it `""`, and only what it holds. It is tried on a copy of the store at once, and in a frame by
-- whoever asks. `via` is the agent that wrote it.
create trigger write_assembly instead of insert on doc_assemblies
when new.doc = 'assemblies' and new.kind = 'an-assembly' and new.fields ->> 'undo' is null
  and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an assembly holds its code by name: {"lists.sql": "…"}')
    where json_type(new.fields, '$.code') is not 'object' or not exists (select 1 from json_each(new.fields, '$.code'));
  select raise(abort, 'an assembly is a migration, web components and styles: a page is a web component (home-page.js), and what an agent is told is the skill doc of its migration')
    where exists (select 1 from json_each(new.fields, '$.code') where (key glob '*.html' or key glob '*.md')
      and (coalesce(value, '') <> '' or key not in (select name from assembly_live)));
  select raise(abort, 'an assembly gives its names'' order as a list of them: ["z.css", "a.css"]')
    where json_type(new.fields, '$.places') not in ('array', 'null')
      or (json_type(new.fields, '$.places') = 'array'
        and exists (select 1 from json_each(new.fields, '$.places') where type <> 'text'));
  insert into assembly (says, by, via, against, places)
    select new.fields ->> 'says', a.member, (select label from member_links where who = new.who and label is not null),
      (select coalesce(max(turn), 0) from assembly), new.fields ->> 'places'
    from asks a where a.who = new.who;
  insert into assembly_code (assembly, name, code)
    select (select max(id) from assembly), key, coalesce(value, '') from json_each(new.fields, '$.code');
end;

-- Written again by whoever wrote it, it is the same assembly, a version on, written against the app as it is now: its
-- code is what it says now (a name left out is no longer in it; '' still takes one away), and it is tried again if
-- its code changed: what it says of itself is not tried.
create trigger write_assembly_again instead of update on doc_assemblies
when old.kind = 'an-assembly' and new.fields ->> 'approved' is null
  and (new.fields -> 'code' is not old.fields -> 'code' or new.fields ->> 'says' is not old.fields ->> 'says'
    or new.fields -> 'places' is not old.fields -> 'places') begin
  select raise(abort, 'an assembly is written again by whoever wrote it') where not old.fields ->> 'mine';
  select raise(abort, 'an assembly holds its code by name: {"lists.sql": "…"}')
    where new.fields -> 'code' is not old.fields -> 'code'
      and (json_type(new.fields, '$.code') is not 'object' or not exists (select 1 from json_each(new.fields, '$.code')));
  select raise(abort, 'an assembly is a migration, web components and styles: a page is a web component (home-page.js), and what an agent is told is the skill doc of its migration')
    where exists (select 1 from json_each(new.fields, '$.code') where (key glob '*.html' or key glob '*.md')
      and (coalesce(value, '') <> '' or key not in (select name from assembly_live)));
  select raise(abort, 'an assembly gives its names'' order as a list of them: ["z.css", "a.css"]')
    where json_type(new.fields, '$.places') not in ('array', 'null')
      or (json_type(new.fields, '$.places') = 'array'
        and exists (select 1 from json_each(new.fields, '$.places') where type <> 'text'));
  -- keep each name's captured `since` (on a take-back rewritten), removing only names no longer in `code`
  delete from assembly_code where assembly = old.key and new.fields -> 'code' is not old.fields -> 'code'
    and name not in (select key from json_each(new.fields, '$.code'));
  insert into assembly_code (assembly, name, code)
    select old.key, key, coalesce(value, '') from json_each(new.fields, '$.code') where new.fields -> 'code' is not old.fields -> 'code'
    on conflict (assembly, name) do update set code = excluded.code;
  update assembly set says = new.fields ->> 'says', places = new.fields ->> 'places', version = version + 1,
    tried = iif(new.fields -> 'code' is not old.fields -> 'code' or new.fields -> 'places' is not old.fields -> 'places', null, tried),
    fails = iif(new.fields -> 'code' is not old.fields -> 'code' or new.fields -> 'places' is not old.fields -> 'places', null, fails),
    via = (select label from member_links where who = old.who and label is not null),
    at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), against = (select coalesce(max(turn), 0) from assembly)
    where id = old.key;
end;

-- Approved, an assembly is everyone's: every page has it at once, and its steps are run (by
-- `catboat/assemblies`, in the same transaction). Approve says the version it was shown, and the app's turn it was
-- shown on (`seen`): one written again since, or shown before another was approved, is refused. One the app has moved
-- past since it was written is approved by someone who has tried it, in a frame, on the app as it is. It is a
-- person's to say, never an agent's.
-- who approves, where the app says none: any person
create view if not exists approvers (member) as select id from member where not agent;

create trigger approve_assembly instead of update on doc_assemblies
when old.kind = 'an-assembly' and new.fields ->> 'approved' is not null begin
  select raise(abort, 'approving is a person''s') where exists (select 1 from asks where who = old.who and agent);
  -- the app's view may name nobody yet: then that is said (review 023)
  select raise(abort, coalesce('what is everyone''s is approved by ' ||
      (select group_concat(name, ' or ') from (select name from member where id in (select member from approvers) order by id)),
      'nobody here approves what is everyone''s yet'))
    where not old.fields ->> 'approves';
  select raise(abort, 'an assembly is approved, or written again: not both at once')
    where new.fields -> 'code' is not old.fields -> 'code' or new.fields ->> 'says' is not old.fields ->> 'says'
      or new.fields -> 'places' is not old.fields -> 'places';
  select raise(abort, 'it has been written again since: look at it again') where new.fields ->> 'approved' is not old.fields ->> 'version';
  -- a page from before this says no turn: its fields are patched over the row's, so the turn is said by a name of its own
  select raise(abort, 'this page is older than the app: load it again') where new.fields ->> 'seen' is null;
  select raise(abort, 'another assembly has been approved since it was shown: look at it again')
    where new.fields ->> 'seen' is not old.fields ->> 'turn';
  select raise(abort, 'the app has changed since it was written: try it on the app as it is, then approve it')
    where old.fields ->> 'against' is not old.fields ->> 'turn' and old.fields ->> 'yours' is not old.fields ->> 'turn';
  select raise(abort, 'it is being tried on a copy of the store: look again in a moment') where old.fields ->> 'tried' is null;
  select raise(abort, 'it failed on a copy of the store: it is written again first')
    where (select fails from assembly where id = old.key);
  update assembly set approved = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
    approver = (select member from asks where who = old.who),
    turn = (select coalesce(max(turn), 0) + 1 from assembly)
    where id = old.key;
  -- where each of its names stood, kept so taking it back puts it there again (a take-back's own is where it puts one)
  update assembly_code set since = coalesce((select since from assembly_live l where l.name = assembly_code.name), since)
    where assembly = old.key;
  delete from assembly_live where name in (select name from assembly_code where assembly = old.key and code = '');
  -- a name new comes in after the rest; one replaced keeps the place it had (`assembly_place`)
  insert into assembly_live (name, assembly, since)
    select name, assembly, since from assembly_place where assembly = old.key
    on conflict (name) do update set assembly = excluded.assembly;
end;

-- Taken back: the last assembly approved, by an assembly that puts back what was everyone's before it, each name
-- where it stood. It is approved as any assembly is. Its steps aren't taken back: what they made of the tables stays.
create trigger undo_assembly instead of insert on doc_assemblies
when new.doc = 'assemblies' and new.kind = 'an-assembly' and new.fields ->> 'undo' is not null
  and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'nothing has been approved to take back') where not exists (select 1 from assembly where turn is not null);
  select raise(abort, 'the last assembly approved had only steps, and what they made of the tables stays')
    where not exists (select 1 from assembly_code where name not glob '*.step.sql'
      and assembly = (select id from assembly where turn = (select max(turn) from assembly)));
  -- one that took away what a store from before held, a page's html or an agent's words, would put it back
  select raise(abort, 'taking it back would put back a page''s html or an agent''s words, and an assembly holds neither now: write one that does what it did')
    where exists (select 1 from (select id, turn from assembly where turn = (select max(turn) from assembly)) l
      join assembly_code c on c.assembly = l.id and (c.name glob '*.html' or c.name glob '*.md')
      where coalesce((select p.code from assembly_code p join assembly d on d.id = p.assembly
        where p.name = c.name and d.turn < l.turn order by d.turn desc limit 1), '') <> '');
  insert into assembly (says, by, via, against)
    select 'Takes back: ' || coalesce(l.says, 'an assembly') ||
        iif(exists (select 1 from assembly_code where assembly = l.id and name glob '*.step.sql'), ' (what its steps made of the tables stays)', ''),
      a.member, (select label from member_links where who = new.who and label is not null),
      (select coalesce(max(turn), 0) from assembly)
    from asks a, (select id, says from assembly where turn = (select max(turn) from assembly)) l
    where a.who = new.who;
  -- each name's code before it, where it stood before it
  insert into assembly_code (assembly, name, code, since)
    select (select max(id) from assembly), c.name, coalesce((
        select p.code from assembly_code p join assembly d on d.id = p.assembly
        where p.name = c.name and d.turn < l.turn order by d.turn desc limit 1), ''), c.since
    from (select id, turn from assembly where turn = (select max(turn) from assembly)) l
    join assembly_code c on c.assembly = l.id and c.name not glob '*.step.sql';
end;

create trigger drop_assembly instead of delete on doc_assemblies
when old.kind = 'an-assembly' begin
  select raise(abort, 'an assembly is taken away by whoever wrote it') where not old.fields ->> 'mine';
  delete from assembly_code where assembly = old.key;
  delete from assembly_seen where assembly = old.key;
  delete from assembly where id = old.key;
end;

-- A member removed: their assemblies not yet approved go. What they wrote that is everyone's
-- stays, by nobody.
drop trigger if exists assembly_member_leaves;
create trigger assembly_member_leaves before delete on member begin
  delete from assembly_code where assembly in (select id from assembly where by = old.id and approved is null);
  delete from assembly_seen where member = old.id
    or assembly in (select id from assembly where by = old.id and approved is null);
  delete from assembly where by = old.id and approved is null;
  update assembly set by = null where by = old.id;
  update assembly set approver = null where approver = old.id;
end;
