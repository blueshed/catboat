# Deferred, and since closed

Entries of [deferred](../deferred.md) that were built, are no longer so, or were decided against, by the letter or number
each had. What is said of the code was so when it was written.

- **C, the audit trail (todo 6):** built, as `catboat/trail` ([the guide](../guide.md#the-audit-trail)).
- **14, a doc's name split into a name and a key column:** decided against. The spec's rule is that a doc's name is all
  that says which it is. It would have let SQLite look a list up by its key, where `doc = 'list/' || id` can't always.
- **44, whoever approves an assembly runs it as themself to see it:** built. Preview runs a draft in a frame of no origin
  of its own, answered from a copy of the store.
- **H, a trick kept (87):** `tops()` counted `"kind":` in a doc's text to find whether a thing holds another. The code
  says so where it does it (`holding`, `src/delta.ts`).
- **V, compute on PostgreSQL:** built. `catboat/postgres` has what SQLite has ([the guide](../guide.md#compute)).
- **24, the spec example's leftovers:** went with `examples/spec` in 0.4.0. They are in git at `5947203`.
- **83, joins made in the page:** Northwind's order takes a product by its name or its number in SQL (todo 282). Its list of
  choices is still made from `products` in the page.
- **131, a formula kept as data:** built, as [Compute](../guide.md#compute). A member's cell holds a formula in shinko's
  language, and a source gives it what a formula can't: the time, or what an address answers. Cells of the app's own are
  still deferred (T).
- **162, who is here:** whether a member has a page open is built (`present`, on `members`). Where in a doc they are is
  still deferred (K).
- **208 to 213, signing in for families and small groups:** built. What an organisation needs is still deferred (L).
- **39, a link's end told at the next write, not at its moment:** no longer so. The `members` doc reads the clock, so an open
  page is asked again each minute, and strikes the link through.
- **474, words typed before a save is answered join the words saved:** built. `sent` (`src/thing.ts`) empties a field as it is
  sent, and gives it its words back where the write is refused.

## Calendar's windows, measured

What reading a person's own filter from the store costs (W, the second way): `examples/calendar` (`window/<tab>`, `todo 306`, review 066) now exercises §3.2 in pure SQL with zero
changes to `src/` over 3,659 seeded events (2025–2028), measured on `:memory:` under Bun 1.4.5: month `2027-01` (with
neighbouring-month spill-over days `2026-12-28`–`31`) 94 rows in 4.14 ms, month `2028-12` 89 rows in 2.46 ms (10× /
36,590 events: 21.40 ms, because the overlap predicate bounds `starts < range_end` with no index on `ends`), week
`2027-01-11` 22 rows in 0.89 ms, agenda page 1 and page 5 (keyset `(starts, id) > (?, ?)`, single metadata subquery
plus list query) 26 rows in 0.27 ms and 0.23 ms, no-match search 1.33 ms (10×: 10.41 ms), empty member 0.14 ms (10×:
0.09 ms). An event write takes 0.31 ms with no windows open and 37.98 ms with 20 open `2028-12` month windows (because
`touched` re-asks every open window). `EXPLAIN QUERY PLAN` on `doc_window` uses `event_calendar_starts_id` without
scanning `e2`.

## Q. Four small transform patterns (and two avoided)

Four patterns from a side-by-side semantic-component prototype are worth weighing when revisiting `todo 294` (JSON
Patch writes) and a backend-independent element layer:

1. **Placement separate from `fields` (`parent`, `position`):** Carrying `parent` and `position` alongside `{ kind, key, fields }` lets a move between containers update one element by `(position, key)` binary search instead of rewriting both containers' child lists.
2. **One pure helper module for server and client (`attributes`, `order`, `checkKeys`):** Sharing the exact attribute, ordering, and duplicate-identity check functions between `HTMLRewriter` and live DOM patching catches `kind/key` collisions (e.g. numeric `1` vs string `"1"`) explicitly instead of silently merging nodes.
3. **Collect touched keys across a batch, project after state settles:** Folding a batch of patch ops into distinct `(collection, key)` pairs and projecting once the doc commits handles delete + re-add in one batch and falls back cleanly to a full snapshot on open/resync.
4. **Semantic `intent` with `(saved, failed)` callbacks:** Emitting `{ change, saved, failed }` behind a small adapter lets the same semantic elements run unchanged across different backends without coupling UI code to storage field names.

Patterns deliberately avoided:

- **App-side table-to-thing projection duplicated in TypeScript:** repeats what the doc query already declares once.
- **Query-shape-specific SQLite micro-optimisations:** tied to one ownership/table shape and work against a uniform snapshot → SQLite → Postgres progression ([store-contract.md](store-contract.md)).

**When:** revisiting `todo 294` (outgoing/incoming patch shape) or adding a backend-independent semantic element layer.
