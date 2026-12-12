-- Tasks: kept, to be done again, by whoever is in. A task's steps are bricks on its wall; one thing is
-- kept of their order: a step waits on another (waits). Next and while are how a step is added, not kept.
create table if not exists task (
  id integer primary key,
  name constraint "a task needs a name" check (name is not null and trim(name) <> ''),
  maker integer references member
);
create table if not exists brick (
  id integer primary key,
  task integer references task,
  name constraint "a step needs words" check (name is not null and trim(name) <> ''),
  how text,
  done integer not null default 0 constraint "a step is done or it isn't" check (done in (0, 1)),
  done_by integer references member,
  done_at text
);
create table if not exists waits (
  brick integer references brick,
  on_brick integer references brick,
  primary key (brick, on_brick),
  constraint "a step doesn't wait on itself" check (brick <> on_brick)
);
create index if not exists brick_task on brick (task);
create index if not exists waits_on on waits (on_brick);

drop view if exists tasks_said;
drop view if exists a_task;
drop view if exists a_brick;
drop view if exists before_brick;
-- what tasks said before the wall
drop view if exists a_step;
drop view if exists step_at;

-- Everything a step waits on, however far back: so nothing is made to wait on itself.
create view before_brick (brick, before) as
with recursive up (brick, before) as (
  select brick, on_brick from waits
  union
  select up.brick, w.on_brick from up join waits w on w.brick = up.before)
select brick, before from up;

-- A step, and whether it is ready: not done, and nothing it waits on waits to be.
create view a_brick as
select b.*, b.done = 0 and not exists (
    select 1 from waits w join brick o on o.id = w.on_brick where w.brick = b.id and o.done = 0) ready
  from brick b;

-- What is said of tasks. Everyone in sees every task: in the column and on the wall (a-task, with its steps
-- as they stand), and in its own doc the task itself and its steps: what each waits on, what waits on
-- it, and what it could be made to wait on. Each is a doc of its own: tasks, wall and each task/<id>.
create view a_task (who, id, body) as
select a.who, t.id, json_object('name', t.name,
    'steps', json((select json_group_array(json_object('name', name, 'done', done, 'ready', ready))
      from (select * from a_brick where task = t.id order by id))),
    'by', (select m.name from brick b join member m on m.id = b.done_by where b.task = t.id and b.done
      order by b.done_at desc, b.id desc limit 1),
    'at', (select max(done_at) from brick where task = t.id and done))
  from asks a join task t;
create view doc_tasks (who, doc, kind, key, fields) as select who, 'tasks', 'a-task', id, body from a_task;
create view doc_wall (who, doc, kind, key, fields) as select who, 'wall', 'a-task', id, body from a_task;

create view doc_task (who, doc, kind, key, fields) as
select a.who, 'task/' || t.id, 'the-task', t.id, json_object('name', t.name,
    'started', exists (select 1 from brick where task = t.id and done))
  from asks a join task t
union all
select a.who, 'task/' || s.task, 'a-step', s.id, json_object('name', s.name, 'how', s.how,
    'done', s.done, 'ready', s.ready, 'by', m.name, 'at', s.done_at,
    'waits', json((select json_group_array(json_object('id', o.id, 'name', o.name))
      from (select o.* from waits w join brick o on o.id = w.on_brick where w.brick = s.id order by o.id) o)),
    'then', (select group_concat(name, ' · ') from (
      select b.name from waits w join brick b on b.id = w.brick where w.on_brick = s.id order by b.id)),
    'can', json((select json_group_array(json_object('id', b.id, 'name', b.name)) from (
      select b.* from brick b where b.task = s.task and b.id <> s.id
        and not exists (select 1 from before_brick where brick = s.id and before = b.id)
        and not exists (select 1 from before_brick where brick = b.id and before = s.id)
      order by b.id) b)))
  from asks a join a_brick s left join member m on m.id = s.done_by;

-- A task is made by its name, and named by anyone in. Started again, none of its steps is done.
drop trigger if exists make_task;
create trigger make_task instead of insert on doc_tasks when new.doc = 'tasks' and new.kind = 'a-task' begin
  insert into task (name, maker) select trim(new.fields ->> 'name'), member from asks where who = new.who;
end;
drop trigger if exists change_task;
create trigger change_task instead of update on doc_task when new.kind = 'the-task' begin
  update task set name = trim(new.fields ->> 'name') where id = old.key and name is not trim(new.fields ->> 'name');
  update brick set done = 0, done_by = null, done_at = null where task = old.key and new.fields ->> 'again' and done;
end;
-- A task deleted takes its steps with it.
drop trigger if exists drop_task;
create trigger drop_task instead of delete on doc_task when old.kind = 'the-task' begin
  delete from waits where brick in (select id from brick where task = old.key);
  delete from brick where task = old.key;
  delete from task where id = old.key;
end;

-- A member who leaves: a task they made is their inviter's, and a step they did stays done, by nobody now.
drop trigger if exists task_member_leaves;
create trigger task_member_leaves before delete on member begin
  update task set maker = old.inviter where maker = old.id;
  update brick set done_by = null where done_by = old.id;
end;

-- A step is added to the task whose doc it is written in: next of a step waits on it; while a step
-- waits on what that one waits on; neither, it waits on nothing.
drop trigger if exists add_step;
create trigger add_step instead of insert on doc_task when new.kind = 'a-step' begin
  select raise(abort, 'that step isn''t in this task')
    from (select new.fields ->> 'next' step union all select new.fields ->> 'while') o
    where o.step is not null and not exists (
      select 1 from brick b join doc_task d on d.key = b.task
      where b.id = o.step and d.who = new.who and d.doc = new.doc and d.kind = 'the-task');
  insert into brick (task, name, how)
    select d.key, trim(new.fields ->> 'name'), nullif(trim(new.fields ->> 'how'), '')
    from doc_task d where d.who = new.who and d.doc = new.doc and d.kind = 'the-task';
  insert into waits (brick, on_brick)
    select (select max(id) from brick), new.fields ->> 'next' where new.fields ->> 'next' is not null;
  insert into waits (brick, on_brick)
    select (select max(id) from brick), on_brick from waits where brick = new.fields ->> 'while';
end;

-- A step is done once it is ready, and says by whom and when; undone, it says neither. Joined to another, it
-- waits on that one too, unless that one waits on it; and it is let go of one it waits on.
drop trigger if exists change_step;
create trigger change_step instead of update on doc_task when new.kind = 'a-step' begin
  select raise(abort, 'not yet: it waits on what comes before it')
    where new.fields ->> 'done' and not old.fields ->> 'done' and not old.fields ->> 'ready';
  select raise(abort, 'that step isn''t in this task') where new.fields ->> 'join' is not null and not exists (
    select 1 from brick a join brick b on b.task = a.task where a.id = old.key and b.id = new.fields ->> 'join');
  select raise(abort, 'that would have it wait on itself') where new.fields ->> 'join' = old.key
    or exists (select 1 from before_brick where brick = new.fields ->> 'join' and before = old.key);
  update brick set name = trim(new.fields ->> 'name'), how = nullif(trim(new.fields ->> 'how'), '')
    where id = old.key and (name is not trim(new.fields ->> 'name') or how is not nullif(trim(new.fields ->> 'how'), ''));
  update brick set done = new.fields ->> 'done',
      done_by = iif(new.fields ->> 'done', (select member from asks where who = new.who), null),
      done_at = iif(new.fields ->> 'done', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), null)
    where id = old.key and done is not new.fields ->> 'done';
  insert or ignore into waits (brick, on_brick) select old.key, new.fields ->> 'join' where new.fields ->> 'join' is not null;
  delete from waits where brick = old.key and on_brick = new.fields ->> 'unwait';
end;

-- A step taken away: what waited on it waits on what it waited on, so the wall holds.
drop trigger if exists drop_step;
create trigger drop_step instead of delete on doc_task when old.kind = 'a-step' begin
  insert or ignore into waits (brick, on_brick)
    select w.brick, x.on_brick from waits w join waits x on x.brick = old.key where w.on_brick = old.key;
  delete from waits where brick = old.key or on_brick = old.key;
  delete from brick where id = old.key;
end;
