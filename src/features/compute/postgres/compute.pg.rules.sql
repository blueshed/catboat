-- Compute's docs and their rules for PostgreSQL, made again at each start after the app's SQL. `compute.sql` is SQLite's, and
-- says what each doc and rule is for. One test walks through both.

create view doc_cells (who, doc, kind, key, fields, sort) as
select a.who, 'cells'::text, 'a-cell'::text, c.path,
  jsonb_build_object('name', c.path, 'json', c.value, 'formula', c.formula, 'type', c.type, 'error', c.error,
    'trouble', c.trouble, 'shared', c.shared,
    'with', (select string_agg(m.name, ', ' order by m.name collate "C") from member m where c.shared @> to_jsonb(m.id)), 'at', c.at),
  c.path
from asks a join catboat_cell c on c.member = a.member
union all
select a.who, 'cells/' || c.member, 'a-cell', c.path,
  jsonb_build_object('json', c.value, 'type', c.type,
    'error', case when c.error is not null then 'it couldn''t be worked out' end,
    'trouble', case when c.trouble is not null then 'it isn''t up to date' end, 'at', c.at),
  c.path
from asks a join catboat_cell c on c.member <> a.member
where c.shared @> '"*"'::jsonb or c.shared @> to_jsonb(a.member)
union all
select a.who, 'cells/*', 'a-cell', '/' || c.member || '/' || c.path,
  jsonb_build_object('member', c.member, 'by', m.name, 'name', c.path, 'json', c.value, 'type', c.type,
    'error', case when c.error is not null then 'it couldn''t be worked out' end,
    'trouble', case when c.trouble is not null then 'it isn''t up to date' end, 'at', c.at),
  m.name || ' ' || c.path
from asks a join catboat_cell c on c.member <> a.member join member m on m.id = c.member
where c.shared @> '"*"'::jsonb or c.shared @> to_jsonb(a.member);

create or replace function catboat_now() returns text language sql volatile as $$
  select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;

-- JSON text with no space between its parts, as SQLite's `json()` leaves it. Its keys stay in the order they were written, which
-- jsonb would change.
create or replace function catboat_json(said text) returns text language sql immutable strict as $$
  select regexp_replace(said, '("(?:[^"\\]|\\.)*")|\s+', '\1', 'g');
$$;

-- Refuse a cell whose value, formula or sharing can't be, as it is added and as it is changed.
create or replace function catboat_cell_held(said jsonb) returns void language plpgsql immutable as $$
begin
  if jsonb_typeof(said -> 'json') <> 'null'
    and (jsonb_typeof(said -> 'json') <> 'string' or not (said ->> 'json') is json) then
    raise exception 'json is the value as JSON text, as "3" or "\"words\""' using errcode = 'P0001';
  end if;
  if octet_length(said ->> 'json') > 5242880 then
    raise exception 'a value is at most 5 MiB, as JSON' using errcode = 'P0001';
  end if;
  if jsonb_typeof(said -> 'formula') not in ('string', 'null') then
    raise exception 'formula is words, as {~/guests} * 2' using errcode = 'P0001';
  end if;
  if (case jsonb_typeof(said -> 'shared')
    when 'array' then exists (
      select 1 from jsonb_array_elements(said -> 'shared') s
      where s <> '"*"'::jsonb and not coalesce(s::text ~ '^[1-9][0-9]*$', false)
    )
    when 'null' then false
    else said ? 'shared'
  end) then
    raise exception 'shared is a list of members, or "*" for everyone' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function catboat_doc_cells_insert() returns trigger language plpgsql as $$
declare
  mine integer;
  named text;
begin
  if new.kind is distinct from 'a-cell' then return null; end if;
  if new.doc <> 'cells' then
    raise exception 'a cell is added to your own cells' using errcode = 'P0001';
  end if;
  select a.member into mine from asks a join member m on m.id = a.member and m.agent = 0 where a.who = new.who;
  if new.who like 'compute/%' or mine is null then
    raise exception 'compute is a member''s' using errcode = 'P0001';
  end if;
  named := btrim(new.fields ->> 'name', ' /');
  if coalesce(named, '') = '' or jsonb_typeof(new.fields -> 'name') <> 'string' then
    raise exception 'a cell needs a name' using errcode = 'P0001';
  end if;
  if new.fields ->> 'name' ~ '[~*{}]' or '/' || named || '/' ~ '/(\.{0,2})/' then
    raise exception 'a name is a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot'
      using errcode = 'P0001';
  end if;
  if jsonb_typeof(new.fields -> 'shared') = 'null' then
    raise exception 'shared is a list of members, or "*" for everyone' using errcode = 'P0001';
  end if;
  perform catboat_cell_held(new.fields);
  if exists (select 1 from catboat_cell where member = mine and path = named) then
    raise exception 'there is a cell called %: change it', named using errcode = 'P0001';
  end if;
  -- with one more, the one that didn't run would be the last by name, and perhaps not the new one
  if named ~ '^sources/[^/]+$'
    and (select count(*) from catboat_cell where member = mine and path ~ '^sources/[^/]+$') >= 20 then
    raise exception 'at most 20 sources run, and you have 20: take one away first' using errcode = 'P0001';
  end if;
  insert into catboat_cell (member, path, value, formula, type, shared, at)
  values (mine, named, case when new.fields ->> 'formula' is null then catboat_json(new.fields ->> 'json') end,
    new.fields ->> 'formula', new.fields ->> 'type', coalesce(new.fields -> 'shared', '[]'::jsonb),
    case when new.fields ->> 'formula' is null and new.fields ->> 'json' is not null then catboat_now() end);
  return new;
end;
$$;

create or replace function catboat_doc_cells_update() returns trigger language plpgsql as $$
declare
  formula_ text := new.fields ->> 'formula';
  json_ text := catboat_json(new.fields ->> 'json');
  runs boolean := new.fields ->> 'run' is not null;
begin
  if old.kind is distinct from 'a-cell' then return null; end if;
  if new.doc <> 'cells' then
    raise exception 'a cell is changed by its member, in their own cells' using errcode = 'P0001';
  end if;
  if new.who like 'compute/%' then
    raise exception 'compute is a member''s' using errcode = 'P0001';
  end if;
  perform catboat_cell_held(new.fields);
  if runs and (new.fields -> 'run' <> 'true'::jsonb or old.key !~ '^sources/[^/]+$' or formula_ is not null) then
    raise exception 'run is asked of a source, a cell under sources/, and true' using errcode = 'P0001';
  end if;
  update catboat_cell c set
    asked = c.asked + case when runs then 1 else 0 end,
    formula = formula_,
    value = case when formula_ is null then json_ else c.value end,
    error = case when formula_ is not null then c.error end,
    -- a value that the member writes is up to date
    trouble = case when formula_ is null and (c.formula is not null or json_ is distinct from old.fields ->> 'json')
      then null else c.trouble end,
    type = new.fields ->> 'type',
    shared = case when jsonb_typeof(new.fields -> 'shared') = 'array' then new.fields -> 'shared' else '[]'::jsonb end,
    -- a formula has no time of its own: the cells it reads have
    at = case when formula_ is not null then null
      when c.formula is not null or json_ is distinct from old.fields ->> 'json' then catboat_now()
      else c.at end
  where c.member = (select member from asks where who = new.who) and c.path = old.key
    and (c.formula is distinct from formula_ or c.type is distinct from new.fields ->> 'type'
      or c.shared is distinct from
        case when jsonb_typeof(new.fields -> 'shared') = 'array' then new.fields -> 'shared' else '[]'::jsonb end
      or runs or formula_ is null and (c.value is distinct from json_ or c.error is not null));
  return new;
end;
$$;

create or replace function catboat_doc_cells_delete() returns trigger language plpgsql as $$
begin
  if old.kind is distinct from 'a-cell' then return null; end if;
  if old.doc <> 'cells' then
    raise exception 'a cell is removed by its member, from their own cells' using errcode = 'P0001';
  end if;
  if old.who like 'compute/%' then
    raise exception 'compute is a member''s' using errcode = 'P0001';
  end if;
  delete from catboat_cell where member = (select member from asks where who = old.who) and path = old.key;
  return old;
end;
$$;

create or replace trigger catboat_doc_cells_i instead of insert on doc_cells
for each row execute function catboat_doc_cells_insert();
create or replace trigger catboat_doc_cells_u instead of update on doc_cells
for each row execute function catboat_doc_cells_update();
create or replace trigger catboat_doc_cells_d instead of delete on doc_cells
for each row execute function catboat_doc_cells_delete();

create view doc_credentials (who, doc, kind, key, fields, sort) as
select a.who, 'credentials'::text, 'a-credential'::text, k.name,
  jsonb_build_object('host', k.host, 'header', k.header, 'query', k.query, 'posts', k.posts <> 0,
    'checked', k.checked::jsonb),
  k.name
from asks a join catboat_compute_credential k on k.who = a.member::text
where a.who not like 'compute/%';

-- `value` comes here sealed: the server seals it once it has checked it (`postgres/compute.ts`).
create or replace function catboat_doc_credentials_write() returns trigger language plpgsql as $$
declare
  asking record;
begin
  if tg_op = 'INSERT' then
    if new.doc <> 'credentials' or new.kind is distinct from 'a-credential' then return null; end if;
    select member, agent into asking from asks where who = new.who;
    if asking.agent <> 0 then
      raise exception 'a credential is given at your own page, never by an agent' using errcode = 'P0001';
    end if;
    insert into catboat_compute_credential (who, name, host, header, query, value, checking, posts)
    values (asking.member::text, new.fields ->> 'name', new.fields ->> 'host', new.fields ->> 'header',
      new.fields ->> 'query', new.fields ->> 'value', new.fields ->> 'check',
      coalesce((new.fields ->> 'posts')::boolean, false)::integer);
    return new;
  end if;

  if old.kind is distinct from 'a-credential' then return null; end if;
  select member, agent into asking from asks where who = old.who;
  if tg_op = 'DELETE' then
    if asking.agent <> 0 then
      raise exception 'a credential is forgotten at your own page, never by an agent' using errcode = 'P0001';
    end if;
    delete from catboat_compute_credential where who = asking.member::text and name = old.key;
    return old;
  end if;

  if asking.agent <> 0 and (
    row(new.fields ->> 'host', new.fields ->> 'header', new.fields ->> 'query', new.fields ->> 'posts')
      is distinct from row(old.fields ->> 'host', old.fields ->> 'header', old.fields ->> 'query', old.fields ->> 'posts')
    or coalesce(new.fields ->> 'value', '') <> ''
  ) then
    raise exception 'a credential is given at your own page, never by an agent' using errcode = 'P0001';
  end if;
  if new.fields ->> 'host' is distinct from old.fields ->> 'host' and coalesce(new.fields ->> 'value', '') = '' then
    raise exception '%''s value was given for %: give it again for %', old.key, old.fields ->> 'host', new.fields ->> 'host'
      using errcode = 'P0001';
  end if;
  update catboat_compute_credential k set
    host = new.fields ->> 'host', header = new.fields ->> 'header', query = new.fields ->> 'query',
    posts = coalesce((new.fields ->> 'posts')::boolean, false)::integer,
    value = coalesce(nullif(new.fields ->> 'value', ''), k.value),
    checking = new.fields ->> 'check',
    checked = case when new.fields ->> 'check' is null and coalesce(new.fields ->> 'value', '') = ''
      and row(new.fields ->> 'host', new.fields ->> 'header', new.fields ->> 'query')
        is not distinct from row(old.fields ->> 'host', old.fields ->> 'header', old.fields ->> 'query')
      then k.checked end
  where k.who = asking.member::text and k.name = old.key;
  return new;
end;
$$;
create or replace trigger catboat_doc_credentials_w instead of insert or update or delete on doc_credentials
for each row execute function catboat_doc_credentials_write();
