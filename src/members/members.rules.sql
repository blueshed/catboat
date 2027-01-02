-- What a write to the doc `members` does, and who may make it. This is run after the app's SQL, at every start.

-- Who each link is. An app that has links for guests makes this view itself, and then this one isn't made.
create view if not exists link (token, who, agent) as select token, who, agent from member_links;

-- The doc. An app that shows more of each member, such as a role, makes this view itself.
create view if not exists doc_members (who, doc, kind, key, fields) as select * from members;

-- Add a member: invite somebody, who is given a link. With `agent`, it is an agent, whose link opens the MCP endpoint. Where people sign
-- in with accounts, the link is an invitation, and ends after a week.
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

-- Change a name. You may change only your own, and an agent changes nobody's.
create trigger catboat_name_member instead of update on doc_members
when old.kind = 'a-member' and trim(new.fields ->> 'name') is not old.fields ->> 'name' begin
  select raise(abort, 'an agent doesn''t name members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you name only yourself') where old.key is not (select member from asks where who = old.who);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.fields ->> 'name') and id <> old.key);
  update member set name = trim(new.fields ->> 'name') where id = old.key;
end;

-- `{ replace: 1 }` gives a member another link: your own, or that of somebody you may remove. The old one stops working, and they are
-- signed out everywhere.
create trigger catboat_replace_member_link instead of update on doc_members
when old.kind = 'a-member' and new.fields ->> 'replace' is not null begin
  select raise(abort, 'write { replace: 1 } to replace a link')
    where typeof(new.fields ->> 'replace') <> 'integer' or new.fields ->> 'replace' <> 1;
  select raise(abort, 'you replace only your own link, or that of somebody you may remove')
    where exists (select 1 from asks where who = old.who and agent)
       or not exists (select 1 from member m join asks a on a.who = old.who join member me on me.id = a.member
         where m.id = old.key and (me.id in (m.id, m.inviter) or me.inviter is null));
  select raise(abort, 'the first link is ROOT_TOKEN') where old.fields ->> 'by' is null;
  update catboat_link set token = encrypt(lower(hex(randomblob(16)))),
    until = iif(exists (select 1 from catboat_auth where mode = 'accounts') and not (select agent from member where id = old.key),
      strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days'), null)
    where member = old.key and label is null;
  delete from catboat_session where member = old.key;
end;

-- `{ rebind: 1 }` invites a member again, to sign in with another account. The old one is no longer theirs, and they are signed out.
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

-- Remove a member. You may remove only those you invited, and the first member may remove anybody. Those they had invited are now
-- taken to be invited by whoever invited them.
create trigger catboat_remove_member instead of delete on doc_members
when old.kind = 'a-member' begin
  select raise(abort, 'an agent doesn''t remove members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you remove only those you invited') where not old.fields ->> 'yours';
  update member set inviter = (select inviter from member where id = old.key) where inviter = old.key;
  delete from catboat_link where member = old.key;
  delete from member where id = old.key;
end;

-- Add a link for an agent, which then acts as you. It may have an end (`until`).
create trigger catboat_agent_link instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-link' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'links are a person''s to give') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  insert into catboat_link (token, member, label, until)
    values (encrypt(lower(hex(randomblob(16)))), new.who, coalesce(trim(new.fields ->> 'name'), ''), new.fields ->> 'until');
end;

-- Change its name or its end, or give it another token by `{ replace: 1 }`. The agent is still the same one to the app.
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

-- Sign out one of your browsers.
create trigger catboat_drop_session instead of delete on doc_members
when old.kind = 'a-session' begin
  delete from catboat_session where sid = old.key and member = old.who;
end;
