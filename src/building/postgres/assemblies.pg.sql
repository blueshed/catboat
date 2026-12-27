-- Assemblies' views for Postgres (`catboat/postgres`), remade at every start after the app's and live assemblies' SQL.
-- Ensure default `link` and `approvers` views exist when neither the app nor a live assembly defined them.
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
    where n.nspname = current_schema() and c.relname = 'approvers' and c.relkind in ('v', 'r', 'm')
  ) then
    execute 'create view approvers (member) as select id from member where agent = 0';
  end if;
end;
$$;

-- Where each name an assembly holds would stand, were it approved now: approving it puts them there, and so does
-- Preview's copy. One live keeps its place; one a revert puts back stands where it stood; one new comes after
-- every live name, in the order the assembly gives (`places`), then by name.
create or replace view catboat_assembly_place (assembly, name, since) as
select
  assembly,
  name,
  coalesce(
    kept,
    back,
    (select coalesce(max(since), 0) from catboat_assembly_live)
      + row_number() over (partition by assembly order by given is null, given, name)
  )::integer
from (
  select
    c.assembly,
    c.name,
    l.since as kept,
    c.since as back,
    case
      when d.places is not null then (
        select min(p.ord)::integer - 1
        from jsonb_array_elements_text(d.places) with ordinality as p(val, ord)
        where p.val = c.name
      )
      else null
    end as given
  from catboat_assembly_code c
  join catboat_assembly d on d.id = c.assembly
  left join catboat_assembly_live l on l.name = c.name
  where c.code <> '' and c.name not like '%.sql'
) sub;

-- Create `doc_code` and `doc_assemblies` only if not already created (so a broken assembly overriding them is caught by guards).
do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'doc_code' and c.relkind = 'v'
  ) then
    execute $view$
      create view doc_code (who, doc, kind, key, fields, sort) as
      select
        a.who::text,
        'code'::text,
        case
          when l.name like '%.js' then 'a-component'
          when l.name like '%.md' then 'a-word'
          else 'a-style'
        end,
        to_jsonb(l.name),
        case
          when l.name like '%.js' then jsonb_build_object('code', c.code, 'assembly', l.assembly)
          else jsonb_build_object('code', c.code)
        end,
        (case when l.name like '%.css' then '2' when l.name like '%.js' then '3' else '3m' end)
          || ' ' || lpad(l.since::text, 10, '0')
          || ' ' || l.name
      from asks a
      cross join catboat_assembly_live l
      join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
      where l.name like '%.js' or l.name like '%.css' or l.name like '%.md'
      union all
      -- and to a bearer who isn't a member (a customer, by their own link): its web components and styles, not its SQL
      select
        b.who::text,
        'code'::text,
        case when l.name like '%.js' then 'a-component' else 'a-style' end,
        to_jsonb(l.name),
        case
          when l.name like '%.js' then jsonb_build_object('code', c.code, 'assembly', l.assembly)
          else jsonb_build_object('code', c.code)
        end,
        (case when l.name like '%.js' then '3' else '2' end)
          || ' ' || lpad(l.since::text, 10, '0')
          || ' ' || l.name
      from (select distinct who::text as who from link where who::text not in (select who::text from asks)) b
      cross join catboat_assembly_live l
      join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
      where l.name like '%.css' or l.name like '%.js'
      union all
      select
        w.who::text,
        'code'::text,
        'a-plan'::text,
        to_jsonb('scripts'::text),
        jsonb_build_object(
          'scripts',
          coalesce(
            (
              select jsonb_agg(jsonb_build_array(name, assembly) order by since, name)
              from catboat_assembly_live
              where name like '%.js'
            ),
            '[]'::jsonb
          ),
          'version',
          (select coalesce(max(version), 0) from catboat_assembly),
          'approved',
          (select approved from catboat_assembly where version is not null order by version desc limit 1)
        ),
        '3'::text
      from (select who::text as who from asks union select who::text as who from link) w
      union all
      select
        a.who::text,
        'code'::text,
        'a-table'::text,
        to_jsonb(c.relname::text),
        jsonb_build_object(
          'sql',
          'create table ' || c.relname || ' (' || coalesce(
            (
              select string_agg(
                att.attname || ' ' || format_type(att.atttypid, att.atttypmod)
                  || case when att.attnotnull then ' not null' else '' end
                  || case when ad.adbin is not null then ' default ' || pg_get_expr(ad.adbin, ad.adrelid) else '' end,
                ', ' order by att.attnum
              )
              from pg_attribute att
              left join pg_attrdef ad on ad.adrelid = att.attrelid and ad.adnum = att.attnum
              where att.attrelid = c.oid and att.attnum > 0 and not att.attisdropped
            ),
            ''
          ) || coalesce(
            (
              select ', ' || string_agg(pg_get_constraintdef(con.oid), ', ' order by con.conname)
              from pg_constraint con
              where con.conrelid = c.oid and con.contype in ('p', 'u', 'f', 'c')
            ),
            ''
          ) || ')'
        ),
        '4 ' || c.relname
      from asks a
      join pg_class c on c.relkind in ('r', 'p') and not c.relispartition
      join pg_namespace n on n.oid = c.relnamespace and n.nspname = current_schema()
      where c.relname not like 'catboat\_%' escape '\'
      union all
      select
        a.who::text,
        'code'::text,
        'a-view'::text,
        to_jsonb(c.relname::text),
        jsonb_build_object('sql', 'create view ' || c.relname || ' as ' || pg_get_viewdef(c.oid, true)),
        '4v ' || c.relname
      from asks a
      join pg_class c on c.relkind = 'v'
      join pg_namespace n on n.oid = c.relnamespace and n.nspname = current_schema()
      where c.relname not like 'catboat\_%' escape '\'
        and c.relname not in ('asks', 'member_links', 'members', 'docs')
        and ('view ' || c.relname) not in (
          select val from catboat_forward, jsonb_array_elements_text(made::jsonb) as t(val)
          where name = 'what a start makes' and made is not null
        )
      union all
      select
        a.who::text,
        'code'::text,
        'a-function'::text,
        to_jsonb((p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')')::text),
        jsonb_build_object('sql', pg_get_functiondef(p.oid)),
        '4f ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
      from asks a
      join pg_proc p on p.prokind <> 'a'
      join pg_namespace n on n.oid = p.pronamespace and n.nspname = current_schema()
      where p.proname not like 'catboat\_%' escape '\'
        and ('function ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')') not in (
          select val from catboat_forward, jsonb_array_elements_text(made::jsonb) as t(val)
          where name = 'what a start makes' and made is not null
        )
      union all
      select
        a.who::text,
        'code'::text,
        'a-trigger'::text,
        to_jsonb((t.tgname || ' on ' || c.relname)::text),
        jsonb_build_object('sql', pg_get_triggerdef(t.oid, true)),
        '4t ' || t.tgname || ' on ' || c.relname
      from asks a
      join pg_trigger t on not t.tgisinternal
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace and n.nspname = current_schema()
      where t.tgname not like 'catboat\_%' escape '\'
        and ('trigger ' || t.tgname || ' on ' || c.relname) not in (
          select val from catboat_forward, jsonb_array_elements_text(made::jsonb) as t(val)
          where name = 'what a start makes' and made is not null
        )
      union all
      select
        a.who::text,
        'code'::text,
        'a-change'::text,
        to_jsonb(d.version),
        jsonb_build_object('says', d.says),
        '5'::text
      from asks a
      cross join (
        select version, says
        from catboat_assembly
        where approved > to_char((now() - interval '1 day') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        order by version desc
        limit 1
      ) d
    $view$;
  end if;

  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'doc_assemblies' and c.relkind = 'v'
  ) then
    execute $view$
      create view doc_assemblies (who, doc, kind, key, fields, sort) as
      select
        a.who::text,
        'assemblies'::text,
        'an-assembly'::text,
        d.id,
        jsonb_build_object(
          'says', d.says,
          'by', m.name,
          'via', d.via,
          'draft', d.draft,
          'tested', d.tested,
          'fails', d.fails,
          'mine', case when d.by = a.member then 1 else 0 end,
          'colour', c.colour,
          'approves', case when a.agent = 0 and a.member in (select approvers.member from approvers) then 1 else 0 end,
          'code', coalesce(
            (select jsonb_object_agg(name, code order by name) from catboat_assembly_code where assembly = d.id),
            '{}'::jsonb
          ),
          'against', d.against,
          'version', (select coalesce(max(version), 0) from catboat_assembly),
          'changed', (
            select string_agg(name, ', ' order by name)
            from (
              select distinct c2.name
              from catboat_assembly_code c2
              join catboat_assembly p on p.id = c2.assembly and p.version > coalesce(d.against, 0)
              where c2.name in (select name from catboat_assembly_code where assembly = d.id)
            ) ch
          ),
          'seen', (
            select s.version
            from catboat_assembly_seen s
            where s.assembly = d.id and s.member = a.member and s.draft = d.draft
          ),
          'replaces', coalesce(
            (
              select jsonb_object_agg(l.name, coalesce(p.says, '') order by l.name)
              from catboat_assembly_code c3
              join catboat_assembly_live l on l.name = c3.name
              join catboat_assembly p on p.id = l.assembly
              where c3.assembly = d.id
            ),
            '{}'::jsonb
          ),
          'places', d.places
        ),
        d.id
      from asks a
      join catboat_assembly d on d.approved is null
      join member m on m.id = d.by
      join catboat_member_colour c on c.member = m.id
    $view$;
  end if;
end;
$$;
