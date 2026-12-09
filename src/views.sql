-- Views kept in the store, for an app to take: what a page draws with is written as its things are, and told
-- as they are. `members(db, views(sql), …)` runs this before the app's own SQL, and views.rules.sql after it.
-- An app's `document` says them by `union all select * from views`.
-- A view is named as a file would be, and its name says what it is: `page.html` (what the page is made of),
-- `lists.css` (how it looks), `an-item.js` (what is run: a kind's element, or the page's own script).
create table if not exists view_code (
  id integer primary key,
  name constraint "a view is named as page.html, lists.css or an-item.js" check (
    name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
    and (name glob '*?.html' or name glob '*?.css' or name glob '*?.js')),
  -- '' takes the view away
  code text not null default '',
  -- what it does, in the words of whoever wrote it
  says,
  -- whose it is, and the agent it was written by, if one was
  by integer references member,
  via,
  at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  -- the moment it became everyone's, and who said so; null: a draft, its writer's alone
  approved,
  approver integer references member
);
-- a member has one draft of a view
create unique index if not exists view_draft on view_code (name, by) where approved is null;
create index if not exists view_name on view_code (name);
-- A draft someone has in place of what is everyone's: their own, as they write it, or another's, to see it
-- before it is approved.
create table if not exists view_try (
  member integer references member,
  name,
  draft integer references view_code,
  primary key (member, name)
);

drop view if exists views;
drop trigger if exists view_member_leaves;

-- Two documents. `views`: what my page is drawn with, each the draft I have in its place or else the last
-- approved, what a page is made of first and what is run last. `drafts`: every draft, whoever's, to be read,
-- tried and approved.
create view views (who, doc, kind, id, body) as
select * from (
  select a.who, 'views', 'a-view', v.name, json_object('code', v.code, 'draft', iif(v.approved is null, v.id, null))
    from asks a join view_code v on v.id = coalesce(
      (select draft from view_try t where t.member = a.member and t.name = v.name),
      (select max(id) from view_code c where c.name = v.name and c.approved is not null))
    where v.code <> ''
    order by v.name glob '*.js', v.name glob '*.css', v.name)
union all
select * from (
  select a.who, 'drafts', 'a-draft', v.id, json_object('name', v.name, 'by', m.name, 'via', v.via, 'says', v.says,
      'code', v.code, 'mine', v.by = a.member, 'colour', (m.id - 1) % 6 + 1,
      'trying', iif(exists (select 1 from view_try t where t.member = a.member and t.draft = v.id), 1, null))
    from asks a join view_code v on v.approved is null join member m on m.id = v.by
    order by v.id);
