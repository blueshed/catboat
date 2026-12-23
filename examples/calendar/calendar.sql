-- Calendar views and triggers (remade at every start): private and shared calendars, per-tab month/week/agenda
-- windows (`window/<tab>`), live cross-boundary moves, and keyset cursor paging `((starts, id) > (?, ?))`.

-- Every calendar a member can read: owned (editable) or shared with them (`view` or `edit`).
create view visible_calendar (member, id, name, colour, owner, owner_name, mine, can_edit) as
select c.owner, c.id, c.name, c.colour, c.owner, m.name, 1, 1
  from calendar c join member m on m.id = c.owner
union all
select s.member, c.id, c.name, c.colour, c.owner, m.name, 0, iif(s.role = 'edit', 1, 0)
  from calendar_share s
  join calendar c on c.id = s.calendar
  join member m on m.id = c.owner;

-- Per-tab window state with derived `[range_start, range_end)` bounds (full Monday-to-Sunday grid for `month`,
-- matching `monthCells()`) and agenda keyset lower bound.
create view window_range (id, owner, mode, anchor, range_start, range_end, bound_starts, calendar, q, cursor_starts, cursor_id, page_size) as
select w.id, w.owner, w.mode, w.anchor,
  case w.mode
    when 'month' then date(
      w.anchor, 'start of month',
      '-' || ((cast(strftime('%w', date(w.anchor, 'start of month')) as integer) + 6) % 7) || ' days'
    ) || 'T00:00'
    when 'week' then date(w.anchor, '-' || ((cast(strftime('%w', w.anchor) as integer) + 6) % 7) || ' days') || 'T00:00'
    else coalesce(nullif(w.cursor_starts, ''), w.anchor || 'T00:00')
  end,
  case w.mode
    when 'month' then date(
      date(w.anchor, 'start of month', '+1 month', '-1 day'),
      '+' || (7 - ((cast(strftime('%w', date(w.anchor, 'start of month', '+1 month', '-1 day')) as integer) + 6) % 7)) || ' days'
    ) || 'T00:00'
    when 'week' then date(w.anchor, '-' || ((cast(strftime('%w', w.anchor) as integer) + 6) % 7) || ' days', '+7 days') || 'T00:00'
    else ''
  end,
  coalesce(nullif(w.cursor_starts, ''), w.anchor || 'T00:00'),
  w.calendar, w.q, w.cursor_starts, w.cursor_id, w.page_size
from tab_window w;

-- Calendars doc: visible calendars (owned + shared) and share rows for calendars you own.
create view doc_calendars (who, doc, kind, key, fields, sort) as
select a.who, 'calendars', 'a-calendar', vc.id, json_object(
    'name', vc.name,
    'colour', vc.colour,
    'owner', vc.owner,
    'owner_name', vc.owner_name,
    'mine', vc.mine,
    'can_edit', vc.can_edit,
    'shared_count', (select count(*) from calendar_share s where s.calendar = vc.id),
    'event_count', (select count(*) from event e where e.calendar = vc.id)
  ), '0 ' || printf('%010d', vc.id)
  from asks a join visible_calendar vc on vc.member = a.member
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

create trigger add_calendar instead of insert on doc_calendars
when new.doc = 'calendars' and new.kind = 'a-calendar'
  and exists (select 1 from asks where who = new.who) begin
  insert into calendar (owner, name, colour)
    select a.member, trim(new.fields ->> 'name'), coalesce(cast(new.fields ->> 'colour' as integer), 1)
    from asks a where a.who = new.who;
end;

create trigger edit_calendar instead of update on doc_calendars
when old.kind = 'a-calendar'
  and (new.fields ->> 'name' is not old.fields ->> 'name'
    or cast(new.fields ->> 'colour' as integer) is not cast(old.fields ->> 'colour' as integer)) begin
  select raise(abort, 'only the owner changes a calendar')
    where not exists (select 1 from calendar c join asks a on a.who = old.who where c.id = old.key and c.owner = a.member);
  update calendar set
    name = trim(new.fields ->> 'name'),
    colour = coalesce(cast(new.fields ->> 'colour' as integer), colour)
  where id = old.key
    and (name is not trim(new.fields ->> 'name')
      or colour is not coalesce(cast(new.fields ->> 'colour' as integer), colour));
end;

create trigger drop_calendar instead of delete on doc_calendars
when old.kind = 'a-calendar' begin
  select raise(abort, 'only the owner deletes a calendar')
    where not exists (select 1 from calendar c join asks a on a.who = old.who where c.id = old.key and c.owner = a.member);
  delete from calendar where id = old.key;
end;

create trigger add_share instead of insert on doc_calendars
when new.doc = 'calendars' and new.kind = 'a-share'
  and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'only the owner shares a calendar')
    where not exists (
      select 1 from calendar c join asks a on a.who = new.who
      where c.id = cast(new.fields ->> 'calendar' as integer) and c.owner = a.member
    );
  select raise(abort, 'nobody of that name is in')
    where not exists (
      select 1 from member m
      where not m.agent
        and (
          (nullif(cast(new.fields ->> 'member' as integer), 0) is not null and m.id = cast(new.fields ->> 'member' as integer))
          or (nullif(cast(new.fields ->> 'member' as integer), 0) is null and lower(m.name) = lower(trim(new.fields ->> 'name')))
        )
    );
  select raise(abort, 'more than one member has that name')
    where nullif(cast(new.fields ->> 'member' as integer), 0) is null
      and (
        select count(*) from member m
        where not m.agent and lower(m.name) = lower(trim(new.fields ->> 'name'))
      ) > 1;
  select raise(abort, 'you already own that calendar')
    where exists (
      select 1 from member m join asks a on a.who = new.who
      where m.id = a.member
        and (
          (nullif(cast(new.fields ->> 'member' as integer), 0) is not null and m.id = cast(new.fields ->> 'member' as integer))
          or (nullif(cast(new.fields ->> 'member' as integer), 0) is null and lower(m.name) = lower(trim(new.fields ->> 'name')))
        )
    );
  select raise(abort, 'already shared with them')
    where exists (
      select 1 from calendar_share s join member m on m.id = s.member
      where s.calendar = cast(new.fields ->> 'calendar' as integer)
        and (
          (nullif(cast(new.fields ->> 'member' as integer), 0) is not null and m.id = cast(new.fields ->> 'member' as integer))
          or (nullif(cast(new.fields ->> 'member' as integer), 0) is null and lower(m.name) = lower(trim(new.fields ->> 'name')))
        )
    );
  insert into calendar_share (calendar, member, role)
    select cast(new.fields ->> 'calendar' as integer), m.id, coalesce(nullif(trim(new.fields ->> 'role'), ''), 'view')
    from member m
    where not m.agent
      and (
        (nullif(cast(new.fields ->> 'member' as integer), 0) is not null and m.id = cast(new.fields ->> 'member' as integer))
        or (nullif(cast(new.fields ->> 'member' as integer), 0) is null and lower(m.name) = lower(trim(new.fields ->> 'name')))
      );
end;

create trigger edit_share instead of update on doc_calendars
when old.kind = 'a-share'
  and new.fields ->> 'role' is not old.fields ->> 'role' begin
  update calendar_share set role = trim(new.fields ->> 'role')
    where calendar = cast(old.fields ->> 'calendar' as integer)
      and member = cast(old.fields ->> 'member' as integer)
      and role is not trim(new.fields ->> 'role');
end;

create trigger drop_share instead of delete on doc_calendars
when old.kind = 'a-share' begin
  delete from calendar_share
    where calendar = cast(old.fields ->> 'calendar' as integer)
      and member = cast(old.fields ->> 'member' as integer);
end;

-- Per-tab window doc (`window/<tab>`): three top-level `union all` parts so `touched.ts` isolates each part.
-- Part 1 (`the-window`) computes `has_more`, `next_starts`, and `next_id` from ONE keyset query via `json_each`.
-- Both agenda parts filter by `e2.calendar in (owned union shared)` so sparse/empty members finish fast.
create view doc_window (who, doc, kind, key, fields, sort) as
select a.who, 'window/' || w.id, 'the-window', w.id, json_object(
    'mode', w.mode,
    'anchor', w.anchor,
    'range_start', w.range_start,
    'range_end', w.range_end,
    'calendar', w.calendar,
    'q', w.q,
    'cursor_starts', w.cursor_starts,
    'cursor_id', w.cursor_id,
    'page_size', w.page_size,
    'has_more', iif(w.mode = 'agenda', iif(json_array_length(ap.value) > w.page_size, 1, 0), 0),
    'next_starts', iif(w.mode = 'agenda', json_extract(ap.value, '$[' || (w.page_size - 1) || '].starts'), null),
    'next_id', iif(w.mode = 'agenda', json_extract(ap.value, '$[' || (w.page_size - 1) || '].id'), null)
  ), '0'
  from asks a
  cross join window_range w on w.owner = a.member
  cross join json_each(case when w.mode = 'agenda' then json_array(coalesce((
    select json_group_array(json_object('id', id, 'starts', starts)) from (
      select e2.id, e2.starts from event e2
      where e2.calendar in (
          select c2.id from calendar c2 where c2.owner = a.member
          union
          select s2.calendar from calendar_share s2 where s2.member = a.member
        )
        and (e2.starts, e2.id) > (w.bound_starts, w.cursor_id)
        and (w.calendar is null or e2.calendar = w.calendar)
        and (w.q = '' or instr(lower(e2.title), lower(w.q)) > 0 or instr(lower(e2.location), lower(w.q)) > 0)
      order by e2.starts asc, e2.id asc
      limit 101
    )
  ), '[]')) else json_array('[]') end) ap
union all
select a.who, 'window/' || w.id, 'an-event', e.id, json_object(
    'calendar', e.calendar,
    'calendar_name', vc.name,
    'colour', vc.colour,
    'title', e.title,
    'starts', e.starts,
    'ends', e.ends,
    'location', e.location,
    'can_edit', vc.can_edit
  ), '1 ' || e.starts || '|' || printf('%010d', e.id)
  from asks a
  join window_range w on w.owner = a.member and w.mode in ('month', 'week')
  join event e on e.starts < w.range_end and (e.ends > w.range_start or e.starts >= w.range_start)
  join visible_calendar vc on vc.id = e.calendar and vc.member = a.member
  where (w.calendar is null or e.calendar = w.calendar)
    and (w.q = '' or instr(lower(e.title), lower(w.q)) > 0 or instr(lower(e.location), lower(w.q)) > 0)
union all
select a.who, 'window/' || w.id, 'an-event', e.id, json_object(
    'calendar', e.calendar,
    'calendar_name', vc.name,
    'colour', vc.colour,
    'title', e.title,
    'starts', e.starts,
    'ends', e.ends,
    'location', e.location,
    'can_edit', vc.can_edit
  ), '1 ' || e.starts || '|' || printf('%010d', e.id)
  from asks a
  cross join window_range w on w.owner = a.member and w.mode = 'agenda'
  cross join json_each((
    select coalesce(json_group_array(id), '[]') from (
      select e2.id from event e2
      where e2.calendar in (
          select c2.id from calendar c2 where c2.owner = a.member
          union
          select s2.calendar from calendar_share s2 where s2.member = a.member
        )
        and (e2.starts, e2.id) > (w.bound_starts, w.cursor_id)
        and (w.calendar is null or e2.calendar = w.calendar)
        and (w.q = '' or instr(lower(e2.title), lower(w.q)) > 0 or instr(lower(e2.location), lower(w.q)) > 0)
      order by e2.starts asc, e2.id asc
      limit 100
    )
  )) p on cast(p.key as integer) < w.page_size
  cross join event e on e.id = p.value
  cross join visible_calendar vc on vc.id = e.calendar and vc.member = a.member;

create trigger open_window instead of insert on doc_window
when new.doc glob 'window/?*' and new.kind = 'the-window'
  and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'that tab belongs to another member')
    where exists (
      select 1 from tab_window w join asks a on a.who = new.who
      where w.id = substr(new.doc, instr(new.doc, '/') + 1) and w.owner <> a.member
    );
  select raise(abort, 'you cannot filter to that calendar')
    where nullif(new.fields ->> 'calendar', '') is not null
      and not exists (
        select 1 from visible_calendar vc join asks a on a.who = new.who
        where vc.member = a.member and vc.id = cast(new.fields ->> 'calendar' as integer)
      );
  delete from tab_window where seen < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-30 days');
  insert into tab_window (id, owner, mode, anchor, calendar, q, cursor_starts, cursor_id, page_size, seen)
    select substr(new.doc, instr(new.doc, '/') + 1), a.member,
      coalesce(nullif(new.fields ->> 'mode', ''), 'month'),
      coalesce(nullif(new.fields ->> 'anchor', ''), date('now')),
      cast(nullif(new.fields ->> 'calendar', '') as integer),
      coalesce(new.fields ->> 'q', ''),
      coalesce(new.fields ->> 'cursor_starts', ''),
      coalesce(cast(new.fields ->> 'cursor_id' as integer), 0),
      coalesce(cast(new.fields ->> 'page_size' as integer), 25),
      strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
    from asks a where a.who = new.who
    -- a page loaded again asks for the window it has: that is kept as it was left, and seen now
    on conflict (id) do update set seen = excluded.seen;
end;

create trigger edit_window instead of update on doc_window
when old.kind = 'the-window'
  and (new.fields ->> 'mode' is not old.fields ->> 'mode'
    or new.fields ->> 'anchor' is not old.fields ->> 'anchor'
    or cast(nullif(new.fields ->> 'calendar', '') as integer) is not cast(nullif(old.fields ->> 'calendar', '') as integer)
    or coalesce(new.fields ->> 'q', '') is not coalesce(old.fields ->> 'q', '')
    or coalesce(new.fields ->> 'cursor_starts', '') is not coalesce(old.fields ->> 'cursor_starts', '')
    or coalesce(cast(new.fields ->> 'cursor_id' as integer), 0) is not coalesce(cast(old.fields ->> 'cursor_id' as integer), 0)
    or coalesce(cast(new.fields ->> 'page_size' as integer), 25) is not coalesce(cast(old.fields ->> 'page_size' as integer), 25)) begin
  select raise(abort, 'that tab belongs to another member')
    where not exists (select 1 from tab_window w join asks a on a.who = old.who where w.id = old.key and w.owner = a.member);
  select raise(abort, 'you cannot filter to that calendar')
    where nullif(new.fields ->> 'calendar', '') is not null
      and not exists (
        select 1 from visible_calendar vc join asks a on a.who = old.who
        where vc.member = a.member and vc.id = cast(new.fields ->> 'calendar' as integer)
      );
  update tab_window set
    mode = coalesce(nullif(new.fields ->> 'mode', ''), mode),
    anchor = coalesce(nullif(new.fields ->> 'anchor', ''), anchor),
    calendar = cast(nullif(new.fields ->> 'calendar', '') as integer),
    q = coalesce(new.fields ->> 'q', ''),
    cursor_starts = iif(
      (new.fields ->> 'mode' is not old.fields ->> 'mode'
        or new.fields ->> 'anchor' is not old.fields ->> 'anchor'
        or cast(nullif(new.fields ->> 'calendar', '') as integer) is not cast(nullif(old.fields ->> 'calendar', '') as integer)
        or coalesce(new.fields ->> 'q', '') is not coalesce(old.fields ->> 'q', ''))
      and coalesce(new.fields ->> 'cursor_starts', '') is coalesce(old.fields ->> 'cursor_starts', '')
      and coalesce(cast(new.fields ->> 'cursor_id' as integer), 0) is coalesce(cast(old.fields ->> 'cursor_id' as integer), 0),
      '',
      coalesce(new.fields ->> 'cursor_starts', '')
    ),
    cursor_id = iif(
      (new.fields ->> 'mode' is not old.fields ->> 'mode'
        or new.fields ->> 'anchor' is not old.fields ->> 'anchor'
        or cast(nullif(new.fields ->> 'calendar', '') as integer) is not cast(nullif(old.fields ->> 'calendar', '') as integer)
        or coalesce(new.fields ->> 'q', '') is not coalesce(old.fields ->> 'q', ''))
      and coalesce(new.fields ->> 'cursor_starts', '') is coalesce(old.fields ->> 'cursor_starts', '')
      and coalesce(cast(new.fields ->> 'cursor_id' as integer), 0) is coalesce(cast(old.fields ->> 'cursor_id' as integer), 0),
      0,
      coalesce(cast(new.fields ->> 'cursor_id' as integer), 0)
    ),
    page_size = coalesce(cast(new.fields ->> 'page_size' as integer), page_size),
    seen = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
  where id = old.key;
end;

create trigger drop_window instead of delete on doc_window
when old.kind = 'the-window' begin
  select raise(abort, 'that tab belongs to another member')
    where not exists (select 1 from tab_window w join asks a on a.who = old.who where w.id = old.key and w.owner = a.member);
  delete from tab_window where id = old.key;
end;

create trigger add_window_event instead of insert on doc_window
when new.doc glob 'window/?*' and new.kind = 'an-event'
  and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'you cannot add events to that calendar')
    where not exists (
      select 1 from visible_calendar vc join asks a on a.who = new.who
      where vc.member = a.member and vc.can_edit = 1
        and vc.id = cast(new.fields ->> 'calendar' as integer)
    );
  insert into event (calendar, title, starts, ends, location, notes) values (
    cast(new.fields ->> 'calendar' as integer),
    trim(new.fields ->> 'title'),
    trim(new.fields ->> 'starts'),
    coalesce(nullif(trim(new.fields ->> 'ends'), ''), trim(new.fields ->> 'starts')),
    coalesce(trim(new.fields ->> 'location'), ''),
    coalesce(trim(new.fields ->> 'notes'), '')
  );
end;

create trigger edit_window_event instead of update on doc_window
when old.kind = 'an-event'
  and (trim(new.fields ->> 'starts') is not old.fields ->> 'starts'
    or trim(new.fields ->> 'ends') is not old.fields ->> 'ends') begin
  select raise(abort, 'you cannot edit events on that calendar')
    where not exists (
      select 1 from event e join visible_calendar vc on vc.id = e.calendar join asks a on a.who = old.who
      where e.id = old.key and vc.member = a.member and vc.can_edit = 1
    );
  update event set
    starts = trim(new.fields ->> 'starts'),
    ends = trim(new.fields ->> 'ends')
  where id = old.key
    and (starts is not trim(new.fields ->> 'starts') or ends is not trim(new.fields ->> 'ends'));
end;

-- Single event doc (`event/<id>`): edit across date boundaries or calendars (checking edit permission on both and
-- preventing collaborators from silently moving an owner's event out of the owner's reach), or delete.
create view doc_event (who, doc, kind, key, fields) as
select a.who, 'event/' || e.id, 'the-event', e.id, json_object(
    'calendar', e.calendar,
    'calendar_name', vc.name,
    'colour', vc.colour,
    'title', e.title,
    'starts', e.starts,
    'ends', e.ends,
    'location', e.location,
    'notes', e.notes,
    'can_edit', vc.can_edit
  )
  from asks a
  join visible_calendar vc on vc.member = a.member
  join event e on e.calendar = vc.id;

create trigger edit_event instead of update on doc_event
when old.kind = 'the-event'
  and (cast(new.fields ->> 'calendar' as integer) is not cast(old.fields ->> 'calendar' as integer)
    or trim(new.fields ->> 'title') is not old.fields ->> 'title'
    or trim(new.fields ->> 'starts') is not old.fields ->> 'starts'
    or trim(new.fields ->> 'ends') is not old.fields ->> 'ends'
    or coalesce(trim(new.fields ->> 'location'), '') is not coalesce(old.fields ->> 'location', '')
    or coalesce(trim(new.fields ->> 'notes'), '') is not coalesce(old.fields ->> 'notes', '')) begin
  select raise(abort, 'you cannot edit events on that calendar')
    where not exists (
      select 1 from event e join visible_calendar vc on vc.id = e.calendar join asks a on a.who = old.who
      where e.id = old.key and vc.member = a.member and vc.can_edit = 1
    );
  select raise(abort, 'you cannot move events into that calendar')
    where not exists (
      select 1 from visible_calendar vc join asks a on a.who = old.who
      where vc.member = a.member and vc.can_edit = 1
        and vc.id = cast(new.fields ->> 'calendar' as integer)
    );
  select raise(abort, 'you cannot move events out of the owner''s reach')
    where exists (
      select 1 from event e
      join calendar src on src.id = e.calendar
      join asks a on a.who = old.who
      where e.id = old.key
        and src.id is not cast(new.fields ->> 'calendar' as integer)
        and src.owner <> a.member
        and not exists (
          select 1 from visible_calendar dst
          where dst.member = src.owner and dst.id = cast(new.fields ->> 'calendar' as integer)
        )
    );
  update event set
    calendar = cast(new.fields ->> 'calendar' as integer),
    title = trim(new.fields ->> 'title'),
    starts = trim(new.fields ->> 'starts'),
    ends = trim(new.fields ->> 'ends'),
    location = coalesce(trim(new.fields ->> 'location'), ''),
    notes = coalesce(trim(new.fields ->> 'notes'), '')
  where id = old.key
    and (calendar is not cast(new.fields ->> 'calendar' as integer)
      or title is not trim(new.fields ->> 'title')
      or starts is not trim(new.fields ->> 'starts')
      or ends is not trim(new.fields ->> 'ends')
      or location is not coalesce(trim(new.fields ->> 'location'), '')
      or notes is not coalesce(trim(new.fields ->> 'notes'), ''));
end;

create trigger drop_event instead of delete on doc_event
when old.kind = 'the-event' begin
  select raise(abort, 'you cannot delete events on that calendar')
    where not exists (
      select 1 from event e join visible_calendar vc on vc.id = e.calendar join asks a on a.who = old.who
      where e.id = old.key and vc.member = a.member and vc.can_edit = 1
    );
  delete from event where id = old.key;
end;
