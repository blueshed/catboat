// The patterns the bench measures (`run.ts`): each the smallest catboat app of one kind of doc an app is likely to
// have (docs/12/firebase.md ranks them), as an agent might write it, with its store for so many people, who has
// what open, and the writes a person makes. Not an example: nobody runs these but the bench.
import type { Database } from "bun:sqlite";

import type { Write } from "catboat";

export type Pattern = {
  name: string;
  /** What it stands for, in a line. */
  is: string;
  sql: string;
  /** Its store, for so many people (members 1 to `people`). */
  seed: (db: Database, people: number) => void;
  /** Who has which doc open. */
  open: (people: number) => [number, string][];
  /** The writes measured: the `i`th of each, by whom. Repeated, each undoes or moves on from the one before. */
  writes: { name: string; by: (db: Database, people: number, i: number) => [number, Write] }[];
};

const lists = await Bun.file(new URL("../../examples/lists/lists.sql", import.meta.url)).text();

/** Members 1 to `n`, each invited by the first. */
function people(db: Database, n: number) {
  const add = db.query(
    `insert into member (id, name, inviter) values (?, ?, ?) on conflict do update set name = excluded.name`,
  );
  for (let p = 1; p <= n; p++) add.run(p, `p${p}`, p === 1 ? null : 1);
}

const one = <T>(db: Database, sql: string, ...args: (string | number)[]) => (db.query(sql).get(...args) as { v: T }).v;

const all = (n: number, doc: (p: number) => string): [number, string][] =>
  Array.from({ length: n }, (_, i) => [i + 1, doc(i + 1)]);

const sharedList: Pattern = {
  name: "a list shared with everyone",
  is: "lists.sql: one list of 10 items, shared with every member, open on everyone's page",
  sql: lists,
  seed(db, n) {
    people(db, n);
    db.run(`insert into list (id, name, maker) values (1, 'shared', 1)`);
    for (let i = 0; i < 10; i++) db.run(`insert into item (list, text) values (1, ?)`, [`item ${i}`]);
    for (let p = 2; p <= n; p++) db.run(`insert into share (list, member) values (1, ?)`, [p]);
  },
  open: (n) => all(n, () => "list/1"),
  writes: [
    {
      name: "tick an item",
      by: (db, _, i) => [
        1,
        {
          doc: "list/1",
          kind: "an-item",
          key: one(db, `select min(id) v from item where list = 1`),
          fields: { done: i % 2 ? 0 : 1 },
        },
      ],
    },
    { name: "add an item", by: (_, __, i) => [2, { doc: "list/1", kind: "an-item", fields: { text: `new ${i}` } }] },
    {
      name: "rename the list",
      by: (_, __, i) => [1, { doc: "list/1", kind: "the-list", key: 1, fields: { name: `shared ${i}` } }],
    },
    {
      name: "stop sharing, share again",
      by: (_, n, i) =>
        i % 2
          ? [1, { doc: "list/1", kind: "a-share", fields: { name: `p${n}` } }]
          : [1, { doc: "list/1", kind: "a-share", key: n, fields: null }],
    },
  ],
};

/** A list each, of 20 items; `open` of them open, each on its maker's page. */
const ownLists = (open: "all" | number): Pattern => ({
  name: open === "all" ? "a list each, all open" : `a list each, ${open} open`,
  is: `lists.sql: every member has a list of 20 items; ${open === "all" ? "everyone has theirs" : `${open} people have theirs`} open`,
  sql: lists,
  seed(db, n) {
    people(db, n);
    const list = db.query(`insert into list (id, name, maker) values (?, ?, ?)`);
    const item = db.query(`insert into item (list, text) values (?, ?)`);
    for (let p = 1; p <= n; p++) {
      list.run(p, `list ${p}`, p);
      for (let i = 0; i < 20; i++) item.run(p, `item ${i}`);
    }
  },
  open: (n) => all(open === "all" ? n : Math.min(open, n), (p) => `list/${p}`),
  writes: [
    {
      name: "tick an item",
      by: (db, _, i) => [
        1,
        {
          doc: "list/1",
          kind: "an-item",
          key: one(db, `select min(id) v from item where list = 1`),
          fields: { done: i % 2 ? 0 : 1 },
        },
      ],
    },
    { name: "add an item", by: (_, __, i) => [1, { doc: "list/1", kind: "an-item", fields: { text: `new ${i}` } }] },
  ],
});

/** Rooms of `size` people, each with 200 messages; each person has their room open, showing its last 50. */
const chat = (size: number | "all"): Pattern => ({
  name: size === "all" ? "chat, one room for everyone" : `chat, rooms of ${size}`,
  is: "a room's last 50 messages (a correlated limit), and how many are in it; post, and leave and come back",
  sql: `
create table if not exists room (id integer primary key, name text not null);
create table if not exists joined (room integer references room, member integer references member, primary key (room, member));
create index if not exists joined_member on joined (member);
create table if not exists message (id integer primary key, room integer references room, by integer references member,
  text text not null);
create index if not exists message_room on message (room, id);

create view in_room (who, member, room) as select a.who, a.member, j.room from asks a join joined j on j.member = a.member;

create view doc_room (who, doc, kind, key, fields) as
select r.who, 'room/' || o.id, 'the-room', o.id, json_object('name', o.name, 'people', (select count(*) from joined where room = o.id))
  from in_room r join room o on o.id = r.room
union all
select r.who, 'room/' || m.room, 'a-message', m.id, json_object('by', p.name, 'text', m.text, 'mine', m.by = r.member)
  from in_room r join message m on m.room = r.room join member p on p.id = m.by
  where m.id >= coalesce((select id from message where room = m.room order by id desc limit 1 offset 49), 0);

create trigger post instead of insert on doc_room when new.kind = 'a-message' begin
  select raise(abort, 'only who is in a room posts in it')
    where not exists (select 1 from in_room where who = new.who and room = cast(substr(new.doc, 6) as integer));
  insert into message (room, by, text)
    select room, member, trim(new.fields ->> 'text') from in_room where who = new.who and room = cast(substr(new.doc, 6) as integer);
end;
create trigger come_in instead of insert on doc_room when new.kind = 'the-room' begin
  insert into joined (room, member) select cast(substr(new.doc, 6) as integer), member from asks where who = new.who;
end;
create trigger go_out instead of delete on doc_room when old.kind = 'the-room' begin
  delete from joined where room = old.key and member = (select member from asks where who = old.who);
end;`,
  seed(db, n) {
    people(db, n);
    const per = size === "all" ? n : size;
    const rooms = Math.ceil(n / per);
    for (let r = 1; r <= rooms; r++) db.run(`insert into room (id, name) values (?, ?)`, [r, `room ${r}`]);
    for (let p = 1; p <= n; p++) db.run(`insert into joined values (?, ?)`, [Math.ceil(p / per), p]);
    const say = db.query(`insert into message (room, by, text) values (?, ?, ?)`);
    for (let r = 1; r <= rooms; r++) {
      const first = (r - 1) * per + 1;
      const last = Math.min(n, r * per);
      for (let m = 0; m < 200; m++) say.run(r, first + (m % (last - first + 1)), `message ${m}`);
    }
  },
  open: (n) => all(n, (p) => `room/${Math.ceil(p / (size === "all" ? n : size))}`),
  writes: [
    {
      name: "post a message",
      by: (_, __, i) => [1, { doc: "room/1", kind: "a-message", fields: { text: `hi ${i}` } }],
    },
    {
      name: "leave the room, come back",
      by: (_, __, i) =>
        i % 2
          ? [2, { doc: "room/1", kind: "the-room", fields: {} }]
          : [2, { doc: "room/1", kind: "the-room", key: 1, fields: null }],
    },
  ],
});

const inbox: Pattern = {
  name: "an inbox each",
  is: "notes to me, and how many are unread; send one to someone, read one",
  sql: `
create table if not exists note (id integer primary key, to_member integer references member,
  from_member integer references member, text text not null, read integer not null default 0);
create index if not exists note_to on note (to_member, id);

create view doc_inbox (who, doc, kind, key, fields) as
select a.who, 'inbox', 'the-inbox', a.member,
  json_object('unread', (select count(*) from note where to_member = a.member and not read)) from asks a
union all
select a.who, 'inbox', 'a-note', n.id, json_object('from', f.name, 'text', n.text, 'read', n.read)
  from asks a join note n on n.to_member = a.member join member f on f.id = n.from_member;

create trigger send instead of insert on doc_inbox when new.kind = 'a-note' begin
  select raise(abort, 'nobody of that name') where not exists (select 1 from member where name = new.fields ->> 'to');
  insert into note (to_member, from_member, text)
    select m.id, a.member, trim(new.fields ->> 'text') from asks a, member m where a.who = new.who and m.name = new.fields ->> 'to';
end;
create trigger read_note instead of update on doc_inbox when new.kind = 'a-note' begin
  update note set read = new.fields ->> 'read' where id = old.key and read is not new.fields ->> 'read';
end;`,
  seed(db, n) {
    people(db, n);
    const note = db.query(`insert into note (to_member, from_member, text) values (?, ?, ?)`);
    for (let p = 1; p <= n; p++) for (let i = 0; i < 20; i++) note.run(p, ((p + i) % n) + 1, `note ${i}`);
  },
  open: (n) => all(n, () => "inbox"),
  writes: [
    {
      name: "send a note",
      by: (_, __, i) => [1, { doc: "inbox", kind: "a-note", fields: { to: "p2", text: `note ${i}` } }],
    },
    {
      name: "read a note, and unread it",
      by: (db, _, i) => [
        2,
        {
          doc: "inbox",
          kind: "a-note",
          key: one(db, `select min(id) v from note where to_member = 2`),
          fields: { read: i % 2 ? 0 : 1 },
        },
      ],
    },
  ],
};

const poll: Pattern = {
  name: "a poll everyone sees",
  is: "a question and five choices, each with its count of votes (a sum by group), and mine; vote, change a vote",
  sql: `
create table if not exists poll (id integer primary key, question text not null);
create table if not exists choice (id integer primary key, poll integer references poll, text text not null);
create index if not exists choice_poll on choice (poll);
create table if not exists vote (poll integer references poll, member integer references member,
  choice integer references choice, primary key (poll, member));
create index if not exists vote_choice on vote (choice);

create view doc_poll (who, doc, kind, key, fields) as
select a.who, 'poll/' || p.id, 'the-poll', p.id,
  json_object('question', p.question, 'votes', (select count(*) from vote where poll = p.id)) from asks a join poll p
union all
select a.who, 'poll/' || c.poll, 'a-choice', c.id, json_object('text', c.text,
    'votes', (select count(*) from vote v where v.choice = c.id),
    'mine', exists (select 1 from vote v where v.poll = c.poll and v.member = a.member and v.choice = c.id))
  from asks a join choice c;

create trigger choose instead of update on doc_poll when new.kind = 'a-choice' and new.fields ->> 'mine' begin
  insert into vote (poll, member, choice) select c.poll, a.member, c.id from choice c, asks a
    where c.id = old.key and a.who = new.who and true
    on conflict (poll, member) do update set choice = excluded.choice where choice is not excluded.choice;
end;`,
  seed(db, n) {
    people(db, n);
    db.run(`insert into poll (id, question) values (1, 'which?')`);
    for (let c = 1; c <= 5; c++) db.run(`insert into choice (id, poll, text) values (?, 1, ?)`, [c, `choice ${c}`]);
    for (let p = 1; p <= n; p += 2) db.run(`insert into vote values (1, ?, ?)`, [p, (p % 5) + 1]);
  },
  open: (n) => all(n, () => "poll/1"),
  writes: [
    {
      name: "change my vote",
      by: (_, __, i) => [1, { doc: "poll/1", kind: "a-choice", key: (i % 2) + 1, fields: { mine: 1 } }],
    },
  ],
};

const leaderboard: Pattern = {
  name: "a leaderboard everyone sees",
  is: "the top 50 by points (a window, rank()), and my own place; score a little, and into the top and out",
  sql: `
create table if not exists score (member integer primary key references member, points integer not null default 0);
create index if not exists score_points on score (points desc);

create view ranked (member, points, place) as select member, points, rank() over (order by points desc) from score;

create view doc_board (who, doc, kind, key, fields) as
select * from (
  select a.who, 'board', 'a-player', r.member, json_object('name', m.name, 'points', r.points, 'place', r.place)
  from asks a join ranked r join member m on m.id = r.member where r.place <= 50 order by r.place)
union all
select a.who, 'board', 'me', a.member, json_object('points', r.points, 'place', r.place)
  from asks a join ranked r on r.member = a.member;

create trigger scored instead of update on doc_board when new.kind = 'me' begin
  update score set points = new.fields ->> 'points'
    where member = (select member from asks where who = new.who) and points is not new.fields ->> 'points';
end;`,
  seed(db, n) {
    people(db, n);
    for (let p = 1; p <= n; p++) db.run(`insert into score values (?, ?)`, [p, (p * 7919) % 10000]);
  },
  open: (n) => all(n, () => "board"),
  writes: [
    {
      name: "score, outside the top 50",
      by: (db, n, i) => {
        const p = one<number>(db, `select member v from score order by points limit 1 offset ?`, Math.floor(n / 4));
        const at = one<number>(db, `select points v from score where member = ?`, p);
        return [p, { doc: "board", kind: "me", key: p, fields: { points: at + (i % 2 ? -1 : 1) } }];
      },
    },
    {
      name: "score into the top, and out",
      by: (_, n, i) => [n, { doc: "board", kind: "me", key: n, fields: { points: i % 2 ? 0 : 1_000_000 } }],
    },
  ],
};

const bookings: Pattern = {
  name: "bookings, a space each open",
  is: "ten spaces of 200 bookings, each saying if it clashes with another (a row against its siblings); book, move one",
  sql: `
create table if not exists space (id integer primary key, name text not null);
create table if not exists booking (id integer primary key, space integer references space, by integer references member,
  starts text not null, ends text not null);
create index if not exists booking_space on booking (space, starts);

create view doc_space (who, doc, kind, key, fields) as
select a.who, 'space/' || s.id, 'the-space', s.id,
  json_object('name', s.name, 'bookings', (select count(*) from booking where space = s.id)) from asks a join space s
union all
select a.who, 'space/' || b.space, 'a-booking', b.id, json_object('by', m.name, 'starts', b.starts, 'ends', b.ends,
    'mine', b.by = a.member,
    'clash', exists (select 1 from booking o where o.space = b.space and o.id <> b.id and o.starts < b.ends and b.starts < o.ends))
  from asks a join booking b join member m on m.id = b.by;

create trigger book instead of insert on doc_space when new.kind = 'a-booking' begin
  insert into booking (space, by, starts, ends)
    select cast(substr(new.doc, 7) as integer), member, new.fields ->> 'starts', new.fields ->> 'ends' from asks where who = new.who;
end;
create trigger move instead of update on doc_space when new.kind = 'a-booking' begin
  update booking set starts = new.fields ->> 'starts', ends = new.fields ->> 'ends'
    where id = old.key and (starts is not new.fields ->> 'starts' or ends is not new.fields ->> 'ends');
end;`,
  seed(db, n) {
    people(db, n);
    const book = db.query(`insert into booking (space, by, starts, ends) values (?, ?, ?, ?)`);
    for (let s = 1; s <= 10; s++) {
      db.run(`insert into space (id, name) values (?, ?)`, [s, `space ${s}`]);
      for (let b = 0; b < 200; b++) {
        const day = String(1 + Math.floor(b / 8)).padStart(2, "0");
        const hour = String(9 + (b % 8)).padStart(2, "0");
        book.run(s, (b % n) + 1, `2027-01-${day}T${hour}:00`, `2027-01-${day}T${hour}:50`);
      }
    }
  },
  open: (n) => all(n, (p) => `space/${((p - 1) % 10) + 1}`),
  writes: [
    {
      name: "book a slot (a clash)",
      by: (_, __, i) => [
        1,
        { doc: "space/1", kind: "a-booking", fields: { starts: `2027-01-01T09:${10 + i}`, ends: "2027-01-01T09:40" } },
      ],
    },
    {
      name: "move a booking onto another",
      by: (db, _, i) => [
        1,
        {
          doc: "space/1",
          kind: "a-booking",
          key: one(db, `select min(id) v from booking where space = 1`),
          fields:
            i % 2
              ? { starts: "2027-01-01T09:00", ends: "2027-01-01T09:50" }
              : { starts: "2027-01-01T10:20", ends: "2027-01-01T10:40" },
        },
      ],
    },
  ],
};

const reminders: Pattern = {
  name: "reminders, each their own",
  is: "my reminders, each saying if it is due (it reads the clock); add one, and take it away",
  sql: `
create table if not exists reminder (id integer primary key, member integer references member, due text not null,
  text text not null);
create index if not exists reminder_member on reminder (member, due);

create view doc_reminders (who, doc, kind, key, fields) as
select a.who, 'reminders', 'a-reminder', r.id,
  json_object('text', r.text, 'due', r.due, 'now', r.due <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  from asks a join reminder r on r.member = a.member;

create trigger remind instead of insert on doc_reminders when new.kind = 'a-reminder' begin
  insert into reminder (member, due, text) select member, new.fields ->> 'due', trim(new.fields ->> 'text') from asks where who = new.who;
end;
create trigger forget instead of delete on doc_reminders when old.kind = 'a-reminder' begin
  delete from reminder where id = old.key;
end;`,
  seed(db, n) {
    people(db, n);
    const add = db.query(`insert into reminder (member, due, text) values (?, ?, ?)`);
    for (let p = 1; p <= n; p++)
      for (let i = 0; i < 20; i++) add.run(p, `20${i % 2 ? 20 : 40}-01-01T00:00:00Z`, `r ${i}`);
  },
  open: (n) => all(n, () => "reminders"),
  writes: [
    {
      name: "add one, take it away",
      by: (db, _, i) =>
        i % 2
          ? [
              1,
              {
                doc: "reminders",
                kind: "a-reminder",
                key: one(db, `select max(id) v from reminder where member = 1`),
                fields: null,
              },
            ]
          : [1, { doc: "reminders", kind: "a-reminder", fields: { due: "2030-01-01T00:00:00Z", text: "new" } }],
    },
  ],
};

const team: Pattern = {
  name: "a team below me",
  is: "everyone below me in a tree of bosses (a recursive view, as Northwind's below); retitle someone, move them",
  sql: `
create table if not exists staff (member integer primary key references member, boss integer references staff,
  title text not null default '');
create index if not exists staff_boss on staff (boss);

create view below (boss, member) as
with recursive b (boss, member) as (
  select member, member from staff union all select b.boss, s.member from b join staff s on s.boss = b.member)
select boss, member from b;

create view doc_team (who, doc, kind, key, fields) as
select a.who, 'team', 'a-colleague', s.member, json_object('name', m.name, 'title', s.title, 'boss', s.boss)
  from asks a join below b on b.boss = a.member join staff s on s.member = b.member join member m on m.id = s.member;

create trigger retitle instead of update on doc_team when new.kind = 'a-colleague' begin
  update staff set title = new.fields ->> 'title', boss = new.fields ->> 'boss'
    where member = old.key and (title is not new.fields ->> 'title' or boss is not new.fields ->> 'boss');
end;`,
  seed(db, n) {
    people(db, n);
    for (let p = 1; p <= n; p++)
      db.run(`insert into staff values (?, ?, ?)`, [p, p > 1 ? Math.floor(p / 2) : null, `t${p}`]);
  },
  open: (n) => all(n, () => "team"),
  writes: [
    {
      name: "retitle someone",
      by: (_, n, i) => [1, { doc: "team", kind: "a-colleague", key: n, fields: { title: `t ${i}` } }],
    },
    {
      // 3 is first below 1; moved under 2, and back, so all below 2 and 3 change whose they are
      name: "move someone to another boss",
      by: (_, __, i) => [1, { doc: "team", kind: "a-colleague", key: 3, fields: { boss: i % 2 ? 1 : 2 } }],
    },
  ],
};

const search: Pattern = {
  name: "search, each their own words",
  is: "notes everyone reads, found by SQLite's full-text index (FTS5) for the words each person last asked; ask again, add a note",
  sql: `
create table if not exists note (id integer primary key, text text not null);
create virtual table if not exists note_words using fts5 (text, content = 'note', content_rowid = 'id');
create trigger if not exists note_in after insert on note begin
  insert into note_words (rowid, text) values (new.id, new.text);
end;
create table if not exists asked (member integer primary key references member, words text not null);

create view doc_search (who, doc, kind, key, fields) as
select a.who, 'search', 'a-search', 1, json_object('words', q.words) from asks a join asked q on q.member = a.member
union all
select a.who, 'search', 'a-note', n.id, json_object('text', n.text)
  from asks a join asked q on q.member = a.member join note_words w on note_words match q.words join note n on n.id = w.rowid;

create trigger ask instead of update on doc_search when new.kind = 'a-search' begin
  update asked set words = new.fields ->> 'words' where member = (select member from asks where who = new.who);
end;
create trigger jot instead of insert on doc_search when new.kind = 'a-note' begin
  insert into note (text) values (trim(new.fields ->> 'text'));
end;`,
  seed(db, n) {
    people(db, n);
    const words = ["kyoto", "osaka", "train", "temple", "noodle", "garden", "market", "river"];
    const note = db.query(`insert into note (text) values (?)`);
    for (let i = 0; i < 2000; i++) note.run(`${words[i % 8]} ${words[(i * 3) % 8]} ${i}`);
    const ask = db.query(`insert into asked (member, words) values (?, ?)`);
    for (let p = 1; p <= n; p++) ask.run(p, words[p % 8]!);
  },
  open: (n) => all(n, () => "search"),
  writes: [
    {
      name: "ask other words",
      by: (_, __, i) => [
        1,
        { doc: "search", kind: "a-search", key: 1, fields: { words: i % 2 ? "garden" : "temple" } },
      ],
    },
    {
      name: "add a note",
      by: (_, __, i) => [1, { doc: "search", kind: "a-note", fields: { text: `temple garden ${i}` } }],
    },
  ],
};

export const patterns: Pattern[] = [
  sharedList,
  ownLists("all"),
  ownLists(30),
  chat(10),
  chat("all"),
  inbox,
  poll,
  leaderboard,
  bookings,
  reminders,
  search,
  team,
];
