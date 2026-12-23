## PostgreSQL (`catboat/postgres`)

This app is backed by **PostgreSQL**, not SQLite. Call `read_instructions` with `{"name": "postgres"}` before writing any SQL (`query`, `writes`, and `patterns` explain CatBoat's doc and trigger model using SQLite examples; `postgres` gives the PostgreSQL syntax and translation table).

Quick rules:

- Put tables, `alter table`, indexes, and seeds (`on conflict do nothing`) in `*.migration.sql` — `*.sql` holds only persistent views, functions, and triggers in the current schema (no `security definer` or schema-qualified targets). A temporary table is `create temp table … on commit drop`.
- Build `fields` as `jsonb` with `jsonb_build_object(...)`, nested child arrays with `coalesce(jsonb_agg(...) filter (...), '[]'::jsonb)`, and `1`/`0` integer flags where CSS matches `[data-*="1"]`.
- There is no compute on PostgreSQL: no `cells`, `credentials` or `needs` docs, no Compute, Credentials or Needs at the page, and no `.needs.json`, which is refused. Keep what a member sets in a table of the app's, and what is worked out from it in a view.
- Say `immutable` on a function a view calls where it reads only what it is given: a doc that calls any other is asked again after every write.
- Write `INSTEAD OF` triggers with `plpgsql` functions (`returns trigger`), `is distinct from` for no-op guards, explicit casts on `new.fields ->> '...'`, and `raise exception '…' using errcode = 'P0001';` for refusals.
