-- Assemblies kept in the store: what an app grows from blank by, each a migration, web components and styles,
-- written as its things are and told as they are. Each is held by its name, as a file would be, and its name says
-- what it is: `lists.sql` (a migration's SQL: what is said, and what a write means, run at every start),
-- `aisles.step.sql` (a migration's step: a change to the tables, run once, when its assembly is approved),
-- `an-item.js` (a web component: `home-page.js` is the page at `/`, `customer-page.js` the page at `/customer`)
-- and `lists.css` (styles). What an agent is told of the app is its migration's too: the `skill` doc.
--
-- An assembly is written whole, with one `says`: written in one call, tried, approved and taken back as one.
-- `assemblies(db, sql)` puts these around the app's own SQL, as `members` puts its own.

-- An assembly: what it says it does, whose it is (and the agent that wrote it), how often it has been written
-- (`version`), what it did on a copy of the store (`tried`), and when it became everyone's, who said so, and in
-- what turn (`turn`: the order in which assemblies became everyone's). The app's turn is the last of them, 0 before
-- any; `against` is the app's turn when the assembly was last written. Its number is never given to another, though
-- it is taken away (`autoincrement`): a page showing it approves it, or nothing.
create table if not exists assembly (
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
-- What an assembly holds: its migration, web components and styles, each by its name; '' takes that one away. A
-- store from before may hold a page's html (`page.html`) or an agent's words (`lists.md`): the names are let in
-- here, so they can be taken away, and the rules refuse them anything else.
create table if not exists assembly_code (
  assembly integer not null references assembly on delete cascade,
  name constraint "code is named as lists.sql, aisles.step.sql, an-item.js or lists.css" check (
    name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
    and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.html' or name glob '*?.md')),
  code text not null default '',
  -- where the name stood before the assembly was approved, so taking it back puts it there again; in a take-back,
  -- where it puts the name back
  since integer,
  primary key (assembly, name)
);
-- What is everyone's: each by its name, the assembly it is from, and its place (`since`): where its style or script
-- stands among the others, as a file edited in its place in a page keeps it. Replaced, it keeps its place; taken away
-- and written again, it comes in anew, after the rest; taken back, it is where it stood. A step isn't here: it was run.
create table if not exists assembly_live (
  name primary key,
  assembly integer not null references assembly,
  since integer not null default 0
);
-- Who has tried which version of an assembly, in a frame, on which of the app's turns: the server says so when it
-- makes their copy of the store (`catboat/assemblies`). One the app has moved past since it was written is approved
-- by someone who has tried it on the app as it is.
create table if not exists assembly_seen (
  assembly integer not null references assembly on delete cascade,
  member integer not null references member on delete cascade,
  version integer not null,
  turn integer not null,
  primary key (assembly, member)
);
create index if not exists assembly_by on assembly (by);
create index if not exists assembly_live_assembly on assembly_live (assembly);

-- Where each name an assembly holds would stand, were it approved now: approving it puts them there, and so does
-- Try's copy. One everyone's keeps its place; one a take-back puts back stands where it stood; one new comes after
-- every name everyone's, in the order the assembly gives (`places`), then by name.
create view assembly_place (assembly, name, since) as
select assembly, name, coalesce(kept, back, (select coalesce(max(since), 0) from assembly_live)
    + row_number() over (partition by assembly order by given is null, given, name))
  from (select c.assembly, c.name, l.since kept, c.since back,
      (select min(p.key) from json_each(d.places) p where p.value = c.name) given
    from assembly_code c join assembly d on d.id = c.assembly left join assembly_live l on l.name = c.name
    where c.code <> '' and c.name not glob '*.step.sql');

-- Two docs. `code`: the app as it stands, what every page is drawn with, its migrations first and its web
-- components last, each a thing of its kind (`a-migration`, `a-style`, `a-component`); and beneath, the store's
-- tables, as SQLite keeps them (`a-table`), so whoever writes an assembly knows what is there; and, for a day after,
-- the last assembly approved (`a-change`), so what it says it does is said on the page (todo 51). A store from before
-- may hold what the library took then and takes no more, a page's html or an agent's words (`a-leftover`), until
-- an assembly takes it away. `assemblies`: every assembly not yet everyone's, whoever's, to be read, tried and
-- approved. An assembly is never drawn in anyone's page until it is approved: it is tried in a frame, on a copy of
-- the store. Each thing's place (`sort`, review 041): what a store from before holds, then the migrations as they are
-- run, by name; then styles, then the plan, then scripts, each in its place (`since`), and by name where two share
-- one; then the tables, by name; then the change. A script says the assembly its code is from, as the plan does.
create view doc_code (who, doc, kind, key, fields, sort) as
select a.who, 'code', case
    when l.name glob '*.sql' then 'a-migration' when l.name glob '*.js' then 'a-component'
    when l.name glob '*.css' then 'a-style' else 'a-leftover' end,
  l.name, iif(l.name glob '*.js', json_object('code', c.code, 'assembly', l.assembly), json_object('code', c.code)),
  printf('%d %010d %s', case
    when l.name glob '*.sql' then 1 when l.name glob '*.css' then 2 when l.name glob '*.js' then 3 else 0 end,
    iif(l.name glob '*.sql', 0, l.since), l.name)
  from asks a, assembly_live l join assembly_code c on c.assembly = l.assembly and c.name = l.name
union all
-- and to a bearer who isn't a member (a customer, by their own link): its web components and styles, which draw
-- their page; not its migrations
select b.who, 'code', iif(l.name glob '*.js', 'a-component', 'a-style'), l.name,
  iif(l.name glob '*.js', json_object('code', c.code, 'assembly', l.assembly), json_object('code', c.code)),
  printf('%d %010d %s', iif(l.name glob '*.js', 3, 2), l.since, l.name)
  from (select distinct who from link where who not in (select who from asks)) b,
    assembly_live l join assembly_code c on c.assembly = l.assembly and c.name = l.name
  where l.name glob '*.css' or l.name glob '*.js'
union all
-- and to each, the plan of its scripts (todo 223): each script's name, in its place, with the assembly its code is
-- from, and the app's turn. It comes whole, as any thing does, so a page runs no script until every one it names has
-- come, with that code, and then runs them as modules run (`catboat/code`)
select w.who, 'code', 'a-plan', 'scripts', json_object('scripts', (select json_group_array(json_array(name, assembly))
      from (select name, assembly from assembly_live where name glob '*.js' order by since, name)) ->> '$',
    'turn', (select coalesce(max(turn), 0) from assembly)), '3'
  from (select who from asks union select who from link) w
union all
select a.who, 'code', 'a-table', t.name, json_object('sql', t.sql), '4 ' || t.name
  from asks a join sqlite_master t on t.type = 'table' and t.name not glob 'sqlite_*'
    and t.name not in ('assembly', 'assembly_code', 'assembly_live', 'assembly_seen', 'brought_forward', 'present')
union all
select a.who, 'code', 'a-change', d.turn, json_object('says', d.says), '5'
  from asks a, (select turn, says from assembly
    where approved > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day') order by turn desc limit 1) d;

create view doc_assemblies (who, doc, kind, key, fields, sort) as
select a.who, 'assemblies', 'an-assembly', d.id, json_object('says', d.says, 'by', m.name, 'via', d.via,
      'version', d.version, 'tried', d.tried, 'mine', d.by = a.member, 'colour', c.colour,
      'approves', not a.agent and a.member in (select member from approvers),
      'code', (select json_group_object(name, code) from (select name, code from assembly_code where assembly = d.id order by name)) ->> '$',
      -- the app's turn it was written against, and the app's turn now; what it names that an assembly approved
      -- since also named, taken away included; and the turn the one who asks tried this version on, in a frame
      'against', d.against, 'turn', (select coalesce(max(turn), 0) from assembly),
      'changed', (select group_concat(name, ', ') from (select distinct c.name from assembly_code c
        join assembly p on p.id = c.assembly and p.turn > coalesce(d.against, 0)
        where c.name in (select name from assembly_code where assembly = d.id) order by c.name)),
      'yours', (select s.turn from assembly_seen s where s.assembly = d.id and s.member = a.member and s.version = d.version),
      -- each name of it that is everyone's now, and what the assembly it is from says it does
      'replaces', (select json_group_object(name, says) from (select l.name, coalesce(p.says, '') says
        from assembly_code c join assembly_live l on l.name = c.name join assembly p on p.id = l.assembly
        where c.assembly = d.id order by l.name)) ->> '$',
      'places', json(d.places)), d.id
  from asks a join assembly d on d.approved is null join member m on m.id = d.by join member_colour c on c.member = m.id;
