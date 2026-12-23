-- Northwind's orders were taken from 1996 to 1998. They are told as the last two years', the newest a week or so ago and
-- each on its own day of the week: so some still wait to ship, two of them are late, and the sales run up to this month.
-- An order is moved once. One taken since, or a day said since, is left as it is.
update orders set
  ordered = date(ordered, by),
  required = iif(required < '1999', date(required, by), required),
  shipped = iif(shipped < '1999', date(shipped, by), shipped)
from (select (cast((julianday('now', 'start of day') - julianday('1998-05-06')) / 7 as integer) * 7 - 7) || ' days' by)
where ordered < '1999';
