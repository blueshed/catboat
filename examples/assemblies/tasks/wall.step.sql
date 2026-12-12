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
insert into brick (id, task, name, how, done, done_by, done_at)
  select id, task, name, how, done, done_by, done_at from step;
insert into waits (brick, on_brick)
  select s.id, t.id from step s join step_at a on a.id = s.id
    join step t on t.task = s.task join step_at b on b.id = t.id
  where b.g = a.g - 1;
