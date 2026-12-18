-- Assemblies' tables and indexes, created once by `assemblies()`.
create table if not exists catboat_assembly (
  id integer primary key autoincrement,
  says,
  by integer references member,
  via,
  at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  version integer not null default 1,
  tried,
  -- 1 where it failed on a copy of the store, so it isn't approved; what it did is said in `tried`
  fails integer,
  approved,
  approver integer references member,
  turn integer,
  against integer,
  -- the order it gives its names, where it gives one (a folder carried, `examples/assemblies/carry.ts`): a JSON list
  places
);
create table if not exists catboat_assembly_code (
  assembly integer not null references catboat_assembly on delete cascade,
  name constraint "code is named as lists.sql, aisles.step.sql, an-item.js or lists.css" check (
    name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
    and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.html' or name glob '*?.md')),
  code text not null default '',
  -- where the name stood before the assembly was approved, so taking it back puts it there again; in a take-back,
  -- where it puts the name back
  since integer,
  primary key (assembly, name)
);
create table if not exists catboat_assembly_live (
  name primary key,
  assembly integer not null references catboat_assembly,
  since integer not null default 0
);
create table if not exists catboat_assembly_seen (
  assembly integer not null references catboat_assembly on delete cascade,
  member integer not null references member on delete cascade,
  version integer not null,
  turn integer not null,
  primary key (assembly, member)
);
create index if not exists catboat_assembly_by on catboat_assembly (by);
create index if not exists catboat_assembly_live_assembly on catboat_assembly_live (assembly);
