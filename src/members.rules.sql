-- The document `members`, and what a write to it means: run after the app's SQL. `doc_members` is `members` as it
-- is, unless the app has said it with more (each member's role, as it may be); either way it is made again at each
-- start, so these rules are its own.
create view if not exists doc_members (who, doc, kind, id, body) as select * from members;

-- What else goes with a member who is removed is the app's to say, on its own tables or by a trigger
-- `before delete on member`.

-- You invite as yourself, and the invitation is a link. An invitation that says `agent` is an agent's: a
-- member itself, who comes in by the door.
create trigger invite instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-member' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an agent doesn''t invite') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'somebody has that name') where exists (select 1 from member where name = trim(new.body ->> 'name'));
  insert into member (name, inviter, agent, said)
    values (trim(new.body ->> 'name'), new.who, iif(new.body ->> 'agent', 1, 0), new.body);
  insert into member_link (token, who) values (seal(lower(hex(randomblob(16)))), last_insert_rowid());
end;

-- You name only yourself; an agent names nobody, its member included.
create trigger name_member instead of update on doc_members
when old.kind = 'a-member' and trim(new.body ->> 'name') is not old.body ->> 'name' begin
  select raise(abort, 'an agent doesn''t name members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you name only yourself') where old.id is not (select member from asks where who = old.who);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.body ->> 'name') and id <> old.id);
  update member set name = trim(new.body ->> 'name') where id = old.id;
end;

-- Any change to a member's link replaces it: the old one opens nothing.
create trigger replace_member_link instead of update on doc_members
when old.kind = 'a-member' and new.body ->> 'path' is not old.body ->> 'path' begin
  select raise(abort, 'you replace only your own link, or one you gave') where old.body ->> 'path' is null;
  select raise(abort, 'the first link is ROOT_TOKEN') where old.body ->> 'by' is null;
  delete from member_link where who = old.id and label is null;
  insert into member_link (token, who) values (seal(lower(hex(randomblob(16)))), old.id);
end;

-- You remove only those you invited (the first member, anyone). Those they invited move up to whoever
-- invited them, and their links open nothing. An agent removes nobody.
create trigger remove_member instead of delete on doc_members
when old.kind = 'a-member' begin
  select raise(abort, 'an agent doesn''t remove members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you remove only those you invited') where not old.body ->> 'yours';
  update member set inviter = (select inviter from member where id = old.id) where inviter = old.id;
  delete from member_link where who = old.id;
  delete from member where id = old.id;
end;

-- A link of your own for an agent: it acts as you. It may have an end (`until`).
create trigger agent_link instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-link' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'links are a person''s to give') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.body ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.body ->> 'until');
  insert into member_link (token, who, label, until)
    values (seal(lower(hex(randomblob(16)))), new.who, coalesce(trim(new.body ->> 'name'), ''), new.body ->> 'until');
end;

-- Its name is changed as any name is, and its end as its name is; a change to its path replaces it; and it
-- can be taken away. All in one write: whichever is done first, the new link has the new name and end.
create trigger name_link instead of update on doc_members
when old.kind = 'a-link' and coalesce(trim(new.body ->> 'name'), '') is not old.body ->> 'name' begin
  update member_link set label = coalesce(trim(new.body ->> 'name'), '') where id = old.id;
end;

create trigger end_link instead of update on doc_members
when old.kind = 'a-link' and new.body ->> 'until' is not old.body ->> 'until' begin
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.body ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.body ->> 'until');
  update member_link set until = new.body ->> 'until' where id = old.id;
end;

create trigger replace_link instead of update on doc_members
when old.kind = 'a-link' and new.body ->> 'path' is not old.body ->> 'path' begin
  insert into member_link (token, who, label, until)
    select seal(lower(hex(randomblob(16)))), who, coalesce(trim(new.body ->> 'name'), ''), new.body ->> 'until'
    from member_link where id = old.id;
  delete from member_link where id = old.id;
end;

create trigger drop_link instead of delete on doc_members
when old.kind = 'a-link' begin
  delete from member_link where id = old.id;
end;
