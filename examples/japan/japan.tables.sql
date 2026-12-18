-- Japan's tables and indexes, created once by `examples/japan/server.ts` (and `examples/assemblies/japan.ts`).
-- A rule a row must keep is on its table, named in the words a refusal says.
create table if not exists deck (
  id integer primary key,
  name constraint "a deck needs a name" check (name is not null and trim(name) <> ''),
  place,
  day constraint "a day is YYYY-MM-DD" check (day is null or day glob '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  summary,
  maker integer references member,
  -- pocket link for carrying a deck on a phone with no sign-in, encrypted where LINK_KEY is set
  token unique default (encrypt(lower(hex(randomblob(16)))))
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
