-- Reminders, each their own: what to be reminded of and when, saying once it is due (it reads the clock).
create table if not exists reminder (id integer primary key, member integer not null references member on delete cascade,
  due text not null constraint "a reminder is due at a moment" check (due glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z'),
  text text not null constraint "a reminder says something" check (trim(text) <> ''));
create index if not exists reminder_member on reminder (member, due);
