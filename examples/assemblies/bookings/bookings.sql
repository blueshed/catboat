-- Bookings: spaces anyone may book, each booking from one wall clock to another, saying if it clashes with another.

create view doc_spaces (who, doc, kind, key, fields) as
select a.who, 'spaces', 'a-space', s.id, json_object('name', s.name,
    'bookings', (select count(*) from booking where space = s.id))
  from asks a join space s;

-- a space's bookings, in the order they start
create view doc_space (who, doc, kind, key, fields, sort) as
select a.who, 'space/' || s.id, 'the-space', s.id, json_object('name', s.name), ''
  from asks a join space s
union all
select a.who, 'space/' || b.space, 'a-booking', b.id, json_object('by', coalesce(m.name, 'someone who left'),
    'starts', b.starts, 'ends', b.ends, 'mine', b.by is a.member,
    'clash', exists (select 1 from booking o where o.space = b.space and o.id <> b.id
      and o.starts < b.ends and b.starts < o.ends)), b.starts || ' ' || b.id
  from asks a join booking b left join member m on m.id = b.by;

create trigger space_made instead of insert on doc_spaces when new.kind = 'a-space' begin
  insert into space (name) values (trim(new.fields ->> 'name'));
end;
-- a booking is of the space the doc names, whole: `space/999`, or `space/1foo`, names none (review 025).
-- starts and ends must be real calendar dates and wall times (`'+0 minutes'` rejects 24:00/24:30 too — todo 291, review 057).
create trigger booked instead of insert on doc_space when new.kind = 'a-booking' begin
  select raise(abort, 'there is no such space') where not exists (select 1 from space where 'space/' || id = new.doc);
  select raise(abort, 'a booking starts at a day and a time')
    where (new.fields ->> 'starts') is null
       or strftime('%Y-%m-%dT%H:%M', new.fields ->> 'starts', '+0 minutes') is not (new.fields ->> 'starts');
  select raise(abort, 'a booking ends at a day and a time')
    where (new.fields ->> 'ends') is null
       or strftime('%Y-%m-%dT%H:%M', new.fields ->> 'ends', '+0 minutes') is not (new.fields ->> 'ends');
  insert into booking (space, by, starts, ends)
    select s.id, a.member, new.fields ->> 'starts', new.fields ->> 'ends' from asks a, space s
      where a.who = new.who and 'space/' || s.id = new.doc;
end;
create trigger booking_moved instead of update on doc_space when new.kind = 'a-booking' begin
  select raise(abort, 'only who booked it moves it') where not (old.fields ->> 'mine');
  select raise(abort, 'a booking starts at a day and a time')
    where (new.fields ->> 'starts') is null
       or strftime('%Y-%m-%dT%H:%M', new.fields ->> 'starts', '+0 minutes') is not (new.fields ->> 'starts');
  select raise(abort, 'a booking ends at a day and a time')
    where (new.fields ->> 'ends') is null
       or strftime('%Y-%m-%dT%H:%M', new.fields ->> 'ends', '+0 minutes') is not (new.fields ->> 'ends');
  update booking set starts = new.fields ->> 'starts', ends = new.fields ->> 'ends'
    where id = old.key and (starts is not new.fields ->> 'starts' or ends is not new.fields ->> 'ends');
end;
create trigger booking_gone instead of delete on doc_space when old.kind = 'a-booking' begin
  select raise(abort, 'only who booked it takes it away') where not (old.fields ->> 'mine');
  delete from booking where id = old.key;
end;
