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
-- The change someone has on their page in place of what is everyone's: their own, as they write it, or
-- another's, to see it before it is approved. One at a time.
create table if not exists view_try (
  member integer primary key references member,
  draft integer not null references view_draft on delete cascade
);
-- What is everyone's: each view by its name, and the change it is from. A step isn't here: it was run.
create table if not exists view_live (
  name primary key,
  draft integer not null references view_draft
);
create index if not exists view_draft_by on view_draft (by);
create index if not exists view_try_draft on view_try (draft);
create index if not exists view_live_draft on view_live (draft);

drop view if exists views;
drop view if exists view_mine;

-- What each member's page is drawn with: what is everyone's, and in place of it what the change they try holds.
create view view_mine (member, name, code, draft) as
select m.id, l.name, c.code, null from member m join view_live l join view_code c on c.draft = l.draft and c.name = l.name
  where not exists (select 1 from view_try t join view_code o on o.draft = t.draft where t.member = m.id and o.name = l.name)
union all
select t.member, c.name, c.code, t.draft from view_try t join view_code c on c.draft = t.draft
  where c.name not glob '*.step.sql';

-- Two documents. `views`: what my page is drawn with, what a page is made of first and what is run last; and
-- beneath, the store's tables, as SQLite keeps them (a-table), so whoever writes a change knows what is there.
-- `drafts`: every change not yet everyone's, whoever's, to be read, tried and approved.
create view views (who, doc, kind, id, body) as
select * from (
  select a.who, 'views', 'a-view', v.name, json_object('code', v.code, 'draft', v.draft)
    from asks a join view_mine v on v.member = a.member
    where v.code <> ''
    order by v.name glob '*.js', v.name glob '*.css', v.name glob '*.sql', v.name glob '*.md', v.name)
union all
select * from (
  select a.who, 'views', 'a-table', t.name, json_object('sql', t.sql)
    from asks a join sqlite_master t on t.type = 'table' and t.name not glob 'sqlite_*' and t.name not glob 'view_*'
      and t.name <> 'brought_forward'
    order by t.name)
union all
select * from (
  select a.who, 'drafts', 'a-draft', d.id, json_object('says', d.says, 'by', m.name, 'via', d.via,
      'version', d.version, 'tried', d.tried, 'mine', d.by = a.member, 'colour', (m.id - 1) % 6 + 1,
      'trying', iif(exists (select 1 from view_try t where t.member = a.member and t.draft = d.id), 1, null),
      'code', (select json_group_object(name, code) from (select name, code from view_code where draft = d.id order by name)) ->> '$')
    from asks a join view_draft d on d.approved is null join member m on m.id = d.by
    order by d.id);
