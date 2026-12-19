-- Authentic catboat v0.3.16 (c40da02) sealed Japan store generated with LINK_KEY=test-0316-secret (strictly synthetic test data).
-- Deck 1 holds a real v0.3.16 seal()ed token (plain: 7d5b113ba3132f5ebd014b4f85766af0), plus real v0.3.16 kept_file table.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE brought_forward (step text primary key, at text not null default (datetime('now')));
INSERT INTO brought_forward VALUES('links are kept in member_link','2026-12-19 11:05:33');
INSERT INTO brought_forward VALUES('a member may be an agent, and keeps what their invitation said','2026-12-19 11:05:33');
INSERT INTO brought_forward VALUES('a link may have an end','2026-12-19 11:05:33');
INSERT INTO brought_forward VALUES('a kept file says since when nothing holds it','2026-12-19 11:05:33');
CREATE TABLE member (
  id integer primary key,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  inviter integer references member,
  -- 1 for an agent that is a member itself: its own link opens the door, not a page
  agent integer default 0,
  -- the invitation, as it was said: what an app makes of it (a role, as it might be) is the app's
  said default '{}'
);
INSERT INTO member VALUES(1,'Root',NULL,0,'{}');
CREATE TABLE member_link (
  id integer primary key,
  token unique not null,
  who integer references member,
  -- null for a member's own; a name, for one they made for an agent
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
  -- the moment it ends (2027-01-31T00:00:00Z), or null: it doesn't
  until
);
INSERT INTO member_link VALUES(1,'sealed.j_jt1JUZyMfJhZ4E-YrrAiBnUQ',1,NULL,NULL);
CREATE TABLE member_account (
  issuer not null,
  subject not null,
  member integer not null unique references member,
  primary key (issuer, subject)
) without rowid;
CREATE TABLE member_session (
  token primary key,
  member integer not null references member,
  made integer not null
) without rowid;
CREATE TABLE present (who not null primary key) without rowid;
CREATE TABLE deck (
  id integer primary key,
  name constraint "a deck needs a name" check (name is not null and trim(name) <> ''),
  place,
  day constraint "a day is YYYY-MM-DD" check (day is null or day glob '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  summary,
  maker integer references member,
  -- pocket link for carrying a deck on a phone with no sign-in, kept sealed as a member's is
  token unique default (seal(lower(hex(randomblob(16)))))
);
INSERT INTO deck VALUES(1,'Day in Kyoto','Kyoto','2026-11-14','Dawn torii gates, market lunch, Philosopher''s Path and lanterns along the Kamogawa.',1,'sealed.Jj6hSr-uSYRuwo1gFEiuPGDX-hZVNrjmPqBHuM__vwzvCjCRgeq3F_wA7M0ffQo0');
CREATE TABLE card (
  id integer primary key,
  deck integer not null references deck on delete cascade,
  name constraint "a card needs a name" check (name is not null and trim(name) <> ''),
  mode not null default 'see'
    constraint "mode is see, bike, walk, ferry, train, eat or stay"
    check (mode in ('see', 'bike', 'walk', 'ferry', 'train', 'eat', 'stay')),
  day constraint "a day is YYYY-MM-DD" check (day is null or day glob '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  start constraint "a time is HH:MM" check (
    start is null or (start glob '[0-2][0-9]:[0-5][0-9]' and cast(substr(start, 1, 2) as integer) < 24)
  ),
  mins integer not null default 60
    constraint "duration is a whole number of minutes, at least 5"
    check (typeof(mins) = 'integer' and mins >= 5),
  lat real constraint "latitude is between -90 and 90"
    check (lat is null or (typeof(lat) in ('integer', 'real') and lat >= -90 and lat <= 90)),
  lng real constraint "longitude is between -180 and 180"
    check (lng is null or (typeof(lng) in ('integer', 'real') and lng >= -180 and lng <= 180)),
  area,
  notes,
  photo constraint "a photo link starts with https://" check (photo is null or photo glob 'https://*'),
  credit,
  url constraint "a link starts with https://" check (url is null or url glob 'https://*'),
  file constraint "a file is one that was kept here"
    check (file is null or (file glob 'file:*.*' and file not glob '*[^0-9a-z:.]*')),
  opt integer not null default 0 constraint "option is 0 or 1" check (opt in (0, 1)),
  done integer not null default 0 constraint "visited is 0 or 1" check (done in (0, 1))
);
INSERT INTO card VALUES(1,1,'Fushimi Inari at dawn','walk','2026-11-14','07:30',90,34.9671,135.7727,'Inari Station','Walk up the torii gates before the crowds arrive. Open 24 hours, free admission; JR Nara Line to Inari or Keihan to Fushimi Inari.','https://commons.wikimedia.org/wiki/Special:FilePath/Torii,_Fushimi_Inari-Taisha.jpg?width=960','Marco Almbauer, CC BY-SA 4.0','https://inari.jp/en/',NULL,0,0);
INSERT INTO card VALUES(2,1,'Nishiki Market','eat','2026-11-14','11:30',90,35.005,135.7649,'Shijo / Kawaramachi','Lunch and snacks along the narrow covered street. Best before noon; yuba, tamagoyaki, roasted chestnuts and Kyoto pickles.','https://commons.wikimedia.org/wiki/Special:FilePath/Nishiki_Market,_Kyoto_-_Flickr_-_Sergiy_Galyonkin.jpg?width=960','Sergiy Galyonkin, CC BY-SA 2.0','https://www.gltjp.com/en/article/item/21360',NULL,0,0);
CREATE TABLE kept_file (name text primary key, who not null, size integer not null,
    at integer not null, unheld integer);
CREATE TABLE sweeping_file (name text primary key);
CREATE VIEW member_links (token, who, label) as
select l.token, iif(l.label is null, l.who, 'agent/' || l.id), iif(l.label is null and m.agent, m.name, l.label)
  from member_link l join member m on m.id = l.who
  where l.until is null or l.until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now');
CREATE VIEW asks (who, member, agent) as
select id, id, agent from member
union all
select 'agent/' || id, who, 1 from member_link where label is not null;
CREATE VIEW member_colour (member, colour) as
select id, (id - 1) % 6 + 1 from member;
CREATE VIEW members (who, doc, kind, key, fields) as
select a.who, 'members', 'a-member', m.id, json_object('name', m.name, 'by', i.name, 'me', m.id = me.id,
    'agent', iif(m.agent, 1, null), 'colour', c.colour,
    'present', iif(p.who is not null, 1, null),
    'yours', not a.agent and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
    'path', iif(not a.agent and me.id in (m.id, m.inviter), iif(m.agent, '/mcp/', '/in/') || unseal(l.token), null))
  from asks a join member me on me.id = a.member join member m join member_colour c on c.member = m.id
  left join member i on i.id = m.inviter
  left join member_link l on l.who = m.id and l.label is null
  left join present p on p.who = m.id
union all
-- a link a member made for an agent is seen by that member alone; `ended` once it is past its end
select l.who, 'members', 'a-link', l.id, json_object('name', l.label, 'path', '/mcp/' || unseal(l.token),
    'colour', c.colour, 'until', l.until,
    'ended', iif(l.until <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1, null))
  from member_link l join member_colour c on c.member = l.who where l.label is not null
;
CREATE VIEW link (token, who, label) as
select token, who, label from member_links
union all
select token, 'deck/' || id, null from deck;
CREATE VIEW deck_legs (deck, km) as
select deck,
  round(coalesce(sum(
    case when prev_lat is not null then
      sqrt(
        ((lat - prev_lat) * 111.32) * ((lat - prev_lat) * 111.32) +
        ((lng - prev_lng) * 111.32 * cos(radians((lat + prev_lat) / 2.0))) *
        ((lng - prev_lng) * 111.32 * cos(radians((lat + prev_lat) / 2.0)))
      )
    else 0 end
  ), 0), 1)
from (
  select deck, lat, lng,
    lag(lat) over (partition by deck order by coalesce(day, ''), coalesce(start, '99:99'), id) prev_lat,
    lag(lng) over (partition by deck order by coalesce(day, ''), coalesce(start, '99:99'), id) prev_lng
  from card
  where opt = 0 and lat is not null and lng is not null
)
group by deck;
CREATE VIEW deck_stats (id, name, place, day, summary, stops, options, visited, mins, km, cover, cover_file, token) as
select d.id, d.name, d.place, d.day, d.summary,
  (select count(*) from card c where c.deck = d.id and c.opt = 0),
  (select count(*) from card c where c.deck = d.id and c.opt = 1),
  (select count(*) from card c where c.deck = d.id and c.opt = 0 and c.done = 1),
  coalesce((select sum(mins) from card c where c.deck = d.id and c.opt = 0), 0),
  coalesce((select km from deck_legs l where l.deck = d.id), 0),
  (select photo from card c where c.deck = d.id and c.photo is not null order by c.opt, coalesce(c.day, ''), coalesce(c.start, '99:99'), c.id limit 1),
  (select file from card c where c.deck = d.id and c.file is not null order by c.opt, coalesce(c.day, ''), coalesce(c.start, '99:99'), c.id limit 1),
  d.token
from deck d;
CREATE VIEW card_view (id, deck, seq, name, mode, day, start, end, mins, lat, lng, area, notes, photo, credit, url, file, opt, done) as
select c.id, c.deck,
  case when c.opt = 0 then row_number() over (partition by c.deck, c.opt order by coalesce(c.day, ''), coalesce(c.start, '99:99'), c.id) else null end,
  c.name, c.mode, coalesce(c.day, d.day), c.start,
  case when c.start is not null then
    printf('%02d:%02d',
      ((cast(substr(c.start, 1, 2) as integer) * 60 + cast(substr(c.start, 4, 2) as integer) + c.mins) % 1440) / 60,
      ((cast(substr(c.start, 1, 2) as integer) * 60 + cast(substr(c.start, 4, 2) as integer) + c.mins) % 1440) % 60)
  else null end,
  c.mins, c.lat, c.lng, c.area, c.notes, c.photo, c.credit, c.url, c.file, c.opt, c.done
from card c join deck d on d.id = c.deck;
CREATE VIEW deck_reader (who, doc, deck, edit, path_ok) as
select a.who, 'deck/' || d.id, d.id, 1, not a.agent from asks a join deck d
union all
select 'deck/' || d.id, 'deck', d.id, 0, 0 from deck d;
CREATE VIEW doc_decks (who, doc, kind, key, fields) as
select * from (
  select a.who, 'decks', 'a-deck', d.id,
    json_object('name', d.name, 'place', d.place, 'day', d.day, 'summary', d.summary,
      'stops', d.stops, 'options', d.options, 'visited', d.visited, 'mins', d.mins, 'km', d.km,
      'cover', d.cover, 'file', d.cover_file)
  from asks a join deck_stats d
  order by coalesce(d.day, '9999-99-99'), d.id
);
CREATE VIEW doc_deck (who, doc, kind, key, fields) as
select r.who, r.doc, 'the-deck', d.id,
  json_object('name', d.name, 'place', d.place, 'day', d.day, 'summary', d.summary,
    'stops', d.stops, 'options', d.options, 'visited', d.visited, 'mins', d.mins, 'km', d.km,
    'edit', r.edit, 'path', iif(r.path_ok, '/deck?link=' || unseal(d.token), null))
from deck_reader r join deck_stats d on d.id = r.deck
union all
select * from (
  select r.who, r.doc, 'a-card', c.id,
    json_object('seq', c.seq, 'name', c.name, 'mode', c.mode, 'day', c.day, 'start', c.start, 'end', c.end,
      'mins', c.mins, 'lat', c.lat, 'lng', c.lng, 'area', c.area, 'notes', c.notes,
      'photo', c.photo, 'credit', c.credit, 'url', c.url, 'file', c.file,
      'opt', c.opt, 'done', c.done, 'edit', r.edit)
  from deck_reader r join card_view c on c.deck = r.deck
  order by c.opt, coalesce(c.day, '9999-99-99'), coalesce(c.start, '99:99'), c.id
);
CREATE VIEW doc_calendar (who, doc, kind, key, fields) as
select * from (
  select a.who, 'calendar', 'a-plan', c.id,
    json_object('deck', d.id, 'deck_name', d.name, 'place', d.place, 'seq', c.seq,
      'name', c.name, 'mode', c.mode, 'day', c.day, 'start', c.start, 'end', c.end,
      'mins', c.mins, 'area', c.area, 'lat', c.lat, 'lng', c.lng, 'done', c.done)
  from asks a join card_view c on c.opt = 0 join deck d on d.id = c.deck
  order by coalesce(c.day, '9999-99-99'), coalesce(c.start, '99:99'), d.id, c.id
);
CREATE VIEW doc_skill (who, doc, kind, key, fields) as
select a.who, 'skill', 'a-word', 1, json_object('text',
  'You are co-planning a trip to Japan as live card decks. Each deck (`deck/<id>`) is viewed simultaneously as a photo card deck, a day timeline, and an interactive map — your writes appear live on the human''s screen.' || char(10, 10) ||
  coalesce('Current decks:' || char(10) || (select group_concat(line, char(10)) from (
    select '- `deck/' || id || '` **' || name || '**' ||
      coalesce(' (' || place || coalesce(', ' || day, '') || ')', coalesce(' (' || day || ')', '')) ||
      ': ' || stops || ' stops' || iif(options > 0, ', ' || options || ' options', '') ||
      iif(km > 0, ', ~' || km || ' km', '') line
    from deck_stats order by coalesce(day, '9999-99-99'), id
  )), 'No decks yet — add one to `decks`.'))
from asks a;
CREATE VIEW doc_members (who, doc, kind, key, fields) as select * from members;
CREATE VIEW docs (who, doc, kind, key, fields) as select who, doc, kind, key, fields from "doc_calendar" union all select who, doc, kind, key, fields from "doc_deck" union all select who, doc, kind, key, fields from "doc_decks" union all select who, doc, kind, key, fields from "doc_members" union all select who, doc, kind, key, fields from "doc_skill";
CREATE TRIGGER link_sealed before insert on member_link when new.token is not seal(unseal(new.token)) begin
  select raise(abort, 'a link is kept sealed');
end;
CREATE TRIGGER member_gone after delete on member begin
  delete from member_account where member = old.id;
  delete from member_session where member = old.id;
end;
CREATE TRIGGER member_leaves before delete on member begin
  update deck set maker = old.inviter where maker = old.id;
end;
CREATE TRIGGER add_deck instead of insert on doc_decks
when new.doc = 'decks' and new.kind = 'a-deck' and exists (select 1 from asks where who = new.who) begin
  insert into deck (name, place, day, summary, maker, token)
  values (
    trim(new.fields ->> 'name'),
    nullif(trim(coalesce(new.fields ->> 'place', '')), ''),
    nullif(trim(coalesce(new.fields ->> 'day', '')), ''),
    nullif(trim(coalesce(new.fields ->> 'summary', '')), ''),
    (select member from asks where who = new.who),
    seal(lower(hex(randomblob(16))))
  );
end;
CREATE TRIGGER edit_deck instead of update on doc_deck
when old.kind = 'the-deck' and old.fields ->> 'edit' = 1 begin
  update deck set
    name = trim(new.fields ->> 'name'),
    place = nullif(trim(coalesce(new.fields ->> 'place', '')), ''),
    day = nullif(trim(coalesce(new.fields ->> 'day', '')), ''),
    summary = nullif(trim(coalesce(new.fields ->> 'summary', '')), '')
  where id = old.key and (
    name is not trim(new.fields ->> 'name')
    or place is not nullif(trim(coalesce(new.fields ->> 'place', '')), '')
    or day is not nullif(trim(coalesce(new.fields ->> 'day', '')), '')
    or summary is not nullif(trim(coalesce(new.fields ->> 'summary', '')), '')
  );
end;
CREATE TRIGGER drop_deck instead of delete on doc_deck
when old.kind = 'the-deck' and old.fields ->> 'edit' = 1 begin
  delete from deck where id = old.key;
end;
CREATE TRIGGER add_card instead of insert on doc_deck
when new.kind = 'a-card'
  and exists (select 1 from deck_reader where who = new.who and doc = new.doc and edit = 1) begin
  insert into card (deck, name, mode, day, start, mins, lat, lng, area, notes, photo, credit, url, file, opt, done)
  select r.deck,
    trim(new.fields ->> 'name'),
    coalesce(nullif(trim(coalesce(new.fields ->> 'mode', '')), ''), 'see'),
    nullif(trim(coalesce(new.fields ->> 'day', '')), ''),
    nullif(trim(coalesce(new.fields ->> 'start', '')), ''),
    iif(json_type(new.fields, '$.mins') is null, 60, new.fields ->> 'mins'),
    new.fields ->> 'lat',
    new.fields ->> 'lng',
    nullif(trim(coalesce(new.fields ->> 'area', '')), ''),
    nullif(trim(coalesce(new.fields ->> 'notes', '')), ''),
    nullif(trim(coalesce(new.fields ->> 'photo', '')), ''),
    nullif(trim(coalesce(new.fields ->> 'credit', '')), ''),
    nullif(trim(coalesce(new.fields ->> 'url', '')), ''),
    nullif(trim(coalesce(new.fields ->> 'file', '')), ''),
    iif(json_type(new.fields, '$.opt') is null, 0, new.fields ->> 'opt'),
    iif(json_type(new.fields, '$.done') is null, 0, new.fields ->> 'done')
  from deck_reader r where r.who = new.who and r.doc = new.doc and r.edit = 1;
end;
CREATE TRIGGER edit_card instead of update on doc_deck
when old.kind = 'a-card' and old.fields ->> 'edit' = 1 begin
  update card set
    name = trim(new.fields ->> 'name'),
    mode = new.fields ->> 'mode',
    day = nullif(trim(coalesce(new.fields ->> 'day', '')), ''),
    start = nullif(trim(coalesce(new.fields ->> 'start', '')), ''),
    mins = new.fields ->> 'mins',
    lat = new.fields ->> 'lat',
    lng = new.fields ->> 'lng',
    area = nullif(trim(coalesce(new.fields ->> 'area', '')), ''),
    notes = nullif(trim(coalesce(new.fields ->> 'notes', '')), ''),
    photo = nullif(trim(coalesce(new.fields ->> 'photo', '')), ''),
    credit = nullif(trim(coalesce(new.fields ->> 'credit', '')), ''),
    url = nullif(trim(coalesce(new.fields ->> 'url', '')), ''),
    file = nullif(trim(coalesce(new.fields ->> 'file', '')), ''),
    opt = new.fields ->> 'opt',
    done = new.fields ->> 'done'
  where id = old.key and (
    name is not trim(new.fields ->> 'name')
    or mode is not new.fields ->> 'mode'
    or day is not nullif(trim(coalesce(new.fields ->> 'day', '')), '')
    or start is not nullif(trim(coalesce(new.fields ->> 'start', '')), '')
    or mins is not new.fields ->> 'mins'
    or lat is not new.fields ->> 'lat'
    or lng is not new.fields ->> 'lng'
    or area is not nullif(trim(coalesce(new.fields ->> 'area', '')), '')
    or notes is not nullif(trim(coalesce(new.fields ->> 'notes', '')), '')
    or photo is not nullif(trim(coalesce(new.fields ->> 'photo', '')), '')
    or credit is not nullif(trim(coalesce(new.fields ->> 'credit', '')), '')
    or url is not nullif(trim(coalesce(new.fields ->> 'url', '')), '')
    or file is not nullif(trim(coalesce(new.fields ->> 'file', '')), '')
    or opt is not new.fields ->> 'opt'
    or done is not new.fields ->> 'done'
  );
end;
CREATE TRIGGER drop_card instead of delete on doc_deck
when old.kind = 'a-card' and old.fields ->> 'edit' = 1 begin
  delete from card where id = old.key;
end;
CREATE TRIGGER invite instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-member' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an agent doesn''t invite') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'somebody has that name') where exists (select 1 from member where name = trim(new.fields ->> 'name'));
  insert into member (name, inviter, agent, said)
    values (trim(new.fields ->> 'name'), new.who, iif(new.fields ->> 'agent', 1, 0), new.fields);
  insert into member_link (token, who) values (seal(lower(hex(randomblob(16)))), last_insert_rowid());
end;
CREATE TRIGGER name_member instead of update on doc_members
when old.kind = 'a-member' and trim(new.fields ->> 'name') is not old.fields ->> 'name' begin
  select raise(abort, 'an agent doesn''t name members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you name only yourself') where old.key is not (select member from asks where who = old.who);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.fields ->> 'name') and id <> old.key);
  update member set name = trim(new.fields ->> 'name') where id = old.key;
end;
CREATE TRIGGER replace_member_link instead of update on doc_members
when old.kind = 'a-member' and new.fields ->> 'path' is not old.fields ->> 'path' begin
  select raise(abort, 'you replace only your own link, or one you gave') where old.fields ->> 'path' is null;
  select raise(abort, 'the first link is ROOT_TOKEN') where old.fields ->> 'by' is null;
  delete from member_link where who = old.key and label is null;
  insert into member_link (token, who) values (seal(lower(hex(randomblob(16)))), old.key);
  delete from member_session where member = old.key;
end;
CREATE TRIGGER remove_member instead of delete on doc_members
when old.kind = 'a-member' begin
  select raise(abort, 'an agent doesn''t remove members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you remove only those you invited') where not old.fields ->> 'yours';
  update member set inviter = (select inviter from member where id = old.key) where inviter = old.key;
  delete from member_link where who = old.key;
  delete from member where id = old.key;
end;
CREATE TRIGGER agent_link instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-link' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'links are a person''s to give') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  insert into member_link (token, who, label, until)
    values (seal(lower(hex(randomblob(16)))), new.who, coalesce(trim(new.fields ->> 'name'), ''), new.fields ->> 'until');
end;
CREATE TRIGGER name_link instead of update on doc_members
when old.kind = 'a-link' and coalesce(trim(new.fields ->> 'name'), '') is not old.fields ->> 'name' begin
  update member_link set label = coalesce(trim(new.fields ->> 'name'), '') where id = old.key;
end;
CREATE TRIGGER end_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'until' is not old.fields ->> 'until' begin
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  update member_link set until = new.fields ->> 'until' where id = old.key;
end;
CREATE TRIGGER replace_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'path' is not old.fields ->> 'path' begin
  insert into member_link (token, who, label, until)
    select seal(lower(hex(randomblob(16)))), who, coalesce(trim(new.fields ->> 'name'), ''), new.fields ->> 'until'
    from member_link where id = old.key;
  delete from member_link where id = old.key;
end;
CREATE TRIGGER drop_link instead of delete on doc_members
when old.kind = 'a-link' begin
  delete from member_link where id = old.key;
end;
CREATE INDEX link_who on member_link (who);
CREATE INDEX member_inviter on member (inviter);
CREATE UNIQUE INDEX link_own on member_link (who) where label is null;
CREATE INDEX link_agent on member_link ('agent/' || id) where label is not null;
CREATE INDEX member_session_member on member_session (member);
CREATE INDEX deck_maker on deck (maker);
CREATE INDEX card_deck on card (deck);
CREATE INDEX card_day_start on card (day, start);
CREATE INDEX kept_file_who on kept_file (who);
COMMIT;
