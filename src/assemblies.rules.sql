-- What a write to `assemblies` means beneath it, on `doc_assemblies`: run after the app's SQL.

create trigger catboat_write_assembly instead of insert on doc_assemblies
when new.doc = 'assemblies' and new.kind = 'an-assembly' and new.fields ->> 'undo' is null
  and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an assembly holds its code by name: {"lists.sql": "…"}')
    where json_type(new.fields, '$.code') is not 'object' or not exists (select 1 from json_each(new.fields, '$.code'));
  select raise(abort, 'an assembly is a migration, web components and styles: a page is a web component (home-page.js), and what an agent is told is the skill doc of its migration')
    where exists (select 1 from json_each(new.fields, '$.code') where (key glob '*.html' or key glob '*.md')
      and (coalesce(value, '') <> '' or key not in (select name from catboat_assembly_live)));
  select raise(abort, 'an assembly gives its names'' order as a list of them: ["z.css", "a.css"]')
    where json_type(new.fields, '$.places') not in ('array', 'null')
      or (json_type(new.fields, '$.places') = 'array'
        and exists (select 1 from json_each(new.fields, '$.places') where type <> 'text'));
  insert into catboat_assembly (says, by, via, against, places)
    select new.fields ->> 'says', a.member, (select name from catboat_agent_name where who = new.who),
      (select coalesce(max(turn), 0) from catboat_assembly), new.fields ->> 'places'
    from asks a where a.who = new.who;
  insert into catboat_assembly_code (assembly, name, code)
    select (select max(id) from catboat_assembly), key, coalesce(value, '') from json_each(new.fields, '$.code');
end;

create trigger catboat_write_assembly_again instead of update on doc_assemblies
when old.kind = 'an-assembly' and new.fields ->> 'approved' is null
  and (new.fields -> 'code' is not old.fields -> 'code' or new.fields ->> 'says' is not old.fields ->> 'says'
    or new.fields -> 'places' is not old.fields -> 'places') begin
  select raise(abort, 'an assembly is written again by whoever wrote it') where not old.fields ->> 'mine';
  select raise(abort, 'an assembly holds its code by name: {"lists.sql": "…"}')
    where new.fields -> 'code' is not old.fields -> 'code'
      and (json_type(new.fields, '$.code') is not 'object' or not exists (select 1 from json_each(new.fields, '$.code')));
  select raise(abort, 'an assembly is a migration, web components and styles: a page is a web component (home-page.js), and what an agent is told is the skill doc of its migration')
    where exists (select 1 from json_each(new.fields, '$.code') where (key glob '*.html' or key glob '*.md')
      and (coalesce(value, '') <> '' or key not in (select name from catboat_assembly_live)));
  select raise(abort, 'an assembly gives its names'' order as a list of them: ["z.css", "a.css"]')
    where json_type(new.fields, '$.places') not in ('array', 'null')
      or (json_type(new.fields, '$.places') = 'array'
        and exists (select 1 from json_each(new.fields, '$.places') where type <> 'text'));
  delete from catboat_assembly_code where assembly = old.key and new.fields -> 'code' is not old.fields -> 'code'
    and name not in (select key from json_each(new.fields, '$.code'));
  insert into catboat_assembly_code (assembly, name, code)
    select old.key, key, coalesce(value, '') from json_each(new.fields, '$.code') where new.fields -> 'code' is not old.fields -> 'code'
    on conflict (assembly, name) do update set code = excluded.code;
  update catboat_assembly set says = new.fields ->> 'says', places = new.fields ->> 'places', version = version + 1,
    tried = iif(new.fields -> 'code' is not old.fields -> 'code' or new.fields -> 'places' is not old.fields -> 'places', null, tried),
    fails = iif(new.fields -> 'code' is not old.fields -> 'code' or new.fields -> 'places' is not old.fields -> 'places', null, fails),
    via = (select name from catboat_agent_name where who = old.who),
    at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), against = (select coalesce(max(turn), 0) from catboat_assembly)
    where id = old.key;
end;

-- who approves, where the app says none: any person
create view if not exists approvers (member) as select id from member where not agent;

create trigger catboat_approve_assembly instead of update on doc_assemblies
when old.kind = 'an-assembly' and new.fields ->> 'approved' is not null begin
  select raise(abort, 'approving is a person''s') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, coalesce('what is everyone''s is approved by ' ||
      (select group_concat(name, ' or ') from (select name from member where id in (select member from approvers) order by id)),
      'nobody here approves what is everyone''s yet'))
    where not old.fields ->> 'approves';
  select raise(abort, 'an assembly is approved, or written again: not both at once')
    where new.fields -> 'code' is not old.fields -> 'code' or new.fields ->> 'says' is not old.fields ->> 'says'
      or new.fields -> 'places' is not old.fields -> 'places';
  select raise(abort, 'it has been written again since: look at it again') where new.fields ->> 'approved' is not old.fields ->> 'version';
  select raise(abort, 'this page is older than the app: load it again') where new.fields ->> 'seen' is null;
  select raise(abort, 'another assembly has been approved since it was shown: look at it again')
    where new.fields ->> 'seen' is not old.fields ->> 'turn';
  select raise(abort, 'the app has changed since it was written: try it on the app as it is, then approve it')
    where old.fields ->> 'against' is not old.fields ->> 'turn' and old.fields ->> 'yours' is not old.fields ->> 'turn';
  select raise(abort, 'it is being tried on a copy of the store: look again in a moment') where old.fields ->> 'tried' is null;
  select raise(abort, 'it failed on a copy of the store: it is written again first')
    where (select fails from catboat_assembly where id = old.key);
  update catboat_assembly set approved = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
    approver = (select member from asks where who = old.who),
    turn = (select coalesce(max(turn), 0) + 1 from catboat_assembly)
    where id = old.key;
  update catboat_assembly_code set since = coalesce((select since from catboat_assembly_live l where l.name = catboat_assembly_code.name), since)
    where assembly = old.key;
  delete from catboat_assembly_live where name in (select name from catboat_assembly_code where assembly = old.key and code = '');
  insert into catboat_assembly_live (name, assembly, since)
    select name, assembly, since from catboat_assembly_place where assembly = old.key
    on conflict (name) do update set assembly = excluded.assembly;
end;

create trigger catboat_undo_assembly instead of insert on doc_assemblies
when new.doc = 'assemblies' and new.kind = 'an-assembly' and new.fields ->> 'undo' is not null
  and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'nothing has been approved to take back') where not exists (select 1 from catboat_assembly where turn is not null);
  select raise(abort, 'the last assembly approved had only steps, and what they made of the tables stays')
    where not exists (select 1 from catboat_assembly_code where name not glob '*.step.sql'
      and assembly = (select id from catboat_assembly where turn = (select max(turn) from catboat_assembly)));
  select raise(abort, 'taking it back would put back a page''s html or an agent''s words, and an assembly holds neither now: write one that does what it did')
    where exists (select 1 from (select id, turn from catboat_assembly where turn = (select max(turn) from catboat_assembly)) l
      join catboat_assembly_code c on c.assembly = l.id and (c.name glob '*.html' or c.name glob '*.md')
      where coalesce((select p.code from catboat_assembly_code p join catboat_assembly d on d.id = p.assembly
        where p.name = c.name and d.turn < l.turn order by d.turn desc limit 1), '') <> '');
  insert into catboat_assembly (says, by, via, against)
    select 'Takes back: ' || coalesce(l.says, 'an assembly') ||
        iif(exists (select 1 from catboat_assembly_code where assembly = l.id and name glob '*.step.sql'), ' (what its steps made of the tables stays)', ''),
      a.member, (select name from catboat_agent_name where who = new.who),
      (select coalesce(max(turn), 0) from catboat_assembly)
    from asks a, (select id, says from catboat_assembly where turn = (select max(turn) from catboat_assembly)) l
    where a.who = new.who;
  insert into catboat_assembly_code (assembly, name, code, since)
    select (select max(id) from catboat_assembly), c.name, coalesce((
        select p.code from catboat_assembly_code p join catboat_assembly d on d.id = p.assembly
        where p.name = c.name and d.turn < l.turn order by d.turn desc limit 1), ''), c.since
    from (select id, turn from catboat_assembly where turn = (select max(turn) from catboat_assembly)) l
    join catboat_assembly_code c on c.assembly = l.id and c.name not glob '*.step.sql';
end;

create trigger catboat_drop_assembly instead of delete on doc_assemblies
when old.kind = 'an-assembly' begin
  select raise(abort, 'an assembly is taken away by whoever wrote it') where not old.fields ->> 'mine';
  delete from catboat_assembly_code where assembly = old.key;
  delete from catboat_assembly_seen where assembly = old.key;
  delete from catboat_assembly where id = old.key;
end;

create trigger catboat_assembly_member_leaves before delete on member begin
  delete from catboat_assembly_code where assembly in (select id from catboat_assembly where by = old.id and approved is null);
  delete from catboat_assembly_seen where member = old.id
    or assembly in (select id from catboat_assembly where by = old.id and approved is null);
  delete from catboat_assembly where by = old.id and approved is null;
  update catboat_assembly set by = null where by = old.id;
  update catboat_assembly set approver = null where approver = old.id;
end;
