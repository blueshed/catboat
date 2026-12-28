-- What each write to the `assemblies` doc does, on PostgreSQL. `src/building/schema/assemblies.rules.sql` is SQLite's, and says what each is.

-- Refuse a needs file where compute is off, as no member then has cells to set up.
create or replace function catboat_needs_held(code jsonb) returns void language plpgsql as $$
begin
  if exists (select 1 from jsonb_each_text(code) where key like '%.needs.json' and value <> '')
    and not exists (
      select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relnamespace = current_schema()::regnamespace and c.relname = 'doc_cells' and t.tgname = 'catboat_doc_cells_i'
    ) then
    raise exception 'an assembly has no needs file here, as lists.needs.json: compute is off, so no member has cells to set up'
      using errcode = 'P0001';
  end if;
end;
$$;

create or replace function catboat_doc_assemblies_insert() returns trigger language plpgsql as $$
declare
  actor_member integer;
  agent_name text;
  new_id integer;
  last_id integer;
  last_says text;
  has_mig boolean;
begin
  if new.doc <> 'assemblies' or new.kind <> 'an-assembly' then
    return null;
  end if;
  select member into actor_member from asks where who = new.who;
  if actor_member is null then
    return null;
  end if;
  select name into agent_name from catboat_agent_name where who = new.who;

  -- a revert
  if new.fields ? 'revert' and new.fields -> 'revert' <> 'null'::jsonb then
    if jsonb_typeof(new.fields -> 'revert') <> 'number'
      or (new.fields ->> 'revert') <> '1'
      or (new.fields ? 'code' and new.fields -> 'code' <> 'null'::jsonb)
    then
      raise exception 'a revert is written as {"revert": 1}, with no code' using errcode = 'P0001';
    end if;
    select id, says into last_id, last_says
    from catboat_assembly
    where version is not null
    order by version desc
    limit 1;
    if last_id is null then
      raise exception 'nothing has been approved to revert' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from catboat_assembly_code where assembly = last_id and name not like '%.sql'
    ) then
      raise exception 'the last assembly approved had only SQL migrations, and what they made stays' using errcode = 'P0001';
    end if;
    has_mig := exists (
      select 1 from catboat_assembly_code where assembly = last_id and name like '%.sql'
    );
    insert into catboat_assembly (says, by, via, against)
    values (
      'Reverts: ' || coalesce(last_says, 'an assembly')
        || case when has_mig then ' (what its SQL made stays)' else '' end,
      actor_member,
      agent_name,
      (select coalesce(max(version), 0) from catboat_assembly)
    )
    returning id into new_id;
    -- each file of the last one, with the code it had before that, or none, which takes it away
    insert into catboat_assembly_code (assembly, name, code, since)
    select new_id, c.name, coalesce(
        (
          select p.code
          from catboat_assembly_code p
          join catboat_assembly d on d.id = p.assembly
          where p.name = c.name and d.version < l.version
          order by d.version desc
          limit 1
        ),
        ''
      ), c.since
    from catboat_assembly l
    join catboat_assembly_code c on c.assembly = l.id and c.name not like '%.sql'
    where l.id = last_id;
    return new;
  end if;

  -- a new assembly
  if not (new.fields ? 'code')
    or jsonb_typeof(new.fields -> 'code') <> 'object'
    or not exists (select 1 from jsonb_each(new.fields -> 'code'))
  then
    raise exception 'an assembly holds its code by name: {"lists.sql": "…"}' using errcode = 'P0001';
  end if;

  if new.fields ? 'places' and new.fields -> 'places' <> 'null'::jsonb then
    if jsonb_typeof(new.fields -> 'places') <> 'array'
      or exists (select 1 from jsonb_array_elements(new.fields -> 'places') as e(v) where jsonb_typeof(e.v) <> 'string')
    then
      raise exception 'an assembly gives its names'' order as a list of them: ["z.css", "a.css"]' using errcode = 'P0001';
    end if;
  end if;

  if exists (
    select 1 from jsonb_object_keys(new.fields -> 'code') as k
    where k !~ '^[a-z][a-z0-9.-]*\.(css|js|sql|md|needs\.json)$'
  ) then
    raise exception 'code is named as lists.sql, an-item.js, lists.css, lists.md or lists.needs.json' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from jsonb_each_text(new.fields -> 'code') where key like '%.sql' and coalesce(value, '') = ''
  ) then
    raise exception 'SQL runs once and isn''t taken away with "": write a migration to change or drop what it made' using errcode = 'P0001';
  end if;
  perform catboat_needs_held(new.fields -> 'code');

  insert into catboat_assembly (says, by, via, against, places)
  values (
    new.fields ->> 'says',
    actor_member,
    agent_name,
    (select coalesce(max(version), 0) from catboat_assembly),
    case when new.fields ? 'places' and new.fields -> 'places' <> 'null'::jsonb then new.fields -> 'places' else null end
  )
  returning id into new_id;

  insert into catboat_assembly_code (assembly, name, code)
  select new_id, key, coalesce(value, '')
  from jsonb_each_text(new.fields -> 'code');

  return new;
end;
$$;

create or replace function catboat_doc_assemblies_update() returns trigger language plpgsql as $$
declare
  target_id integer;
  code_changed boolean;
  says_changed boolean;
  places_changed boolean;
  approver_names text;
begin
  if old.kind <> 'an-assembly' then
    return null;
  end if;
  target_id := old.key;
  code_changed := coalesce(new.fields -> 'code', 'null'::jsonb) is distinct from coalesce(old.fields -> 'code', 'null'::jsonb);
  says_changed := (new.fields ->> 'says') is distinct from (old.fields ->> 'says');
  places_changed := coalesce(new.fields -> 'places', 'null'::jsonb) is distinct from coalesce(old.fields -> 'places', 'null'::jsonb);

  -- approved
  if new.fields ? 'approve' and new.fields -> 'approve' <> 'null'::jsonb then
    if exists (select 1 from asks where who = old.who and agent <> 0) then
      raise exception 'approving is a person''s' using errcode = 'P0001';
    end if;
    if coalesce((old.fields ->> 'approves')::integer, 0) = 0 then
      select string_agg(name, ' or ' order by id) into approver_names
      from member
      where agent = 0 and id in (select approvers.member from approvers);
      if approver_names is null then
        raise exception 'nobody here approves what is everyone''s yet' using errcode = 'P0001';
      end if;
      raise exception 'what is everyone''s is approved by %', approver_names using errcode = 'P0001';
    end if;
    if code_changed or says_changed or places_changed then
      raise exception 'an assembly is approved, or written again: not both at once' using errcode = 'P0001';
    end if;
    if jsonb_typeof(new.fields -> 'approve') <> 'object'
      or jsonb_typeof(new.fields -> 'approve' -> 'draft') <> 'number'
      or (new.fields -> 'approve' ->> 'draft') !~ '^-?[0-9]+$'
      or jsonb_typeof(new.fields -> 'approve' -> 'version') <> 'number'
      or (new.fields -> 'approve' ->> 'version') !~ '^-?[0-9]+$'
    then
      raise exception 'approve names the draft and app version you were shown: {"approve": {"draft": 1, "version": 0}}' using errcode = 'P0001';
    end if;
    if (new.fields -> 'approve' ->> 'draft') is distinct from (old.fields ->> 'draft') then
      raise exception 'it has been written again since: look at it again' using errcode = 'P0001';
    end if;
    if (new.fields -> 'approve' ->> 'version') is distinct from (old.fields ->> 'version') then
      raise exception 'another assembly has been approved since it was shown: look at it again' using errcode = 'P0001';
    end if;
    if (old.fields ->> 'against') is distinct from (old.fields ->> 'version')
      and (old.fields ->> 'seen') is distinct from (old.fields ->> 'version')
    then
      raise exception 'the app has changed since it was written: try it on the app as it is, then approve it' using errcode = 'P0001';
    end if;
    if old.fields ->> 'tested' is null then
      raise exception 'it is being tested on a copy of the store: look again in a moment' using errcode = 'P0001';
    end if;
    if coalesce((select fails from catboat_assembly where id = target_id), 0) <> 0 then
      raise exception 'it failed on a copy of the store: it is written again first' using errcode = 'P0001';
    end if;
    if (old.fields ->> 'draft')::integer > 1
      and (old.fields ->> 'seen') is distinct from (old.fields ->> 'version')
    then
      raise exception 'it has been edited: preview it before approving' using errcode = 'P0001';
    end if;

    -- the server then makes it live, in the same transaction (`approveAssembly`, `src/building/approval.ts`)
    update catboat_assembly
    set approved = to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        approver = (select member from asks where who = old.who)
    where id = target_id;

    return new;
  end if;

  -- written again
  if not (code_changed or says_changed or places_changed) then
    return null;
  end if;

  if coalesce((old.fields ->> 'mine')::integer, 0) = 0 then
    raise exception 'an assembly is written again by whoever wrote it' using errcode = 'P0001';
  end if;

  if code_changed then
    if not (new.fields ? 'code')
      or jsonb_typeof(new.fields -> 'code') <> 'object'
      or not exists (select 1 from jsonb_each(new.fields -> 'code'))
    then
      raise exception 'an assembly holds its code by name: {"lists.sql": "…"}' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from jsonb_object_keys(new.fields -> 'code') as k
      where k !~ '^[a-z][a-z0-9.-]*\.(css|js|sql|md|needs\.json)$'
    ) then
      raise exception 'code is named as lists.sql, an-item.js, lists.css, lists.md or lists.needs.json' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from jsonb_each_text(new.fields -> 'code') where key like '%.sql' and coalesce(value, '') = ''
    ) then
      raise exception 'SQL runs once and isn''t taken away with "": write a migration to change or drop what it made' using errcode = 'P0001';
    end if;
    perform catboat_needs_held(new.fields -> 'code');
  end if;

  if new.fields ? 'places' and new.fields -> 'places' <> 'null'::jsonb then
    if jsonb_typeof(new.fields -> 'places') <> 'array'
      or exists (select 1 from jsonb_array_elements(new.fields -> 'places') as e(v) where jsonb_typeof(e.v) <> 'string')
    then
      raise exception 'an assembly gives its names'' order as a list of them: ["z.css", "a.css"]' using errcode = 'P0001';
    end if;
  end if;

  if code_changed then
    delete from catboat_assembly_code
    where assembly = target_id
      and name not in (select key from jsonb_each(new.fields -> 'code'));

    insert into catboat_assembly_code (assembly, name, code)
    select target_id, key, coalesce(value, '')
    from jsonb_each_text(new.fields -> 'code')
    on conflict (assembly, name) do update set code = excluded.code;
  end if;

  update catboat_assembly
  set says = new.fields ->> 'says',
      places = case when new.fields ? 'places' and new.fields -> 'places' <> 'null'::jsonb then new.fields -> 'places' else null end,
      draft = draft + 1,
      tested = case when code_changed or places_changed then null else tested end,
      fails = case when code_changed or places_changed then null else fails end,
      -- a server that is trying it has the draft before: any server may take this one
      trying_until = null,
      via = (select name from catboat_agent_name where who = old.who),
      at = to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      against = (select coalesce(max(version), 0) from catboat_assembly)
  where id = target_id;

  return new;
end;
$$;

create or replace function catboat_doc_assemblies_delete() returns trigger language plpgsql as $$
begin
  if old.kind <> 'an-assembly' then
    return null;
  end if;
  if coalesce((old.fields ->> 'mine')::integer, 0) = 0 then
    raise exception 'an assembly is taken away by whoever wrote it' using errcode = 'P0001';
  end if;
  delete from catboat_assembly_code where assembly = old.key;
  delete from catboat_assembly_seen where assembly = old.key;
  delete from catboat_assembly where id = old.key;
  return old;
end;
$$;

create or replace function catboat_assembly_member_leaves_fn() returns trigger language plpgsql as $$
begin
  delete from catboat_assembly_code where assembly in (select id from catboat_assembly where by = old.id and approved is null);
  delete from catboat_assembly_seen where member = old.id
    or assembly in (select id from catboat_assembly where by = old.id and approved is null);
  delete from catboat_assembly where by = old.id and approved is null;
  update catboat_assembly set by = null where by = old.id;
  update catboat_assembly set approver = null where approver = old.id;
  return old;
end;
$$;

drop trigger if exists catboat_doc_assemblies_i on doc_assemblies;
create trigger catboat_doc_assemblies_i instead of insert on doc_assemblies
for each row execute function catboat_doc_assemblies_insert();

drop trigger if exists catboat_doc_assemblies_u on doc_assemblies;
create trigger catboat_doc_assemblies_u instead of update on doc_assemblies
for each row execute function catboat_doc_assemblies_update();

drop trigger if exists catboat_doc_assemblies_d on doc_assemblies;
create trigger catboat_doc_assemblies_d instead of delete on doc_assemblies
for each row execute function catboat_doc_assemblies_delete();

do $$
begin
  if not exists (
    select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'member' and t.tgname = 'catboat_assembly_member_leaves'
  ) then
    execute 'create trigger catboat_assembly_member_leaves before delete on member for each row execute function catboat_assembly_member_leaves_fn()';
  end if;
end;
$$;
