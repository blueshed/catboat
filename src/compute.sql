-- Compute's docs and their rules (`catboat/compute`), made again at each start after the app's SQL. Its tables are
-- made once (`computeTables`): `catboat_cell`, `catboat_cell_input`, `catboat_cell_dirty`, `catboat_source_set` and
-- `catboat_compute_credential`.
--
-- `cells` is a member's own: each `a-cell`, keyed by its `name` (`price`, or `cart/total`), says it, `json` (its value as
-- JSON text, none while it has none), `formula` (one worked out over other cells), `type` (its media type: what it is,
-- and how it shows), `error` (why its formula has no value now), `shared` (who else may read it: member ids, or "*",
-- everyone) and `at` (when its value was last set). `cells/<id>` is member <id>'s cells shared with whoever asks, their
-- values alone, never their formulas. A member's cells are written by them and their agents; their sources read their
-- docs as `compute/<id>`, an agent of theirs, so a cell holds nothing an agent may not see.
create view doc_cells (who, doc, kind, key, fields, sort) as
select a.who, 'cells', 'a-cell', c.path,
  json_object('name', c.path, 'json', c.value, 'formula', c.formula, 'type', c.type, 'error', c.error, 'shared', json(c.shared), 'at', c.at),
  c.path
from asks a join catboat_cell c on c.member = a.member
union all
select a.who, 'cells/' || c.member, 'a-cell', c.path,
  json_object('json', c.value, 'type', c.type, 'error', c.error, 'at', c.at), c.path
from asks a join catboat_cell c on c.member <> a.member
where exists (select 1 from json_each(c.shared) s where s.value in ('*', a.member));

-- A cell is added by its name, a value (`json`) or a `formula`, a `type`, and who it is `shared` with. A name is
-- written as a path below one's own, without `~/`; one taken is changed, not added again. With a formula, `json` is
-- its result, worked out, and is let be, so a cell is added again as the doc says it (as undo does).
create trigger catboat_cell_add instead of insert on doc_cells when new.kind = 'a-cell' begin
  select raise(abort, 'a cell is added to your own cells') where new.doc <> 'cells';
  select raise(abort, 'compute is a member''s') where new.who glob 'compute/*'
    or not exists (select 1 from asks a join member m on m.id = a.member and not m.agent where a.who = new.who);
  select raise(abort, 'a cell needs a name')
    where trim(coalesce(new.fields ->> 'name', ''), ' /') = '' or json_type(new.fields, '$.name') <> 'text';
  select raise(abort, 'a name is a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot')
    where new.fields ->> 'name' glob '*[~*{}]*' or trim(new.fields ->> 'name', ' /') glob '*//*'
      or '/' || trim(new.fields ->> 'name', ' /') || '/' glob '*/./*' or '/' || trim(new.fields ->> 'name', ' /') || '/' glob '*/../*';
  select raise(abort, 'json is the value as JSON text, as "3" or "\"words\""')
    where json_type(new.fields, '$.json') <> 'null'
      and (json_type(new.fields, '$.json') <> 'text' or not json_valid(new.fields ->> 'json'));
  select raise(abort, 'a value is at most 1 MiB, as JSON') where length(cast(new.fields ->> 'json' as blob)) > 1048576;
  select raise(abort, 'formula is words, as {~/guests} * 2')
    where json_type(new.fields, '$.formula') not in ('text', 'null');
  select raise(abort, 'shared is a list of members, or "*" for everyone')
    where json_type(new.fields, '$.shared') <> 'array'
      or exists (select 1 from json_each(new.fields -> 'shared') s
        where not (s.value = '*' and s.type = 'text' or s.type = 'integer' and s.value > 0));
  select raise(abort, 'there is a cell called ' || trim(new.fields ->> 'name', ' /') || ': change it')
    where exists (select 1 from catboat_cell where member = (select member from asks where who = new.who)
      and path = trim(new.fields ->> 'name', ' /'));
  insert into catboat_cell (member, path, value, formula, type, shared, at)
  values ((select member from asks where who = new.who), trim(new.fields ->> 'name', ' /'),
    iif(new.fields ->> 'formula' is null, json(new.fields ->> 'json'), null), new.fields ->> 'formula',
    new.fields ->> 'type', coalesce(new.fields -> 'shared', '[]'),
    iif(new.fields ->> 'formula' is null and new.fields ->> 'json' is not null, strftime('%Y-%m-%dT%H:%M:%fZ'), null));
end;

-- A cell is changed as its fields are said to become: one with a `formula` is worked out by it; one with none holds
-- its `json` (`{ "formula": null, "json": "5" }` makes a formula a value; a formula's `json`, its result, none while it
-- has none, is let be). Its `error` and `at` are compute's to say. Said as it is, nothing is written.
create trigger catboat_cell_edit instead of update on doc_cells when old.kind = 'a-cell' begin
  select raise(abort, 'a cell is changed by its member, in their own cells') where new.doc <> 'cells';
  select raise(abort, 'compute is a member''s') where new.who glob 'compute/*';
  select raise(abort, 'json is the value as JSON text, as "3" or "\"words\""')
    where json_type(new.fields, '$.json') <> 'null'
      and (json_type(new.fields, '$.json') <> 'text' or not json_valid(new.fields ->> 'json'));
  select raise(abort, 'a value is at most 1 MiB, as JSON') where length(cast(new.fields ->> 'json' as blob)) > 1048576;
  select raise(abort, 'formula is words, as {~/guests} * 2')
    where json_type(new.fields, '$.formula') not in ('text', 'null');
  select raise(abort, 'shared is a list of members, or "*" for everyone')
    where json_type(new.fields, '$.shared') not in ('array', 'null')
      or exists (select 1 from json_each(new.fields -> 'shared') s
        where not (s.value = '*' and s.type = 'text' or s.type = 'integer' and s.value > 0));
  update catboat_cell set
    formula = new.fields ->> 'formula',
    value = iif(new.fields ->> 'formula' is null, json(new.fields ->> 'json'), value),
    error = iif(new.fields ->> 'formula' is null, null, error),
    type = new.fields ->> 'type',
    shared = coalesce(new.fields -> 'shared', '[]'),
    at = iif(new.fields ->> 'formula' is null and new.fields ->> 'json' is not old.fields ->> 'json',
      strftime('%Y-%m-%dT%H:%M:%fZ'), at)
  where member = (select member from asks where who = new.who) and path = old.key
    and (formula is not new.fields ->> 'formula' or type is not new.fields ->> 'type'
      or shared is not coalesce(new.fields -> 'shared', '[]')
      or new.fields ->> 'formula' is null and (value is not json(new.fields ->> 'json') or error is not null));
end;

create trigger catboat_cell_remove instead of delete on doc_cells when old.kind = 'a-cell' begin
  select raise(abort, 'a cell is removed by its member, from their own cells') where old.doc <> 'cells';
  select raise(abort, 'compute is a member''s') where old.who glob 'compute/*';
  delete from catboat_cell where member = (select member from asks where who = old.who) and path = old.key;
end;

-- Each cell changed, however it is (a write, a source, a formula worked out), is marked, for compute to work out the
-- formulas that read it again before the write is done: what a formula reads of it (its value, and who may read it),
-- its own formula, or where it is; its type, its error or when it was set alone reaches nothing. A mark is made where
-- there is none (not `or ignore`, which an upsert's own conflict rule would override).
create trigger catboat_cell_added after insert on catboat_cell begin
  insert into catboat_cell_dirty (member, path) select new.member, new.path
    where not exists (select 1 from catboat_cell_dirty where member = new.member and path = new.path);
end;
create trigger catboat_cell_changed after update on catboat_cell
when old.value is not new.value or old.formula is not new.formula or old.shared is not new.shared
  or old.member is not new.member or old.path is not new.path begin
  insert into catboat_cell_dirty (member, path) select new.member, new.path
    where not exists (select 1 from catboat_cell_dirty where member = new.member and path = new.path);
  -- moved, what read it where it was is worked out again too
  insert into catboat_cell_dirty (member, path) select old.member, old.path
    where (old.member is not new.member or old.path is not new.path)
      and not exists (select 1 from catboat_cell_dirty where member = old.member and path = old.path);
end;
create trigger catboat_cell_gone after delete on catboat_cell begin
  insert into catboat_cell_dirty (member, path) select old.member, old.path
    where not exists (select 1 from catboat_cell_dirty where member = old.member and path = old.path);
  delete from catboat_source_set where member = old.member and 'sources/' || source = old.path;
end;

-- When a source last set its cell is its entry's: changed, what was set before is no longer what it says, and a server
-- started again fetches it at once.
create trigger catboat_source_said after update of value on catboat_cell
when old.path glob 'sources/*' and old.value is not new.value begin
  delete from catboat_source_set where member = old.member and 'sources/' || source = old.path;
end;

-- A member taken away takes their compute: their cells, their credentials, and what was shared with them. A member
-- invited later, given the same id, starts with none of it.
create trigger catboat_compute_member_gone after delete on member begin
  delete from catboat_cell where member = old.id;
  delete from catboat_compute_credential where who = old.id;
  update catboat_cell set shared = (select json_group_array(s.value) from json_each(shared) s where s.value is not old.id)
  where exists (select 1 from json_each(shared) s where s.value = old.id);
end;

-- `credentials` is a member's own: each `a-credential`, keyed by its name, says its `host` and where it goes there
-- (`header` or `query`), never its value; and `checked`, how an address last answered it (`{ said, fails }`). One is
-- given (`value`) at the member's own page, never by an agent: `catboat/compute` checks what is given before it is
-- kept. Writing `check` (an address), as it is given or later, asks the server how that address answers it, and the
-- answer comes back as `checked`.
create view doc_credentials (who, doc, kind, key, fields, sort) as
select a.who, 'credentials', 'a-credential', k.name,
  json_object('host', k.host, 'header', k.header, 'query', k.query, 'checked', json(k.checked)), k.name
from asks a join catboat_compute_credential k on k.who = a.member
where a.who not glob 'compute/*';

-- What `catboat/compute` checks is held here too: an agent only asks for a check, and a value is given again for a new
-- host.
create trigger catboat_credential_add instead of insert on doc_credentials when new.kind = 'a-credential' begin
  select raise(abort, 'a credential is given at your own page, never by an agent')
    where exists (select 1 from asks where who = new.who and agent);
  insert into catboat_compute_credential (who, name, host, header, query, value, checking)
  values ((select member from asks where who = new.who), new.fields ->> 'name', new.fields ->> 'host',
    new.fields ->> 'header', new.fields ->> 'query', encrypt(new.fields ->> 'value'), new.fields ->> 'check');
end;

create trigger catboat_credential_edit instead of update on doc_credentials when old.kind = 'a-credential' begin
  select raise(abort, 'a credential is given at your own page, never by an agent')
    where exists (select 1 from asks where who = new.who and agent)
      and (new.fields ->> 'host' is not old.fields ->> 'host' or new.fields ->> 'header' is not old.fields ->> 'header'
        or new.fields ->> 'query' is not old.fields ->> 'query' or coalesce(new.fields ->> 'value', '') <> '');
  select raise(abort, old.key || '''s value was given for ' || (old.fields ->> 'host') || ': give it again for '
      || (new.fields ->> 'host'))
    where new.fields ->> 'host' is not old.fields ->> 'host' and coalesce(new.fields ->> 'value', '') = '';
  update catboat_compute_credential set
    host = new.fields ->> 'host', header = new.fields ->> 'header', query = new.fields ->> 'query',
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
