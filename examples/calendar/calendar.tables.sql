-- Tables and indexes for the Calendar example (todo 306).
-- Run once at startup via `forward(db)` in `server.ts`.

create table if not exists calendar (
  id integer primary key,
  owner integer not null references member on delete cascade,
  name text constraint "a calendar needs a name" check (name is not null and trim(name) <> ''),
  colour integer not null default 1 constraint "a calendar colour is 1 to 6" check (colour is not null and colour between 1 and 6),
  created text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

create table if not exists calendar_share (
  calendar integer not null references calendar on delete cascade,
  member integer not null references member on delete cascade,
  role text not null default 'view' constraint "a share role is view or edit" check (role is not null and role in ('view', 'edit')),
  primary key (calendar, member)
);

create table if not exists event (
  id integer primary key,
  calendar integer not null references calendar on delete cascade,
  title text constraint "an event needs a title" check (title is not null and trim(title) <> ''),
  starts text constraint "start time must be a real YYYY-MM-DDTHH:MM" check (
    starts is not null and length(starts) = 16
    and coalesce(strftime('%Y-%m-%dT%H:%M', starts) = starts, 0) = 1
    and substr(starts, 12, 2) between '00' and '23'
  ),
  ends text constraint "end time must be a real YYYY-MM-DDTHH:MM" check (
    ends is not null and length(ends) = 16
    and coalesce(strftime('%Y-%m-%dT%H:%M', ends) = ends, 0) = 1
    and substr(ends, 12, 2) between '00' and '23'
  ),
  location text not null default '',
  notes text not null default '',
  constraint "an event can't end before it starts" check (ends >= starts)
);

create table if not exists tab_window (
  id text primary key constraint "a tab id needs words and no /" check (
    id is not null and trim(id) <> '' and id not glob '*/*'
  ),
  owner integer not null references member on delete cascade,
  mode text not null default 'month' constraint "mode is month, week or agenda" check (
    mode is not null and mode in ('month', 'week', 'agenda')
  ),
  anchor text not null default (date('now')) constraint "anchor must be a real YYYY-MM-DD" check (
    anchor is not null and length(anchor) = 10
    and coalesce(strftime('%Y-%m-%d', anchor) = anchor, 0) = 1
  ),
  calendar integer references calendar on delete set null,
  q text not null default '',
  cursor_starts text not null default '',
  cursor_id integer not null default 0 constraint "cursor id must be zero or more" check (
    cursor_id is not null and cursor_id >= 0
  ),
  page_size integer not null default 25 constraint "page size is 1 to 100" check (
    page_size is not null and page_size between 1 and 100
  ),
  seen text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

create index if not exists calendar_owner on calendar (owner);
create index if not exists calendar_share_member on calendar_share (member, calendar);
create index if not exists event_starts_id on event (starts, id);
create index if not exists event_calendar_starts_id on event (calendar, starts, id);
create index if not exists tab_window_owner on tab_window (owner);
