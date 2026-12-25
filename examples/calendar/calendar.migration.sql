-- Calendar, as one migration: its tables, who sees what (the views), and what a write means (the triggers). It is run once on
-- a store and never changed: a change is another migration, after it.
-- Who's in, and their links, are catboat's (`members`): `member` and `asks` are its.

-- A rule a row must keep is on its table, named in the words a refusal says.
create table calendar (
  id integer primary key,
  owner integer not null references member on delete cascade,
  name text constraint "a calendar needs a name" check (name is not null and trim(name) <> ''),
  colour integer constraint "a calendar colour is 1 to 6" check (colour is not null and colour between 1 and 6)
);

create table calendar_share (
  calendar integer not null references calendar on delete cascade,
  member integer not null references member on delete cascade,
  role text constraint "a share role is view or edit" check (role is not null and role in ('view', 'edit')),
  primary key (calendar, member)
);

-- A time is as the page's own field for one gives it (`2027-01-15T09:00`). `+0 days` has SQLite work it out, so that the
-- 31st of February comes out as another day than it went in.
create table event (
  id integer primary key,
  calendar integer not null references calendar on delete cascade,
  title text constraint "an event needs a title" check (title is not null and trim(title) <> ''),
  starts text constraint "start time must be a real YYYY-MM-DDTHH:MM" check (
    length(starts) = 16 and coalesce(strftime('%Y-%m-%dT%H:%M', starts, '+0 days') = starts, false)
  ),
  ends text constraint "end time must be a real YYYY-MM-DDTHH:MM" check (
    length(ends) = 16 and coalesce(strftime('%Y-%m-%dT%H:%M', ends, '+0 days') = ends, false)
  ),
  location text not null default '',
  notes text not null default '',
  constraint "an event can't end before it starts" check (ends >= starts)
);

-- Where each tab of a member's looks: by month, week or agenda, from which day, and for what.
create table tab_window (
  id integer primary key,
  owner integer not null references member on delete cascade,
  tab text not null,
  mode text constraint "mode is month, week or agenda" check (mode is not null and mode in ('month', 'week', 'agenda')),
  anchor text constraint "anchor must be a real YYYY-MM-DD" check (
    length(anchor) = 10 and coalesce(date(anchor, '+0 days') = anchor, false)
  ),
  calendar integer references calendar on delete set null,
  q text not null default '',
  -- where the agenda's page begins: when its first event starts, and its id (`2027-01-15T09:00|42`); '' is at the anchor
  page text not null default '',
  seen text not null,
  unique (owner, tab)
);

-- What the views join by, and an agenda is read in order by
create index calendar_owner on calendar (owner);
create index calendar_share_member on calendar_share (member);
create index event_calendar_starts on event (calendar, starts, id);

-- The calendars a member can read: their own, and those shared with them, which they may be let write in too.
create view readable (member, calendar, mine, can_edit) as
select owner, id, 1, 1 from calendar
union all
select member, calendar, 0, role = 'edit' from calendar_share;

-- What a tab looks for: the events of the calendars its member can read, or of the one chosen, with the words in `q`.
create view found (win, id, starts, ends) as
select w.id, e.id, e.starts, e.ends
  from tab_window w
  join readable r on r.member = w.owner and (w.calendar is null or r.calendar = w.calendar)
  join event e on e.calendar = r.calendar
  where instr(lower(e.title || ' ' || e.location), lower(w.q));

-- A page of the agenda: 25 events (`n` is 0 to 24), and the one the next page begins with. An event is come to by when it
-- starts and its id, and not by counting those before it, so none is missed or shown twice when others are added.
-- (`json_each` gives each window a limit of its own, which SQLite can't do in a join.)
create view agenda (win, n, event) as
select w.id, page.key, page.value
  from tab_window w
  cross join json_each((
    select json_group_array(id) from (
      select f.id from found f
      where f.win = w.id
        and (f.starts, f.id) >= (iif(w.page = '', w.anchor, substr(w.page, 1, 16)), cast(substr(w.page, 18) as integer))
      order by f.starts, f.id
      limit 26
    )
  )) page
  where w.mode = 'agenda';

-- An event as someone who can read its calendar has it.
create view an_event (member, id, fields) as
select r.member, e.id, json_object(
    'calendar', e.calendar,
    'calendar_name', c.name,
    'colour', c.colour,
    'title', e.title,
    'starts', e.starts,
    'ends', e.ends,
    'location', e.location,
    'notes', e.notes,
    'can_edit', r.can_edit
  )
  from event e
  join calendar c on c.id = e.calendar
  join readable r on r.calendar = c.id;

-- `calendars`: those I can read, and whom I share mine with.
create view doc_calendars (who, doc, kind, key, fields, sort) as
select a.who, 'calendars', 'a-calendar', c.id, json_object(
    'name', c.name,
    'colour', c.colour,
    'owner_name', m.name,
    'mine', r.mine,
    'can_edit', r.can_edit,
    'shared_count', (select count(*) from calendar_share s where s.calendar = c.id),
    'event_count', (select count(*) from event e where e.calendar = c.id)
  ), '0 ' || printf('%010d', c.id)
  from asks a
  join readable r on r.member = a.member
  join calendar c on c.id = r.calendar
  join member m on m.id = c.owner
union all
select a.who, 'calendars', 'a-share', s.calendar || ':' || s.member, json_object(
    'calendar', s.calendar,
    'calendar_name', c.name,
    'member', s.member,
    'name', m.name,
    'role', s.role
  ), '1 ' || printf('%010d %010d', s.calendar, s.member)
  from asks a
  join calendar c on c.owner = a.member
  join calendar_share s on s.calendar = c.id
  join member m on m.id = s.member;

-- `window/<tab>`: where one of my tabs looks, and what it shows there: what is on in the whole weeks of its month, or in its
-- week, Monday to Sunday; or a page of its agenda. (`cross join` has SQLite take the page first, and then its events.)
create view doc_window (who, doc, kind, key, fields, sort) as
select a.who, 'window/' || w.tab, 'the-window', w.tab, json_object(
    'mode', w.mode,
    'anchor', w.anchor,
    'calendar', w.calendar,
    'q', w.q,
    'page', w.page,
    'next_page', (
      select e.starts || '|' || e.id from agenda p join event e on e.id = p.event where p.win = w.id and p.n = 25
    )
  ), '0'
  from asks a join tab_window w on w.owner = a.member
union all
select a.who, 'window/' || w.tab, 'an-event', f.id, e.fields, '1 ' || f.starts || '|' || printf('%010d', f.id)
  from asks a
  join tab_window w on w.owner = a.member
  join found f on f.win = w.id
    and f.starts < iif(w.mode = 'month', date(w.anchor, 'start of month', '+1 month', 'weekday 1'), date(w.anchor, '+1 day', 'weekday 1'))
    and f.ends >= iif(w.mode = 'month', date(w.anchor, 'start of month', '-6 days', 'weekday 1'), date(w.anchor, '-6 days', 'weekday 1'))
  join an_event e on e.id = f.id and e.member = a.member
  where w.mode in ('month', 'week')
union all
select a.who, 'window/' || w.tab, 'an-event', e.id, e.fields, '1 ' || printf('%02d', p.n)
  from asks a
  join tab_window w on w.owner = a.member
  join agenda p on p.win = w.id and p.n < 25
  cross join an_event e on e.id = p.event and e.member = a.member;

-- `event/<id>`: one event, by itself.
create view doc_event (who, doc, kind, key, fields) as
select a.who, 'event/' || e.id, 'the-event', e.id, e.fields from asks a join an_event e on e.member = a.member;

-- What a write to a doc means beneath it. A row that is already as it is asked to be is left alone, so that a write which
-- changes nothing is known to.

-- Calendars: anyone makes one, and its owner alone changes it.
create trigger add_calendar instead of insert on doc_calendars when new.doc = 'calendars' and new.kind = 'a-calendar' begin
  insert into calendar (owner, name, colour)
    select member, trim(new.fields ->> 'name'), coalesce(new.fields ->> 'colour', 1) from asks where who = new.who;
end;

create trigger edit_calendar instead of update on doc_calendars when old.kind = 'a-calendar' begin
  select raise(abort, 'only the owner changes a calendar') where not old.fields ->> 'mine';
  update calendar set name = trim(new.fields ->> 'name'), colour = new.fields ->> 'colour'
    where id = old.key and (name is not trim(new.fields ->> 'name') or colour is not new.fields ->> 'colour');
end;

create trigger drop_calendar instead of delete on doc_calendars when old.kind = 'a-calendar' begin
  select raise(abort, 'only the owner deletes a calendar') where not old.fields ->> 'mine';
  delete from calendar where id = old.key;
end;

-- Sharing is the owner's, by a member's name. Nobody else sees the shares, to change one or take it away.
create trigger add_share instead of insert on doc_calendars when new.doc = 'calendars' and new.kind = 'a-share' begin
  select raise(abort, 'only the owner shares a calendar')
    where not exists (
      select 1 from calendar c join asks a on a.member = c.owner
      where c.id = new.fields ->> 'calendar' and a.who = new.who
    );
  select case count(*)
      when 0 then raise(abort, 'nobody of that name is in')
      when 1 then null
      else raise(abort, 'more than one member has that name')
    end
    from member where lower(name) = lower(trim(new.fields ->> 'name')) and not agent;
  select raise(abort, iif(r.mine, 'you already own that calendar', 'already shared with them'))
    from member m join readable r on r.member = m.id
    where lower(m.name) = lower(trim(new.fields ->> 'name')) and not m.agent and r.calendar = new.fields ->> 'calendar';
  insert into calendar_share (calendar, member, role)
    select new.fields ->> 'calendar', id, coalesce(new.fields ->> 'role', 'view')
    from member where lower(name) = lower(trim(new.fields ->> 'name')) and not agent;
end;

create trigger edit_share instead of update on doc_calendars when old.kind = 'a-share' begin
  update calendar_share set role = new.fields ->> 'role'
    where calendar = old.fields ->> 'calendar' and member = old.fields ->> 'member' and role is not new.fields ->> 'role';
end;

create trigger drop_share instead of delete on doc_calendars when old.kind = 'a-share' begin
  delete from calendar_share where calendar = old.fields ->> 'calendar' and member = old.fields ->> 'member';
end;

-- Windows. A page loaded again asks for the window it has, which is kept as it was left. One not seen for 30 days goes.
create trigger open_window instead of insert on doc_window when new.doc glob 'window/?*' and new.kind = 'the-window' begin
  delete from tab_window where seen < date('now', '-30 days');
  insert into tab_window (owner, tab, mode, anchor, calendar, q, seen)
    select member, substr(new.doc, 8), coalesce(new.fields ->> 'mode', 'month'),
      coalesce(new.fields ->> 'anchor', date('now')), new.fields ->> 'calendar', coalesce(new.fields ->> 'q', ''), date('now')
    from asks where who = new.who
    on conflict (owner, tab) do update set seen = excluded.seen;
end;

-- To look somewhere else begins at the first page there.
create trigger edit_window instead of update on doc_window when old.kind = 'the-window' begin
  update tab_window set mode = new.fields ->> 'mode', anchor = new.fields ->> 'anchor',
      calendar = new.fields ->> 'calendar', q = coalesce(new.fields ->> 'q', ''), page = ''
    where tab = old.key and owner = (select member from asks where who = old.who)
      and (mode is not new.fields ->> 'mode' or anchor is not new.fields ->> 'anchor'
        or calendar is not new.fields ->> 'calendar' or q is not coalesce(new.fields ->> 'q', ''));
  update tab_window set page = coalesce(new.fields ->> 'page', '')
    where tab = old.key and owner = (select member from asks where who = old.who)
      and new.fields ->> 'page' is not old.fields ->> 'page';
end;

-- Events are added in a window, by whoever may write in the calendar they go in.
create trigger add_event instead of insert on doc_window when new.kind = 'an-event' begin
  select raise(abort, 'you cannot add events to that calendar')
    where not exists (
      select 1 from asks a join readable r on r.member = a.member
      where a.who = new.who and r.calendar = new.fields ->> 'calendar' and r.can_edit
    );
  insert into event (calendar, title, starts, ends, location, notes) values (
    new.fields ->> 'calendar', trim(new.fields ->> 'title'), new.fields ->> 'starts',
    coalesce(new.fields ->> 'ends', new.fields ->> 'starts'),
    coalesce(new.fields ->> 'location', ''), coalesce(new.fields ->> 'notes', '')
  );
end;

-- One moved in a window is written to its own doc, whose rules are then the only ones.
create trigger move_event instead of update on doc_window when old.kind = 'an-event' begin
  update doc_event set fields = json_patch(fields, new.fields) where who = old.who and doc = 'event/' || old.key;
end;

create trigger edit_event instead of update on doc_event begin
  select raise(abort, 'you cannot edit events on that calendar') where not old.fields ->> 'can_edit';
  select raise(abort, 'you cannot move events into that calendar')
    where not exists (
      select 1 from asks a join readable r on r.member = a.member
      where a.who = old.who and r.calendar = new.fields ->> 'calendar' and r.can_edit
    );
  update event set
    calendar = new.fields ->> 'calendar', title = trim(new.fields ->> 'title'),
    starts = new.fields ->> 'starts', ends = new.fields ->> 'ends',
    location = coalesce(new.fields ->> 'location', ''), notes = coalesce(new.fields ->> 'notes', '')
  where id = old.key and (
    calendar is not new.fields ->> 'calendar' or title is not trim(new.fields ->> 'title')
    or starts is not new.fields ->> 'starts' or ends is not new.fields ->> 'ends'
    or location is not coalesce(new.fields ->> 'location', '') or notes is not coalesce(new.fields ->> 'notes', '')
  );
end;

create trigger drop_event instead of delete on doc_event begin
  select raise(abort, 'you cannot delete events on that calendar') where not old.fields ->> 'can_edit';
  delete from event where id = old.key;
end;
