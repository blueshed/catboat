// The patterns the bench measures (`run.ts`): each the smallest catboat app of one kind of doc an app is likely to
// have (docs/12/firebase.md ranks them), as an agent might write it, with its store for so many people, who has
// what open, and the writes a person makes. Not an example: nobody runs these but the bench.
import type { Database } from "bun:sqlite";

import type { Write } from "catboat";

export type Pattern = {
  name: string;
  /** What it stands for, in a line. */
  is: string;
  tables: string;
  sql: string;
  /** Its store, for so many people (members 1 to `people`). */
  seed: (db: Database, people: number) => void;
  /** Who has which doc open. */
  open: (people: number) => [number, string][];
  /** The writes measured: the `i`th of each, by whom. Repeated, each undoes or moves on from the one before. */
  writes: { name: string; by: (db: Database, people: number, i: number) => [number, Write] }[];
};

const listsTables = await Bun.file(new URL("../../examples/lists/lists.tables.sql", import.meta.url)).text();
const lists = await Bun.file(new URL("../../examples/lists/lists.sql", import.meta.url)).text();
/** A pattern's SQL as blank is given it: its assembly's (`examples/assemblies/<name>/`), so what is measured is what
 * is grown. */
const grown = async (name: string): Promise<[string, string]> => [
  await Bun.file(new URL(`../../examples/assemblies/${name}/${name}.migration.sql`, import.meta.url)).text(),
  await Bun.file(new URL(`../../examples/assemblies/${name}/${name}.sql`, import.meta.url)).text(),
];
const [CHAT, INBOX, POLL, BOARD, BOOKINGS, REMINDERS, SEARCH] = (await Promise.all(
  ["chat", "inbox", "poll", "board", "bookings", "reminders", "search"].map(grown),
)) as [
  [string, string],
  [string, string],
  [string, string],
  [string, string],
  [string, string],
  [string, string],
  [string, string],
];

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
  tables: listsTables,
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
  tables: listsTables,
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
  tables: CHAT[0],
  sql: CHAT[1],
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
      by: (_, __, i) => [2, { doc: "rooms", kind: "a-room", key: 1, fields: { in: i % 2 } }],
    },
  ],
});

const inbox: Pattern = {
  name: "an inbox each",
  is: "notes to me, and how many are unread; send one to someone, read one",
  tables: INBOX[0],
  sql: INBOX[1],
  seed(db, n) {
    people(db, n);
    const letter = db.query(`insert into letter (to_member, from_member, text) values (?, ?, ?)`);
    for (let p = 1; p <= n; p++) for (let i = 0; i < 20; i++) letter.run(p, ((p + i) % n) + 1, `letter ${i}`);
  },
  open: (n) => all(n, () => "inbox"),
  writes: [
    {
      name: "send a note",
      by: (_, __, i) => [1, { doc: "inbox", kind: "a-letter", fields: { to: "p2", text: `letter ${i}` } }],
    },
    {
      name: "read a note, and unread it",
      by: (db, _, i) => [
        2,
        {
          doc: "inbox",
          kind: "a-letter",
          key: one(db, `select min(id) v from letter where to_member = 2`),
          fields: { read: i % 2 ? 0 : 1 },
        },
      ],
    },
  ],
};

const poll: Pattern = {
  name: "a poll everyone sees",
  is: "a question and five choices, each with its count of votes (a sum by group), and mine; vote, change a vote",
  tables: POLL[0],
  sql: POLL[1],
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
  tables: BOARD[0],
  sql: BOARD[1],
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
        return [p, { doc: "board", kind: "my-score", key: p, fields: { points: at + (i % 2 ? -1 : 1) } }];
      },
    },
    {
      name: "score into the top, and out",
      by: (_, n, i) => [n, { doc: "board", kind: "my-score", key: n, fields: { points: i % 2 ? 0 : 1_000_000 } }],
    },
  ],
};

const bookings: Pattern = {
  name: "bookings, a space each open",
  is: "ten spaces of 200 bookings, each saying if it clashes with another (a row against its siblings); book, move one",
  tables: BOOKINGS[0],
  sql: BOOKINGS[1],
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
        {
          doc: "space/1",
          kind: "a-booking",
          fields: { starts: `2027-01-01T09:${10 + (i % 20)}`, ends: "2027-01-01T09:40" },
        },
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
  tables: REMINDERS[0],
  sql: REMINDERS[1],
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
  tables: `
create table if not exists staff (member integer primary key references member, boss integer references staff,
  title text not null default '');
create index if not exists staff_boss on staff (boss);`,
  sql: `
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
  tables: SEARCH[0],
  sql: SEARCH[1],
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
        { doc: "search", kind: "the-search", key: 1, fields: { words: i % 2 ? "garden" : "temple" } },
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
