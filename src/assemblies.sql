-- Assemblies' views, remade at every start by `assemblies()` (its tables are created once from assemblies.tables.sql).
-- Where each name an assembly holds would stand, were it approved now: approving it puts them there, and so does
-- Try's copy. One live keeps its place; one a revert puts back stands where it stood; one new comes after
-- every live name, in the order the assembly gives (`places`), then by name.
create view catboat_assembly_place (assembly, name, since) as
select assembly, name, coalesce(kept, back, (select coalesce(max(since), 0) from catboat_assembly_live)
    + row_number() over (partition by assembly order by given is null, given, name))
  from (select c.assembly, c.name, l.since kept, c.since back,
      (select min(p.key) from json_each(d.places) p where p.value = c.name) given
    from catboat_assembly_code c join catboat_assembly d on d.id = c.assembly
    left join catboat_assembly_live l on l.name = c.name
    where c.code <> '' and c.name not glob '*.migration.sql');

-- What reverting the latest approved assembly would restore, shared by `catboat_revert_assembly` and `revertIssues()`
-- so the guard always checks the exact rows the revert inserts (todo 308, review 065 finding 6).
create view catboat_revert_restoring (name, code, since, from_id) as
select c.name,
  coalesce((
    select p.code from catboat_assembly_code p join catboat_assembly d on d.id = p.assembly
    where p.name = c.name and d.version < l.version order by d.version desc limit 1), ''),
  c.since,
  (select d.id from catboat_assembly_code p join catboat_assembly d on d.id = p.assembly
    where p.name = c.name and d.version < l.version order by d.version desc limit 1)
from (select id, version from catboat_assembly where version = (select max(version) from catboat_assembly)) l
join catboat_assembly_code c on c.assembly = l.id and c.name not glob '*.migration.sql' and c.name not glob '*.step.sql';

create view doc_code (who, doc, kind, key, fields, sort) as
select a.who, 'code', case
    when l.name glob '*.sql' then 'a-migration' when l.name glob '*.js' then 'a-component'
    else 'a-style' end,
  l.name, iif(l.name glob '*.js', json_object('code', c.code, 'assembly', l.assembly), json_object('code', c.code)),
  printf('%d %010d %s', case
    when l.name glob '*.sql' then 1 when l.name glob '*.css' then 2 else 3 end,
    iif(l.name glob '*.sql', 0, l.since), l.name)
  from asks a, catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
  where l.name glob '*.sql' or l.name glob '*.js' or l.name glob '*.css'
union all
-- and to a bearer who isn't a member (a customer, by their own link): its web components and styles, which draw
-- their page; not its migrations
select b.who, 'code', iif(l.name glob '*.js', 'a-component', 'a-style'), l.name,
  iif(l.name glob '*.js', json_object('code', c.code, 'assembly', l.assembly), json_object('code', c.code)),
  printf('%d %010d %s', iif(l.name glob '*.js', 3, 2), l.since, l.name)
  from (select distinct who from link where who not in (select who from asks)) b,
    catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
  where l.name glob '*.css' or l.name glob '*.js'
union all
select w.who, 'code', 'a-plan', 'scripts', json_object('scripts', json((select json_group_array(json_array(name, assembly))
      from (select name, assembly from catboat_assembly_live where name glob '*.js' order by since, name))),
    'version', (select coalesce(max(version), 0) from catboat_assembly),
    'approved', (select approved from catboat_assembly where version is not null order by version desc limit 1)), '3'
  from (select who from asks union select who from link) w
union all
select a.who, 'code', 'a-table', t.name, json_object('sql', t.sql), '4 ' || t.name
  from asks a join sqlite_master t on t.type = 'table' and t.name not glob 'sqlite_*' and t.name not glob 'catboat_*'
union all
select a.who, 'code', 'a-change', d.version, json_object('says', d.says), '5'
  from asks a, (select version, says from catboat_assembly
    where approved > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day') order by version desc limit 1) d;

create view doc_assemblies (who, doc, kind, key, fields, sort) as
select a.who, 'assemblies', 'an-assembly', d.id, json_object('says', d.says, 'by', m.name, 'via', d.via,
      'draft', d.draft, 'tested', d.tested, 'fails', d.fails, 'mine', d.by = a.member, 'colour', c.colour,
      'approves', not a.agent and a.member in (select member from approvers),
      'code', json((select json_group_object(name, code) from (select name, code from catboat_assembly_code where assembly = d.id order by name))),
      'against', d.against, 'version', (select coalesce(max(version), 0) from catboat_assembly),
      'changed', (select group_concat(name, ', ') from (select distinct c.name from catboat_assembly_code c
        join catboat_assembly p on p.id = c.assembly and p.version > coalesce(d.against, 0)
        where c.name in (select name from catboat_assembly_code where assembly = d.id) order by c.name)),
      'seen', (select s.version from catboat_assembly_seen s where s.assembly = d.id and s.member = a.member and s.draft = d.draft),
      'replaces', json((select json_group_object(name, says) from (select l.name, coalesce(p.says, '') says
        from catboat_assembly_code c join catboat_assembly_live l on l.name = c.name join catboat_assembly p on p.id = l.assembly
        where c.assembly = d.id order by l.name))),
      'places', json(d.places)), d.id
  from asks a join catboat_assembly d on d.approved is null join member m on m.id = d.by join catboat_member_colour c on c.member = m.id;
