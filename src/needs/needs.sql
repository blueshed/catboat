-- The `needs` doc: what the live assemblies need of the member's compute (`needs.ts`). It is made again at each start, after
-- compute's rules, where the store has assemblies. Each is an `a-need`, keyed by its name (a cell's, `sources/<id>`, or
-- `credentials/<name>`), with:
--   `what`      a `cell`, a `source` or a `credential`
--   `need`      what its file says of it, but for its `example`, which is for Preview alone
--   `file`      the file that needs it, or the first by name where several do. Where any of them needs it shared, or to post,
--               `need` says so
--   `optional`  whether the member may do without it, as they may where every file that needs it says so
--   `met`       whether the member has it: the cell; or the source, or in its place a formula, in the cell it would feed,
--               that reads another member's; or a credential by that name for that host, which may post if it has to
--   `differs`   whether the member's formula, or their source's entry, is other than the need gives. One that reads another
--               member's doesn't count
--   `unshared`  whether it is needed shared with everyone, and the member's isn't
--   `shared`    the members who share this cell, or the cell that the source feeds, with this member, each as
--               `{ member, name }`: theirs can be used in place of setting it up. A cell that the need shares with everyone
--               has none, as each member is to have their own
--   `left`      whether no live file needs it, though one once did, and the member's is still as that file gave it. `file` is
--               then the last that did
-- Cells are listed before sources, so that a source feeds a cell which has its type already, and credentials come last. An
-- agent has no needs.
create view doc_needs (who, doc, kind, key, fields, sort) as
with live as (
  select l.name file, c.code from catboat_assembly_live l
  join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
  where l.name glob '*.needs.json' and json_valid(c.code)
),
every_one as (
  select file, n.key key, iif(n.key glob 'sources/*', 'source', 'cell') what, json_remove(n.value, '$.example') need
    from live, json_each(live.code, '$.cells') n
  union all
  select file, 'credentials/' || n.key, 'credential', n.value from live, json_each(live.code, '$.credentials') n
),
-- each need once, from the first file that has it; shared with everyone, or to post, where any file says so
said as (
  select file, key, what, everyone, optional,
    iif(everyone, json_set(need, '$.shared', json('["*"]')), iif(posts, json_set(need, '$.posts', json('true')), need)) need,
    posts
  from (select *, row_number() over (partition by key order by file) nth,
      max(json_extract(need, '$.shared[0]') is '*') over (partition by key) everyone,
      max(json_extract(need, '$.posts') is 1) over (partition by key) posts,
      min(json_extract(need, '$.optional') is 1) over (partition by key) optional
    from every_one)
  where nth = 1
),
-- with the cell that each need is about: itself, or the one that a source feeds
named as (
  select file, key, what, need, everyone, posts, optional, iif(what = 'source', substr(json_extract(need, '$.json.into'), 3), key) cell from said
),
-- each cell or source that a file once live needed, and none does now, with the version it was in
once as (
  select c.name file, n.key key, iif(n.key glob 'sources/*', 'source', 'cell') what,
    json_remove(n.value, '$.example') need, p.version version
  from catboat_assembly_code c join catboat_assembly p on p.id = c.assembly and p.version is not null,
    json_each(iif(json_valid(c.code), c.code, '{}'), '$.cells') n
  where c.name glob '*.needs.json' and n.key not in (select key from said)
)
select a.who, 'needs', 'a-need', n.key,
  json_object('what', n.what, 'need', json(n.need), 'file', n.file, 'left', json('false'),
    'optional', json(iif(n.optional, 'true', 'false')),
    'met', json(iif(case n.what
      when 'credential' then exists (select 1 from catboat_compute_credential k
        where k.who = a.member and k.name = substr(n.key, 13) and k.host = json_extract(n.need, '$.host')
        and (k.posts or not n.posts))
      when 'source' then exists (select 1 from catboat_cell c where c.member = a.member
        and (c.path = n.key or c.path = n.cell and c.formula is not null))
      else exists (select 1 from catboat_cell c where c.member = a.member and c.path = n.key) end, 'true', 'false')),
    'differs', json(iif(exists (select 1 from catboat_cell c where c.member = a.member and c.path = n.key and case n.what
      when 'source' then c.formula is not null or c.value is not json(json_extract(n.need, '$.json'))
      else json_extract(n.need, '$.formula') is not null and c.formula is not json_extract(n.need, '$.formula')
        and coalesce(c.formula, '') not in (select '{/' || id || '/' || n.key || '}' from member) end),
      'true', 'false')),
    'unshared', json(iif(n.everyone and exists (select 1 from catboat_cell c where c.member = a.member and c.path = n.key
      and not exists (select 1 from json_each(c.shared) s where s.value = '*')), 'true', 'false')),
    'shared', json((select json_group_array(json_object('member', c.member, 'name', m.name))
      from catboat_cell c join member m on m.id = c.member
      where n.what <> 'credential' and coalesce(json_extract(n.need, '$.shared'), '[]') = '[]' and c.path = n.cell
        and c.member <> a.member and exists (select 1 from json_each(c.shared) s where s.value in ('*', a.member))))),
  printf('%s %d %s', n.file, case n.what when 'cell' then 1 when 'source' then 2 else 3 end, n.key)
from asks a join member am on am.id = a.member and not am.agent join named n
where a.who not glob 'compute/*'
union all
select who, 'needs', 'a-need', key, json_object('what', what, 'need', json(need), 'file', file, 'left', json('true'),
    'optional', json('false'), 'met', json('true'), 'differs', json('false'), 'unshared', json('false'), 'shared', json('[]')),
  '~ ' || key
from (select a.who, n.*, row_number() over (partition by a.who, n.key order by n.version desc) nth
  from asks a join member am on am.id = a.member and not am.agent join once n
    join catboat_cell c on c.member = a.member and c.path = n.key
  where a.who not glob 'compute/*' and case
    when json_extract(n.need, '$.formula') is not null then c.formula is json_extract(n.need, '$.formula')
    when n.what = 'source' then c.value is json(json_extract(n.need, '$.json'))
    else c.formula is null end)
where nth = 1;

-- The member, or their agent, sets a need up by writing `use` to it:
--   "mine"      adds the cell or the source as the need gives it; or, where theirs `differs`, puts its formula or its entry
--               right, and changes nothing else of it
--   <member>    makes the cell, or the cell that the source feeds, a formula that reads that member's, which they share
--   "everyone"  shares one that is `unshared` with everyone
--   "none"      takes away one that is `left`, and with a source the cell it fed, unless something live needs that
-- Each is done by a write to `doc_cells`, and so is held to the same rules as a member's own. A credential isn't set up here:
-- it is given at the member's own page.
--
-- The statements run in this order, each only where its own condition holds: refuse what can't be done; put right what differs, or share
-- it, or take it away, for a cell that is there; refuse a `use` that is none of these; and last, set up the cell: add it as the
-- need gives it, or make it read another member's.
create trigger catboat_need_use instead of update on doc_needs when old.kind = 'a-need' begin
  select raise(abort, 'a credential is given at your own page, in Credentials')
    where old.fields ->> 'what' = 'credential';
  select raise(abort, 'nothing needs ' || old.key || ' now: use is "none", to take it away')
    where old.fields ->> 'left' and new.fields ->> 'use' is not 'none';
  select raise(abort, old.key || ' is set up already')
    where old.fields ->> 'met' and not old.fields ->> 'left'
      and not (old.fields ->> 'differs' and new.fields ->> 'use' is 'mine'
        or old.fields ->> 'unshared' and new.fields ->> 'use' is 'everyone');
  update doc_cells set fields = json_patch(fields, iif(old.fields ->> 'what' = 'source',
      json_object('formula', null, 'json', (old.fields -> '$.need.json') || ''),
      json_object('formula', old.fields ->> '$.need.formula')))
    where who = new.who and doc = 'cells' and kind = 'a-cell' and key = old.key and old.fields ->> 'differs'
      and new.fields ->> 'use' = 'mine';
  update doc_cells set fields = json_set(fields, '$.shared', json('["*"]'))
    where who = new.who and doc = 'cells' and kind = 'a-cell' and key = old.key and new.fields ->> 'use' = 'everyone';
  delete from doc_cells where who = new.who and doc = 'cells' and kind = 'a-cell' and old.fields ->> 'left'
    and (key = old.key or old.fields ->> 'what' = 'source' and key = substr(old.fields ->> '$.need.json.into', 3)
      and fields ->> 'formula' is null
      and key not in (select n.key from doc_needs n where n.who = new.who and not n.fields ->> 'left'));
  select raise(abort, 'use is "mine", or a member who shares ' || old.key || ' with you')
    where not old.fields ->> 'left' and new.fields ->> 'use' is not 'mine' and not (old.fields ->> 'unshared' and new.fields ->> 'use' is 'everyone')
      and not exists (select 1 from json_each(old.fields, '$.shared') s
      where s.value ->> 'member' = new.fields ->> 'use' and json_type(new.fields, '$.use') = 'integer');
  insert into doc_cells (who, doc, kind, fields)
  select new.who, 'cells', 'a-cell', json_object('name', old.key,
      -- `|| ''` makes the JSON value into text, which a cast would leave as JSON
      'json', (old.fields -> '$.need.json') || '', 'formula', old.fields ->> '$.need.formula',
      'type', old.fields ->> '$.need.type', 'shared', coalesce(old.fields -> '$.need.shared', json('[]')))
  where new.fields ->> 'use' = 'mine' and not old.fields ->> 'met';
  -- a cell the member has already is made to read the other's, and keeps its type; where they have none, one is added
  update doc_cells set fields = json_patch(fields,
      json_object('formula', '{/' || (new.fields ->> 'use') || '/' || key || '}'))
    where who = new.who and doc = 'cells' and kind = 'a-cell' and json_type(new.fields, '$.use') = 'integer'
      and key = iif(old.fields ->> 'what' = 'source', substr(old.fields ->> '$.need.json.into', 3), old.key);
  insert into doc_cells (who, doc, kind, fields)
  select new.who, 'cells', 'a-cell', json_object('name', cell,
      'formula', '{/' || (new.fields ->> 'use') || '/' || cell || '}', 'type', old.fields ->> '$.need.type',
      'shared', json('[]'))
  from (select iif(old.fields ->> 'what' = 'source', substr(old.fields ->> '$.need.json.into', 3), old.key) cell)
  where json_type(new.fields, '$.use') = 'integer'
    and not exists (select 1 from catboat_cell where member = (select member from asks where who = new.who)
      and path = cell);
end;
