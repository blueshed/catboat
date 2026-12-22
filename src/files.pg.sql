-- File metadata and crash-safe sweep staging tables for Postgres (`catboat/postgres`).
create table if not exists catboat_file (
  name text primary key,
  who text not null,
  size bigint not null,
  at bigint not null,
  unheld bigint
);
create index if not exists catboat_file_who on catboat_file (who);

create table if not exists catboat_sweeping (
  name text primary key
);
