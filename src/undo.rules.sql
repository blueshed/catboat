-- Whose each step is to step back or forward through, and, an agent's, by which name: a writer's own, and to a member
-- those of the agents whose links they made. An agent has its own alone.
create view catboat_undo_of (who, id, doc, undone, by) as
select a.who, u.id, u.doc, u.undone,
  coalesce(u.by, iif(u.who <> a.who, (select label from catboat_link where 'agent/' || id = u.who and label is not null), null))
  from asks a cross join catboat_undo u on u.who in (
    select cast(a.who as text) union all
    select 'agent/' || l.id from catboat_link l where l.member = a.who and l.label is not null
  );

-- Per-member undo/redo summary doc: empty until a member has undoable or redoable history, so `s.list()` omits `undo`
-- when unused; `lastBy` and `nextBy` name the agent whose step is next, and are null for one's own; `lastId` and
-- `nextId` are those steps, which a write may name so that no step written since is taken in their place. Writing
-- `{"step": "undo"}` or `{"step": "redo"}` replays the top step through `catboat/undo`'s `around` hook and flips
-- `undone` here atomically.
create view if not exists doc_undo (who, doc, kind, key, fields) as
select who, 'undo', 'the-undo', cast(who as text), fields from (
  -- the steps catboat_undo_of gives, found by their writers: asked of that view, they are looked for in every member's
  select a.who, (select json_object(
    'undo', count(*) filter (where undone = 0),
    'redo', count(*) filter (where undone = 1),
    'last', json_group_array(doc order by id desc) filter (where undone = 0) ->> 0,
    'next', json_group_array(doc order by id) filter (where undone = 1) ->> 0,
    'lastBy', json_group_array(by order by id desc) filter (where undone = 0) ->> 0,
    'nextBy', json_group_array(by order by id) filter (where undone = 1) ->> 0,
    'lastId', max(id) filter (where undone = 0),
    'nextId', min(id) filter (where undone = 1)
  ) from (
    select u.id, u.doc, u.undone, coalesce(u.by, iif(u.who <> a.who, l.label, null)) by
      from catboat_undo u left join catboat_link l on 'agent/' || l.id = u.who and l.label is not null
      where u.who in (
        select cast(a.who as text) union all
        select 'agent/' || m.id from catboat_link m where m.member = a.who and m.label is not null
      )
  ) having count(*) > 0) fields
  from asks a
) where fields is not null;

create trigger catboat_undo_in instead of insert on doc_undo
when new.doc = 'undo' and new.kind = 'the-undo' and new.fields ->> 'step' in ('undo', 'redo') begin
  update catboat_undo
    set undone = case when new.fields ->> 'step' = 'undo' then 1 else 0 end
    where id = (
      select id from catboat_undo_of
      where who in (new.who, cast(new.who as integer))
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
      select id from catboat_undo_of
      where who in (old.who, cast(old.who as integer))
        and undone = case when new.fields ->> 'step' = 'undo' then 0 else 1 end
      order by case when new.fields ->> 'step' = 'undo' then -id else id end
      limit 1
    );
end;

-- A member taken away takes their steps, and an agent's link taken away gives its steps to its member, under its name,
-- however they go: through `members`, or by SQL.
create trigger catboat_undo_link_gone before delete on catboat_link when old.label is not null begin
  update catboat_undo set who = cast(old.member as text), by = old.label where who = 'agent/' || old.id;
end;

create trigger catboat_undo_member_gone after delete on member begin
  delete from catboat_undo where who = cast(old.id as text);
end;
