-- The assemblies' docs, made again at each start, before the app's SQL.

-- Where each file of an assembly that waits would come among the live ones, if it were approved now: styles apply, and scripts
-- run, in that order. A file that is live keeps its place, and one that a revert puts back has the place it had. A new one
-- comes after them all, in the order that the assembly gives (`places`), and then by name.
create view catboat_assembly_place (assembly, name, since) as
select assembly, name, coalesce(kept, back, (select coalesce(max(since), 0) from catboat_assembly_live)
    + row_number() over (partition by assembly order by given is null, given, name))
  from (select c.assembly, c.name, l.since kept, c.since back,
      (select min(p.key) from json_each(d.places) p where p.value = c.name) given
    from catboat_assembly_code c join catboat_assembly d on d.id = c.assembly
    left join catboat_assembly_live l on l.name = c.name
    where c.code <> '' and c.name not glob '*.sql');

-- The `code` doc: what is live, for each page to draw (`src/building/page/code.ts`), and for an agent to read. First a member's: the
-- styles, the scripts, and the words for agents.
create view doc_code (who, doc, kind, key, fields, sort) as
select a.who, 'code', case
    when l.name glob '*.js' then 'a-component'
    when l.name glob '*.md' then 'a-word' else 'a-style' end,
  l.name, iif(l.name glob '*.js', json_object('code', c.code, 'assembly', l.assembly), json_object('code', c.code)),
  printf('%s %010d %s', case
    when l.name glob '*.css' then '2'
    when l.name glob '*.js' then '3' else '3m' end,
    l.since, l.name)
  from asks a, catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
  where l.name glob '*.js' or l.name glob '*.css' or l.name glob '*.md'
union all
-- for a guest, who comes by a link that the app made (a customer, say): only the styles and the scripts, which draw their page
select b.who, 'code', iif(l.name glob '*.js', 'a-component', 'a-style'), l.name,
  iif(l.name glob '*.js', json_object('code', c.code, 'assembly', l.assembly), json_object('code', c.code)),
  printf('%d %010d %s', iif(l.name glob '*.js', 3, 2), l.since, l.name)
  from (select distinct who from link where who not in (select who from asks)) b,
    catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
  where l.name glob '*.css' or l.name glob '*.js'
union all
-- the scripts in the order they run, each with its assembly, and the app's version
select w.who, 'code', 'a-plan', 'scripts', json_object('scripts', json((select json_group_array(json_array(name, assembly))
      from (select name, assembly from catboat_assembly_live where name glob '*.js' order by since, name))),
    'version', (select coalesce(max(version), 0) from catboat_assembly),
    'approved', (select approved from catboat_assembly where version is not null order by version desc limit 1)), '3'
  from (select who from asks union select who from link) w
union all
-- the store's own SQL, for a member and their agent to read: tables, and then views and triggers, without what catboat makes
select a.who, 'code', 'a-table', t.name, json_object('sql', t.sql), '4 ' || t.name
  from asks a join sqlite_master t on t.type = 'table' and t.name not glob 'sqlite_*' and t.name not glob 'catboat_*'
union all
select a.who, 'code', 'a-' || s.type, s.name, json_object('sql', s.sql),
    iif(s.type = 'view', '4v ', '4t ') || s.name
  from asks a join sqlite_master s on s.type in ('view', 'trigger')
    and s.name not glob 'sqlite_*' and s.name not glob 'catboat_*'
    and (s.type || ' ' || s.name) not in (
      select value from catboat_forward, json_each(made) where name = 'what a start makes'
    )
union all
-- what the last assembly approved says it does, for a day
select a.who, 'code', 'a-change', d.version, json_object('says', d.says), '5'
  from asks a, (select version, says from catboat_assembly
    where approved > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day') order by version desc limit 1) d;

-- The `assemblies` doc: those that wait. Beside what was written, each says:
--   `draft`     which draft it is, from 1
--   `tested`    what its trial said, once it has ended, and `fails`, whether it failed
--   `mine`      whether the one who reads it wrote it, and `approves`, whether they may approve it
--   `against`   the app's version it was written on, `version`, the one there is now, and `changed`, its files changed since
--   `seen`      the version on which the one who reads it last previewed this draft
--   `replaces`  its files that are live already, each with what the assembly it is from says
create view doc_assemblies (who, doc, kind, key, fields, sort) as
select a.who, 'assemblies', 'an-assembly', d.id, json_object('says', d.says, 'by', m.name, 'via', d.via,
      'draft', d.draft, 'tested', d.tested, 'fails', d.fails, 'mine', d.by = a.member, 'colour', c.colour,
      'approves', not a.agent and exists (select 1 from approvers where approvers.member = a.member),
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
