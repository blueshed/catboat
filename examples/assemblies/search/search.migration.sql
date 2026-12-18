-- Search: notes everyone keeps, found by SQLite's full-text index (FTS5) for the words each person last asked.
create table if not exists note (id integer primary key, by integer references member on delete set null,
  text text not null constraint "a note says something" check (trim(text) <> ''));
create virtual table if not exists note_words using fts5 (text, content = 'note', content_rowid = 'id');
create table if not exists asked (member integer primary key references member on delete cascade, words text not null);
