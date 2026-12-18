-- Chat: rooms anyone may join, each with its last 50 messages, said to whoever is in it.
create table if not exists room (id integer primary key,
  name text not null constraint "a room has a name" check (trim(name) <> ''));
create table if not exists joined (room integer not null references room on delete cascade,
  member integer not null references member on delete cascade, primary key (room, member)) without rowid;
create index if not exists joined_member on joined (member);
create table if not exists message (id integer primary key, room integer not null references room on delete cascade,
  by integer references member on delete set null,
  text text not null constraint "a message says something" check (trim(text) <> ''),
  at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')));
create index if not exists message_room on message (room, id);
