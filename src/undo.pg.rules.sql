-- Per-member undo/redo summary doc and triggers for Postgres (`catboat/postgres`).
do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relname = 'doc_undo' and c.relkind = 'v'
  ) then
    execute $view$
      create view doc_undo (who, doc, kind, key, fields) as
      select
        u.who,
        'undo'::text,
        'the-undo'::text,
        u.who,
        jsonb_build_object(
          'undo', sum(case when u.undone = 0 then 1 else 0 end)::int,
          'redo', sum(case when u.undone = 1 then 1 else 0 end)::int,
          'last', (select doc from catboat_undo u2 where u2.who = u.who and u2.undone = 0 order by u2.id desc limit 1),
          'next', (select doc from catboat_undo u2 where u2.who = u.who and u2.undone = 1 order by u2.id asc limit 1)
        )
      from catboat_undo u
      group by u.who
    $view$;
  end if;
end;
$$;

create or replace function catboat_undo_step_fn() returns trigger language plpgsql as $$
declare
  step_val text;
  actor text;
  want integer;
  next_val integer;
  target_id integer;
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
  want := case when step_val = 'undo' then 0 else 1 end;
  next_val := 1 - want;
  if step_val = 'undo' then
    select id into target_id from catboat_undo where who = actor and undone = want order by id desc limit 1;
  else
    select id into target_id from catboat_undo where who = actor and undone = want order by id asc limit 1;
  end if;
  if target_id is not null then
    update catboat_undo set undone = next_val where id = target_id;
  end if;
  return new;
end;
$$;

drop trigger if exists catboat_undo_in on doc_undo;
create trigger catboat_undo_in instead of insert on doc_undo
for each row execute function catboat_undo_step_fn();

drop trigger if exists catboat_undo_up on doc_undo;
create trigger catboat_undo_up instead of update on doc_undo
for each row execute function catboat_undo_step_fn();
