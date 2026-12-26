-- Search: notes everyone keeps, found by SQLite's full-text index (FTS5) for the words each person last asked.
create table if not exists note (id integer primary key, by integer references member on delete set null,
  text text not null constraint "a note says something" check (trim(text) <> ''));
create virtual table if not exists note_words using fts5 (text, content = 'note', content_rowid = 'id');
create table if not exists asked (member integer primary key references member on delete cascade, words text not null);

-- Search: notes everyone keeps, found by SQLite's full-text index (FTS5) for the words each person last asked.
create trigger note_in after insert on note begin
  insert into note_words (rowid, text) values (new.id, new.text);
end;
create trigger note_out after delete on note begin
  insert into note_words (note_words, rowid, text) values ('delete', old.id, old.text);
end;
create trigger note_again after update of text on note begin
  insert into note_words (note_words, rowid, text) values ('delete', old.id, old.text);
  insert into note_words (rowid, text) values (new.id, new.text);
end;

-- what I asked, and each note that has every word of it: each word quoted, so whatever is typed is words, never
-- the index's own syntax
create view doc_search (who, doc, kind, key, fields) as
select a.who, 'search', 'the-search', a.member,
    json_object('words', coalesce(q.words, ''), 'notes', (select count(*) from note))
  from asks a left join asked q on q.member = a.member
union all
select a.who, 'search', 'a-note', n.id, json_object('text', n.text, 'mine', n.by is a.member)
  from asks a join asked q on q.member = a.member
  join note_words w on note_words match
    '"' || replace(replace(replace(replace(trim(q.words), '"', ''), '  ', ' '), '  ', ' '), ' ', '" "') || '"'
  join note n on n.id = w.rowid
  where trim(q.words) <> '';

create trigger asked_again instead of update on doc_search when new.kind = 'the-search' begin
  insert into asked (member, words) select member, trim(new.fields ->> 'words') from asks where who = new.who
    on conflict (member) do update set words = excluded.words where words is not excluded.words;
end;
create trigger noted instead of insert on doc_search when new.kind = 'a-note' begin
  insert into note (by, text) select member, trim(new.fields ->> 'text') from asks where who = new.who;
end;
create trigger note_gone instead of delete on doc_search when old.kind = 'a-note' begin
  select raise(abort, 'only who wrote a note takes it away') where not (old.fields ->> 'mine');
  delete from note where id = old.key;
end;
