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
