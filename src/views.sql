-- Views kept in the store, for an app to take: what a page is made of, how it looks, what it runs, and the SQL
-- beneath it, written as its things are and told as they are. A view is named as a file would be, and its name
-- says what it is: `page.html` (what the page is made of), `lists.css` (how it looks), `an-item.js` (what is
-- run: a kind's element, or the page's own script), `lists.sql` (what is said, and what a write means: run at
-- every start), `aisles.step.sql` (a change to the tables: run once, when its change is approved), and
-- `lists.md` (what an agent is told of it).
--
-- A change is views written together, with one `says`: written in one call, tried, approved and taken back as
-- one. `views(db, sql)` puts these around the app's own SQL, as `members` puts its own.

-- A change: what it says it does, whose it is (and the agent that wrote it), how often it has been written
-- (`version`), what it did on a copy of the store (`tried`), and when it became everyone's, who said so, and in
-- what turn (`turn`: the order in which changes became everyone's).
create table if not exists view_draft (
  id integer primary key,
  says,
  by integer references member,
  via,
  at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  version integer not null default 1,
  tried,
  approved,
  approver integer references member,
  turn integer
);
-- What a change holds: each view, by its name; '' takes that view away.
create table if not exists view_code (
  draft integer not null references view_draft on delete cascade,
  name constraint "a view is named as page.html, lists.css, an-item.js, lists.sql, aisles.step.sql or lists.md" check (
    name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
    and (name glob '*?.html' or name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.md')),
  code text not null default '',
  primary key (draft, name)
);
-- What is everyone's: each view by its name, and the change it is from. A step isn't here: it was run.
create table if not exists view_live (
  name primary key,
  draft integer not null references view_draft
);
create index if not exists view_draft_by on view_draft (by);
-- a change was once tried on its trier's own page; now in a frame of its own (lightsail/a-draft)
drop table if exists view_try;
create index if not exists view_live_draft on view_live (draft);

drop view if exists views;
drop view if exists view_mine;
drop view if exists doc_views;
drop view if exists doc_drafts;

-- Two documents. `views`: what every page is drawn with, what is everyone's, what a page is made of first and
-- what is run last; and beneath, the store's tables, as SQLite keeps them (a-table), so whoever writes a change
-- knows what is there. `drafts`: every change not yet everyone's, whoever's, to be read, tried and approved.
-- A change is never drawn in anyone's page until it is approved: it is tried in a frame, on a copy of the store.
create view doc_views (who, doc, kind, id, body) as
select * from (
  select a.who, 'views', 'a-view', l.name, json_object('code', c.code)
    from asks a, view_live l join view_code c on c.draft = l.draft and c.name = l.name
    order by l.name glob '*.js', l.name glob '*.css', l.name glob '*.sql', l.name glob '*.md', l.name)
union all
-- and to a bearer who isn't a member (a customer, by their own link): what the page is made of, how it looks and
-- what it runs; not what is kept, nor an agent's words
select * from (
  select b.who, 'views', 'a-view', l.name, json_object('code', c.code)
    from (select distinct who from link where who not in (select who from asks)) b,
      view_live l join view_code c on c.draft = l.draft and c.name = l.name
    where l.name glob '*.html' or l.name glob '*.css' or l.name glob '*.js'
    order by l.name glob '*.js', l.name glob '*.css', l.name)
union all
select * from (
  select a.who, 'views', 'a-table', t.name, json_object('sql', t.sql)
    from asks a join sqlite_master t on t.type = 'table' and t.name not glob 'sqlite_*' and t.name not glob 'view_*'
      and t.name <> 'brought_forward'
    order by t.name);

create view doc_drafts (who, doc, kind, id, body) as
select * from (
  select a.who, 'drafts', 'a-draft', d.id, json_object('says', d.says, 'by', m.name, 'via', d.via,
      'version', d.version, 'tried', d.tried, 'mine', d.by = a.member, 'colour', (m.id - 1) % 6 + 1,
      'code', (select json_group_object(name, code) from (select name, code from view_code where draft = d.id order by name)) ->> '$')
    from asks a join view_draft d on d.approved is null join member m on m.id = d.by
    order by d.id);
