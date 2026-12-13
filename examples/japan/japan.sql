-- Japan: travel card decks, day timelines, and interactive maps.
-- One doc per deck (`deck/<id>`) powers Deck, Timeline and Map views over the same elements.
-- A rule a row must keep is on its table, named in the words a refusal says.
create table if not exists deck (
  id integer primary key,
  name constraint "a deck needs a name" check (name is not null and trim(name) <> ''),
  place,
  day constraint "a day is YYYY-MM-DD" check (day is null or day glob '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  summary,
  maker integer references member,
  -- pocket link for carrying a deck on a phone with no sign-in, kept sealed as a member's is
  token unique default (seal(lower(hex(randomblob(16)))))
);

create table if not exists card (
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

create index if not exists deck_maker on deck (maker);
create index if not exists card_deck on card (deck);
create index if not exists card_day_start on card (day, start);

drop view if exists link;
drop view if exists deck_legs;
drop view if exists deck_stats;
drop view if exists card_view;
drop view if exists deck_reader;
drop trigger if exists member_leaves;

-- A who is a bearer: a member's own link, a member's agent link, or a deck's pocket link (not a member).
create view link (token, who, label) as
select token, who, label from member_links
union all
select token, 'deck/' || id, null from deck;

-- Consecutive planned cards with coordinates, to compute each deck's route distance in km.
create view deck_legs (deck, km) as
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

-- Live summary for each deck: stops, options, visited, total planned minutes, route km, cover picture.
create view deck_stats (id, name, place, day, summary, stops, options, visited, mins, km, cover, cover_file, token) as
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

-- Each card with computed sequence number (among planned cards) and end time (`HH:MM`).
create view card_view (id, deck, seq, name, mode, day, start, end, mins, lat, lng, area, notes, photo, credit, url, file, opt, done) as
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

-- Who reads each deck: every member/agent (`deck/<id>`, editable), and the pocket link (`deck`, read-only).
create view deck_reader (who, doc, deck, edit, path_ok) as
select a.who, 'deck/' || d.id, d.id, 1, not a.agent from asks a join deck d
union all
select 'deck/' || d.id, 'deck', d.id, 0, 0 from deck d;

-- Doc 1: `decks` — all travel decks, ordered by date then id.
create view doc_decks (who, doc, kind, key, fields) as
select * from (
  select a.who, 'decks', 'a-deck', d.id,
    json_object('name', d.name, 'place', d.place, 'day', d.day, 'summary', d.summary,
      'stops', d.stops, 'options', d.options, 'visited', d.visited, 'mins', d.mins, 'km', d.km,
      'cover', d.cover, 'file', d.cover_file)
  from asks a join deck_stats d
  order by coalesce(d.day, '9999-99-99'), d.id
);

-- Doc 2: `deck/<id>` (members & agents) and `deck` (pocket link) — the deck header + all its cards.
create view doc_deck (who, doc, kind, key, fields) as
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

-- Doc 3: `calendar` — whole-trip chronological schedule of planned stops across every deck.
create view doc_calendar (who, doc, kind, key, fields) as
select * from (
  select a.who, 'calendar', 'a-plan', c.id,
    json_object('deck', d.id, 'deck_name', d.name, 'place', d.place, 'seq', c.seq,
      'name', c.name, 'mode', c.mode, 'day', c.day, 'start', c.start, 'end', c.end,
      'mins', c.mins, 'area', c.area, 'lat', c.lat, 'lng', c.lng, 'done', c.done)
  from asks a join card_view c on c.opt = 0 join deck d on d.id = c.deck
  order by coalesce(c.day, '9999-99-99'), coalesce(c.start, '99:99'), d.id, c.id
);

-- Doc 4: `skill` — dynamic context for an AI agent at the door, naming the current decks.
create view doc_skill (who, doc, kind, key, fields) as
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

-- Member removal passes their decks up to their inviter.
create trigger member_leaves before delete on member begin
  update deck set maker = old.inviter where maker = old.id;
end;

-- Writes to `decks`: add a new deck.
create trigger add_deck instead of insert on doc_decks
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

-- Writes to `deck/<id>`: edit or delete the deck itself (members & agents alone; pocket link is read-only).
create trigger edit_deck instead of update on doc_deck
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

create trigger drop_deck instead of delete on doc_deck
when old.kind = 'the-deck' and old.fields ->> 'edit' = 1 begin
  delete from deck where id = old.key;
end;

-- Writes to `deck/<id>`: add, edit, or remove a card.
create trigger add_card instead of insert on doc_deck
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

create trigger edit_card instead of update on doc_deck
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

create trigger drop_card instead of delete on doc_deck
when old.kind = 'a-card' and old.fields ->> 'edit' = 1 begin
  delete from card where id = old.key;
end;
