-- Polls: a question and its choices, each with its count of votes, and mine; a vote each, changed at will.
create table if not exists poll (id integer primary key,
  question text not null constraint "a poll asks something" check (trim(question) <> ''),
  by integer references member on delete set null);
create table if not exists choice (id integer primary key, poll integer not null references poll on delete cascade,
  text text not null constraint "a choice says something" check (trim(text) <> ''));
create index if not exists choice_poll on choice (poll);
create table if not exists vote (poll integer not null references poll on delete cascade,
  member integer not null references member on delete cascade, choice integer not null references choice on delete cascade,
  primary key (poll, member)) without rowid;
create index if not exists vote_choice on vote (choice);
