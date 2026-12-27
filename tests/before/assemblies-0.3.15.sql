-- The assemblies' tables as catboat 0.3.15 made them (`src/building/schema/assemblies.sql` at 0f4374b): no turn an assembly was
-- written against, no place for a name, and nothing kept of where a name stood.
create table if not exists assembly (
  id integer primary key,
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
  turn integer
);
create table if not exists assembly_code (
  assembly integer not null references assembly on delete cascade,
  name constraint "code is named as lists.sql, aisles.step.sql, an-item.js or lists.css" check (
    name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
    and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.html' or name glob '*?.md')),
  code text not null default '',
  primary key (assembly, name)
);
create table if not exists assembly_live (
  name primary key,
  assembly integer not null references assembly
);
create index if not exists assembly_by on assembly (by);
create index if not exists assembly_live_assembly on assembly_live (assembly);
