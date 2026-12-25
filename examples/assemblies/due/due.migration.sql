-- Run once, on the jobs there are: none of them has a day until someone gives it one.
alter table job add column due text
  constraint "a job is due on a day, as 2027-01-04" check (due is null or date(due) is due);
