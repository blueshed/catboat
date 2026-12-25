Calendar: your own calendars and those shared with you, seen a month, a week or an agenda at a time.

- `calendars`: those you can read (`a-calendar`: `name`, `colour` 1 to 6; whose it is, `owner_name`, `mine`, `can_edit`; `shared_count`, `event_count`), and whom you share yours with (`a-share`: `calendar`, `calendar_name`, `member`, `name`, `role` `view` or `edit`).
  - Add a calendar: `add_thing {"doc": "calendars", "kind": "a-calendar", "fields": {"name": "Trips", "colour": 4}}`.
  - Share one, by a member's name: `add_thing {"doc": "calendars", "kind": "a-share", "fields": {"calendar": 2, "name": "Sam", "role": "edit"}}`.
- `window/<tab>`: where you look (`the-window`), and the events there (`an-event`). Name a tab of your own.
  - Open one: `add_thing {"doc": "window/my-tab", "kind": "the-window", "fields": {"mode": "month", "anchor": "2027-01-15"}}`. `mode` is `month`, `week` or `agenda`; `anchor` is a day in it, or the agenda's first, and is today where it is left out.
  - Look somewhere else by editing it: `mode`, `anchor`, `calendar` (one alone, by its key) and `q` (words in a title or place).
  - An agenda has 25 events to a page. For the next, write its `next_page` as its `page`; where that is null there are no more.
  - Add an event: `add_thing {"doc": "window/my-tab", "kind": "an-event", "fields": {"calendar": 2, "title": "Review", "starts": "2027-01-31T10:00", "ends": "2027-01-31T11:00", "location": "Room 3", "notes": ""}}`.
- `event/<id>`: one event (`the-event`), with the same fields as in a window. Write `starts` and `ends` to move it, or `calendar` to put it in another.
- `members`: who's in.
