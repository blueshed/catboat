-- Who may read the trail by default: the first member, unless the app says `auditors (member)` of its own.
create view if not exists auditors (member) as select 1;

-- Recent writes, newest first (`sort` = -id): read-only, bounded so the doc stays quick while `catboat_trail` holds all.
-- `fields` stays a JSON string (as an assembly's `code` does), so a logged payload never turns into child elements.
create view trail (who, doc, kind, key, fields, sort) as
select m.id, 'trail', 'a-write', e.id, json_object(
    'at', e.at, 'who', e.who, 'by', e.by_name, 'via', e.via,
    'colour', c.colour,
    'op', e.op, 'doc', e.doc, 'kind', e.kind, 'target', e.key, 'fields', e.fields
  ), -e.id
  from member m
  join (select * from catboat_trail order by id desc limit (select n from catboat_trail_limit where id = 1)) e
  left join catboat_member_colour c on c.member = e.by
  where not m.agent and m.id in (select auditors.member from auditors);

-- The `trail` doc: as `trail` says it, unless the app says its own `doc_trail` (for per-doc rules, or to let agents read).
create view if not exists doc_trail (who, doc, kind, key, fields, sort) as select * from trail;
