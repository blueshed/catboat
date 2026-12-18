-- An inbox each: the letters sent to me, and how many are unread.

create view doc_inbox (who, doc, kind, key, fields) as
select a.who, 'inbox', 'the-inbox', a.member,
    json_object('unread', (select count(*) from letter where to_member = a.member and not read))
  from asks a
union all
select a.who, 'inbox', 'a-letter', l.id,
    json_object('from', coalesce(f.name, 'someone who left'), 'text', l.text, 'at', l.at, 'read', l.read)
  from asks a join letter l on l.to_member = a.member left join member f on f.id = l.from_member;

-- a letter is sent to someone by their name (a member's is theirs alone)
create trigger letter_sent instead of insert on doc_inbox when new.kind = 'a-letter' begin
  select raise(abort, 'nobody here is called that')
    where not exists (select 1 from member where name = new.fields ->> 'to' and not agent);
  insert into letter (to_member, from_member, text)
    select m.id, a.member, trim(new.fields ->> 'text') from asks a, member m
      where a.who = new.who and m.name = new.fields ->> 'to' and not m.agent;
end;
create trigger letter_read instead of update on doc_inbox when new.kind = 'a-letter' begin
  update letter set read = new.fields ->> 'read' where id = old.key and read is not new.fields ->> 'read';
end;
create trigger letter_gone instead of delete on doc_inbox when old.kind = 'a-letter' begin
  delete from letter where id = old.key;
end;
