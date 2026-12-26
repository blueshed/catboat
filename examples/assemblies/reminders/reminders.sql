-- Reminders, each their own: what to be reminded of and when, saying once it is due (it reads the clock).
create table if not exists reminder (id integer primary key, member integer not null references member on delete cascade,
  due text not null constraint "a reminder is due at a moment" check (due glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z'),
  text text not null constraint "a reminder says something" check (trim(text) <> ''));
create index if not exists reminder_member on reminder (member, due);

-- Reminders, each their own: what to be reminded of and when, saying once it is due (it reads the clock).

create view doc_reminders (who, doc, kind, key, fields, sort) as
select a.who, 'reminders', 'a-reminder', r.id,
    json_object('text', r.text, 'due', r.due, 'now', r.due <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), r.due || ' ' || r.id
  from asks a join reminder r on r.member = a.member;

-- a moment, said as a day and a time (`2027-01-04T09:00:00.000Z`), kept to the second, UTC. SQLite reads the 30th of
-- February as the 2nd of March: a day that doesn't exist is refused
create trigger reminded instead of insert on doc_reminders when new.kind = 'a-reminder' begin
  select raise(abort, 'a reminder is due at a moment, such as 2027-01-04T09:00:00Z')
    where strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'due') is null
      or date(substr(new.fields ->> 'due', 1, 10), '+0 days') is not substr(new.fields ->> 'due', 1, 10);
  insert into reminder (member, due, text)
    select member, strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'due'), trim(new.fields ->> 'text') from asks where who = new.who;
end;
create trigger reminder_moved instead of update on doc_reminders when new.kind = 'a-reminder' begin
  select raise(abort, 'a reminder is due at a moment, such as 2027-01-04T09:00:00Z')
    where strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'due') is null
      or date(substr(new.fields ->> 'due', 1, 10), '+0 days') is not substr(new.fields ->> 'due', 1, 10);
  update reminder set due = strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'due'), text = trim(new.fields ->> 'text')
    where id = old.key and (due is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'due') or text is not trim(new.fields ->> 'text'));
end;
create trigger reminder_gone instead of delete on doc_reminders when old.kind = 'a-reminder' begin
  delete from reminder where id = old.key;
end;
