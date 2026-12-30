-- The trail's views on PostgreSQL. `trail.rules.sql` is SQLite's, and says what each one is for. `auditors` and `doc_trail` are made only
-- if the app has none of its own.
do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'auditors' and c.relkind in ('v', 'r', 'm')
  ) then
    execute 'create view auditors (member) as select 1';
  end if;
end;
$$;

create or replace view trail (who, doc, kind, key, fields, sort) as
select
  m.id::text,
  'trail'::text,
  'a-write'::text,
  e.id,
  jsonb_build_object(
    'at', e.at,
    'who', e.who,
    'by', e.by_name,
    'via', e.via,
    'colour', c.colour,
    'op', e.op,
    'doc', e.doc,
    'kind', e.kind,
    'target', e.key,
    'fields', e.fields
  ),
  -e.id
from member m
cross join (
  select * from catboat_trail order by id desc limit (select n from catboat_trail_limit where id = 1)
) e
left join catboat_member_colour c on c.member = e.by
where m.agent = 0 and m.id in (select auditors.member from auditors);

do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'doc_trail' and c.relkind = 'v'
  ) then
    execute 'create view doc_trail (who, doc, kind, key, fields, sort) as select * from trail';
  end if;
end;
$$;
