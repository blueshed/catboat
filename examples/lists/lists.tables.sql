-- Lists' tables and indexes, created once by `examples/lists/server.ts` (and `examples/assemblies/lists.ts`).
-- A rule a row must keep is on its table, named in the words a refusal says.
-- A column that holds an id says so (integer): joined to an id, only then can its index be used.
create table if not exists list (
  id integer primary key,
  name constraint "a list needs a name" check (name is not null and trim(name) <> ''),
  maker integer references member
);
create table if not exists share (
  list integer references list,
  member integer references member,
  primary key (list, member)
);
create table if not exists item (
  id integer primary key,
  list integer references list,
  text constraint "an item needs words" check (text is not null and trim(text) <> ''),
  done integer default 0 constraint "an item is done or it isn't" check (done is not null and done in (0, 1)),
  -- a file it holds, by its name: kept by catboat's `files` in `catboat_file`, and let out through the list
  file references catboat_file (name)
);

-- What the view joins by: a doc is asked for one person at a time, and these keep that to what is theirs.
create index if not exists list_maker on list (maker);
create index if not exists share_member on share (member);
create index if not exists item_list on item (list);
