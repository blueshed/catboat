-- Assemblies' tables and indexes, created once by `assemblies()`.
create table if not exists catboat_assembly (
  id integer primary key autoincrement,
  says,
  by integer references member,
  via,
  at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  -- draft revision of this waiting assembly (starts at 1, increments when edited)
  draft integer not null default 1,
  -- result of testing on a copy of the store (null while pending)
  tested,
  -- 0 where the test passed, 1 where it failed, null while pending
  fails integer,
  approved,
  approver integer references member,
  -- app version this assembly became when approved (monotonic integer; null while waiting)
  version integer,
  -- app version this assembly was last written against
  against integer,
  -- the order it gives its names, where it gives one, as a folder brought in does: a JSON list
  places
);
create table if not exists catboat_assembly_code (
  assembly integer not null references catboat_assembly on delete cascade,
  name constraint "code is named as lists.sql, aisles.migration.sql, an-item.js, lists.css, lists.md or lists.needs.json" check (
    name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
    and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.md' or name glob '*?.needs.json')),
  code text not null default '',
  -- where the name stood before the assembly was approved, so reverting puts it there again; in a revert,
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
  draft integer not null,
  version integer not null,
  primary key (assembly, member)
);
create index if not exists catboat_assembly_by on catboat_assembly (by);
create index if not exists catboat_assembly_live_assembly on catboat_assembly_live (assembly);
