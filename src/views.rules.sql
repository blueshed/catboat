-- What a write to `views` and `drafts` means beneath them: run after the app's SQL, which makes `document`.
-- Who may approve is the app's to say, by a trigger of its own `before update of approved on view_code`
-- (`new.approver` is who would): with none, any person may.

-- A view written is a draft: its writer's, in place of what is everyone's, on their page alone. Written
-- again it is the same draft, changed. `via` is the agent that wrote it, if one did.
create trigger write_view instead of insert on document
when new.doc = 'views' and new.kind = 'a-view' and exists (select 1 from asks where who = new.who) begin
  insert into view_code (name, code, says, by, via)
    select new.body ->> 'name', coalesce(new.body ->> 'code', ''), new.body ->> 'says', a.member,
      (select label from member_links where who = new.who and label is not null)
    from asks a where a.who = new.who
    on conflict (name, by) where approved is null
    do update set code = excluded.code, says = excluded.says, via = excluded.via, at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now');
  insert or replace into view_try (member, name, draft)
    select v.by, v.name, v.id from view_code v join asks a on a.member = v.by
    where a.who = new.who and v.name = new.body ->> 'name' and v.approved is null;
end;

create trigger change_view instead of update on document
when old.doc = 'views' and old.kind = 'a-view'
  and (new.body ->> 'code' is not old.body ->> 'code' or new.body ->> 'says' is not null) begin
  insert into document (who, doc, kind, body)
    values (old.who, 'views', 'a-view', json_object('name', old.id, 'code', new.body ->> 'code', 'says', new.body ->> 'says'));
end;

-- Taken away. A draft I have in its place: I have what is everyone's again, and the draft goes if it is
-- mine. What is everyone's: my draft is that it goes.
create trigger drop_view instead of delete on document when old.doc = 'views' and old.kind = 'a-view' begin
  delete from view_try where draft = old.body ->> 'draft' and member = (select member from asks where who = old.who);
  delete from view_code where id = old.body ->> 'draft' and by = (select member from asks where who = old.who)
    and not exists (select 1 from view_try where draft = old.body ->> 'draft');
  insert into document (who, doc, kind, body)
    select old.who, 'views', 'a-view', json_object('name', old.id, 'code', '') where old.body ->> 'draft' is null;
end;

-- Another's draft, tried: on my page in place of what is everyone's, until I say not.
create trigger try_draft instead of update on document
when old.doc = 'drafts' and old.kind = 'a-draft' and new.body ->> 'trying' is not old.body ->> 'trying' begin
  delete from view_try where name = old.body ->> 'name' and member = (select member from asks where who = old.who);
  insert into view_try (member, name, draft)
    select member, old.body ->> 'name', old.id from asks where who = old.who and new.body ->> 'trying';
end;

-- Approved, a draft is everyone's: every page has it at once. It is a person's to say, never an agent's.
create trigger approve_draft instead of update on document
when old.doc = 'drafts' and old.kind = 'a-draft' and new.body ->> 'approved' begin
  select raise(abort, 'approving is a person''s') where exists (select 1 from asks where who = old.who and agent);
  update view_code set approved = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
    approver = (select member from asks where who = old.who) where id = old.id;
  delete from view_try where draft = old.id;
end;

create trigger drop_draft instead of delete on document when old.doc = 'drafts' and old.kind = 'a-draft' begin
  select raise(abort, 'a draft is taken away by whoever wrote it') where not old.body ->> 'mine';
  delete from view_try where draft = old.id;
  delete from view_code where id = old.id;
end;

-- A member removed: their drafts go, and what they tried. What they wrote that is everyone's stays, by nobody.
create trigger view_member_leaves before delete on member begin
  delete from view_try where member = old.id or draft in (select id from view_code where by = old.id and approved is null);
  delete from view_code where by = old.id and approved is null;
  update view_code set by = null where by = old.id;
  update view_code set approver = null where approver = old.id;
end;
