-- Run once, on the jobs there are: none of them has a day until someone gives it one.
alter table job add column due text
  constraint "a job is due on a day, as 2027-01-04" check (due is null or date(due) is due);

-- Drop and recreate `doc_jobs` (and its triggers) with the `due` column.
drop view if exists doc_jobs;

create view doc_jobs (who, doc, kind, key, fields) as
select a.who, 'jobs', 'a-job', j.id, json_object('words', j.words, 'done', j.done, 'due', j.due,
    'by', (select name from member where id = j.by), 'mine', iif(j.by = a.member, 1, null))
  from asks a join job j;

create trigger add_job instead of insert on doc_jobs when new.kind = 'a-job' begin
  insert into job (words, by, due) select trim(new.fields ->> 'words'), member, new.fields ->> 'due'
    from asks where who = new.who;
end;

create trigger tick_job instead of update on doc_jobs when new.kind = 'a-job' begin
  update job set done = new.fields ->> 'done', due = new.fields ->> 'due'
    where id = old.key and (done is not new.fields ->> 'done' or due is not new.fields ->> 'due');
end;

create trigger drop_job instead of delete on doc_jobs when old.kind = 'a-job' begin
  select raise(abort, 'only who added a job takes it away')
    where not exists (select 1 from job j join asks a on a.member = j.by where j.id = old.key and a.who = old.who);
  delete from job where id = old.key;
end;
