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
-- what turn (`turn`: the order in which assemblies became everyone's).
create table if not exists assembly (
  id integer primary key,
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
  turn integer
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
  primary key (assembly, name)
);
-- What is everyone's: each by its name, and the assembly it is from. A step isn't here: it was run.
create table if not exists assembly_live (
  name primary key,
  assembly integer not null references assembly
);
create index if not exists assembly_by on assembly (by);
create index if not exists assembly_live_assembly on assembly_live (assembly);

-- Two docs. `code`: the app as it stands, what every page is drawn with, its migrations first and its web
-- components last, each a thing of its kind (`a-migration`, `a-style`, `a-component`); and beneath, the store's
-- tables, as SQLite keeps them (`a-table`), so whoever writes an assembly knows what is there; and, for a day after,
-- the last assembly approved (`a-change`), so what it says it does is said on the page (todo 51). A store from before
-- may hold what the library took then and takes no more, a page's html or an agent's words (`a-leftover`), until
-- an assembly takes it away. `assemblies`: every assembly not yet everyone's, whoever's, to be read, tried and
-- approved. An assembly is never drawn in anyone's page until it is approved: it is tried in a frame, on a copy of
-- the store.
create view doc_code (who, doc, kind, key, fields) as
select * from (
  select a.who, 'code', case
      when l.name glob '*.sql' then 'a-migration' when l.name glob '*.js' then 'a-component'
      when l.name glob '*.css' then 'a-style' else 'a-leftover' end,
    l.name, json_object('code', c.code)
    from asks a, assembly_live l join assembly_code c on c.assembly = l.assembly and c.name = l.name
    order by l.name glob '*.js', l.name glob '*.css', l.name glob '*.sql', l.name)
union all
-- and to a bearer who isn't a member (a customer, by their own link): its web components and styles, which draw
-- their page; not its migrations
select * from (
  select b.who, 'code', iif(l.name glob '*.js', 'a-component', 'a-style'), l.name, json_object('code', c.code)
    from (select distinct who from link where who not in (select who from asks)) b,
      assembly_live l join assembly_code c on c.assembly = l.assembly and c.name = l.name
    where l.name glob '*.css' or l.name glob '*.js'
    order by l.name glob '*.js', l.name)
union all
select * from (
  select a.who, 'code', 'a-table', t.name, json_object('sql', t.sql)
    from asks a join sqlite_master t on t.type = 'table' and t.name not glob 'sqlite_*'
      and t.name not in ('assembly', 'assembly_code', 'assembly_live', 'brought_forward', 'present')
    order by t.name)
union all
select a.who, 'code', 'a-change', d.turn, json_object('says', d.says)
  from asks a, (select turn, says from assembly
    where approved > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day') order by turn desc limit 1) d;

create view doc_assemblies (who, doc, kind, key, fields) as
select * from (
  select a.who, 'assemblies', 'an-assembly', d.id, json_object('says', d.says, 'by', m.name, 'via', d.via,
      'version', d.version, 'tried', d.tried, 'mine', d.by = a.member, 'colour', c.colour,
      'approves', not a.agent and a.member in (select member from approvers),
      'code', (select json_group_object(name, code) from (select name, code from assembly_code where assembly = d.id order by name)) ->> '$')
    from asks a join assembly d on d.approved is null join member m on m.id = d.by join member_colour c on c.member = m.id
    order by d.id);
