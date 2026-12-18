-- An inbox each: the letters sent to me, and how many are unread.
create table if not exists letter (id integer primary key, to_member integer not null references member on delete cascade,
  from_member integer references member on delete set null,
  text text not null constraint "a letter says something" check (trim(text) <> ''),
  at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  read integer not null default 0 constraint "a letter is read or not" check (read in (0, 1)));
create index if not exists letter_to on letter (to_member, id);
