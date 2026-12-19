-- The audit trail: one row a write that changed the store, kept in the same transaction.
-- `trail(db, sql)` runs this before the app's own SQL, and trail.rules.sql after it.
create table if not exists catboat_trail (
  id integer primary key,
  at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  who text not null,
  -- snapshot of the hand at write time: kept without a foreign key so history stays if a member leaves or a link is replaced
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
-- Configured `doc_trail` row cap kept as data so `trail.rules.sql` needs no SQL text replacement (todo 279).
create table if not exists catboat_trail_limit (id integer primary key check (id = 1), n integer not null);
