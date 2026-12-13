-- Polls: a question and its choices, each with its count of votes, and mine; a vote each, changed at will.
create table if not exists poll (id integer primary key,
  question text not null constraint "a poll asks something" check (trim(question) <> ''),
  by integer references member on delete set null);
create table if not exists choice (id integer primary key, poll integer not null references poll on delete cascade,
  text text not null constraint "a choice says something" check (trim(text) <> ''));
create index if not exists choice_poll on choice (poll);
create table if not exists vote (poll integer not null references poll on delete cascade,
  member integer not null references member on delete cascade, choice integer not null references choice on delete cascade,
  primary key (poll, member)) without rowid;
create index if not exists vote_choice on vote (choice);

create view doc_polls (who, doc, kind, key, fields) as
select a.who, 'polls', 'a-poll', p.id, json_object('question', p.question,
    'votes', (select count(*) from vote where poll = p.id), 'mine', p.by is a.member)
  from asks a join poll p;

create view doc_poll (who, doc, kind, key, fields) as
select a.who, 'poll/' || p.id, 'the-poll', p.id, json_object('question', p.question,
    'votes', (select count(*) from vote where poll = p.id),
    'voted', exists (select 1 from vote where poll = p.id and member = a.member))
  from asks a join poll p
union all
select a.who, 'poll/' || c.poll, 'a-choice', c.id, json_object('text', c.text,
    'votes', (select count(*) from vote v where v.choice = c.id), 'of', (select count(*) from vote where poll = c.poll),
    'mine', exists (select 1 from vote v where v.choice = c.id and v.member = a.member))
  from asks a join choice c;

create trigger poll_asked instead of insert on doc_polls when new.kind = 'a-poll' begin
  insert into poll (question, by) select trim(new.fields ->> 'question'), member from asks where who = new.who;
end;
create trigger poll_gone instead of delete on doc_polls when old.kind = 'a-poll' begin
  select raise(abort, 'only who asked a poll takes it away')
    where not exists (select 1 from poll p join asks a on a.member = p.by where p.id = old.key and a.who = old.who);
  delete from poll where id = old.key;
end;
-- a choice goes in the poll the doc names, whole: `poll/999`, or `poll/1foo`, names none (review 025)
create trigger choice_added instead of insert on doc_poll when new.kind = 'a-choice' begin
  select raise(abort, 'there is no such poll') where not exists (select 1 from poll where 'poll/' || id = new.doc);
  insert into choice (poll, text) select id, trim(new.fields ->> 'text') from poll where 'poll/' || id = new.doc;
end;
-- my vote: a choice chosen is mine, and the one before isn't; chosen again, I have none
create trigger choice_chosen instead of update on doc_poll when new.kind = 'a-choice' begin
  insert into vote (poll, member, choice) select c.poll, a.member, c.id from choice c, asks a
    where c.id = old.key and a.who = new.who and new.fields ->> 'mine'
    on conflict (poll, member) do update set choice = excluded.choice where choice is not excluded.choice;
  delete from vote where choice = old.key and not (new.fields ->> 'mine')
    and member = (select member from asks where who = new.who);
end;
