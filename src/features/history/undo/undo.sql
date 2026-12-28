-- The changes that can be undone (`undone = 0`), and those that were and can be redone (`undone = 1`), each made in the same transaction
-- as the write. `changes/rules.ts` says what is in `undo_data` and `redo_data`. This is run before the app's own SQL, and
-- `undo.rules.sql` after it.
create table if not exists catboat_undo (
  id integer primary key autoincrement,
  at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  who text not null,
  doc text not null,
  kind text not null,
  key,
  op text not null check (op in ('add', 'edit', 'remove')),
  undo_data text,
  redo_data text,
  undone integer not null default 0 check (undone in (0, 1)),
  -- the name of the agent who made it, if only their member can undo it now
  by text
);
create index if not exists catboat_undo_who on catboat_undo (who, undone, id);
