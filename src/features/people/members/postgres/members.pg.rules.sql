-- What a write to the doc `members` does on PostgreSQL, and who may make it. `members.rules.sql` is SQLite's, and says what each rule
-- is for. This is run after the app's SQL, at every start.

-- The views `link` and `doc_members`, unless the app has its own.

do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'link' and c.relkind in ('v', 'r', 'm')
  ) then
    execute 'create view link (token, who, agent) as select token, who, agent from member_links';
  end if;
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'doc_members' and c.relkind = 'v'
  ) then
    execute 'create view doc_members (who, doc, kind, key, fields) as select * from members';
  end if;
end;
$$;

-- Whether this is a moment as catboat writes one, 2027-01-31T00:00:00Z, or none.
create or replace function catboat_valid_until(val text) returns boolean language plpgsql immutable as $$
begin
  if val is null then return true; end if;
  if val !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$' then return false; end if;
  return to_char(val::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') = val;
exception when others then
  return false;
end;
$$;

-- A new link, as it is to be kept. Before a write, the server gives some that it has encrypted, as PostgreSQL isn't told the secret.
create or replace function catboat_next_token() returns text language plpgsql as $$
declare
  pool jsonb;
  tok text;
begin
  pool := coalesce(nullif(current_setting('catboat.fresh_tokens', true), ''), '[]')::jsonb;
  if jsonb_array_length(pool) > 0 then
    tok := pool ->> 0;
    perform set_config('catboat.fresh_tokens', (pool - 0)::text, true);
    return tok;
  end if;
  if coalesce(current_setting('catboat.sealed', true), '') = '1' then
    raise exception 'no sealed link token available in this write' using errcode = 'P0001';
  end if;
  return replace(gen_random_uuid()::text, '-', '');
end;
$$;

create or replace function catboat_doc_members_insert() returns trigger language plpgsql as $$
declare
  actor_member integer;
  actor_agent integer;
  new_id integer;
  is_agent integer;
  trimmed_name text;
  until_val text;
  tok text;
begin
  if new.doc <> 'members' then return null; end if;
  select member, agent into actor_member, actor_agent from asks where who = new.who;
  if actor_member is null then return null; end if;
  tok := catboat_next_token();

  if new.kind = 'a-member' then
    if actor_agent <> 0 then
      raise exception 'an agent doesn''t invite' using errcode = 'P0001';
    end if;
    trimmed_name := btrim(new.fields ->> 'name');
    if exists (select 1 from member where name = trimmed_name) then
      raise exception 'somebody has that name' using errcode = 'P0001';
    end if;
    is_agent := case
      when new.fields ? 'agent' and new.fields -> 'agent' not in ('null'::jsonb, '0'::jsonb, 'false'::jsonb, '""'::jsonb)
      then 1 else 0
    end;
    insert into member (name, inviter, agent, said)
    values (trimmed_name, actor_member, is_agent, coalesce(new.fields, '{}'::jsonb))
    returning id into new_id;
    insert into catboat_link (token, member, until)
    values (
      tok,
      new_id,
      case
        when exists (select 1 from catboat_auth where mode = 'accounts') and is_agent = 0
        then to_char((now() + interval '7 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        else null
      end
    );
    return new;
  end if;

  if new.kind = 'a-link' then
    if actor_agent <> 0 then
      raise exception 'links are a person''s to give' using errcode = 'P0001';
    end if;
    until_val := new.fields ->> 'until';
    if not catboat_valid_until(until_val) then
      raise exception 'until is a moment, as 2027-01-31T00:00:00Z' using errcode = 'P0001';
    end if;
    insert into catboat_link (token, member, label, until)
    values (tok, actor_member, coalesce(btrim(new.fields ->> 'name'), ''), until_val);
    return new;
  end if;

  return null;
end;
$$;

create or replace function catboat_doc_members_update() returns trigger language plpgsql as $$
declare
  actor_member integer;
  actor_agent integer;
  target_id integer;
  trimmed_name text;
  until_val text;
  tok text;
begin
  select member, agent into actor_member, actor_agent from asks where who = old.who;
  if actor_member is null then return null; end if;

  if old.kind = 'a-member' then
    target_id := (old.key #>> '{}')::integer;

    if btrim(new.fields ->> 'name') is distinct from (old.fields ->> 'name') then
      if actor_agent <> 0 then
        raise exception 'an agent doesn''t name members' using errcode = 'P0001';
      end if;
      if target_id <> actor_member then
        raise exception 'you name only yourself' using errcode = 'P0001';
      end if;
      trimmed_name := btrim(new.fields ->> 'name');
      if exists (select 1 from member where name = trimmed_name and id <> target_id) then
        raise exception 'somebody has that name' using errcode = 'P0001';
      end if;
      update member set name = trimmed_name where id = target_id;
    end if;

    if new.fields ? 'replace' and new.fields -> 'replace' <> 'null'::jsonb then
      if new.fields -> 'replace' not in ('1'::jsonb, 'true'::jsonb) then
        raise exception 'write { replace: 1 } to replace a link' using errcode = 'P0001';
      end if;
      if actor_agent <> 0 or not exists (
        select 1 from member m where m.id = target_id and actor_member in (m.id, m.inviter)
      ) then
        raise exception 'you replace only your own link, or one you gave' using errcode = 'P0001';
      end if;
      if old.fields ->> 'by' is null then
        raise exception 'the first link is ROOT_TOKEN' using errcode = 'P0001';
      end if;
      tok := catboat_next_token();
      update catboat_link
      set token = tok,
          until = case
            when exists (select 1 from catboat_auth where mode = 'accounts')
              and (select agent from member where id = target_id) = 0
            then to_char((now() + interval '7 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            else null
          end
      where member = target_id and label is null;
      delete from catboat_session where member = target_id;
    end if;

    if new.fields ? 'rebind' and new.fields -> 'rebind' <> 'null'::jsonb then
      if new.fields -> 'rebind' not in ('1'::jsonb, 'true'::jsonb) then
        raise exception 'write { rebind: 1 } to re-invite a member' using errcode = 'P0001';
      end if;
      if not exists (select 1 from catboat_auth where mode = 'accounts') then
        raise exception 're-inviting needs account sign-in' using errcode = 'P0001';
      end if;
      if (select agent from member where id = target_id) <> 0 then
        raise exception 'an agent is not re-invited' using errcode = 'P0001';
      end if;
      if coalesce((old.fields ->> 'yours')::integer, 0) = 0 then
        raise exception 'you re-invite only those you invited' using errcode = 'P0001';
      end if;
      tok := catboat_next_token();
      delete from catboat_account where member = target_id;
      delete from catboat_session where member = target_id;
      update catboat_link
      set token = tok,
          until = to_char((now() + interval '7 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      where member = target_id and label is null;
    end if;

    return new;
  end if;

  if old.kind = 'a-link' then
    target_id := (old.key #>> '{}')::integer;
    if coalesce(btrim(new.fields ->> 'name'), '') is distinct from (old.fields ->> 'name') then
      update catboat_link set label = coalesce(btrim(new.fields ->> 'name'), '') where id = target_id;
    end if;
    if (new.fields ->> 'until') is distinct from (old.fields ->> 'until') then
      until_val := new.fields ->> 'until';
      if not catboat_valid_until(until_val) then
        raise exception 'until is a moment, as 2027-01-31T00:00:00Z' using errcode = 'P0001';
      end if;
      update catboat_link set until = until_val where id = target_id;
    end if;
    if new.fields ? 'replace' and new.fields -> 'replace' <> 'null'::jsonb then
      if new.fields -> 'replace' not in ('1'::jsonb, 'true'::jsonb) then
        raise exception 'write { replace: 1 } to replace a link' using errcode = 'P0001';
      end if;
      tok := catboat_next_token();
      update catboat_link set token = tok where id = target_id;
    end if;
    return new;
  end if;

  return null;
end;
$$;

create or replace function catboat_doc_members_delete() returns trigger language plpgsql as $$
declare
  actor_member integer;
  actor_agent integer;
  target_id integer;
begin
  select member, agent into actor_member, actor_agent from asks where who = old.who;
  if actor_member is null then return null; end if;

  if old.kind = 'a-member' then
    if actor_agent <> 0 then
      raise exception 'an agent doesn''t remove members' using errcode = 'P0001';
    end if;
    if coalesce((old.fields ->> 'yours')::integer, 0) = 0 then
      raise exception 'you remove only those you invited' using errcode = 'P0001';
    end if;
    target_id := (old.key #>> '{}')::integer;
    update member set inviter = (select inviter from member where id = target_id) where inviter = target_id;
    delete from catboat_link where member = target_id;
    -- before the member, as the trigger that takes these away runs after PostgreSQL has checked that nothing refers to them
    delete from catboat_session where member = target_id;
    delete from catboat_account where member = target_id;
    delete from member where id = target_id;
    return old;
  end if;

  if old.kind = 'a-link' then
    delete from catboat_link where id = (old.key #>> '{}')::integer;
    return old;
  end if;

  if old.kind = 'a-session' then
    delete from catboat_session where sid = (old.key #>> '{}') and member = actor_member;
    return old;
  end if;

  return null;
end;
$$;

drop trigger if exists catboat_doc_members_i on doc_members;
create trigger catboat_doc_members_i instead of insert on doc_members
for each row execute function catboat_doc_members_insert();

drop trigger if exists catboat_doc_members_u on doc_members;
create trigger catboat_doc_members_u instead of update on doc_members
for each row execute function catboat_doc_members_update();

drop trigger if exists catboat_doc_members_d on doc_members;
create trigger catboat_doc_members_d instead of delete on doc_members
for each row execute function catboat_doc_members_delete();
