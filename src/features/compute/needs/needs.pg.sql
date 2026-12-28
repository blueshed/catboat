-- The `needs` doc for PostgreSQL, made again at each start, after compute's rules, where the store has assemblies. `needs.sql`
-- is SQLite's, and says what each field is and what `use` does.

-- Whether a cell's value, as JSON text, is what a need gives, whatever order the keys of either are in.
create or replace function catboat_same_json(said text, need jsonb) returns boolean language sql immutable as $$
  -- jsonb can't hold \u0000, so a value with one in it is no need's
  select coalesce(case when position('\u0000' in said) = 0 then said::jsonb = need end, false);
$$;

create view doc_needs (who, doc, kind, key, fields, sort) as
with live as (
  select l.name as file, case when c.code is json object then c.code::jsonb end as code
  from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
  where l.name like '%.needs.json'
),
every_one as (
  select file, n.key, case when n.key like 'sources/%' then 'source' else 'cell' end as what, n.value - 'example' as need
    from live, jsonb_each(live.code -> 'cells') n
  union all
  select file, 'credentials/' || n.key, 'credential', n.value from live, jsonb_each(live.code -> 'credentials') n
),
-- each need once, from the first file that has it; shared with everyone, or to post, where any file says so
said as (
  select file, key, what, everyone, posts, optional,
    need || case when everyone then '{"shared": ["*"]}'::jsonb when posts then '{"posts": true}'::jsonb else '{}'::jsonb end as need
  from (select *, row_number() over (partition by key order by file collate "C") as nth,
      bool_or(coalesce(need #> '{shared,0}' = '"*"'::jsonb, false)) over (partition by key) as everyone,
      bool_or(coalesce(need -> 'posts' = 'true'::jsonb, false)) over (partition by key) as posts,
      bool_and(coalesce(need -> 'optional' = 'true'::jsonb, false)) over (partition by key) as optional
    from every_one) every_file
  where nth = 1
),
-- with the cell that each need is about: itself, or the one that a source feeds
named as (
  select *, case when what = 'source' then substr(need #>> '{json,into}', 3) else key end as cell from said
),
-- each cell or source that a file once live needed, and none does now, with the version it was in
once as (
  select c.name as file, n.key, case when n.key like 'sources/%' then 'source' else 'cell' end as what,
    n.value - 'example' as need, p.version
  from catboat_assembly_code c join catboat_assembly p on p.id = c.assembly and p.version is not null,
    jsonb_each(case when c.code is json object then c.code::jsonb -> 'cells' end) n
  where c.name like '%.needs.json' and n.key not in (select key from said)
)
select a.who, 'needs'::text, 'a-need'::text, n.key,
  jsonb_build_object('what', n.what, 'need', n.need, 'file', n.file, 'left', false,
    'optional', n.optional,
    'met', case n.what
      when 'credential' then exists (select 1 from catboat_compute_credential k
        where k.who = a.member::text and k.name = substr(n.key, 13) and k.host = n.need ->> 'host'
          and (k.posts <> 0 or not n.posts))
      when 'source' then exists (select 1 from catboat_cell c where c.member = a.member
        and (c.path = n.key or c.path = n.cell and c.formula is not null))
      else exists (select 1 from catboat_cell c where c.member = a.member and c.path = n.key) end,
    'differs', exists (select 1 from catboat_cell c where c.member = a.member and c.path = n.key and case n.what
      when 'source' then c.formula is not null or not catboat_same_json(c.value, n.need -> 'json')
      else n.need ->> 'formula' is not null and c.formula is distinct from n.need ->> 'formula'
        and coalesce(c.formula, '') not in (select '{/' || id || '/' || n.key || '}' from member) end),
    'unshared', n.everyone and exists (select 1 from catboat_cell c where c.member = a.member and c.path = n.key
      and not c.shared @> '"*"'::jsonb),
    'shared', coalesce((select jsonb_agg(jsonb_build_object('member', c.member, 'name', m.name) order by c.member)
      from catboat_cell c join member m on m.id = c.member
      where n.what <> 'credential' and coalesce(n.need -> 'shared', '[]'::jsonb) = '[]'::jsonb and c.path = n.cell
        and c.member <> a.member and (c.shared @> '"*"'::jsonb or c.shared @> to_jsonb(a.member))), '[]'::jsonb)),
  n.file || ' ' || case n.what when 'cell' then 1 when 'source' then 2 else 3 end || ' ' || n.key
from asks a join member am on am.id = a.member and am.agent = 0 cross join named n
where a.who not like 'compute/%'
union all
select who, 'needs', 'a-need', key, jsonb_build_object('what', what, 'need', need, 'file', file, 'left', true,
    'optional', false, 'met', true, 'differs', false, 'unshared', false, 'shared', '[]'::jsonb),
  '~ ' || key
from (select a.who, n.*, row_number() over (partition by a.who, n.key order by n.version desc) as nth
  from asks a join member am on am.id = a.member and am.agent = 0 cross join once n
    join catboat_cell c on c.member = a.member and c.path = n.key
  where a.who not like 'compute/%' and case
    when n.need ->> 'formula' is not null then c.formula is not distinct from n.need ->> 'formula'
    when n.what = 'source' then catboat_same_json(c.value, n.need -> 'json')
    else c.formula is null end) was
where nth = 1;

create or replace function catboat_need_use() returns trigger language plpgsql as $$
declare
  use text := new.fields ->> 'use';
  by_member boolean := coalesce(jsonb_typeof(new.fields -> 'use') = 'number', false);
  what text := old.fields ->> 'what';
  need jsonb := old.fields -> 'need';
  left_ boolean := (old.fields ->> 'left')::boolean;
  met boolean := (old.fields ->> 'met')::boolean;
  differs boolean := (old.fields ->> 'differs')::boolean;
  unshared boolean := (old.fields ->> 'unshared')::boolean;
  -- the cell it is about: itself, or the one that the source feeds
  cell text := case when old.fields ->> 'what' = 'source' then substr(old.fields #>> '{need,json,into}', 3) else old.key end;
  json_ text;
begin
  if old.kind is distinct from 'a-need' then return null; end if;
  if what = 'credential' then
    raise exception 'a credential is given at your own page, in Credentials' using errcode = 'P0001';
  end if;
  if left_ then
    if use is distinct from 'none' then
      raise exception 'nothing needs % now: use is "none", to take it away', old.key using errcode = 'P0001';
    end if;
    delete from doc_cells where who = new.who and doc = 'cells' and kind = 'a-cell'
      and (key = old.key or what = 'source' and key = cell and fields ->> 'formula' is null
        and key not in (select n.key from doc_needs n where n.who = new.who and not (n.fields ->> 'left')::boolean));
    return new;
  end if;
  if met and not (differs and use is not distinct from 'mine' or unshared and use is not distinct from 'everyone') then
    raise exception '% is set up already', old.key using errcode = 'P0001';
  end if;
  if use is distinct from 'mine' and not (unshared and use is not distinct from 'everyone')
    and not (by_member and exists (
      select 1 from jsonb_array_elements(old.fields -> 'shared') s where s -> 'member' = new.fields -> 'use')) then
    raise exception 'use is "mine", or a member who shares % with you', old.key using errcode = 'P0001';
  end if;

  -- the value from the file's own text, as jsonb has changed the order of its keys
  select catboat_json((c.code::json #> array['cells', old.key, 'json'])::text) into json_
  from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
  where l.name = old.fields ->> 'file';

  if use = 'everyone' then
    update doc_cells set fields = fields || '{"shared": ["*"]}'::jsonb
      where who = new.who and doc = 'cells' and kind = 'a-cell' and key = old.key;
  elsif use = 'mine' and met then
    update doc_cells set fields = fields || case when what = 'source'
        then jsonb_build_object('formula', null, 'json', json_) else jsonb_build_object('formula', need ->> 'formula') end
      where who = new.who and doc = 'cells' and kind = 'a-cell' and key = old.key;
  elsif use = 'mine' then
    insert into doc_cells (who, doc, kind, fields)
    values (new.who, 'cells', 'a-cell', jsonb_build_object('name', old.key, 'json', json_, 'formula', need ->> 'formula',
      'type', need ->> 'type', 'shared', coalesce(need -> 'shared', '[]'::jsonb)));
  else
    -- a cell the member has already is made to read the other's, and keeps its type; where they have none, one is added
    update doc_cells set fields = fields || jsonb_build_object('formula', '{/' || use || '/' || key || '}')
      where who = new.who and doc = 'cells' and kind = 'a-cell' and key = cell;
    if not found then
      insert into doc_cells (who, doc, kind, fields)
      values (new.who, 'cells', 'a-cell', jsonb_build_object('name', cell, 'formula', '{/' || use || '/' || cell || '}',
        'type', need ->> 'type', 'shared', '[]'::jsonb));
    end if;
  end if;
  return new;
end;
$$;
create or replace trigger catboat_need_use instead of update on doc_needs
for each row execute function catboat_need_use();
