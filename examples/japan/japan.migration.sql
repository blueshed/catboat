-- Japan, as one migration: its tables, who sees what (the views), and what a write means (the triggers). It is run once on
-- a store and never changed: a change is another migration, after it.
-- One doc per deck (`deck/<id>`) powers Deck, Timeline and Map views over the same elements.

-- A rule a row must keep is on its table, named in the words a refusal says.
create table deck (
  id integer primary key,
  name constraint "a deck needs a name" check (name is not null and trim(name) <> ''),
  place,
  day constraint "a day is a real one, as YYYY-MM-DD" check (
    day is null or (length(day) = 10 and coalesce(date(day, '+0 days') = day, false))
  ),
  summary,
  maker integer references member,
  -- pocket link for carrying a deck on a phone with no sign-in, encrypted where LINK_KEY is set
  token unique default (encrypt(lower(hex(randomblob(16)))))
);

create table card (
  id integer primary key,
  deck integer not null references deck on delete cascade,
  name constraint "a card needs a name" check (name is not null and trim(name) <> ''),
  mode not null default 'see'
    constraint "mode is see, bike, walk, ferry, train, eat or stay"
    check (mode in ('see', 'bike', 'walk', 'ferry', 'train', 'eat', 'stay')),
  day constraint "a day is a real one, as YYYY-MM-DD" check (
    day is null or (length(day) = 10 and coalesce(date(day, '+0 days') = day, false))
  ),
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

create index deck_maker on deck (maker);
create index card_deck on card (deck);
create index card_day_start on card (day, start);

-- A who is a bearer: a member's own link, a member's agent link, or a deck's pocket link (not a member).
create view link (token, who, agent) as
select token, who, agent from member_links
union all
select token, 'deck/' || id, 0 from deck;

-- Each card in its place: by its day (the deck's, where it says none), then its time, those with none last.
create view card_place (id, deck, opt, day, place) as
select c.id, c.deck, c.opt, coalesce(c.day, d.day),
  row_number() over (partition by c.deck, c.opt
    order by coalesce(c.day, d.day, '9999-99-99'), coalesce(c.start, '99:99'), c.id)
from card c join deck d on d.id = c.deck;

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
  select c.deck, lat, lng,
    lag(lat) over (partition by c.deck order by p.place) prev_lat,
    lag(lng) over (partition by c.deck order by p.place) prev_lng
  from card c join card_place p on p.id = c.id
  where c.opt = 0 and lat is not null and lng is not null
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
  (select c.photo from card c join card_place p on p.id = c.id where c.deck = d.id and c.photo is not null order by c.opt, p.place limit 1),
  (select c.file from card c join card_place p on p.id = c.id where c.deck = d.id and c.file is not null order by c.opt, p.place limit 1),
  d.token
from deck d;

-- Each card with computed sequence number (among planned cards) and end time (`HH:MM`).
create view card_view (id, deck, seq, name, mode, day, start, end, mins, lat, lng, area, notes, photo, credit, url, file, opt, done) as
select c.id, c.deck,
  iif(c.opt = 0, p.place, null), c.name, c.mode, p.day, c.start,
  case when c.start is not null then
    printf('%02d:%02d',
      ((cast(substr(c.start, 1, 2) as integer) * 60 + cast(substr(c.start, 4, 2) as integer) + c.mins) % 1440) / 60,
      ((cast(substr(c.start, 1, 2) as integer) * 60 + cast(substr(c.start, 4, 2) as integer) + c.mins) % 1440) % 60)
  else null end,
  c.mins, c.lat, c.lng, c.area, c.notes, c.photo, c.credit, c.url, c.file, c.opt, c.done
from card c join card_place p on p.id = c.id;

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
    'edit', r.edit, 'path', iif(r.path_ok, '/deck?link=' || decrypt(d.token), null))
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

-- Doc 4: `instructions` — dynamic context for an AI agent at the door, naming the current decks.
create view doc_instructions (who, doc, kind, key, fields) as
select a.who, 'instructions', 'a-word', 1, json_object('text',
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
    nullif(trim(new.fields ->> 'place'), ''),
    nullif(trim(new.fields ->> 'day'), ''),
    nullif(trim(new.fields ->> 'summary'), ''),
    (select member from asks where who = new.who),
    encrypt(lower(hex(randomblob(16))))
  );
end;

-- Writes to `deck/<id>`: edit or delete the deck itself (members & agents alone; pocket link is read-only).
create trigger edit_deck instead of update on doc_deck
when old.kind = 'the-deck' and old.fields ->> 'edit' = 1 begin
  update deck set
    name = trim(new.fields ->> 'name'),
    place = nullif(trim(new.fields ->> 'place'), ''),
    day = nullif(trim(new.fields ->> 'day'), ''),
    summary = nullif(trim(new.fields ->> 'summary'), '')
  where id = old.key and (
    name is not trim(new.fields ->> 'name')
    or place is not nullif(trim(new.fields ->> 'place'), '')
    or day is not nullif(trim(new.fields ->> 'day'), '')
    or summary is not nullif(trim(new.fields ->> 'summary'), '')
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
    coalesce(nullif(trim(new.fields ->> 'mode'), ''), 'see'),
    nullif(trim(new.fields ->> 'day'), ''),
    nullif(trim(new.fields ->> 'start'), ''),
    coalesce(new.fields ->> 'mins', 60),
    new.fields ->> 'lat',
    new.fields ->> 'lng',
    nullif(trim(new.fields ->> 'area'), ''),
    nullif(trim(new.fields ->> 'notes'), ''),
    nullif(trim(new.fields ->> 'photo'), ''),
    nullif(trim(new.fields ->> 'credit'), ''),
    nullif(trim(new.fields ->> 'url'), ''),
    nullif(trim(new.fields ->> 'file'), ''),
    coalesce(new.fields ->> 'opt', 0),
    coalesce(new.fields ->> 'done', 0)
  from deck_reader r where r.who = new.who and r.doc = new.doc and r.edit = 1;
end;

-- What a card must have, said to be nothing, is written as '', which the table's own words refuse. A card with no day of
-- its own says its deck's, and has none still where its day is as it was.
create trigger edit_card instead of update on doc_deck
when old.kind = 'a-card' and old.fields ->> 'edit' = 1 begin
  update card set
    name = trim(new.fields ->> 'name'),
    mode = coalesce(new.fields ->> 'mode', ''),
    day = iif(new.fields ->> 'day' is old.fields ->> 'day', day, nullif(trim(new.fields ->> 'day'), '')),
    start = nullif(trim(new.fields ->> 'start'), ''),
    mins = coalesce(new.fields ->> 'mins', ''),
    lat = new.fields ->> 'lat',
    lng = new.fields ->> 'lng',
    area = nullif(trim(new.fields ->> 'area'), ''),
    notes = nullif(trim(new.fields ->> 'notes'), ''),
    photo = nullif(trim(new.fields ->> 'photo'), ''),
    credit = nullif(trim(new.fields ->> 'credit'), ''),
    url = nullif(trim(new.fields ->> 'url'), ''),
    file = nullif(trim(new.fields ->> 'file'), ''),
    opt = coalesce(new.fields ->> 'opt', ''),
    done = coalesce(new.fields ->> 'done', '')
  where id = old.key and (
    name is not trim(new.fields ->> 'name')
    or mode is not new.fields ->> 'mode'
    or new.fields ->> 'day' is not old.fields ->> 'day'
    or start is not nullif(trim(new.fields ->> 'start'), '')
    or mins is not new.fields ->> 'mins'
    or lat is not new.fields ->> 'lat'
    or lng is not new.fields ->> 'lng'
    or area is not nullif(trim(new.fields ->> 'area'), '')
    or notes is not nullif(trim(new.fields ->> 'notes'), '')
    or photo is not nullif(trim(new.fields ->> 'photo'), '')
    or credit is not nullif(trim(new.fields ->> 'credit'), '')
    or url is not nullif(trim(new.fields ->> 'url'), '')
    or file is not nullif(trim(new.fields ->> 'file'), '')
    or opt is not new.fields ->> 'opt'
    or done is not new.fields ->> 'done'
  );
end;

create trigger drop_card instead of delete on doc_deck
when old.kind = 'a-card' and old.fields ->> 'edit' = 1 begin
  delete from card where id = old.key;
end;

-- Writes to `calendar`: move a planned stop to another day/start time or resize its duration.
create trigger edit_plan instead of update on doc_calendar begin
  update card set
    day = iif(new.fields ->> 'day' is old.fields ->> 'day', day, nullif(trim(new.fields ->> 'day'), '')),
    start = nullif(trim(new.fields ->> 'start'), ''),
    mins = coalesce(new.fields ->> 'mins', '')
  where id = old.key and (
    new.fields ->> 'day' is not old.fields ->> 'day'
    or new.fields ->> 'start' is not old.fields ->> 'start'
    or new.fields ->> 'mins' is not old.fields ->> 'mins'
  );
end;
