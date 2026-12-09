-- What a write to `drafts` means beneath it: run after the app's SQL, which makes `document`. `views` is read,
-- never written: a change is written as a whole, in `drafts`. Who may approve is the app's to say, by a trigger
-- of its own `before update of approved on view_draft` (`new.approver` is who would): with none, any person may.
-- What a change's SQL does to the tables is run by `lightsail/views` when it is approved (SQL can't change the
-- shape of a store from within a write), and tried on a copy of the store each time it is written.

-- A change written: what it says it does, and its views by name (`code`: `{"an-item.js": "…", "aisles.css": "…"}`).
-- It is its writer's member's, on their page alone, at once. `via` is the agent that wrote it, if one did.
create trigger write_change instead of insert on document
when new.doc = 'drafts' and new.kind = 'a-draft' and new.body ->> 'undo' is null begin
  select raise(abort, 'a change holds its views by name: {"page.html": "…"}')
    where json_type(new.body, '$.code') is not 'object' or not exists (select 1 from json_each(new.body, '$.code'));
  insert into view_draft (says, by, via)
    select new.body ->> 'says', a.member, (select label from member_links where who = new.who and label is not null)
    from asks a where a.who = new.who;
  insert into view_code (draft, name, code)
    select (select max(id) from view_draft), key, coalesce(value, '') from json_each(new.body, '$.code');
  insert or replace into view_try (member, draft) select member, (select max(id) from view_draft) from asks where who = new.who;
end;

-- Written again by whoever wrote it, it is the same change, a version on: its views are what it says now (one
-- left out is no longer in it; '' still takes one away), and it is tried again.
create trigger change_draft instead of update on document
when old.doc = 'drafts' and old.kind = 'a-draft' and new.body ->> 'approved' is null
  and (new.body -> 'code' is not old.body -> 'code' or new.body ->> 'says' is not old.body ->> 'says') begin
  select raise(abort, 'a change is written again by whoever wrote it') where not old.body ->> 'mine';
  select raise(abort, 'a change holds its views by name: {"page.html": "…"}')
    where new.body -> 'code' is not old.body -> 'code'
      and (json_type(new.body, '$.code') is not 'object' or not exists (select 1 from json_each(new.body, '$.code')));
  delete from view_code where draft = old.id and new.body -> 'code' is not old.body -> 'code';
  insert into view_code (draft, name, code)
    select old.id, key, coalesce(value, '') from json_each(new.body, '$.code') where new.body -> 'code' is not old.body -> 'code';
  update view_draft set says = new.body ->> 'says', version = version + 1, tried = null,
    via = (select label from member_links where who = old.who and label is not null),
    at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
    where id = old.id;
  insert or replace into view_try (member, draft) select member, old.id from asks where who = old.who;
end;

-- Another's change, tried: on my page in place of what is everyone's, until I say not.
create trigger try_draft instead of update on document
when old.doc = 'drafts' and old.kind = 'a-draft' and new.body ->> 'trying' is not old.body ->> 'trying' begin
  delete from view_try where member = (select member from asks where who = old.who);
  insert into view_try (member, draft) select member, old.id from asks where who = old.who and new.body ->> 'trying';
end;

-- Approved, a change is everyone's: every page has it at once, and its steps are run (by `lightsail/views`, in
-- the same transaction). Approve says the version it was shown: one written again since is refused. It is a
-- person's to say, never an agent's.
create trigger approve_draft instead of update on document
when old.doc = 'drafts' and old.kind = 'a-draft' and new.body ->> 'approved' is not null begin
  select raise(abort, 'approving is a person''s') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'a change is approved, or written again: not both at once')
    where new.body -> 'code' is not old.body -> 'code' or new.body ->> 'says' is not old.body ->> 'says';
  select raise(abort, 'it has been written again since: look at it again') where new.body ->> 'approved' is not old.body ->> 'version';
  select raise(abort, 'it failed on a copy of the store: it is written again first') where old.body ->> 'tried' glob 'It fails*';
  update view_draft set approved = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
    approver = (select member from asks where who = old.who),
    turn = (select coalesce(max(turn), 0) + 1 from view_draft)
    where id = old.id;
  delete from view_live where name in (select name from view_code where draft = old.id and code = '');
  insert or replace into view_live (name, draft)
    select name, draft from view_code where draft = old.id and code <> '' and name not glob '*.step.sql';
  delete from view_try where draft = old.id;
end;

-- Taken back: the last change approved, by a change that puts back what was everyone's before it. It is
-- approved as any change is. Its steps aren't taken back: what they made of the tables stays.
create trigger undo_change instead of insert on document
when new.doc = 'drafts' and new.kind = 'a-draft' and new.body ->> 'undo' is not null begin
  select raise(abort, 'nothing has been approved to take back') where not exists (select 1 from view_draft where turn is not null);
  select raise(abort, 'the last change approved had only steps, and what they made of the tables stays')
    where not exists (select 1 from view_code where name not glob '*.step.sql'
      and draft = (select id from view_draft where turn = (select max(turn) from view_draft)));
  insert into view_draft (says, by, via)
    select 'Takes back: ' || coalesce(l.says, 'a change') ||
        iif(exists (select 1 from view_code where draft = l.id and name glob '*.step.sql'), ' (what its steps made of the tables stays)', ''),
      a.member, (select label from member_links where who = new.who and label is not null)
    from asks a, (select id, says from view_draft where turn = (select max(turn) from view_draft)) l
    where a.who = new.who;
  insert into view_code (draft, name, code)
    select (select max(id) from view_draft), c.name, coalesce((
        select p.code from view_code p join view_draft d on d.id = p.draft
        where p.name = c.name and d.turn < l.turn order by d.turn desc limit 1), '')
    from (select id, turn from view_draft where turn = (select max(turn) from view_draft)) l
    join view_code c on c.draft = l.id and c.name not glob '*.step.sql';
  insert or replace into view_try (member, draft) select member, (select max(id) from view_draft) from asks where who = new.who;
end;

create trigger drop_draft instead of delete on document when old.doc = 'drafts' and old.kind = 'a-draft' begin
  select raise(abort, 'a change is taken away by whoever wrote it') where not old.body ->> 'mine';
  delete from view_try where draft = old.id;
  delete from view_code where draft = old.id;
  delete from view_draft where id = old.id;
end;

-- A member removed: their changes not yet approved go, and what they tried. What they wrote that is everyone's
-- stays, by nobody.
drop trigger if exists view_member_leaves;
create trigger view_member_leaves before delete on member begin
  delete from view_try where member = old.id or draft in (select id from view_draft where by = old.id and approved is null);
  delete from view_code where draft in (select id from view_draft where by = old.id and approved is null);
  delete from view_draft where by = old.id and approved is null;
  update view_draft set by = null where by = old.id;
  update view_draft set approver = null where approver = old.id;
end;
