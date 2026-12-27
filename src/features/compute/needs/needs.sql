-- `needs`: what the live assemblies need of the member's compute (`*.needs.json`, `src/features/compute/needs/needs.ts`), made again at each
-- start after compute's rules where the store has assemblies too (`computeSql`). Each `a-need`, keyed by its name (a
-- cell's, `sources/<id>`, or `credentials/<name>`), says:
--   `what`      it is: a `cell`, a `source` or a `credential`
--   `need`      as its file says it, but for its `example`, which is for Preview alone
--   `file`      that says it: the first by name, where two do, shared, or to post, where any says so
--   `optional`  whether the member may do without it, as every file that says it says so
--   `met`       whether the member has the cell, or the source, or the cell it feeds as a formula, read from another
--               member's; or a credential by that name for that host, which may post where one is needed to
--   `differs`   whether the member's formula, or source's entry, is otherwise than the need says it, and isn't read from
--               another member's: a later assembly changed it, or they did
--   `unshared`  whether an app needs it shared with everyone, and the member's isn't
--   `shared`    the members who share the cell it is, or the cell the source feeds, with the member, each
--               `{ member, name }`, so one may be used in place of setting it up; none for a cell the need itself shares
--               with everyone, as each member has their own
--   `left`      whether nothing live needs it: a cell or a source of the member's, still as some file once live said it
--               (its formula, its source's entry, or a value by its name), by the `file` that last said it
-- Cells come before sources, so a source feeds a cell already made with its type, and credentials last. An agent's compute
-- reads none.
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
-- each once, by the first file to say it; shared with everyone, or to post, where any file says so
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
-- the cell each need is: its own name, or the cell a source feeds
named as (
  select file, key, what, need, everyone, posts, optional, iif(what = 'source', substr(json_extract(need, '$.json.into'), 3), key) cell from said
),
-- each cell or source a file once live said, that none live says now, the latest first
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

-- A need is set up by the member, or their agent, one at a time and only when asked, by `use`:
--   "mine"      the cell, or the source, is added as the need says it; or, where it `differs`, its formula, or its entry,
--               is made what the need says, and nothing else of it changed
--   <member>    the cell, or the cell the source feeds, is made a formula reading that member's, which they share
--   "everyone"  one that is `unshared` is shared with everyone
--   "none"      one `left` is taken away, a source with the cell it fed, where nothing live needs that
-- Each is written as the member's own write of it is (`doc_cells`), and held to its rules. A credential is given at the
-- member's own page, in Credentials.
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
      -- the value as JSON text: `||` makes it words, where a cast would keep it JSON
      'json', (old.fields -> '$.need.json') || '', 'formula', old.fields ->> '$.need.formula',
      'type', old.fields ->> '$.need.type', 'shared', coalesce(old.fields -> '$.need.shared', json('[]')))
  where new.fields ->> 'use' = 'mine' and not old.fields ->> 'met';
  -- the cell they keep already is made to read theirs, its type as it was; where they keep none, one is added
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
