// Lists whose items have a priority, for the tests of undo: who sees a list, what is on it, and the words a step is asked in.

/** What undoes the last step, and what puts it again. */
export const UNDO = { doc: "undo", kind: "the-undo", fields: { step: "undo" } };
export const REDO = { doc: "undo", kind: "the-undo", fields: { step: "redo" } };

export const PRIORITY_TABLES = `
create table list (id integer primary key, name text not null);
create table share (list integer not null references list, member integer not null references member, primary key (list, member));
create table item (
  id integer primary key,
  list integer not null references list,
  text text not null constraint "an item needs words" check (trim(text) <> ''),
  done integer not null default 0 check (done in (0, 1)),
  priority text not null default 'Normal' constraint "priority is High, Normal or Low" check (priority in ('High', 'Normal', 'Low'))
);`;

export const PRIORITY_SQL = `
create view sees (who, list) as
  select a.member, l.id from asks a join list l on l.id = 1
  union
  select member, list from share;

create view doc_list (who, doc, kind, key, fields, sort) as
  select a.who, 'list/' || i.list, 'an-item', i.id,
    json_object('text', i.text, 'done', i.done, 'priority', i.priority),
    case i.priority when 'High' then 1 when 'Normal' then 2 else 3 end * 100000 + i.id
  from asks a join sees s on s.who = a.member join item i on i.list = s.list;

create trigger add_item instead of insert on doc_list when new.kind = 'an-item' begin
  insert into item (list, text, done, priority)
  select cast(substr(new.doc, instr(new.doc, '/') + 1) as integer),
    trim(new.fields ->> 'text'),
    coalesce(new.fields ->> 'done', 0),
    coalesce(new.fields ->> 'priority', 'Normal')
  where exists (select 1 from sees where who = (select member from asks where who = new.who)
    and list = cast(substr(new.doc, instr(new.doc, '/') + 1) as integer));
end;

create trigger edit_item instead of update on doc_list when new.kind = 'an-item' begin
  update item set
    text = case when json_type(new.fields, '$.text') is null then text else trim(new.fields ->> 'text') end,
    done = case when json_type(new.fields, '$.done') is null then done else new.fields ->> 'done' end,
    priority = case when json_type(new.fields, '$.priority') is null then priority else new.fields ->> 'priority' end
  where id = old.key and (
    text is not case when json_type(new.fields, '$.text') is null then text else trim(new.fields ->> 'text') end
    or done is not case when json_type(new.fields, '$.done') is null then done else new.fields ->> 'done' end
    or priority is not case when json_type(new.fields, '$.priority') is null then priority else new.fields ->> 'priority' end
  );
end;

create trigger drop_item instead of delete on doc_list when old.kind = 'an-item' begin
  delete from item where id = old.key;
end;`;
