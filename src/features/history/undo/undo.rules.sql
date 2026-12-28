-- For each person: how many changes they can undo and redo, and which comes next each way, with its doc and, if it is an agent's, the
-- agent's name. A member can undo their own changes and those of the agents they made links for, and an agent only its own.
--
-- It is worked out from the inside: `writers` is a JSON list of those whose changes this person can undo, the next query counts those
-- people's changes and finds the ones that come next, and the outermost reads the two. (`+l.who` has SQLite look the link up by its id.)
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

-- The doc `undo`, which has one thing in it, and none until there is something to undo. A write of `{"step": "undo"}` or
-- `{"step": "redo"}` undoes the change `lastId` or redoes `nextId` (`changes/undo-or-redo.ts`), and these triggers mark it. A write may
-- also say which `id` it means, and is refused if another change comes first by then.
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

-- When a member is removed, so are their changes. When an agent's link is, its changes become its member's to undo.
create trigger catboat_undo_link_gone before delete on catboat_link when old.label is not null begin
  update catboat_undo set who = cast(old.member as text), by = old.label where who = 'agent/' || old.id;
end;

create trigger catboat_undo_member_gone after delete on member begin
  delete from catboat_undo where who = cast(old.id as text);
end;
