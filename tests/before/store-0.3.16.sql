-- A store as catboat 0.3.16 left it: made on 18 Dec 2026 by blank at 70d3bac (its src/ is 0.3.16's) with its trail on,
-- and written out by SQLite's `.dump`. Who's in: Root; Sam, invited, who signs in by an account too (a session's
-- hash, never its value); and Scout, an agent member. Their links, kept as they are (no LINK_KEY), in words a test
-- can use: foo, sam-0316 and scout-0316 their own; writer-0316, Root's agent's (Writer); helper-0316, Sam's agent's
-- (Helper); and old-0316, an agent's past its end. Notes, grown by assemblies: 1 approved (notes.sql, which says
-- `create table if not exists`; home-page.js, which uses `typed` and `catboat.`; a-note.js, `getAttribute` and
-- `observedAttributes`; old.css); 2 takes old.css away; 3 runs a step (done.step.sql) and replaces notes.sql and
-- a-note.js, with a style on `[done]`, so a take-back reaches 1's again; and 4 waits, tried. A note holds a file
-- (`file:<sha256>.txt`, kept in `kept_file`) whose bytes are "milk\neggs\n". `forward-0.4.test.ts` starts it.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE brought_forward (step text primary key, at text not null default (datetime('now')));
INSERT INTO brought_forward VALUES('views are kept as changes','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('assemblies, not views and drafts','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('code is named as the library names it','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('things say key and fields','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('an assembly says it failed apart from its words','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('an assembly''s number is never given again, and it says the turn it was written against','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('what is everyone''s keeps the turn its name came in','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('a take-back puts each name where it stood, and an assembly may give its names'' order','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('lists'' SQL is a change of its own','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('links are kept in member_link','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('a member may be an agent, and keeps what their invitation said','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('a link may have an end','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('a kept file says since when nothing holds it','2026-12-18 10:46:41');
INSERT INTO brought_forward VALUES('assembly 3: done.step.sql','2026-12-18 10:46:41');
CREATE TABLE trail_entry (
  id integer primary key,
  at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  who text not null,
  -- snapshot of the hand at write time: kept without a foreign key so history stays if a member leaves or a link is replaced
  by integer,
  by_name text,
  via text,
  op text not null check (op in ('add', 'edit', 'remove')),
  doc text not null,
  kind text not null,
  key,
  fields text
);
INSERT INTO trail_entry VALUES(1,'2026-12-18T10:46:41Z','1',1,'Root',NULL,'add','members','a-member',2,'{"name":"Sam"}');
INSERT INTO trail_entry VALUES(2,'2026-12-18T10:46:41Z','1',1,'Root',NULL,'add','members','a-member',3,'{"name":"Scout","agent":1}');
INSERT INTO trail_entry VALUES(3,'2026-12-18T10:46:41Z','2',2,'Sam',NULL,'add','members','a-link',5,'{"name":"Helper"}');
INSERT INTO trail_entry VALUES(4,'2026-12-18T10:46:41Z','1',1,'Root',NULL,'add','members','a-link',6,'{"name":"Old agent"}');
INSERT INTO trail_entry VALUES(5,'2026-12-18T10:46:41Z','agent/2',1,'Root','Writer','add','assemblies','an-assembly',1,'{"says":"Notes, each with its words and a file.","code":["notes.sql","home-page.js","a-note.js","old.css"]}');
INSERT INTO trail_entry VALUES(6,'2026-12-18T10:46:41Z','1',1,'Root',NULL,'edit','assemblies','an-assembly',1,'{"approved":1,"seen":0}');
INSERT INTO trail_entry VALUES(7,'2026-12-18T10:46:41Z','1',1,'Root',NULL,'add','notes','a-note',1,'{"text":"Shopping","file":"file:b9d1f6402d74f2f000a8ef3e74864b0740ca4a3d5d963704a17e4fc644c69929.txt"}');
INSERT INTO trail_entry VALUES(8,'2026-12-18T10:46:41Z','2',2,'Sam',NULL,'add','notes','a-note',2,'{"text":"Sam''s note"}');
INSERT INTO trail_entry VALUES(9,'2026-12-18T10:46:41Z','agent/2',1,'Root','Writer','add','assemblies','an-assembly',2,'{"says":"Takes away the old style.","code":["old.css"]}');
INSERT INTO trail_entry VALUES(10,'2026-12-18T10:46:41Z','1',1,'Root',NULL,'edit','assemblies','an-assembly',2,'{"approved":1,"seen":1}');
INSERT INTO trail_entry VALUES(11,'2026-12-18T10:46:41Z','agent/2',1,'Root','Writer','add','assemblies','an-assembly',3,'{"says":"A note may be done, and is drawn struck through.","code":["done.step.sql","notes.sql","a-note.js","notes.css"]}');
INSERT INTO trail_entry VALUES(12,'2026-12-18T10:46:41Z','1',1,'Root',NULL,'edit','assemblies','an-assembly',3,'{"approved":1,"seen":2}');
INSERT INTO trail_entry VALUES(13,'2026-12-18T10:46:41Z','2',2,'Sam',NULL,'edit','notes','a-note',2,'{"done":1}');
INSERT INTO trail_entry VALUES(14,'2026-12-18T10:46:41Z','agent/2',1,'Root','Writer','add','assemblies','an-assembly',4,'{"says":"Tags on notes.","code":["a-note.js","tags.sql"]}');
CREATE TABLE member (
  id integer primary key,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  inviter integer references member,
  -- 1 for an agent that is a member itself: its own link opens the door, not a page
  agent integer default 0,
  -- the invitation, as it was said: what an app makes of it (a role, as it might be) is the app's
  said default '{}'
);
INSERT INTO member VALUES(1,'Root',NULL,0,'{}');
INSERT INTO member VALUES(2,'Sam',1,0,'{"name":"Sam"}');
INSERT INTO member VALUES(3,'Scout',1,1,'{"name":"Scout","agent":1}');
CREATE TABLE member_link (
  id integer primary key,
  token unique not null,
  who integer references member,
  -- null for a member's own; a name, for one they made for an agent
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
  -- the moment it ends (2027-01-31T00:00:00Z), or null: it doesn't
  until
);
INSERT INTO member_link VALUES(1,'foo',1,NULL,NULL);
INSERT INTO member_link VALUES(2,'writer-0316',1,'Writer',NULL);
INSERT INTO member_link VALUES(3,'sam-0316',2,NULL,NULL);
INSERT INTO member_link VALUES(4,'scout-0316',3,NULL,NULL);
INSERT INTO member_link VALUES(5,'helper-0316',2,'Helper',NULL);
INSERT INTO member_link VALUES(6,'old-0316',1,'Old agent','2026-06-30T00:00:00Z');
CREATE TABLE member_account (
  issuer not null,
  subject not null,
  member integer not null unique references member,
  primary key (issuer, subject)
) without rowid;
INSERT INTO member_account VALUES('https://accounts.example.com','sam-subject',2);
CREATE TABLE member_session (
  token primary key,
  member integer not null references member,
  made integer not null
) without rowid;
INSERT INTO member_session VALUES('vZqIo-gjtdncbH4UVrD9E7Cxjq5NLfwzpWP-W9GTH40',2,1797590801723);
CREATE TABLE present (who not null primary key) without rowid;
CREATE TABLE assembly (
  id integer primary key autoincrement,
  says,
  by integer references member,
  via,
  at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  version integer not null default 1,
  tried,
  -- 1 where it failed on a copy of the store, so it isn't approved; what it did is said in `tried`
  fails integer,
  approved,
  approver integer references member,
  turn integer,
  against integer,
  -- the order it gives its names, where it gives one (a folder carried, `examples/assemblies/carry.ts`): a JSON list
  places
);
INSERT INTO assembly VALUES(1,'Notes, each with its words and a file.',1,'Writer','2026-12-18T10:46:41Z',1,'It runs on a copy of the store, and a start after it. No row is lost. New tables: note. Its doc views, as asked for one doc: doc_assemblies: one part, scans assembly. doc_code: 5 parts, may read the clock, part 1 scans assembly_live, part 2 scans assembly_live, member, member_link, part 3 scans assembly, assembly_live, member_link, part 5 scans assembly. doc_members: one part, no sort, may read the clock, scans present. doc_notes: one part, no sort, scans note. doc_trail: one part. A write to each table, on this copy: the write itself, and the parts it asks again, asked for one doc each: assembly 0.01 ms, 3 parts 0.03 ms; assembly_code 0.01 ms, 3 parts 0.03 ms; assembly_live 0.01 ms, 4 parts 0.04 ms; assembly_seen holds no row, 1 part 0.02 ms; member 0.02 ms, 9 parts 0.06 ms; member_link 0.01 ms, 8 parts 0.05 ms; note holds no row, 1 part (no doc says them); present holds no row, 1 part 0.01 ms; trail_entry holds no row, 1 part (no doc says them).',NULL,'2026-12-18T10:46:41Z',1,1,0,NULL);
INSERT INTO assembly VALUES(2,'Takes away the old style.',1,'Writer','2026-12-18T10:46:41Z',1,'It runs on a copy of the store, and a start after it. No row is lost. Its doc views, as asked for one doc: doc_assemblies: one part, scans assembly. doc_code: 5 parts, may read the clock, part 1 scans assembly_live, part 2 scans assembly_live, member, member_link, part 3 scans assembly, assembly_live, member_link, part 5 scans assembly. doc_members: one part, no sort, may read the clock, scans present. doc_notes: one part, no sort, scans note. doc_trail: one part. A write to each table, on this copy: the write itself, and the parts it asks again, asked for one doc each: assembly 0.01 ms, 3 parts 0.03 ms; assembly_code 0.01 ms, 3 parts 0.03 ms; assembly_live 0.01 ms, 4 parts 0.03 ms; assembly_seen holds no row, 1 part 0.01 ms; member 0.02 ms, 9 parts 0.06 ms; member_link 0.01 ms, 8 parts 0.06 ms; note 0.01 ms, 1 part 0.00 ms; present holds no row, 1 part 0.01 ms; trail_entry holds no row, 1 part (no doc says them).',NULL,'2026-12-18T10:46:41Z',1,2,1,NULL);
INSERT INTO assembly VALUES(3,'A note may be done, and is drawn struck through.',1,'Writer','2026-12-18T10:46:41Z',1,'It runs on a copy of the store, and a start after it. No row is lost. Its doc views, as asked for one doc: doc_assemblies: one part, scans assembly. doc_code: 5 parts, may read the clock, part 1 scans assembly_live, part 2 scans assembly_live, member, member_link, part 3 scans assembly, assembly_live, member_link, part 5 scans assembly. doc_members: one part, no sort, may read the clock, scans present. doc_notes: one part, no sort, scans note. doc_trail: one part. A write to each table, on this copy: the write itself, and the parts it asks again, asked for one doc each: assembly 0.01 ms, 3 parts 0.04 ms; assembly_code 0.01 ms, 3 parts 0.03 ms; assembly_live 0.01 ms, 4 parts 0.04 ms; assembly_seen holds no row, 1 part 0.02 ms; member 0.02 ms, 9 parts 0.07 ms; member_link 0.01 ms, 8 parts 0.07 ms; note 0.01 ms, 1 part 0.00 ms; present holds no row, 1 part 0.01 ms; trail_entry holds no row, 1 part (no doc says them).',NULL,'2026-12-18T10:46:41Z',1,3,2,NULL);
INSERT INTO assembly VALUES(4,'Tags on notes.',1,'Writer','2026-12-18T10:46:41Z',1,'It runs on a copy of the store, and a start after it. No row is lost. New tables: tag. Its doc views, as asked for one doc: doc_assemblies: one part, scans assembly. doc_code: 5 parts, may read the clock, part 1 scans assembly_live, part 2 scans assembly_live, member, member_link, part 3 scans assembly, assembly_live, member_link, part 5 scans assembly. doc_members: one part, no sort, may read the clock, scans present. doc_notes: one part, no sort, scans note. doc_trail: one part. A write to each table, on this copy: the write itself, and the parts it asks again, asked for one doc each: assembly 0.01 ms, 3 parts 0.04 ms; assembly_code 0.01 ms, 3 parts 0.03 ms; assembly_live 0.01 ms, 4 parts 0.03 ms; assembly_seen holds no row, 1 part 0.02 ms; member 0.02 ms, 9 parts 0.09 ms; member_link 0.01 ms, 8 parts 0.07 ms; note 0.01 ms, 1 part 0.00 ms; present holds no row, 1 part 0.01 ms; trail_entry holds no row, 1 part (no doc says them).',NULL,NULL,NULL,NULL,3,NULL);
CREATE TABLE assembly_code (
  assembly integer not null references assembly on delete cascade,
  name constraint "code is named as lists.sql, aisles.step.sql, an-item.js or lists.css" check (
    name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
    and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.html' or name glob '*?.md')),
  code text not null default '',
  -- where the name stood before the assembly was approved, so taking it back puts it there again; in a take-back,
  -- where it puts the name back
  since integer,
  primary key (assembly, name)
);
INSERT INTO assembly_code VALUES(1,'notes.sql',unistr('-- Notes: each one''s words, who wrote it, and a file beside it where one is kept.\u000acreate table if not exists note (id integer primary key,\u000a  text text not null constraint "a note says something" check (trim(text) <> ''''),\u000a  by integer references member on delete set null, file text);\u000acreate index if not exists note_by on note (by);\u000a\u000acreate view doc_notes (who, doc, kind, key, fields) as\u000aselect a.who, ''notes'', ''a-note'', n.id, json_object(''text'', n.text, ''file'', n.file, ''mine'', n.by is a.member)\u000a  from asks a join note n;\u000a\u000acreate trigger note_added instead of insert on doc_notes when new.kind = ''a-note'' begin\u000a  insert into note (text, by, file)\u000a    select trim(new.fields ->> ''text''), member, new.fields ->> ''file'' from asks where who = new.who;\u000aend;\u000acreate trigger note_changed instead of update on doc_notes when new.kind = ''a-note'' begin\u000a  update note set text = coalesce(trim(new.fields ->> ''text''), text) where id = old.key;\u000aend;\u000acreate trigger note_gone instead of delete on doc_notes when old.kind = ''a-note'' begin\u000a  select raise(abort, ''only who wrote a note takes it away'')\u000a    where not exists (select 1 from note n join asks a on a.member = n.by where n.id = old.key and a.who = old.who);\u000a  delete from note where id = old.key;\u000aend;\u000a'),NULL);
INSERT INTO assembly_code VALUES(1,'home-page.js',unistr('// The page at /: the notes, and a box to write another.\u000aimport { typed } from "catboat/thing";\u000aconst HTML = `<h1>Notes</h1><catboat-doc id="notes" doc="notes"></catboat-doc><input id="new-note" placeholder="Write a note" aria-label="Write a note" />`;\u000acatboat.define(\u000a  "home-page",\u000a  class extends HTMLElement {\u000a    connectedCallback() {\u000a      if (this.drawn) return;\u000a      this.drawn = true;\u000a      this.insertAdjacentHTML("beforebegin", HTML);\u000a      const notes = document.getElementById("notes");\u000a      typed(document.getElementById("new-note"), (text) => notes.write("a-note", null, { text }));\u000a    }\u000a  },\u000a);\u000a'),NULL);
INSERT INTO assembly_code VALUES(1,'a-note.js',unistr('import { define, template, Thing } from "catboat/thing";\u000aconst display = template(`<span part="text"></span><a part="file" hidden>file</a>`);\u000a/** A note: its words, and its file where it has one. */\u000adefine(\u000a  "a-note",\u000a  class extends Thing {\u000a    static observedAttributes = ["text", "file"];\u000a    constructor() {\u000a      super(display);\u000a    }\u000a    render() {\u000a      this.$("text").textContent = this.getAttribute("text");\u000a      this.$("file").hidden = !this.getAttribute("file");\u000a    }\u000a  },\u000a);\u000a'),NULL);
INSERT INTO assembly_code VALUES(1,'old.css','body { margin: 0; }',NULL);
INSERT INTO assembly_code VALUES(2,'old.css','',4);
INSERT INTO assembly_code VALUES(3,'done.step.sql','alter table note add column done integer not null default 0;',NULL);
INSERT INTO assembly_code VALUES(3,'notes.sql',unistr('-- Notes: each one''s words, who wrote it, and a file beside it where one is kept.\u000acreate table if not exists note (id integer primary key,\u000a  text text not null constraint "a note says something" check (trim(text) <> ''''),\u000a  by integer references member on delete set null, file text);\u000acreate index if not exists note_by on note (by);\u000a\u000acreate view doc_notes (who, doc, kind, key, fields) as\u000aselect a.who, ''notes'', ''a-note'', n.id, json_object(''text'', n.text, ''file'', n.file, ''mine'', n.by is a.member, ''done'', iif(n.done, 1, null))\u000a  from asks a join note n;\u000a\u000acreate trigger note_added instead of insert on doc_notes when new.kind = ''a-note'' begin\u000a  insert into note (text, by, file)\u000a    select trim(new.fields ->> ''text''), member, new.fields ->> ''file'' from asks where who = new.who;\u000aend;\u000acreate trigger note_changed instead of update on doc_notes when new.kind = ''a-note'' begin\u000a  update note set text = coalesce(trim(new.fields ->> ''text''), text),\u000a    done = coalesce(new.fields ->> ''done'', done) where id = old.key;\u000aend;\u000acreate trigger note_gone instead of delete on doc_notes when old.kind = ''a-note'' begin\u000a  select raise(abort, ''only who wrote a note takes it away'')\u000a    where not exists (select 1 from note n join asks a on a.member = n.by where n.id = old.key and a.who = old.who);\u000a  delete from note where id = old.key;\u000aend;\u000a'),3);
INSERT INTO assembly_code VALUES(3,'a-note.js',unistr('import { define, template, Thing } from "catboat/thing";\u000aconst display = template(`<button part="done">done</button><span part="text"></span><a part="file" hidden>file</a>`);\u000a/** A note: its words, its file where it has one, and done, struck. */\u000adefine(\u000a  "a-note",\u000a  class extends Thing {\u000a    static observedAttributes = ["text", "file", "done"];\u000a    constructor() {\u000a      super(display);\u000a      this.$("done").addEventListener("click", () => this.write({ done: this.hasAttribute("done") ? 0 : 1 }));\u000a    }\u000a    render() {\u000a      this.$("text").textContent = this.getAttribute("text");\u000a      this.$("file").hidden = !this.getAttribute("file");\u000a      this.$("done").setAttribute("aria-pressed", String(this.hasAttribute("done")));\u000a    }\u000a  },\u000a);\u000a'),1);
INSERT INTO assembly_code VALUES(3,'notes.css',unistr('/* notes: one done is struck */\u000aa-note[done]::part(text) {\u000a  text-decoration: line-through;\u000a  opacity: 0.6;\u000a}\u000a'),NULL);
INSERT INTO assembly_code VALUES(4,'a-note.js',unistr('import { define, template, Thing } from "catboat/thing";\u000aconst display = template(`<button part="done">done</button><span part="text"></span><a part="file" hidden>file</a>`);\u000a/** A note: its words, its file where it has one, and done, struck through. */\u000adefine(\u000a  "a-note",\u000a  class extends Thing {\u000a    static observedAttributes = ["text", "file", "done"];\u000a    constructor() {\u000a      super(display);\u000a      this.$("done").addEventListener("click", () => this.write({ done: this.hasAttribute("done") ? 0 : 1 }));\u000a    }\u000a    render() {\u000a      this.$("text").textContent = this.getAttribute("text");\u000a      this.$("file").hidden = !this.getAttribute("file");\u000a      this.$("done").setAttribute("aria-pressed", String(this.hasAttribute("done")));\u000a    }\u000a  },\u000a);\u000a'),NULL);
INSERT INTO assembly_code VALUES(4,'tags.sql','create table if not exists tag (note integer references note on delete cascade, word text);',NULL);
CREATE TABLE assembly_live (
  name primary key,
  assembly integer not null references assembly,
  since integer not null default 0
);
INSERT INTO assembly_live VALUES('a-note.js',3,1);
INSERT INTO assembly_live VALUES('home-page.js',1,2);
INSERT INTO assembly_live VALUES('notes.sql',3,3);
INSERT INTO assembly_live VALUES('notes.css',3,5);
CREATE TABLE assembly_seen (
  assembly integer not null references assembly on delete cascade,
  member integer not null references member on delete cascade,
  version integer not null,
  turn integer not null,
  primary key (assembly, member)
);
CREATE TABLE kept_file (name text primary key, who not null, size integer not null,
    at integer not null, unheld integer);
INSERT INTO kept_file VALUES('b9d1f6402d74f2f000a8ef3e74864b0740ca4a3d5d963704a17e4fc644c69929.txt',1,10,1797590801756,1797590801756);
CREATE TABLE sweeping_file (name text primary key);
CREATE TABLE note (id integer primary key,
  text text not null constraint "a note says something" check (trim(text) <> ''),
  by integer references member on delete set null, file text, done integer not null default 0);
INSERT INTO note VALUES(1,'Shopping',1,'file:b9d1f6402d74f2f000a8ef3e74864b0740ca4a3d5d963704a17e4fc644c69929.txt',0);
INSERT INTO note VALUES(2,'Sam''s note',2,NULL,1);
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('assembly',4);
CREATE VIEW member_links (token, who, label) as
select l.token, iif(l.label is null, l.who, 'agent/' || l.id), iif(l.label is null and m.agent, m.name, l.label)
  from member_link l join member m on m.id = l.who
  where l.until is null or l.until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now');
CREATE VIEW link (token, who, label) as select token, who, label from member_links;
CREATE VIEW asks (who, member, agent) as
select id, id, agent from member
union all
select 'agent/' || id, who, 1 from member_link where label is not null;
CREATE VIEW member_colour (member, colour) as
select id, (id - 1) % 6 + 1 from member;
CREATE VIEW members (who, doc, kind, key, fields) as
select a.who, 'members', 'a-member', m.id, json_object('name', m.name, 'by', i.name, 'me', m.id = me.id,
    'agent', iif(m.agent, 1, null), 'colour', c.colour,
    'present', iif(p.who is not null, 1, null),
    'yours', not a.agent and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
    'path', iif(not a.agent and me.id in (m.id, m.inviter), iif(m.agent, '/mcp/', '/in/') || (l.token), null))
  from asks a join member me on me.id = a.member join member m join member_colour c on c.member = m.id
  left join member i on i.id = m.inviter
  left join member_link l on l.who = m.id and l.label is null
  left join present p on p.who = m.id
union all
-- a link a member made for an agent is seen by that member alone; `ended` once it is past its end
select l.who, 'members', 'a-link', l.id, json_object('name', l.label, 'path', '/mcp/' || (l.token),
    'colour', c.colour, 'until', l.until,
    'ended', iif(l.until <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1, null))
  from member_link l join member_colour c on c.member = l.who where l.label is not null
;
CREATE VIEW assembly_place (assembly, name, since) as
select assembly, name, coalesce(kept, back, (select coalesce(max(since), 0) from assembly_live)
    + row_number() over (partition by assembly order by given is null, given, name))
  from (select c.assembly, c.name, l.since kept, c.since back,
      (select min(p.key) from json_each(d.places) p where p.value = c.name) given
    from assembly_code c join assembly d on d.id = c.assembly left join assembly_live l on l.name = c.name
    where c.code <> '' and c.name not glob '*.step.sql');
CREATE VIEW doc_code (who, doc, kind, key, fields, sort) as
select a.who, 'code', case
    when l.name glob '*.sql' then 'a-migration' when l.name glob '*.js' then 'a-component'
    when l.name glob '*.css' then 'a-style' else 'a-leftover' end,
  l.name, iif(l.name glob '*.js', json_object('code', c.code, 'assembly', l.assembly), json_object('code', c.code)),
  printf('%d %010d %s', case
    when l.name glob '*.sql' then 1 when l.name glob '*.css' then 2 when l.name glob '*.js' then 3 else 0 end,
    iif(l.name glob '*.sql', 0, l.since), l.name)
  from asks a, assembly_live l join assembly_code c on c.assembly = l.assembly and c.name = l.name
union all
-- and to a bearer who isn't a member (a customer, by their own link): its web components and styles, which draw
-- their page; not its migrations
select b.who, 'code', iif(l.name glob '*.js', 'a-component', 'a-style'), l.name,
  iif(l.name glob '*.js', json_object('code', c.code, 'assembly', l.assembly), json_object('code', c.code)),
  printf('%d %010d %s', iif(l.name glob '*.js', 3, 2), l.since, l.name)
  from (select distinct who from link where who not in (select who from asks)) b,
    assembly_live l join assembly_code c on c.assembly = l.assembly and c.name = l.name
  where l.name glob '*.css' or l.name glob '*.js'
union all
-- and to each, the plan of its scripts (todo 223): each script's name, in its place, with the assembly its code is
-- from, and the app's turn. It comes whole, as any thing does, so a page runs no script until every one it names has
-- come, with that code, and then runs them as modules run (`catboat/code`)
select w.who, 'code', 'a-plan', 'scripts', json_object('scripts', (select json_group_array(json_array(name, assembly))
      from (select name, assembly from assembly_live where name glob '*.js' order by since, name)) ->> '$',
    'turn', (select coalesce(max(turn), 0) from assembly)), '3'
  from (select who from asks union select who from link) w
union all
select a.who, 'code', 'a-table', t.name, json_object('sql', t.sql), '4 ' || t.name
  from asks a join sqlite_master t on t.type = 'table' and t.name not glob 'sqlite_*'
    and t.name not in ('assembly', 'assembly_code', 'assembly_live', 'assembly_seen', 'brought_forward', 'present')
union all
select a.who, 'code', 'a-change', d.turn, json_object('says', d.says), '5'
  from asks a, (select turn, says from assembly
    where approved > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day') order by turn desc limit 1) d
;
CREATE VIEW doc_assemblies (who, doc, kind, key, fields, sort) as
select a.who, 'assemblies', 'an-assembly', d.id, json_object('says', d.says, 'by', m.name, 'via', d.via,
      'version', d.version, 'tried', d.tried, 'mine', d.by = a.member, 'colour', c.colour,
      'approves', not a.agent and a.member in (select member from approvers),
      'code', (select json_group_object(name, code) from (select name, code from assembly_code where assembly = d.id order by name)) ->> '$',
      -- the app's turn it was written against, and the app's turn now; what it names that an assembly approved
      -- since also named, taken away included; and the turn the one who asks tried this version on, in a frame
      'against', d.against, 'turn', (select coalesce(max(turn), 0) from assembly),
      'changed', (select group_concat(name, ', ') from (select distinct c.name from assembly_code c
        join assembly p on p.id = c.assembly and p.turn > coalesce(d.against, 0)
        where c.name in (select name from assembly_code where assembly = d.id) order by c.name)),
      'yours', (select s.turn from assembly_seen s where s.assembly = d.id and s.member = a.member and s.version = d.version),
      -- each name of it that is everyone's now, and what the assembly it is from says it does
      'replaces', (select json_group_object(name, says) from (select l.name, coalesce(p.says, '') says
        from assembly_code c join assembly_live l on l.name = c.name join assembly p on p.id = l.assembly
        where c.assembly = d.id order by l.name)) ->> '$',
      'places', json(d.places)), d.id
  from asks a join assembly d on d.approved is null join member m on m.id = d.by join member_colour c on c.member = m.id
;
CREATE VIEW approvers (member) as select 1;
CREATE VIEW doc_notes (who, doc, kind, key, fields) as
select a.who, 'notes', 'a-note', n.id, json_object('text', n.text, 'file', n.file, 'mine', n.by is a.member, 'done', iif(n.done, 1, null))
  from asks a join note n;
CREATE VIEW auditors (member) as select 1;
CREATE VIEW trail (who, doc, kind, key, fields, sort) as
select m.id, 'trail', 'a-write', e.id, json_object(
    'at', e.at, 'who', e.who, 'by', e.by_name, 'via', e.via,
    'colour', c.colour,
    'op', e.op, 'doc', e.doc, 'kind', e.kind, 'target', e.key, 'fields', e.fields
  ), -e.id
  from member m
  join (select * from trail_entry order by id desc limit 200) e
  left join member_colour c on c.member = e.by
  where not m.agent and m.id in (select member from auditors);
CREATE VIEW doc_trail (who, doc, kind, key, fields, sort) as select * from trail;
CREATE VIEW doc_members (who, doc, kind, key, fields) as select * from members;
CREATE VIEW docs (who, doc, kind, key, fields) as select who, doc, kind, key, fields from "doc_assemblies" union all select who, doc, kind, key, fields from "doc_code" union all select who, doc, kind, key, fields from "doc_members" union all select who, doc, kind, key, fields from "doc_notes" union all select who, doc, kind, key, fields from "doc_trail";
CREATE TRIGGER link_sealed before insert on member_link when new.token is not ((new.token)) begin
  select raise(abort, 'a link is kept sealed');
end;
CREATE TRIGGER member_gone after delete on member begin
  delete from member_account where member = old.id;
  delete from member_session where member = old.id;
end;
CREATE TRIGGER note_added instead of insert on doc_notes when new.kind = 'a-note' begin
  insert into note (text, by, file)
    select trim(new.fields ->> 'text'), member, new.fields ->> 'file' from asks where who = new.who;
end;
CREATE TRIGGER note_changed instead of update on doc_notes when new.kind = 'a-note' begin
  update note set text = coalesce(trim(new.fields ->> 'text'), text),
    done = coalesce(new.fields ->> 'done', done) where id = old.key;
end;
CREATE TRIGGER note_gone instead of delete on doc_notes when old.kind = 'a-note' begin
  select raise(abort, 'only who wrote a note takes it away')
    where not exists (select 1 from note n join asks a on a.member = n.by where n.id = old.key and a.who = old.who);
  delete from note where id = old.key;
end;
CREATE TRIGGER write_assembly instead of insert on doc_assemblies
when new.doc = 'assemblies' and new.kind = 'an-assembly' and new.fields ->> 'undo' is null
  and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an assembly holds its code by name: {"lists.sql": "…"}')
    where json_type(new.fields, '$.code') is not 'object' or not exists (select 1 from json_each(new.fields, '$.code'));
  select raise(abort, 'an assembly is a migration, web components and styles: a page is a web component (home-page.js), and what an agent is told is the skill doc of its migration')
    where exists (select 1 from json_each(new.fields, '$.code') where (key glob '*.html' or key glob '*.md')
      and (coalesce(value, '') <> '' or key not in (select name from assembly_live)));
  select raise(abort, 'an assembly gives its names'' order as a list of them: ["z.css", "a.css"]')
    where json_type(new.fields, '$.places') not in ('array', 'null')
      or (json_type(new.fields, '$.places') = 'array'
        and exists (select 1 from json_each(new.fields, '$.places') where type <> 'text'));
  insert into assembly (says, by, via, against, places)
    select new.fields ->> 'says', a.member, (select label from member_links where who = new.who and label is not null),
      (select coalesce(max(turn), 0) from assembly), new.fields ->> 'places'
    from asks a where a.who = new.who;
  insert into assembly_code (assembly, name, code)
    select (select max(id) from assembly), key, coalesce(value, '') from json_each(new.fields, '$.code');
end;
CREATE TRIGGER write_assembly_again instead of update on doc_assemblies
when old.kind = 'an-assembly' and new.fields ->> 'approved' is null
  and (new.fields -> 'code' is not old.fields -> 'code' or new.fields ->> 'says' is not old.fields ->> 'says'
    or new.fields -> 'places' is not old.fields -> 'places') begin
  select raise(abort, 'an assembly is written again by whoever wrote it') where not old.fields ->> 'mine';
  select raise(abort, 'an assembly holds its code by name: {"lists.sql": "…"}')
    where new.fields -> 'code' is not old.fields -> 'code'
      and (json_type(new.fields, '$.code') is not 'object' or not exists (select 1 from json_each(new.fields, '$.code')));
  select raise(abort, 'an assembly is a migration, web components and styles: a page is a web component (home-page.js), and what an agent is told is the skill doc of its migration')
    where exists (select 1 from json_each(new.fields, '$.code') where (key glob '*.html' or key glob '*.md')
      and (coalesce(value, '') <> '' or key not in (select name from assembly_live)));
  select raise(abort, 'an assembly gives its names'' order as a list of them: ["z.css", "a.css"]')
    where json_type(new.fields, '$.places') not in ('array', 'null')
      or (json_type(new.fields, '$.places') = 'array'
        and exists (select 1 from json_each(new.fields, '$.places') where type <> 'text'));
  -- keep each name's captured `since` (on a take-back rewritten), removing only names no longer in `code`
  delete from assembly_code where assembly = old.key and new.fields -> 'code' is not old.fields -> 'code'
    and name not in (select key from json_each(new.fields, '$.code'));
  insert into assembly_code (assembly, name, code)
    select old.key, key, coalesce(value, '') from json_each(new.fields, '$.code') where new.fields -> 'code' is not old.fields -> 'code'
    on conflict (assembly, name) do update set code = excluded.code;
  update assembly set says = new.fields ->> 'says', places = new.fields ->> 'places', version = version + 1,
    tried = iif(new.fields -> 'code' is not old.fields -> 'code' or new.fields -> 'places' is not old.fields -> 'places', null, tried),
    fails = iif(new.fields -> 'code' is not old.fields -> 'code' or new.fields -> 'places' is not old.fields -> 'places', null, fails),
    via = (select label from member_links where who = old.who and label is not null),
    at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), against = (select coalesce(max(turn), 0) from assembly)
    where id = old.key;
end
;
CREATE TRIGGER approve_assembly instead of update on doc_assemblies
when old.kind = 'an-assembly' and new.fields ->> 'approved' is not null begin
  select raise(abort, 'approving is a person''s') where exists (select 1 from asks where who = old.who and agent);
  -- the app's view may name nobody yet: then that is said (review 023)
  select raise(abort, coalesce('what is everyone''s is approved by ' ||
      (select group_concat(name, ' or ') from (select name from member where id in (select member from approvers) order by id)),
      'nobody here approves what is everyone''s yet'))
    where not old.fields ->> 'approves';
  select raise(abort, 'an assembly is approved, or written again: not both at once')
    where new.fields -> 'code' is not old.fields -> 'code' or new.fields ->> 'says' is not old.fields ->> 'says'
      or new.fields -> 'places' is not old.fields -> 'places';
  select raise(abort, 'it has been written again since: look at it again') where new.fields ->> 'approved' is not old.fields ->> 'version';
  -- a page from before this says no turn: its fields are patched over the row's, so the turn is said by a name of its own
  select raise(abort, 'this page is older than the app: load it again') where new.fields ->> 'seen' is null;
  select raise(abort, 'another assembly has been approved since it was shown: look at it again')
    where new.fields ->> 'seen' is not old.fields ->> 'turn';
  select raise(abort, 'the app has changed since it was written: try it on the app as it is, then approve it')
    where old.fields ->> 'against' is not old.fields ->> 'turn' and old.fields ->> 'yours' is not old.fields ->> 'turn';
  select raise(abort, 'it is being tried on a copy of the store: look again in a moment') where old.fields ->> 'tried' is null;
  select raise(abort, 'it failed on a copy of the store: it is written again first')
    where (select fails from assembly where id = old.key);
  update assembly set approved = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
    approver = (select member from asks where who = old.who),
    turn = (select coalesce(max(turn), 0) + 1 from assembly)
    where id = old.key;
  -- where each of its names stood, kept so taking it back puts it there again (a take-back's own is where it puts one)
  update assembly_code set since = coalesce((select since from assembly_live l where l.name = assembly_code.name), since)
    where assembly = old.key;
  delete from assembly_live where name in (select name from assembly_code where assembly = old.key and code = '');
  -- a name new comes in after the rest; one replaced keeps the place it had (`assembly_place`)
  insert into assembly_live (name, assembly, since)
    select name, assembly, since from assembly_place where assembly = old.key
    on conflict (name) do update set assembly = excluded.assembly;
end
;
CREATE TRIGGER undo_assembly instead of insert on doc_assemblies
when new.doc = 'assemblies' and new.kind = 'an-assembly' and new.fields ->> 'undo' is not null
  and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'nothing has been approved to take back') where not exists (select 1 from assembly where turn is not null);
  select raise(abort, 'the last assembly approved had only steps, and what they made of the tables stays')
    where not exists (select 1 from assembly_code where name not glob '*.step.sql'
      and assembly = (select id from assembly where turn = (select max(turn) from assembly)));
  -- one that took away what a store from before held, a page's html or an agent's words, would put it back
  select raise(abort, 'taking it back would put back a page''s html or an agent''s words, and an assembly holds neither now: write one that does what it did')
    where exists (select 1 from (select id, turn from assembly where turn = (select max(turn) from assembly)) l
      join assembly_code c on c.assembly = l.id and (c.name glob '*.html' or c.name glob '*.md')
      where coalesce((select p.code from assembly_code p join assembly d on d.id = p.assembly
        where p.name = c.name and d.turn < l.turn order by d.turn desc limit 1), '') <> '');
  insert into assembly (says, by, via, against)
    select 'Takes back: ' || coalesce(l.says, 'an assembly') ||
        iif(exists (select 1 from assembly_code where assembly = l.id and name glob '*.step.sql'), ' (what its steps made of the tables stays)', ''),
      a.member, (select label from member_links where who = new.who and label is not null),
      (select coalesce(max(turn), 0) from assembly)
    from asks a, (select id, says from assembly where turn = (select max(turn) from assembly)) l
    where a.who = new.who;
  -- each name's code before it, where it stood before it
  insert into assembly_code (assembly, name, code, since)
    select (select max(id) from assembly), c.name, coalesce((
        select p.code from assembly_code p join assembly d on d.id = p.assembly
        where p.name = c.name and d.turn < l.turn order by d.turn desc limit 1), ''), c.since
    from (select id, turn from assembly where turn = (select max(turn) from assembly)) l
    join assembly_code c on c.assembly = l.id and c.name not glob '*.step.sql';
end
;
CREATE TRIGGER drop_assembly instead of delete on doc_assemblies
when old.kind = 'an-assembly' begin
  select raise(abort, 'an assembly is taken away by whoever wrote it') where not old.fields ->> 'mine';
  delete from assembly_code where assembly = old.key;
  delete from assembly_seen where assembly = old.key;
  delete from assembly where id = old.key;
end;
CREATE TRIGGER assembly_member_leaves before delete on member begin
  delete from assembly_code where assembly in (select id from assembly where by = old.id and approved is null);
  delete from assembly_seen where member = old.id
    or assembly in (select id from assembly where by = old.id and approved is null);
  delete from assembly where by = old.id and approved is null;
  update assembly set by = null where by = old.id;
  update assembly set approver = null where approver = old.id;
end;
CREATE TRIGGER invite instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-member' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'an agent doesn''t invite') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'somebody has that name') where exists (select 1 from member where name = trim(new.fields ->> 'name'));
  insert into member (name, inviter, agent, said)
    values (trim(new.fields ->> 'name'), new.who, iif(new.fields ->> 'agent', 1, 0), new.fields);
  insert into member_link (token, who) values ((lower(hex(randomblob(16)))), last_insert_rowid());
end;
CREATE TRIGGER name_member instead of update on doc_members
when old.kind = 'a-member' and trim(new.fields ->> 'name') is not old.fields ->> 'name' begin
  select raise(abort, 'an agent doesn''t name members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you name only yourself') where old.key is not (select member from asks where who = old.who);
  select raise(abort, 'somebody has that name')
    where exists (select 1 from member where name = trim(new.fields ->> 'name') and id <> old.key);
  update member set name = trim(new.fields ->> 'name') where id = old.key;
end;
CREATE TRIGGER replace_member_link instead of update on doc_members
when old.kind = 'a-member' and new.fields ->> 'path' is not old.fields ->> 'path' begin
  select raise(abort, 'you replace only your own link, or one you gave') where old.fields ->> 'path' is null;
  select raise(abort, 'the first link is ROOT_TOKEN') where old.fields ->> 'by' is null;
  delete from member_link where who = old.key and label is null;
  insert into member_link (token, who) values ((lower(hex(randomblob(16)))), old.key);
  delete from member_session where member = old.key;
end;
CREATE TRIGGER remove_member instead of delete on doc_members
when old.kind = 'a-member' begin
  select raise(abort, 'an agent doesn''t remove members') where exists (select 1 from asks where who = old.who and agent);
  select raise(abort, 'you remove only those you invited') where not old.fields ->> 'yours';
  update member set inviter = (select inviter from member where id = old.key) where inviter = old.key;
  delete from member_link where who = old.key;
  delete from member where id = old.key;
end;
CREATE TRIGGER agent_link instead of insert on doc_members
when new.doc = 'members' and new.kind = 'a-link' and exists (select 1 from asks where who = new.who) begin
  select raise(abort, 'links are a person''s to give') where exists (select 1 from asks where who = new.who and agent);
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  insert into member_link (token, who, label, until)
    values ((lower(hex(randomblob(16)))), new.who, coalesce(trim(new.fields ->> 'name'), ''), new.fields ->> 'until');
end;
CREATE TRIGGER name_link instead of update on doc_members
when old.kind = 'a-link' and coalesce(trim(new.fields ->> 'name'), '') is not old.fields ->> 'name' begin
  update member_link set label = coalesce(trim(new.fields ->> 'name'), '') where id = old.key;
end;
CREATE TRIGGER end_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'until' is not old.fields ->> 'until' begin
  select raise(abort, 'until is a moment, as 2027-01-31T00:00:00Z')
    where new.fields ->> 'until' is not strftime('%Y-%m-%dT%H:%M:%SZ', new.fields ->> 'until');
  update member_link set until = new.fields ->> 'until' where id = old.key;
end;
CREATE TRIGGER replace_link instead of update on doc_members
when old.kind = 'a-link' and new.fields ->> 'path' is not old.fields ->> 'path' begin
  insert into member_link (token, who, label, until)
    select (lower(hex(randomblob(16)))), who, coalesce(trim(new.fields ->> 'name'), ''), new.fields ->> 'until'
    from member_link where id = old.key;
  delete from member_link where id = old.key;
end;
CREATE TRIGGER drop_link instead of delete on doc_members
when old.kind = 'a-link' begin
  delete from member_link where id = old.key;
end;
CREATE INDEX trail_entry_doc on trail_entry (doc, id desc);
CREATE INDEX trail_entry_who on trail_entry (who, id desc);
CREATE INDEX link_who on member_link (who);
CREATE INDEX member_inviter on member (inviter);
CREATE UNIQUE INDEX link_own on member_link (who) where label is null;
CREATE INDEX link_agent on member_link ('agent/' || id) where label is not null;
CREATE INDEX member_session_member on member_session (member);
CREATE INDEX assembly_by on assembly (by);
CREATE INDEX assembly_live_assembly on assembly_live (assembly);
CREATE INDEX kept_file_who on kept_file (who);
CREATE INDEX note_by on note (by);
COMMIT;
