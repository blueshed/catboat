-- Undo's views and triggers for Postgres (`catboat/postgres`): what each says is undo.rules.sql's, in PostgreSQL.
create or replace view catboat_undo_next (who, undo, redo, last, next, lastBy, nextBy, lastId, nextId) as
select
  who,
  count(*) filter (where undone = 0),
  count(*) filter (where undone = 1),
  (array_agg(doc order by id desc) filter (where undone = 0))[1],
  (array_agg(doc order by id) filter (where undone = 1))[1],
  (array_agg(by order by id desc) filter (where undone = 0))[1],
  (array_agg(by order by id) filter (where undone = 1))[1],
  max(id) filter (where undone = 0),
  min(id) filter (where undone = 1)
from (
  select a.who, u.id, u.doc, u.undone, coalesce(u.by, w.name) as by
  from asks a
  cross join lateral (
    select a.who as who, null::text as name
    union all
    select 'agent/' || l.id, l.label from catboat_link l where l.member::text = a.who and l.label is not null
  ) w
  join catboat_undo u on u.who = w.who
) s
group by who;

do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'doc_undo' and c.relkind = 'v'
  ) then
    execute $view$
      create view doc_undo (who, doc, kind, key, fields) as
      select who, 'undo'::text, 'the-undo'::text, who, jsonb_build_object('undo', undo, 'redo', redo,
        'last', last, 'next', next, 'lastBy', lastBy, 'nextBy', nextBy, 'lastId', lastId, 'nextId', nextId)
      from catboat_undo_next
    $view$;
  end if;
end;
$$;

create or replace function catboat_undo_step_fn() returns trigger language plpgsql as $$
declare
  step_val text;
  actor text;
begin
  if tg_op = 'INSERT' then
    if new.doc <> 'undo' or new.kind <> 'the-undo' then return null; end if;
    actor := new.who::text;
  else
    if old.doc <> 'undo' or old.kind <> 'the-undo' then return null; end if;
    actor := old.who::text;
  end if;
  step_val := new.fields ->> 'step';
  if step_val is null or step_val not in ('undo', 'redo') then return null; end if;
  update catboat_undo set undone = case step_val when 'undo' then 1 else 0 end where id = (
    select case step_val when 'undo' then lastId else nextId end from catboat_undo_next where who = actor
  );
  return new;
end;
$$;

drop trigger if exists catboat_undo_in on doc_undo;
create trigger catboat_undo_in instead of insert on doc_undo
for each row execute function catboat_undo_step_fn();

drop trigger if exists catboat_undo_up on doc_undo;
create trigger catboat_undo_up instead of update on doc_undo
for each row execute function catboat_undo_step_fn();

-- each finds undo's table by the schema it was made in, so a row taken away by hand is the same as one through `members`
create or replace function catboat_undo_link_gone_fn() returns trigger language plpgsql set search_path from current as $$
begin
  update catboat_undo set who = old.member::text, by = old.label where who = 'agent/' || old.id;
  return old;
end;
$$;

create or replace function catboat_undo_member_gone_fn() returns trigger language plpgsql set search_path from current as $$
begin
  delete from catboat_undo where who = old.id::text;
  return old;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'catboat_link' and t.tgname = 'catboat_undo_link_gone'
  ) then
    create trigger catboat_undo_link_gone before delete on catboat_link
    for each row when (old.label is not null) execute function catboat_undo_link_gone_fn();
    create trigger catboat_undo_member_gone after delete on member
    for each row execute function catboat_undo_member_gone_fn();
  end if;
end;
$$;
