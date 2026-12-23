## Docs and writes

- `decks`: all travel decks (`a-deck`: `name`, `place`, `day`, `summary`, `stops`, `options`, `visited`, `mins`, `km`, `cover`, `file`). Add a deck with `add_thing {"doc": "decks", "kind": "a-deck", "fields": {"name": "Day in Nara", "place": "Nara", "day": "2026-11-15", "summary": "Deer park, Todai-ji and kasuga lanterns"}}`.
- `deck/<id>`: the deck header (`the-deck`) and its cards (`a-card`: `seq`, `name`, `mode`, `day`, `start`, `end`, `mins`, `lat`, `lng`, `area`, `notes`, `photo`, `credit`, `url`, `file`, `opt`, `done`).
  - `mode` is one of `see`, `bike`, `walk`, `ferry`, `train`, `eat`, `stay`.
  - `day` is `YYYY-MM-DD`, `start` is `HH:MM` (24-hour), `mins` is a whole number >= 5 (`end` is computed by SQL).
  - `lat` and `lng` are decimal GPS coordinates — include them so the stop appears on the live Map view and adds to the deck's route `km`.
  - `opt` is `0` (in the day's plan, numbered `seq`, shown on Timeline and route line) or `1` (backup option, easily swapped in with `edit_thing`).
  - `photo` is an optional `https://` image URL (with `credit`), or upload a file via `file_path` and set `file`.
- `calendar`: chronological overview of all planned stops (`a-plan`, `opt = 0`) across every deck; move a stop's `day`/`start` or resize its `mins` directly with `edit_thing` (and drag-to-move/resize on the page).
- `members`: travel companions and agent links.

## Worked calls

- Add a stop card:
  `add_thing {"doc": "deck/1", "kind": "a-card", "fields": {"name": "Kiyomizu-dera", "mode": "see", "day": "2026-11-14", "start": "09:30", "mins": 75, "lat": 34.9949, "lng": 135.7850, "area": "Higashiyama", "notes": "Wooden stage overlooking autumn maples."}}`
- Swap an option into the plan:
  `edit_thing {"doc": "deck/1", "kind": "a-card", "key": 5, "fields": {"opt": 0}}`
- Tick a stop visited:
  `edit_thing {"doc": "deck/1", "kind": "a-card", "key": 1, "fields": {"done": 1}}`
- Reschedule or resize a planned stop on the calendar:
  `edit_thing {"doc": "calendar", "kind": "a-plan", "key": 1, "fields": {"day": "2026-11-15", "start": "08:00", "mins": 120}}`
