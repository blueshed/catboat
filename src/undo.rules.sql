-- Per-member undo/redo summary doc: empty until a member has undoable or redoable history, so `s.list()` omits `undo`
-- when unused. Writing `{"step": "undo"}` or `{"step": "redo"}` replays the top step through `catboat/undo`'s `around`
-- hook and flips `undone` here atomically.
create view if not exists doc_undo (who, doc, kind, key, fields) as
select u.who, 'undo', 'the-undo', u.who, json_object(
    'undo', sum(case when u.undone = 0 then 1 else 0 end),
    'redo', sum(case when u.undone = 1 then 1 else 0 end),
    'last', (select doc from catboat_undo u2 where u2.who = u.who and u2.undone = 0 order by u2.id desc limit 1),
    'next', (select doc from catboat_undo u2 where u2.who = u.who and u2.undone = 1 order by u2.id asc limit 1)
  )
  from catboat_undo u
  group by u.who;

create trigger catboat_undo_in instead of insert on doc_undo
when new.doc = 'undo' and new.kind = 'the-undo' and new.fields ->> 'step' in ('undo', 'redo') begin
  update catboat_undo
    set undone = case when new.fields ->> 'step' = 'undo' then 1 else 0 end
    where id = (
      select id from catboat_undo
      where who = cast(new.who as text)
        and undone = case when new.fields ->> 'step' = 'undo' then 0 else 1 end
      order by case when new.fields ->> 'step' = 'undo' then -id else id end
      limit 1
    );
end;

create trigger catboat_undo_up instead of update on doc_undo
when old.doc = 'undo' and old.kind = 'the-undo' and new.fields ->> 'step' in ('undo', 'redo') begin
  update catboat_undo
    set undone = case when new.fields ->> 'step' = 'undo' then 1 else 0 end
    where id = (
      select id from catboat_undo
      where who = cast(old.who as text)
        and undone = case when new.fields ->> 'step' = 'undo' then 0 else 1 end
      order by case when new.fields ->> 'step' = 'undo' then -id else id end
      limit 1
    );
end;
