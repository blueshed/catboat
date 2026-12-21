-- Per-member undo/redo ledger: one row per reversible write, kept in the same transaction.
-- `undo(db, sql)` runs this before the app's own SQL, and undo.rules.sql after it.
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
  -- whose it was, by name, where it was an agent's and is now its member's to step back through alone
  by text
);
create index if not exists catboat_undo_who on catboat_undo (who, undone, id);
