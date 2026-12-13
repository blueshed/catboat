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

-- every room, how many are in it, and whether I am
create view doc_rooms (who, doc, kind, key, fields) as
select a.who, 'rooms', 'a-room', r.id, json_object('name', r.name,
    'people', (select count(*) from joined where room = r.id),
    'in', exists (select 1 from joined where room = r.id and member = a.member))
  from asks a join room r;

-- a room I am in: its name, and its last 50 messages
create view doc_room (who, doc, kind, key, fields) as
select a.who, 'room/' || r.id, 'the-room', r.id,
    json_object('name', r.name, 'people', (select count(*) from joined where room = r.id))
  from asks a join joined j on j.member = a.member join room r on r.id = j.room
union all
select a.who, 'room/' || m.room, 'a-message', m.id,
    json_object('by', coalesce(p.name, 'someone who left'), 'text', m.text, 'at', m.at, 'mine', m.by is a.member)
  from asks a join joined j on j.member = a.member join message m on m.room = j.room left join member p on p.id = m.by
  where m.id >= coalesce((select id from message where room = m.room order by id desc limit 1 offset 49), 0);

-- a room is made by whoever names it, and they are in it
create trigger room_made instead of insert on doc_rooms when new.kind = 'a-room' begin
  insert into room (name) values (trim(new.fields ->> 'name'));
  insert into joined (room, member) select last_insert_rowid(), member from asks where who = new.who;
end;
-- in or out: join a room, or leave it
create trigger room_in instead of update on doc_rooms when new.kind = 'a-room' begin
  insert or ignore into joined (room, member) select old.key, member from asks where who = new.who and new.fields ->> 'in';
  delete from joined where room = old.key and not (new.fields ->> 'in')
    and member = (select member from asks where who = new.who);
end;
create trigger message_said instead of insert on doc_room when new.kind = 'a-message' begin
  -- the room is the one the doc names, whole: `room/1foo` names none (review 025)
  select raise(abort, 'only who is in a room says something in it')
    where not exists (select 1 from asks a join joined j on j.member = a.member
      where a.who = new.who and 'room/' || j.room = new.doc);
  insert into message (room, by, text)
    select j.room, a.member, trim(new.fields ->> 'text') from asks a join joined j on j.member = a.member
      where a.who = new.who and 'room/' || j.room = new.doc;
end;
