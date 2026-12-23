Calendar: private and shared calendars, per-tab month/week/agenda windows, live cross-boundary moves, and keyset cursor paging.

- `calendars`: calendars you own or have shared with you (`a-calendar`: `name`, `colour` 1–6, `owner`, `owner_name`, `mine`, `can_edit`, `shared_count`, `event_count`), plus share rows on calendars you own (`a-share`: `calendar`, `calendar_name`, `member`, `name`, `role` `'view' | 'edit'`).
  - Add a calendar: `add_thing {"doc": "calendars", "kind": "a-calendar", "fields": {"name": "Trips", "colour": 4}}`.
  - Share by member name: `add_thing {"doc": "calendars", "kind": "a-share", "fields": {"calendar": 2, "name": "Sam", "role": "edit"}}`.
- `window/<tab>`: one tab's live window (`the-window`: `mode` `'month' | 'week' | 'agenda'`, `anchor` `'YYYY-MM-DD'`, `range_start`, `range_end`, optional `calendar`, search `q`, `cursor_starts`, `cursor_id`, `page_size` 1–100, `has_more`, `next_starts`, `next_id`) and the matching events (`an-event`).
  - Open a tab window: `add_thing {"doc": "window/my-tab", "kind": "the-window", "fields": {"mode": "month", "anchor": "2027-01-15"}}` (today, where no `anchor` is given).
  - Advance agenda cursor: `edit_thing {"doc": "window/my-tab", "kind": "the-window", "key": "my-tab", "fields": {"cursor_starts": "<next_starts>", "cursor_id": <next_id>}}`.
  - Add an event from a window: `add_thing {"doc": "window/my-tab", "kind": "an-event", "fields": {"calendar": 2, "title": "Review", "starts": "2027-01-31T10:00", "ends": "2027-01-31T11:00", "location": "Room 3"}}`.
- `event/<id>`: one event (`the-event`: `calendar`, `calendar_name`, `colour`, `title`, `starts`, `ends`, `location`, `notes`, `can_edit`). Moving `starts`/`ends` across a month or week boundary updates every open tab live.
- `members`: who's in.
