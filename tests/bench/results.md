# What a write costs, by pattern

The patterns bench (`bun tests/bench/run.ts`), run 13 Dec 2026 with Bun 1.4.4 on a 4-core Linux container (Xeon,
2.30 GHz), each store in memory. Peter asked for it: "we need examples that we can use to bench standard patterns -
so we can test/prove our assetions". It measures catboat as `docs/12/design.md`'s plan built it, beside the plan's
own model of its delta (`design.ts`), asked three ways. Chat, the inbox, the poll, the leaderboard, bookings,
reminders and search are measured as they are grown in blank: their SQL is their assembly's
(`examples/assemblies/<name>/<name>.sql`). Run again after review 025's mends.

## How it is measured

Each pattern (`patterns.ts`) is the smallest catboat app of one kind of doc, as an agent might write it, with a store
for 10, 100 and 1,000 people and every one of them with their doc open (or 30, where it says). Each write is made the
same number of times on each side (five, or as many as catboat makes in two seconds, at least one), and its median
time is given.

- **answered**: catboat (`catboat()`, `s.open`, `s.write`), until the write is answered: the write, and what it
  changed told to the writer's own open docs, and to the others' where 32 or fewer are behind. No sockets.
- **all told**: the same, until every open doc is told (`s.behind()` is 0): those past 32 are told after the answer,
  a view at a time.
- **together**: the plan's model of its delta (`design.ts`) on a store of its own: each doc view split at its
  top-level `union all`, each part's tables from SQLite's `explain`, and after a write only the parts that read a
  table it changed asked again, once for everyone who has one of the view's docs open (joined to a temp table
  `asking (who, doc)`), each row's `fields` hashed and compared with a hash kept per thing.
- **each**: the same, each open doc asked alone (`where who = ? and doc = ?`).
- **whole**: the view not split: asked whole, once for everyone, as together is.
- **rows**: the rows asked and hashed. **parts asked**: of the open views' parts, how many the write asked.
- **told**: what the write's first making told: catboat's before its answer, then the model's to everyone.
- **oracle wrong**: after the last making, the open docs whose things or hashes differ from asking each whole, in the
  model (together, then each; each is not checked at 1,000 people).

These timings stop at the server. [Presence and notifications](presence.md) measures
delivery over local sockets separately. `bun run bench "sent and drawn"` times a tick through
to the Lists page drawing it.

## What it shows

- **A write is answered in under 6 ms** in every pattern at 1,000 people, but a team below me (17 and 28 ms),
  where the writer's own doc is a recursive view. Before the plan it was told to everyone before it was answered:

  | at 1,000 people                     | before the plan | answered | all told |
  | ----------------------------------- | --------------: | -------: | -------: |
  | a list shared, tick an item         |          38.2 s |   1.9 ms |    23 ms |
  | a team below me, move someone       |           7.4 s |    28 ms |    63 ms |
  | chat, one room for everyone, post   |           2.1 s |   1.1 ms |    97 ms |
  | a leaderboard, score                |           1.2 s |   4.3 ms |    91 ms |
  | a list each, all open, tick an item |          465 ms |   2.2 ms |    33 ms |

- **All told is the model's together, or near it**, but where a view's way of being asked is being learnt: each way
  together (joined to `asking`, or so and by who first) is tried once, then the quickest is kept. The leaderboard
  (91 and 229 ms, against 86 and 69) shows what that costs.
- **The oracle found nothing wrong**, in any pattern, at any size.
- **A slow view stays slow.** Bookings: each booking asks whether another overlaps it, for every person, 2 to 2.7 s
  at 1,000 people however it is asked. The trial's health says such a view's scans.
- **A write to what everyone reads asks everyone's doc whole.** Renaming the shared list, or a share, at 1,000
  people: 1.1 to 1.3 s, 1,015,000 rows, as each of 1,000 people is told the same 1,000 shares.
- **Every part read all of `member_link`** to be asked for one person, until `members.sql` indexed an agent's who
  (the trial's health found it): opening 1,000 docs of one shared list took 40 to 48 s, and takes 3 (`bun run bench`).
- **Rows found twice cost chat more than half its time.** Before review 025's second mend, many docs asked together
  of a view whose who is a number found each row twice: one room for everyone was told a message in 249 ms, and is
  told it in 97.
- **Search asks its index at every write** (no trigger notes a virtual table): 378 ms to tell 1,000 people that one
  of them asked other words, and 465 ms a note added.

## a list shared with everyone

lists.sql: one list of 10 items, shared with every member, open on everyone's page.

- `doc_list`: 3 branches.
  - 1: reads list, member, member_link, share; scans member; l
  - 2: reads list, member, member_link, share; scans member; h
  - 3: reads item, list, member, member_link, share; scans member; i

| write                     | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| tick an item              |     10 |   10 |        1.62 |        1.64 |         0.48 (100) |     0.52 (100) |      0.66 (200) |         1 of 3 |              10 / 10 |        0 / 0 |
| add an item               |     10 |   10 |        1.88 |        1.92 |         0.56 (150) |     0.70 (150) |      0.73 (250) |         1 of 3 |              10 / 10 |        0 / 0 |
| rename the list           |     10 |   10 |        1.14 |        1.15 |         0.63 (250) |     0.81 (250) |      0.66 (250) |         3 of 3 |              10 / 10 |        0 / 0 |
| stop sharing, share again |     10 |   10 |        1.50 |        1.50 |         0.86 (216) |     0.88 (216) |      0.82 (216) |         3 of 3 |              34 / 34 |        0 / 0 |
| tick an item              |    100 |  100 |        0.85 |        4.57 |        1.53 (1000) |    5.04 (1000) |      21 (11000) |         1 of 3 |              1 / 100 |        0 / 0 |
| add an item               |    100 |  100 |        0.87 |        4.62 |        1.84 (1500) |    5.41 (1500) |      21 (11500) |         1 of 3 |              1 / 100 |        0 / 0 |
| rename the list           |    100 |  100 |        1.12 |          15 |         15 (11500) |     26 (11500) |      21 (11500) |         3 of 3 |              1 / 100 |        0 / 0 |
| stop sharing, share again |    100 |  100 |        1.14 |          14 |         14 (11286) |     26 (11286) |      20 (11286) |         3 of 3 |              1 / 214 |        0 / 0 |
| tick an item              |   1000 | 1000 |        1.88 |          23 |         11 (10000) |    381 (10000) |  2506 (1010000) |         1 of 3 |             1 / 1000 |     0 / null |
| add an item               |   1000 | 1000 |        2.18 |          31 |         14 (15000) |    423 (15000) |  2394 (1015000) |         1 of 3 |             1 / 1000 |     0 / null |
| rename the list           |   1000 | 1000 |        3.40 |        1327 |     1691 (1015000) | 2206 (1015000) |  2602 (1015000) |         3 of 3 |             1 / 1000 |     0 / null |
| stop sharing, share again |   1000 | 1000 |        4.50 |        1090 |     1445 (1015000) | 2221 (1015000) |  3654 (1015000) |         3 of 3 |             1 / 2014 |     0 / null |

## a list each, all open

lists.sql: every member has a list of 20 items; everyone has theirs open.

- `doc_list`: 3 branches.
  - 1: reads list, member, member_link, share; scans member; l
  - 2: reads list, member, member_link, share; scans member; h
  - 3: reads item, list, member, member_link, share; scans member; i

| write        | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------ | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| tick an item |     10 |   10 |        1.20 |        1.24 |         0.67 (200) |     0.54 (200) |      0.56 (210) |         1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |     10 |   10 |        1.06 |        1.07 |         0.63 (205) |     0.62 (205) |      0.64 (215) |         1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |    100 |  100 |        0.93 |        5.08 |        2.74 (2000) |    5.14 (2000) |     4.23 (2100) |         1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |    100 |  100 |        0.82 |        4.53 |        2.87 (2005) |    5.25 (2005) |     4.15 (2105) |         1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |   1000 | 1000 |        2.22 |          33 |         30 (20000) |    247 (20000) |      44 (21000) |         1 of 3 |                1 / 1 |     0 / null |
| add an item  |   1000 | 1000 |        2.04 |          31 |         32 (20005) |    251 (20005) |      42 (21005) |         1 of 3 |                1 / 1 |     0 / null |

## a list each, 30 open

lists.sql: every member has a list of 20 items; 30 people have theirs open.

- `doc_list`: 3 branches.
  - 1: reads list, member, member_link, share; scans member; l
  - 2: reads list, member, member_link, share; scans member; h
  - 3: reads item, list, member, member_link, share; scans member; i

| write        | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------ | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| tick an item |     10 |   10 |        0.71 |        0.72 |         0.43 (200) |     0.58 (200) |      0.57 (210) |         1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |     10 |   10 |        0.76 |        0.77 |         0.49 (205) |     0.59 (205) |      0.71 (215) |         1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |    100 |   30 |        1.20 |        1.21 |         1.39 (600) |     1.59 (600) |      2.67 (630) |         1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |    100 |   30 |        1.34 |        1.36 |         1.44 (605) |     1.95 (605) |      2.82 (635) |         1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |   1000 |   30 |        2.07 |        2.08 |         6.62 (600) |     7.81 (600) |        23 (630) |         1 of 3 |                1 / 1 |     0 / null |
| add an item  |   1000 |   30 |        2.03 |        2.05 |         7.15 (605) |     8.18 (605) |        25 (635) |         1 of 3 |                1 / 1 |     0 / null |

## chat, rooms of 10

a room's last 50 messages (a correlated limit), and how many are in it; post, and leave and come back.

- `doc_room`: 2 branches.
  - 1: reads joined, member, member_link, room; scans member
  - 2: reads joined, member, member_link, message; scans member; m

| write                     | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| post a message            |     10 |   10 |        2.83 |        2.84 |         1.05 (500) |     2.67 (500) |      0.91 (510) |         1 of 2 |              20 / 20 |        0 / 0 |
| leave the room, come back |     10 |   10 |        2.97 |        2.98 |         1.04 (459) |     3.53 (459) |      1.01 (459) |         2 of 2 |              60 / 60 |        0 / 0 |
| post a message            |    100 |  100 |        1.14 |          16 |        8.45 (5000) |      24 (5000) |     9.99 (5100) |         1 of 2 |               2 / 20 |        0 / 0 |
| leave the room, come back |    100 |  100 |        1.06 |          15 |        9.09 (5049) |      26 (5049) |     8.79 (5049) |         2 of 2 |              51 / 60 |        0 / 0 |
| post a message            |   1000 | 1000 |        1.30 |          99 |         92 (50000) |    251 (50000) |      89 (51000) |         1 of 2 |               2 / 20 |     0 / null |
| leave the room, come back |   1000 | 1000 |        1.44 |         114 |         95 (50949) |    247 (50949) |      84 (50949) |         2 of 2 |              51 / 60 |     0 / null |

## chat, one room for everyone

a room's last 50 messages (a correlated limit), and how many are in it; post, and leave and come back.

- `doc_room`: 2 branches.
  - 1: reads joined, member, member_link, room; scans member
  - 2: reads joined, member, member_link, message; scans member; m

| write                     | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| post a message            |     10 |   10 |        2.16 |        2.16 |         0.95 (500) |     2.43 (500) |      0.88 (510) |         1 of 2 |              20 / 20 |        0 / 0 |
| leave the room, come back |     10 |   10 |        1.62 |        1.63 |         0.97 (459) |     2.61 (459) |      1.03 (459) |         2 of 2 |              60 / 60 |        0 / 0 |
| post a message            |    100 |  100 |        0.80 |          15 |        6.49 (5000) |      27 (5000) |     7.07 (5100) |         1 of 2 |              2 / 200 |        0 / 0 |
| leave the room, come back |    100 |  100 |        0.65 |          10 |        8.45 (5049) |      24 (5049) |     7.87 (5049) |         2 of 2 |             51 / 150 |        0 / 0 |
| post a message            |   1000 | 1000 |        1.07 |          97 |         80 (50000) |    235 (50000) |      93 (51000) |         1 of 2 |             2 / 2000 |     0 / null |
| leave the room, come back |   1000 | 1000 |        1.18 |         109 |        115 (50949) |    265 (50949) |      92 (50949) |         2 of 2 |            51 / 1050 |     0 / null |

## an inbox each

notes to me, and how many are unread; send one to someone, read one.

- `doc_inbox`: 2 branches.
  - 1: reads letter, member, member_link; scans member; a
  - 2: reads letter, member, member_link; scans member; l

| write                      | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| -------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| send a note                |     10 |   10 |        0.48 |        0.48 |         0.25 (215) |     0.28 (215) |      0.29 (215) |         2 of 2 |                2 / 2 |        0 / 0 |
| read a note, and unread it |     10 |   10 |        0.51 |        0.52 |         0.35 (215) |     0.33 (215) |      0.33 (215) |         2 of 2 |                2 / 2 |        0 / 0 |
| send a note                |    100 |  100 |        0.27 |        4.65 |        2.59 (2105) |    2.77 (2105) |     2.37 (2105) |         2 of 2 |                0 / 2 |        0 / 0 |
| read a note, and unread it |    100 |  100 |        0.37 |        4.32 |        2.42 (2105) |    2.56 (2105) |     2.42 (2105) |         2 of 2 |                2 / 2 |        0 / 0 |
| send a note                |   1000 | 1000 |        0.58 |          33 |         34 (21005) |     33 (21005) |      29 (21005) |         2 of 2 |                0 / 2 |     0 / null |
| read a note, and unread it |   1000 | 1000 |        0.78 |          32 |         30 (21005) |     33 (21005) |      30 (21005) |         2 of 2 |                2 / 2 |     0 / null |

## a poll everyone sees

a question and five choices, each with its count of votes (a sum by group), and mine; vote, change a vote.

- `doc_poll`: 2 branches.
  - 1: reads member, member_link, poll, vote; scans member; a; p
  - 2: reads choice, member, member_link, vote; scans member; a; c

| write          | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| -------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| change my vote |     10 |   10 |        0.53 |        0.53 |          0.24 (60) |      0.26 (60) |       0.25 (60) |         2 of 2 |              20 / 20 |        0 / 0 |
| change my vote |    100 |  100 |        0.38 |        4.05 |         1.75 (600) |     1.92 (600) |      1.72 (600) |         2 of 2 |              2 / 200 |        0 / 0 |
| change my vote |   1000 | 1000 |        0.83 |          97 |          80 (6000) |      80 (6000) |       81 (6000) |         2 of 2 |             2 / 2000 |     0 / null |

## a leaderboard everyone sees

the top 50 by points (a window, rank()), and my own place; score a little, and into the top and out.

- `doc_board`: 2 branches.
  - 1: reads member, member_link, score; scans member; (subquery-7); (subquery-6); a
  - 2: reads member, member_link, score; scans member; (subquery-7); (subquery-6); r; a

| write                       | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| --------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| score, outside the top 50   |     10 |   10 |        1.48 |        1.49 |         0.54 (110) |     0.56 (110) |      0.37 (110) |         2 of 2 |              11 / 11 |        0 / 0 |
| score into the top, and out |     10 |   10 |        1.54 |        1.54 |         0.33 (110) |     0.59 (110) |      0.43 (110) |         2 of 2 |              22 / 22 |        0 / 0 |
| score, outside the top 50   |    100 |  100 |        0.92 |        8.80 |        5.86 (5100) |      23 (5100) |     9.34 (5100) |         2 of 2 |                1 / 1 |        0 / 0 |
| score into the top, and out |    100 |  100 |        1.16 |          23 |        5.54 (5100) |      24 (5100) |     8.50 (5100) |         2 of 2 |            52 / 5180 |        0 / 0 |
| score, outside the top 50   |   1000 | 1000 |        4.28 |          91 |         86 (51000) |   2002 (51000) |     121 (51000) |         2 of 2 |                1 / 1 |     0 / null |
| score into the top, and out |   1000 | 1000 |        5.46 |         229 |         69 (51000) |   2049 (51000) |     113 (51000) |         2 of 2 |           52 / 51100 |     0 / null |

## bookings, a space each open

ten spaces of 200 bookings, each saying if it clashes with another (a row against its siblings); book, move one.

- `doc_space`: 2 branches.
  - 1: reads member, member_link, space; scans member; a; s
  - 2: reads booking, member, member_link; scans member; a; b

| write                       | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| --------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| book a slot (a clash)       |     10 |   10 |          22 |          22 |          20 (2005) |      30 (2005) |       29 (2015) |         1 of 2 |                2 / 2 |        0 / 0 |
| move a booking onto another |     10 |   10 |          22 |          22 |          19 (2005) |      30 (2005) |       30 (2015) |         1 of 2 |                2 / 2 |        0 / 0 |
| book a slot (a clash)       |    100 |  100 |        3.03 |         283 |        187 (20050) |    211 (20050) |     197 (20150) |         1 of 2 |               2 / 20 |        0 / 0 |
| move a booking onto another |    100 |  100 |        3.22 |         232 |        250 (20050) |    199 (20050) |     201 (20150) |         1 of 2 |               2 / 20 |        0 / 0 |
| book a slot (a clash)       |   1000 | 1000 |        3.41 |        2067 |      1941 (200100) |  2113 (200100) |   1938 (201100) |         1 of 2 |              2 / 200 |     0 / null |
| move a booking onto another |   1000 | 1000 |        3.25 |        2725 |      1892 (200100) |  2008 (200100) |   1976 (201100) |         1 of 2 |              3 / 300 |     0 / null |

## reminders, each their own

my reminders, each saying if it is due (it reads the clock); add one, and take it away.

- `doc_reminders`: 1 branches.
  - 1: reads member, member_link, reminder; reads the clock; scans member; r

| write                 | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| --------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| add one, take it away |     10 |   10 |        0.68 |        0.69 |         0.27 (201) |     0.26 (201) |      0.35 (201) |         1 of 1 |                1 / 1 |        0 / 0 |
| add one, take it away |    100 |  100 |        0.42 |        4.12 |        2.46 (2001) |    2.30 (2001) |     2.35 (2001) |         1 of 1 |                1 / 1 |        0 / 0 |
| add one, take it away |   1000 | 1000 |        0.88 |          27 |         23 (20001) |     23 (20001) |      26 (20001) |         1 of 1 |                1 / 1 |     0 / null |

## search, each their own words

notes everyone reads, found by SQLite's full-text index (FTS5) for the words each person last asked; ask again, add a note.

- `doc_search`: 2 branches.
  - 1: reads asked, member, member_link, note; scans member; a; note
  - 2: reads a virtual table; scans member; a; w VIRTUAL TABLE INDEX 0:M1

| write           | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| --------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| ask other words |     10 |   10 |        4.41 |        4.42 |        4.11 (4510) |    4.46 (4510) |     4.31 (4510) |         2 of 2 |                1 / 1 |        0 / 0 |
| add a note      |     10 |   10 |        5.66 |        5.67 |        4.22 (4525) |    4.37 (4525) |     4.12 (4525) |         2 of 2 |              13 / 13 |        0 / 0 |
| ask other words |    100 |  100 |        2.19 |          38 |         40 (43850) |     39 (43850) |      40 (43850) |         2 of 2 |                1 / 1 |        0 / 0 |
| add a note      |    100 |  100 |        1.46 |          44 |         37 (43980) |     40 (43980) |      41 (43980) |         2 of 2 |              2 / 126 |        0 / 0 |
| ask other words |   1000 | 1000 |        2.82 |         378 |       390 (438500) |   504 (438500) |    503 (438500) |         2 of 2 |                1 / 1 |     0 / null |
| add a note      |   1000 | 1000 |        1.87 |         465 |       459 (439755) |   482 (439755) |    489 (439755) |         2 of 2 |             2 / 1251 |     0 / null |

## a team below me

everyone below me in a tree of bosses (a recursive view, as Northwind's below); retitle someone, move them.

- `doc_team`: 1 branches.
  - 1: reads member, member_link, staff; scans member; b; s

| write                        | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ---------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| retitle someone              |     10 |   10 |        0.92 |        0.93 |          0.16 (29) |      0.30 (29) |       0.16 (29) |         1 of 1 |                4 / 4 |        0 / 0 |
| move someone to another boss |     10 |   10 |        0.60 |        0.60 |          0.15 (32) |      0.29 (32) |       0.12 (32) |         1 of 1 |                5 / 5 |        0 / 0 |
| retitle someone              |    100 |  100 |        1.50 |        4.73 |         1.33 (580) |       30 (580) |      1.41 (580) |         1 of 1 |                1 / 7 |        0 / 0 |
| move someone to another boss |    100 |  100 |        1.21 |        4.17 |         1.57 (616) |       31 (616) |      1.51 (616) |         1 of 1 |               1 / 38 |        0 / 0 |
| retitle someone              |   1000 | 1000 |          17 |          43 |          43 (8987) |    7052 (8987) |       26 (8987) |         1 of 1 |               1 / 10 |     0 / null |
| move someone to another boss |   1000 | 1000 |          28 |          63 |          25 (9475) |    7339 (9475) |       24 (9475) |         1 of 1 |              1 / 490 |     0 / null |

---

## 0.4.0 Stage 7 — Shared `MutationObserver` vs `attributeChangedCallback` (todo 251)

Measured in real headless Google Chrome via `bun tests/bench/observer.ts` (applying a 1,000-thing × 3-field delta after initial mount, median across 10 rounds; each round batches all 3 attribute updates into exactly 1,000 renders):

| Things on page | Old `attributeChangedCallback` (mount / delta / renders) | Shared `MutationObserver` (mount / delta / renders) | Ratio (delta) |
| -------------: | -------------------------------------------------------: | --------------------------------------------------: | ------------: |
|          1,000 |                     1.4 ms / 30.3 ms (1,000 / 1,000/rnd) |                1.7 ms / 29.5 ms (1,000 / 1,000/rnd) |         0.97× |
|          5,000 |                     5.0 ms / 30.0 ms (5,000 / 1,000/rnd) |                5.9 ms / 29.9 ms (5,000 / 1,000/rnd) |         1.00× |

Well under the 1.5× ceiling at both 1,000 and 5,000 elements.
