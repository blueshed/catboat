-- Compute's docs and their rules, made again at each start after the app's SQL. `computeTables` (`compute.ts`) says what each
-- table is for.
--
-- `cells` is a member's own cells, written by them and their agents. Each is an `a-cell`, keyed by its `name` (`price`, or
-- `cart/total`), with:
--   `json`     its value as JSON text, if it has one
--   `formula`  what its value is worked out by, if it is, from other cells
--   `type`     its media type: what it is, and how it shows
--   `error`    why its formula couldn't be worked out, or its source can't run. Its value is then the last it had
--   `trouble`  why its value is out of date though nothing is wrong with the cell itself: a source that feeds it, or a cell
--              it reads, can't go on. It begins with the name of the cell where that began
--   `shared`   who else may read it: member ids, or "*" for everyone; and `with`, the names of those members
--   `at`       when its value was last set
--
-- `cells/<id>` is what member <id> shares with whoever asks: the values alone, and never a formula. It says that one couldn't
-- be worked out, or is out of date, but not why, as that may tell what is in a cell they don't share. `cells/*` is all that
-- every other member shares, each keyed as a formula names it (`/2/guests`), with the `member` whose it is, their name
-- (`by`) and the cell's own `name`.
--
-- A member's sources read docs as `compute/<id>`, which is an agent of theirs, so no source puts in a cell what an agent may
-- not see.
create view doc_cells (who, doc, kind, key, fields, sort) as
select a.who, 'cells', 'a-cell', c.path,
  json_object('name', c.path, 'json', c.value, 'formula', c.formula, 'type', c.type, 'error', c.error, 'trouble', c.trouble,
    'shared', json(c.shared), 'with', (select group_concat(m.name, ', ' order by m.name) from json_each(c.shared) s
      join member m on m.id = s.value), 'at', c.at),
  c.path
from asks a join catboat_cell c on c.member = a.member
union all
select a.who, 'cells/' || c.member, 'a-cell', c.path,
  json_object('json', c.value, 'type', c.type, 'error', iif(c.error is null, null, 'it couldn''t be worked out'),
    'trouble', iif(c.trouble is null, null, 'it isn''t up to date'), 'at', c.at), c.path
from asks a join catboat_cell c on c.member <> a.member
where exists (select 1 from json_each(c.shared) s where s.value in ('*', a.member))
union all
select a.who, 'cells/*', 'a-cell', '/' || c.member || '/' || c.path,
  json_object('member', c.member, 'by', m.name, 'name', c.path, 'json', c.value, 'type', c.type,
    'error', iif(c.error is null, null, 'it couldn''t be worked out'), 'trouble', iif(c.trouble is null, null, 'it isn''t up to date'), 'at', c.at), m.name || ' ' || c.path
from asks a join catboat_cell c on c.member <> a.member join member m on m.id = c.member
where exists (select 1 from json_each(c.shared) s where s.value in ('*', a.member));

-- Adding a cell takes its name, a value (`json`) or a `formula`, a `type`, and who it is `shared` with. The name is written
-- without `~/`, and one already taken is refused. With a formula, `json` is taken to be its result, and passed over: so undo
-- can add a cell again just as the doc gave it.
create trigger catboat_cell_add instead of insert on doc_cells when new.kind = 'a-cell' begin
  select raise(abort, 'a cell is added to your own cells') where new.doc <> 'cells';
  select raise(abort, 'compute is a member''s') where new.who glob 'compute/*'
    or not exists (select 1 from asks a join member m on m.id = a.member and not m.agent where a.who = new.who);
  select raise(abort, 'a cell needs a name')
    where trim(coalesce(new.fields ->> 'name', ''), ' /') = '' or json_type(new.fields, '$.name') <> 'text';
  select raise(abort, 'a name is a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot')
    where new.fields ->> 'name' glob '*[~*{}]*' or trim(new.fields ->> 'name', ' /') glob '*//*'
      or instr(new.fields ->> 'name', char(0)) -- `glob` stops reading at a NUL
      or '/' || trim(new.fields ->> 'name', ' /') || '/' glob '*/./*' or '/' || trim(new.fields ->> 'name', ' /') || '/' glob '*/../*';
  select raise(abort, 'json is the value as JSON text, as "3" or "\"words\""')
    where json_type(new.fields, '$.json') <> 'null'
      and (json_type(new.fields, '$.json') <> 'text' or not json_valid(new.fields ->> 'json'));
  select raise(abort, 'a value is at most 5 MiB, as JSON') where length(cast(new.fields ->> 'json' as blob)) > 5242880;
  select raise(abort, 'formula is words, as {~/guests} * 2')
    where json_type(new.fields, '$.formula') not in ('text', 'null');
  select raise(abort, 'shared is a list of members, or "*" for everyone')
    where json_type(new.fields, '$.shared') <> 'array'
      or exists (select 1 from json_each(new.fields -> 'shared') s
        where not (s.value = '*' and s.type = 'text' or s.type = 'integer' and s.value > 0));
  select raise(abort, 'there is a cell called ' || trim(new.fields ->> 'name', ' /') || ': change it')
    where exists (select 1 from catboat_cell where member = (select member from asks where who = new.who)
      and path = trim(new.fields ->> 'name', ' /'));
  -- with one more, the one that didn't run would be the last by name, and perhaps not the new one
  select raise(abort, 'at most 20 sources run, and you have 20: take one away first')
    where trim(new.fields ->> 'name', ' /') glob 'sources/*' and trim(new.fields ->> 'name', ' /') not glob 'sources/*/*'
      and (select count(*) from catboat_cell where member = (select member from asks where who = new.who)
        and path glob 'sources/*' and path not glob 'sources/*/*') >= 20;
  insert into catboat_cell (member, path, value, formula, type, shared, at)
  values ((select member from asks where who = new.who), trim(new.fields ->> 'name', ' /'),
    iif(new.fields ->> 'formula' is null, json(new.fields ->> 'json'), null), new.fields ->> 'formula',
    new.fields ->> 'type', coalesce(new.fields -> 'shared', '[]'),
    iif(new.fields ->> 'formula' is null and new.fields ->> 'json' is not null, strftime('%Y-%m-%dT%H:%M:%fZ'), null));
end;

-- Changing a cell takes what its fields are to become. With a `formula` it is worked out by that, and without one it holds its
-- `json`: so `{ "formula": null, "json": "5" }` turns a formula into a value. `error` and `at` are compute's own to write.
-- Where nothing differs, nothing is written. `{ "run": true }` runs a source at once, whenever it is next due, and changes
-- nothing in its entry: `asked` counts how often that was asked.
create trigger catboat_cell_edit instead of update on doc_cells when old.kind = 'a-cell' begin
  select raise(abort, 'a cell is changed by its member, in their own cells') where new.doc <> 'cells';
  select raise(abort, 'compute is a member''s') where new.who glob 'compute/*';
  select raise(abort, 'json is the value as JSON text, as "3" or "\"words\""')
    where json_type(new.fields, '$.json') <> 'null'
      and (json_type(new.fields, '$.json') <> 'text' or not json_valid(new.fields ->> 'json'));
  select raise(abort, 'a value is at most 5 MiB, as JSON') where length(cast(new.fields ->> 'json' as blob)) > 5242880;
  select raise(abort, 'formula is words, as {~/guests} * 2')
    where json_type(new.fields, '$.formula') not in ('text', 'null');
  select raise(abort, 'shared is a list of members, or "*" for everyone')
    where json_type(new.fields, '$.shared') not in ('array', 'null')
      or exists (select 1 from json_each(new.fields -> 'shared') s
        where not (s.value = '*' and s.type = 'text' or s.type = 'integer' and s.value > 0));
  select raise(abort, 'run is asked of a source, a cell under sources/, and true')
    where new.fields ->> 'run' is not null and (json_type(new.fields, '$.run') <> 'true'
      or old.key not glob 'sources/*' or old.key glob 'sources/*/*' or new.fields ->> 'formula' is not null);
  update catboat_cell set
    asked = asked + coalesce(new.fields ->> 'run', 0),
    formula = new.fields ->> 'formula',
    value = iif(new.fields ->> 'formula' is null, json(new.fields ->> 'json'), value),
    error = iif(new.fields ->> 'formula' is null, null, error),
    -- a value that the member writes is up to date
    trouble = iif(new.fields ->> 'formula' is null and (formula is not null
      or new.fields ->> 'json' is not old.fields ->> 'json'), null, trouble),
    type = new.fields ->> 'type',
    shared = coalesce(new.fields -> 'shared', '[]'),
    -- a formula has no time of its own: the cells it reads have
    at = iif(new.fields ->> 'formula' is not null, null,
      iif(formula is not null or new.fields ->> 'json' is not old.fields ->> 'json', strftime('%Y-%m-%dT%H:%M:%fZ'), at))
  where member = (select member from asks where who = new.who) and path = old.key
    and (formula is not new.fields ->> 'formula' or type is not new.fields ->> 'type'
      or shared is not coalesce(new.fields -> 'shared', '[]') or new.fields ->> 'run'
      or new.fields ->> 'formula' is null and (value is not json(new.fields ->> 'json') or error is not null));
end;

create trigger catboat_cell_remove instead of delete on doc_cells when old.kind = 'a-cell' begin
  select raise(abort, 'a cell is removed by its member, from their own cells') where old.doc <> 'cells';
  select raise(abort, 'compute is a member''s') where old.who glob 'compute/*';
  delete from catboat_cell where member = (select member from asks where who = old.who) and path = old.key;
end;

-- Whatever changes a cell, a write or a source or a formula worked out, marks it, so that compute works out the formulas that
-- read it before the write is done (`settle`). It is marked where its formula or its name changes, or anything that a formula
-- reads of it does: its value, who may read it, and whether it is up to date. `where not exists` is used and not
-- `insert or ignore`, as an upsert that fires this trigger would put its own conflict rule in place of `ignore`.
create trigger catboat_cell_added after insert on catboat_cell begin
  insert into catboat_cell_dirty (member, path) select new.member, new.path
    where not exists (select 1 from catboat_cell_dirty where member = new.member and path = new.path);
end;
create trigger catboat_cell_changed after update on catboat_cell
when old.value is not new.value or old.formula is not new.formula or old.shared is not new.shared
  or old.error is not new.error or old.trouble is not new.trouble
  or old.member is not new.member or old.path is not new.path begin
  insert into catboat_cell_dirty (member, path) select new.member, new.path
    where not exists (select 1 from catboat_cell_dirty where member = new.member and path = new.path);
  -- where it has moved, what read it at its old name is worked out again too
  insert into catboat_cell_dirty (member, path) select old.member, old.path
    where (old.member is not new.member or old.path is not new.path)
      and not exists (select 1 from catboat_cell_dirty where member = old.member and path = old.path);
end;
create trigger catboat_cell_gone after delete on catboat_cell begin
  insert into catboat_cell_dirty (member, path) select old.member, old.path
    where not exists (select 1 from catboat_cell_dirty where member = old.member and path = old.path);
  -- a source is gone: what reads the cell it fed stops saying why that is out of date, even where that cell never existed
  insert into catboat_cell_dirty (member, path) select old.member, substr(old.value ->> 'into', 3)
    where old.path glob 'sources/*' and old.value ->> 'into' glob '~/*'
      and not exists (select 1 from catboat_cell_dirty where member = old.member and path = substr(old.value ->> 'into', 3));
  delete from catboat_source_set where member = old.member and 'sources/' || source = old.path;
  update catboat_cell set trouble = null where old.path glob 'sources/*' and member = old.member and formula is null
    and substr(trouble, 1, length(old.path) + 2) = old.path || ': ';
end;

-- When a source last set its cell, and what it said on the cell it feeds, belong to its entry. Once that is changed they are
-- forgotten, as they are when it is taken away (above), and it begins anew.
create trigger catboat_source_said after update of value on catboat_cell
when old.path glob 'sources/*' and old.value is not new.value begin
  insert into catboat_cell_dirty (member, path) select old.member, substr(old.value ->> 'into', 3)
    where old.value ->> 'into' glob '~/*'
      and not exists (select 1 from catboat_cell_dirty where member = old.member and path = substr(old.value ->> 'into', 3));
  delete from catboat_source_set where member = old.member and 'sources/' || source = old.path;
  update catboat_cell set trouble = null where member = old.member and formula is null
    and substr(trouble, 1, length(old.path) + 2) = old.path || ': ';
end;

-- When a member goes, so does their compute: their cells, their credentials, and what others shared with them.
create trigger catboat_compute_member_gone after delete on member begin
  delete from catboat_cell where member = old.id;
  delete from catboat_compute_credential where who = old.id;
  delete from catboat_post where member = old.id;
  delete from catboat_credential_posts where member = old.id;
  update catboat_cell set shared = (select json_group_array(s.value) from json_each(shared) s where s.value is not old.id)
  where exists (select 1 from json_each(shared) s where s.value = old.id);
end;

-- `credentials` is a member's own (`sources/credentials/credentials.ts`). Each is an `a-credential`, keyed by its name, with its
-- `host`, where it goes there (`header` or `query`), and whether a source may post with it (`posts`), which none may until the
-- member says so. Its value is never told. It is given (`value`) at the member's own page, and never by an agent. Writing
-- `check`, an address, asks the server how that address answers the credential, and `checked` then says (`{ said, fails }`).
create view doc_credentials (who, doc, kind, key, fields, sort) as
select a.who, 'credentials', 'a-credential', k.name,
  json_object('host', k.host, 'header', k.header, 'query', k.query,
    'posts', json(iif(k.posts, 'true', 'false')), 'checked', json(k.checked)), k.name
from asks a join catboat_compute_credential k on k.who = a.member
where a.who not glob 'compute/*';

-- The server checks a write first (`credentialWritten`), and these rules hold to the same: an agent may only ask for a check,
-- and a new host needs the value given again.
create trigger catboat_credential_add instead of insert on doc_credentials
when new.doc = 'credentials' and new.kind = 'a-credential' begin
  select raise(abort, 'a credential is given at your own page, never by an agent')
    where exists (select 1 from asks where who = new.who and agent);
  insert into catboat_compute_credential (who, name, host, header, query, value, checking, posts)
  values ((select member from asks where who = new.who), new.fields ->> 'name', new.fields ->> 'host',
    new.fields ->> 'header', new.fields ->> 'query', encrypt(new.fields ->> 'value'), new.fields ->> 'check',
    coalesce(new.fields ->> 'posts', 0));
end;

create trigger catboat_credential_edit instead of update on doc_credentials when old.kind = 'a-credential' begin
  select raise(abort, 'a credential is given at your own page, never by an agent')
    where exists (select 1 from asks where who = new.who and agent)
      and (new.fields ->> 'host' is not old.fields ->> 'host' or new.fields ->> 'header' is not old.fields ->> 'header'
        or new.fields ->> 'query' is not old.fields ->> 'query' or new.fields ->> 'posts' is not old.fields ->> 'posts'
        or coalesce(new.fields ->> 'value', '') <> '');
  select raise(abort, old.key || '''s value was given for ' || (old.fields ->> 'host') || ': give it again for '
      || (new.fields ->> 'host'))
    where new.fields ->> 'host' is not old.fields ->> 'host' and coalesce(new.fields ->> 'value', '') = '';
  update catboat_compute_credential set
    host = new.fields ->> 'host', header = new.fields ->> 'header', query = new.fields ->> 'query',
    posts = coalesce(new.fields ->> 'posts', 0),
    value = iif(coalesce(new.fields ->> 'value', '') = '', value, encrypt(new.fields ->> 'value')),
    checking = new.fields ->> 'check',
    checked = iif(new.fields ->> 'check' is null and new.fields ->> 'host' is old.fields ->> 'host'
      and new.fields ->> 'header' is old.fields ->> 'header' and new.fields ->> 'query' is old.fields ->> 'query'
      and coalesce(new.fields ->> 'value', '') = '', checked, null)
  where who = (select member from asks where who = new.who) and name = old.key;
end;

create trigger catboat_credential_forget instead of delete on doc_credentials when old.kind = 'a-credential' begin
  select raise(abort, 'a credential is forgotten at your own page, never by an agent')
    where exists (select 1 from asks where who = old.who and agent);
  delete from catboat_compute_credential where who = (select member from asks where who = old.who) and name = old.key;
end;
