-- The trail: a row for each write that changed something, made in the same transaction. This is run before the app's own SQL, which may
-- read the table, and `trail.rules.sql` after it.
create table if not exists catboat_trail (
  id integer primary key,
  at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  who text not null,
  -- the member, their name, and the agent if one wrote it for them, as they were then. `by` doesn't refer to `member`, so the row stays
  -- when a member is removed
  by integer,
  by_name text,
  via text,
  op text not null check (op in ('add', 'edit', 'remove')),
  doc text not null,
  kind text not null,
  key,
  fields text
);
create index if not exists catboat_trail_doc on catboat_trail (doc, id desc);
create index if not exists catboat_trail_who on catboat_trail (who, id desc);
-- How many entries the doc shows (`limit`), kept here for its view to read.
create table if not exists catboat_trail_limit (id integer primary key check (id = 1), n integer not null);
