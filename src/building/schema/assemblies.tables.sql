-- The assemblies' tables, made once (`tables.ts`).
create table if not exists catboat_assembly (
  id integer primary key autoincrement,
  says,
  by integer references member,
  via,
  at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  -- from 1, and one more each time it is written again
  draft integer not null default 1,
  -- what its trial said: null until it has ended
  tested,
  -- 1 where the trial failed, 0 where it passed, null until then
  fails integer,
  approved,
  approver integer references member,
  -- the app's version that it became as it was approved: null while it waits
  version integer,
  -- the app's version when it was last written
  against integer,
  -- the order of its files, as a JSON list of their names, where it gives one
  places
);
-- Each file of each assembly. One with no code takes away the live file by its name.
create table if not exists catboat_assembly_code (
  assembly integer not null references catboat_assembly on delete cascade,
  name constraint "code is named as lists.sql, an-item.js, lists.css, lists.md or lists.needs.json" check (
    name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
    and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.md' or name glob '*?.needs.json')),
  code text not null default '',
  -- the place the live file by this name had as this assembly was approved, for a revert to give back; and in a revert, the
  -- place it gives back
  since integer,
  primary key (assembly, name)
);
-- The files that are live, each with the assembly it is from, and its place among them (`since`, which is a number and not a time: they
-- are loaded in the order of it).
create table if not exists catboat_assembly_live (
  name primary key,
  assembly integer not null references catboat_assembly,
  since integer not null default 0
);
-- The draft that each member last previewed, and the app's version then.
create table if not exists catboat_assembly_seen (
  assembly integer not null references catboat_assembly on delete cascade,
  member integer not null references member on delete cascade,
  draft integer not null,
  version integer not null,
  primary key (assembly, member)
);
create index if not exists catboat_assembly_by on catboat_assembly (by);
create index if not exists catboat_assembly_live_assembly on catboat_assembly_live (assembly);
