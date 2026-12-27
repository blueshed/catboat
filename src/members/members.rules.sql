-- The doc `members`, default `link` view, and what a write to `members` means: run after the app's SQL.
-- `link` is `member_links` unless the app defined its own `link (token, who, agent)` with guest links.
create view if not exists link (token, who, agent) as select token, who, agent from member_links;

-- `doc_members` is `members` as it is, unless the app has said it with more (each member's role, as it may be);
-- either way it is made again at each start, so these rules are its own.
create view if not exists doc_members (who, doc, kind, key, fields) as select * from members;

-- What else goes with a member who is removed is the app's to say, on its own tables or by a trigger
-- `before delete on member`.

-- You invite as yourself, and the invitation is a link. An invitation that says `agent` is an agent's: a
-- member itself, who comes in by the door.
create trigger catboat_invite instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-member' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an agent doesn''t invite') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'somebody has that name') where exists (select 1 from member where name = trim(new.fields ->> 'name'));
  insert into member (name, inviter, agent, said)
    values (trim(new.fields ->> 'name'), new.who, iif(new.fields ->> 'agent', 1, 0), new.fields);
  insert into catboat_link (token, member, until)
    values (
      encrypt(lower(hex(randomblob(16)))),
      last_insert_rowid(),
      iif(
        exists (select 1 from catboat_auth where mode = 'accounts') and not iif(new.fields ->> 'agent', 1, 0),
        strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days'),
        null
      )
    );
end;

-- You name only yourself; an agent names nobody, its member included.
create trigger catboat_name_member instead of update on doc_members
when old.kind = 'a-member' and trim(new.fields ->> 'name') is not old.fields ->> 'name' begin
  select raise(abort, 'an agent doesn''t name members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you name only yourself') where old.key is not (select member from asks where who = old.who);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.fields ->> 'name') and id <> old.key);
  update member set name = trim(new.fields ->> 'name') where id = old.key;
end;

-- `{ replace: 1 }` replaces a member's link in place: the old one opens nothing, and every session of theirs ends.
-- `path` is read-only.
create trigger catboat_replace_member_link instead of update on doc_members
when old.kind = 'a-member' and new.fields ->> 'replace' is not null begin
  select raise(abort, 'write { replace: 1 } to replace a link')
    where typeof(new.fields ->> 'replace') <> 'integer' or new.fields ->> 'replace' <> 1;
  select raise(abort, 'you replace only your own link, or one you gave')
    where exists (select 1 from asks where who = old.who and agent)
       or not exists (select 1 from member m join asks a on a.who = old.who where m.id = old.key and a.member in (m.id, m.inviter));
  select raise(abort, 'the first link is ROOT_TOKEN') where old.fields ->> 'by' is null;
  update catboat_link set token = encrypt(lower(hex(randomblob(16)))),
    until = iif(exists (select 1 from catboat_auth where mode = 'accounts') and not (select agent from member where id = old.key),
      strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days'), null)
    where member = old.key and label is null;
  delete from catboat_session where member = old.key;
end;

-- `{ rebind: 1 }` clears a bound member's account and sessions and rotates their invitation link (7-day expiry).
create trigger catboat_rebind_member instead of update on doc_members
when old.kind = 'a-member' and new.fields ->> 'rebind' is not null begin
  select raise(abort, 'write { rebind: 1 } to re-invite a member')
    where typeof(new.fields ->> 'rebind') <> 'integer' or new.fields ->> 'rebind' <> 1;
  select raise(abort, 're-inviting needs account sign-in')
    where not exists (select 1 from catboat_auth where mode = 'accounts');
  select raise(abort, 'an agent is not re-invited')
    where (select agent from member where id = old.key);
  select raise(abort, 'you re-invite only those you invited') where not old.fields ->> 'yours';
  delete from catboat_account where member = old.key;
  delete from catboat_session where member = old.key;
  update catboat_link set token = encrypt(lower(hex(randomblob(16)))),
    until = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days')
    where member = old.key and label is null;
end;

-- You remove only those you invited (the first member, anyone). Those they invited move up to whoever
-- invited them, and their links open nothing. An agent removes nobody.
create trigger catboat_remove_member instead of delete on doc_members
when old.kind = 'a-member' begin
  select raise(abort, 'an agent doesn''t remove members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you remove only those you invited') where not old.fields ->> 'yours';
  update member set inviter = (select inviter from member where id = old.key) where inviter = old.key;
  delete from catboat_link where member = old.key;
  delete from member where id = old.key;
end;

-- A link of your own for an agent: it acts as you. It may have an end (`until`).
create trigger catboat_agent_link instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-link' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'links are a person''s to give') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  insert into catboat_link (token, member, label, until)
    values (encrypt(lower(hex(randomblob(16)))), new.who, coalesce(trim(new.fields ->> 'name'), ''), new.fields ->> 'until');
end;

-- Its name is changed as any name is, its end as its name is, and `{ replace: 1 }` rotates its token in place
-- (keeping its `id` and `agent/<id>` identity stable). `path` is read-only.
create trigger catboat_name_link instead of update on doc_members
when old.kind = 'a-link' and coalesce(trim(new.fields ->> 'name'), '') is not old.fields ->> 'name' begin
  update catboat_link set label = coalesce(trim(new.fields ->> 'name'), '') where id = old.key;
end;

create trigger catboat_end_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'until' is not old.fields ->> 'until' begin
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  update catboat_link set until = new.fields ->> 'until' where id = old.key;
end;

create trigger catboat_replace_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'replace' is not null begin
  select raise(abort, 'write { replace: 1 } to replace a link')
    where typeof(new.fields ->> 'replace') <> 'integer' or new.fields ->> 'replace' <> 1;
  update catboat_link set token = encrypt(lower(hex(randomblob(16)))) where id = old.key;
end;

create trigger catboat_drop_link instead of delete on doc_members
when old.kind = 'a-link' begin
  delete from catboat_link where id = old.key;
end;

-- Ending one of your own sessions in account mode leaves your other browsers signed in.
create trigger catboat_drop_session instead of delete on doc_members
when old.kind = 'a-session' begin
  delete from catboat_session where sid = old.key and member = old.who;
end;
