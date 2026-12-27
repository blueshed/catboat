-- What each who asks for would step back or forward through: how many steps, and the next each way, with its doc and, where
-- it is an agent's, by which name. A member's are their own and those of the agents whose links they made (`writers`); an
-- agent has its own alone. Each is looked up by its writer, so what is asked of one is no slower for how many there are.
create view catboat_undo_next (who, undo, redo, last, next, lastBy, nextBy, lastId, nextId) as
select s.who, s.undo, s.redo, l.doc, n.doc,
  coalesce(l.by, iif(l.who <> cast(s.who as text), (select label from catboat_link where 'agent/' || id = +l.who and label is not null), null)),
  coalesce(n.by, iif(n.who <> cast(s.who as text), (select label from catboat_link where 'agent/' || id = +n.who and label is not null), null)),
  s.lastId, s.nextId
  from (
    select who,
      (select count(*) from catboat_undo where undone = 0 and who in (select value from json_each(writers))) undo,
      (select count(*) from catboat_undo where undone = 1 and who in (select value from json_each(writers))) redo,
      (select max(id) from catboat_undo where undone = 0 and who in (select value from json_each(writers))) lastId,
      (select min(id) from catboat_undo where undone = 1 and who in (select value from json_each(writers))) nextId
      from (
        select a.who, (
          select json_insert(json_group_array('agent/' || k.id), '$[#]', cast(a.who as text))
            from catboat_link k where k.member = a.who and k.label is not null
        ) writers from asks a
      )
  ) s left join catboat_undo l on l.id = s.lastId left join catboat_undo n on n.id = s.nextId;

-- Per-member undo/redo summary doc: empty until a member has undoable or redoable history, so `s.list()` omits `undo`
-- when unused; `lastBy` and `nextBy` name the agent whose step is next, and are null for one's own; `lastId` and
-- `nextId` are those steps, which a write may name so that no step written since is taken in their place. Writing
-- `{"step": "undo"}` or `{"step": "redo"}` replays the top step through `catboat/undo`'s `around` hook and flips
-- `undone` here atomically.
create view if not exists doc_undo (who, doc, kind, key, fields) as
select who, 'undo', 'the-undo', cast(who as text), json_object('undo', undo, 'redo', redo, 'last', last, 'next', next,
  'lastBy', lastBy, 'nextBy', nextBy, 'lastId', lastId, 'nextId', nextId)
  from catboat_undo_next where undo or redo;

create trigger catboat_undo_in instead of insert on doc_undo
when new.doc = 'undo' and new.kind = 'the-undo' and new.fields ->> 'step' in ('undo', 'redo') begin
  update catboat_undo set undone = new.fields ->> 'step' = 'undo'
    where id = (select iif(new.fields ->> 'step' = 'undo', lastId, nextId) from catboat_undo_next
      where who in (new.who, cast(new.who as integer)));
end;

create trigger catboat_undo_up instead of update on doc_undo
when old.doc = 'undo' and old.kind = 'the-undo' and new.fields ->> 'step' in ('undo', 'redo') begin
  update catboat_undo set undone = new.fields ->> 'step' = 'undo'
    where id = (select iif(new.fields ->> 'step' = 'undo', lastId, nextId) from catboat_undo_next
      where who in (old.who, cast(old.who as integer)));
end;

-- A member taken away takes their steps, and an agent's link taken away gives its steps to its member, under its name,
-- however they go: through `members`, or by SQL.
create trigger catboat_undo_link_gone before delete on catboat_link when old.label is not null begin
  update catboat_undo set who = cast(old.member as text), by = old.label where who = 'agent/' || old.id;
end;

create trigger catboat_undo_member_gone after delete on member begin
  delete from catboat_undo where who = cast(old.id as text);
end;
