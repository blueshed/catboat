-- Assemblies kept in the store: what an app grows from blank by, each a migration, web components and styles,
-- written as its things are and told as they are. Each is held by its name, as a file would be, and its name says
-- what it is: `lists.sql` (a migration's SQL: what is said, and what a write means, run at every start),
-- `aisles.step.sql` (a migration's step: a change to the tables, run once, when its assembly is approved),
-- `an-item.js` (a web component: `home-page.js` is the page at `/`, `customer-page.js` the page at `/customer`)
-- and `lists.css` (styles). What an agent is told of the app is its migration's too: the `skill` doc.
--
-- An assembly is written whole, with one `says`: written in one call, tried, approved and taken back as one.
-- `assemblies(db, sql)` puts these around the app's own SQL, as `members` puts its own.

create table if not exists catboat_assembly (
  id integer primary key autoincrement,
  says,
  by integer references member,
  via,
  at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  version integer not null default 1,
  tried,
  -- 1 where it failed on a copy of the store, so it isn't approved; what it did is said in `tried`
  fails integer,
  approved,
  approver integer references member,
  turn integer,
  against integer,
  -- the order it gives its names, where it gives one (a folder carried, `examples/assemblies/carry.ts`): a JSON list
  places
);
create table if not exists catboat_assembly_code (
  assembly integer not null references catboat_assembly on delete cascade,
  name constraint "code is named as lists.sql, aisles.step.sql, an-item.js or lists.css" check (
    name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
    and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.html' or name glob '*?.md')),
  code text not null default '',
  -- where the name stood before the assembly was approved, so taking it back puts it there again; in a take-back,
  -- where it puts the name back
  since integer,
  primary key (assembly, name)
);
create table if not exists catboat_assembly_live (
  name primary key,
  assembly integer not null references catboat_assembly,
  since integer not null default 0
);
create table if not exists catboat_assembly_seen (
  assembly integer not null references catboat_assembly on delete cascade,
  member integer not null references member on delete cascade,
  version integer not null,
  turn integer not null,
  primary key (assembly, member)
);
create index if not exists catboat_assembly_by on catboat_assembly (by);
create index if not exists catboat_assembly_live_assembly on catboat_assembly_live (assembly);

-- Where each name an assembly holds would stand, were it approved now: approving it puts them there, and so does
-- Try's copy. One everyone's keeps its place; one a take-back puts back stands where it stood; one new comes after
-- every name everyone's, in the order the assembly gives (`places`), then by name.
create view catboat_assembly_place (assembly, name, since) as
select assembly, name, coalesce(kept, back, (select coalesce(max(since), 0) from catboat_assembly_live)
    + row_number() over (partition by assembly order by given is null, given, name))
  from (select c.assembly, c.name, l.since kept, c.since back,
      (select min(p.key) from json_each(d.places) p where p.value = c.name) given
    from catboat_assembly_code c join catboat_assembly d on d.id = c.assembly
    left join catboat_assembly_live l on l.name = c.name
    where c.code <> '' and c.name not glob '*.step.sql');

create view doc_code (who, doc, kind, key, fields, sort) as
select a.who, 'code', case
    when l.name glob '*.sql' then 'a-migration' when l.name glob '*.js' then 'a-component'
    when l.name glob '*.css' then 'a-style' else 'a-leftover' end,
  l.name, iif(l.name glob '*.js', json_object('code', c.code, 'assembly', l.assembly), json_object('code', c.code)),
  printf('%d %010d %s', case
    when l.name glob '*.sql' then 1 when l.name glob '*.css' then 2 when l.name glob '*.js' then 3 else 0 end,
    iif(l.name glob '*.sql', 0, l.since), l.name)
  from asks a, catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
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
select w.who, 'code', 'a-plan', 'scripts', json_object('scripts', (select json_group_array(json_array(name, assembly))
      from (select name, assembly from catboat_assembly_live where name glob '*.js' order by since, name)) ->> '$',
    'turn', (select coalesce(max(turn), 0) from catboat_assembly)), '3'
  from (select who from asks union select who from link) w
union all
select a.who, 'code', 'a-table', t.name, json_object('sql', t.sql), '4 ' || t.name
  from asks a join sqlite_master t on t.type = 'table' and t.name not glob 'sqlite_*' and t.name not glob 'catboat_*'
union all
select a.who, 'code', 'a-change', d.turn, json_object('says', d.says), '5'
  from asks a, (select turn, says from catboat_assembly
    where approved > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day') order by turn desc limit 1) d;

create view doc_assemblies (who, doc, kind, key, fields, sort) as
select a.who, 'assemblies', 'an-assembly', d.id, json_object('says', d.says, 'by', m.name, 'via', d.via,
      'version', d.version, 'tried', d.tried, 'mine', d.by = a.member, 'colour', c.colour,
      'approves', not a.agent and a.member in (select member from approvers),
      'code', (select json_group_object(name, code) from (select name, code from catboat_assembly_code where assembly = d.id order by name)) ->> '$',
      'against', d.against, 'turn', (select coalesce(max(turn), 0) from catboat_assembly),
      'changed', (select group_concat(name, ', ') from (select distinct c.name from catboat_assembly_code c
        join catboat_assembly p on p.id = c.assembly and p.turn > coalesce(d.against, 0)
        where c.name in (select name from catboat_assembly_code where assembly = d.id) order by c.name)),
      'yours', (select s.turn from catboat_assembly_seen s where s.assembly = d.id and s.member = a.member and s.version = d.version),
      'replaces', (select json_group_object(name, says) from (select l.name, coalesce(p.says, '') says
        from catboat_assembly_code c join catboat_assembly_live l on l.name = c.name join catboat_assembly p on p.id = l.assembly
        where c.assembly = d.id order by l.name)) ->> '$',
      'places', json(d.places)), d.id
  from asks a join catboat_assembly d on d.approved is null join member m on m.id = d.by join catboat_member_colour c on c.member = m.id;
