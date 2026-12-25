-- A list's doc, as Lists says it, with its aisles, each holding its items.
create view doc_list (who, doc, kind, key, fields) as
select a.who, 'list/' || l.id, 'the-list', l.id, l.fields from asks a join a_list l on l.who = a.member
union all
select a.who, 'list/' || h.list, 'a-share', h.member,
    json_object('name', m.name, 'mine', l.maker = s.who, 'colour', (m.id - 1) % 6 + 1)
  from asks a join sees s on s.who = a.member join share h on h.list = s.list join member m on m.id = h.member
  join list l on l.id = h.list
union all
select a.who, 'list/' || x.list, 'an-aisle', x.id, json_object('name', x.name, 'items', json((
    select json_group_array(json_object('kind', 'an-item', 'key', i.id))
    from (select id from item where aisle = x.id order by id) i)))
  from asks a join sees s on s.who = a.member join aisle x on x.list = s.list
union all
select a.who, 'list/' || i.list, 'an-item', i.id, json_object('text', i.text, 'done', i.done, 'file', i.file)
  from asks a join sees s on s.who = a.member join item i on i.list = s.list;
