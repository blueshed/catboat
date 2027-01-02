-- The members' views on PostgreSQL, made again at every start, before the app's own SQL. `members.sql` is SQLite's, and says what each
-- one is for.

-- What SQLite's `json_patch` does: puts the fields of one object in another, and takes out each that is null.

create or replace function catboat_json_patch(target jsonb, patch jsonb)
returns jsonb language plpgsql immutable as $$
declare
  k text;
  v jsonb;
  out jsonb;
begin
  if patch is null or jsonb_typeof(patch) <> 'object' then
    return patch;
  end if;
  if target is null or jsonb_typeof(target) <> 'object' then
    out := '{}'::jsonb;
  else
    out := target;
  end if;
  for k, v in select * from jsonb_each(patch) loop
    if v = 'null'::jsonb then
      out := out - k;
    elsif jsonb_typeof(v) = 'object' then
      out := jsonb_set(
        out,
        array[k],
        catboat_json_patch(case when jsonb_typeof(out -> k) = 'object' then out -> k else '{}'::jsonb end, v),
        true
      );
    else
      out := jsonb_set(out, array[k], v, true);
    end if;
  end loop;
  return out;
end;
$$;

-- When a member is removed, their account and their sessions go too. They go before the member does: each says whose it is
-- (`references member`), and PostgreSQL would refuse a member who still has one. A store from before 0.6.0 has this trigger as
-- `after delete`, which that refusal came before, so it is made again. (2, in `tgtype`, is `before`.)
create or replace function catboat_member_gone_fn() returns trigger language plpgsql as $$
begin
  delete from catboat_account where member = old.id;
  delete from catboat_session where member = old.id;
  return old;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'member' and t.tgname = 'catboat_member_gone'
      and (t.tgtype & 2) <> 0
  ) then
    execute 'drop trigger if exists catboat_member_gone on member';
    execute 'create trigger catboat_member_gone before delete on member for each row execute function catboat_member_gone_fn()';
  end if;
end;
$$;

-- Who has a page open now, on any server. Each server says so again every 20 seconds, so one that stopped is forgotten in a minute.
create or replace view catboat_present (who) as
select distinct who
from catboat_present_instance
where seen > (extract(epoch from now()) * 1000)::bigint - 60000;

create or replace view member_links (token, who, agent) as
select
  l.token,
  case when l.label is null then l.member::text else 'agent/' || l.id::text end,
  case when l.label is not null or m.agent <> 0 then 1 else 0 end
from catboat_link l
join member m on m.id = l.member
where l.until is null or l.until > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

create or replace view catboat_agent_name (who, name) as
select id::text, name from member where agent <> 0
union all
select 'agent/' || id::text, label from catboat_link where label is not null;

-- Everyone who can ask for a doc (`who`), and the member they ask for: a member, an agent with a member's link, and, where the store has
-- cells to compute, a member's doc sources.
create or replace view asks (who, member, agent) as
select id::text, id, agent from member
union all
select 'agent/' || id::text, member, 1 from catboat_link where label is not null
union all
select 'compute/' || id::text, id, 1 from member where agent = 0 and to_regclass('catboat_cell') is not null;

create or replace view catboat_member_colour (member, colour) as
select id, ((id - 1) % 6) + 1 from member;

-- The doc `members`. `path` has the link as it is kept, for every person and never for an agent, as on SQLite (`members.sql`). If
-- that is encrypted, the server decrypts it as the doc is read, so PostgreSQL is never told the secret.
create or replace view members (who, doc, kind, key, fields) as
select
  a.who,
  'members'::text,
  'a-member'::text,
  to_jsonb(m.id),
  case
    when exists (select 1 from catboat_auth where mode = 'accounts')
      and a.agent = 0 and me.id in (m.id, m.inviter) and acc.member is not null
    then jsonb_build_object(
      'name', m.name,
      'by', i.name,
      'me', case when m.id = me.id then 1 else 0 end,
      'agent', case when m.agent <> 0 then 1 else null end,
      'colour', c.colour,
      'present', case when p.who is not null then 1 else null end,
      'yours', case when a.agent = 0 and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null) then 1 else 0 end,
      'account', acc.issuer || ':' || acc.subject
    )
    else jsonb_build_object(
      'name', m.name,
      'by', i.name,
      'me', case when m.id = me.id then 1 else 0 end,
      'agent', case when m.agent <> 0 then 1 else null end,
      'colour', c.colour,
      'present', case when p.who is not null then 1 else null end,
      'yours', case when a.agent = 0 and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null) then 1 else 0 end,
      'path', case
        when a.agent = 0 and l.token is not null and not (acc.member is not null and exists (select 1 from catboat_auth where mode = 'accounts'))
          and (l.until is null or l.until > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
        then (case when m.agent <> 0 then '/mcp/' else '/in/' end) || l.token
        else null
      end
    ) || case
      when a.agent = 0 and not (acc.member is not null and exists (select 1 from catboat_auth where mode = 'accounts'))
        and l.until <= to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      then jsonb_build_object('ended', 1)
      else '{}'::jsonb
    end
  end
from asks a
join member me on me.id = a.member
cross join member m
join catboat_member_colour c on c.member = m.id
left join member i on i.id = m.inviter
left join catboat_link l on l.member = m.id and l.label is null
left join catboat_account acc on acc.member = m.id
left join catboat_present p on p.who = m.id::text
union all
select
  l.member::text,
  'members'::text,
  'a-link'::text,
  to_jsonb(l.id),
  jsonb_build_object(
    'name', l.label,
    'path', '/mcp/' || l.token,
    'colour', c.colour,
    'until', l.until,
    'ended', case when l.until <= to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') then 1 else null end
  )
from catboat_link l
join catboat_member_colour c on c.member = l.member
where l.label is not null
union all
select
  s.member::text,
  'members'::text,
  'a-session'::text,
  to_jsonb(s.sid),
  jsonb_build_object('made', s.made, 'used', s.used)
from catboat_session s
join catboat_auth a on a.mode = 'accounts'
where s.sid <> ''
  and s.made > (extract(epoch from now()) * 1000)::bigint - a.max_age
  and (a.idle = 0 or s.used > (extract(epoch from now()) * 1000)::bigint - a.idle);
