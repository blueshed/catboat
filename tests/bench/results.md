# What a write costs, by pattern

The patterns bench (`bun tests/bench/run.ts`), run 13 Dec 2026 with Bun 1.4.4 on a 4-core Linux container (Xeon,
2.30 GHz), each store in memory. Peter asked for it: "we need examples that we can use to bench standard patterns -
so we can test/prove our assetions". It measures catboat as `docs/12/design.md`'s plan built it, beside the plan's
own model of its delta (`design.ts`), asked three ways.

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

Not measured: sending the messages, and the page drawing them.

## What it shows

- **A write is answered in under 6 ms** in every pattern at 1,000 people, but a team below me (17 ms), where the
  writer's own doc is a recursive view. Before the plan it was told to everyone before it was answered:

  | at 1,000 people                     | before the plan | answered | all told |
  | ----------------------------------- | --------------: | -------: | -------: |
  | a list shared, tick an item         |          38.2 s |   1.7 ms |    21 ms |
  | a team below me, move someone       |           7.4 s |    17 ms |    39 ms |
  | chat, one room for everyone, post   |           2.1 s |   1.2 ms |    81 ms |
  | a leaderboard, score                |           1.2 s |   2.9 ms |   104 ms |
  | a list each, all open, tick an item |          465 ms |   2.0 ms |    26 ms |

- **All told is the model's together, or near it**, but where a view's way of being asked is being learnt: each way
  together (joined to `asking`, or so and by who first) is tried once, then the quickest is kept. The leaderboard
  (104 and 175 ms, against 59) shows what that costs.
- **The oracle found nothing wrong**, in any pattern, at any size.
- **A slow view stays slow.** Bookings: each booking asks whether another overlaps it, for every person, about 2 s
  at 1,000 people however it is asked. The trial's health says such a view's scans.
- **A write to what everyone reads asks everyone's doc whole.** Renaming the shared list, or a share, at 1,000
  people: 1.0 to 1.6 s, 1,015,000 rows, as each of 1,000 people is told the same 1,000 shares.
- **Every part read all of `member_link`** to be asked for one person, until `members.sql` indexed an agent's who
  (the trial's health found it): opening 1,000 docs of one shared list took 40 to 48 s, and takes 3 (`bun run bench`).

## a list shared with everyone

lists.sql: one list of 10 items, shared with every member, open on everyone's page.

- `doc_list`: 3 branches.
  - 1: reads list, member, member_link, share; scans member; l
  - 2: reads list, member, member_link, share; scans member; h
  - 3: reads item, list, member, member_link, share; scans member; i

| write                     | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| tick an item              |     10 |   10 |        1.08 |        1.09 |         0.50 (100) |     0.36 (100) |      0.50 (200) |         1 of 3 |              10 / 10 |        0 / 0 |
| add an item               |     10 |   10 |        1.00 |        1.00 |         0.43 (150) |     0.55 (150) |      0.60 (250) |         1 of 3 |              10 / 10 |        0 / 0 |
| rename the list           |     10 |   10 |        0.90 |        0.91 |         0.48 (250) |     0.64 (250) |      0.56 (250) |         3 of 3 |              10 / 10 |        0 / 0 |
| stop sharing, share again |     10 |   10 |        0.98 |        0.98 |         0.56 (216) |     0.67 (216) |      0.68 (216) |         3 of 3 |              34 / 34 |        0 / 0 |
| tick an item              |    100 |  100 |        0.59 |        3.70 |        1.60 (1000) |    4.84 (1000) |      17 (11000) |         1 of 3 |              1 / 100 |        0 / 0 |
| add an item               |    100 |  100 |        0.65 |        3.73 |        1.86 (1500) |    5.20 (1500) |      18 (11500) |         1 of 3 |              1 / 100 |        0 / 0 |
| rename the list           |    100 |  100 |        0.75 |          12 |         13 (11500) |     22 (11500) |      20 (11500) |         3 of 3 |              1 / 100 |        0 / 0 |
| stop sharing, share again |    100 |  100 |        0.84 |          12 |         13 (11286) |     22 (11286) |      19 (11286) |         3 of 3 |              1 / 214 |        0 / 0 |
| tick an item              |   1000 | 1000 |        1.68 |          21 |         11 (10000) |    377 (10000) |  2929 (1010000) |         1 of 3 |             1 / 1000 |     0 / null |
| add an item               |   1000 | 1000 |        2.16 |          33 |         14 (15000) |    381 (15000) |  3110 (1015000) |         1 of 3 |             1 / 1000 |     0 / null |
| rename the list           |   1000 | 1000 |        5.14 |        1567 |     1858 (1015000) | 2194 (1015000) |  3265 (1015000) |         3 of 3 |             1 / 1000 |     0 / null |
| stop sharing, share again |   1000 | 1000 |        4.20 |         972 |     1551 (1012986) | 2058 (1012986) |  3285 (1012986) |         3 of 3 |             1 / 2014 |     0 / null |

## a list each, all open

lists.sql: every member has a list of 20 items; everyone has theirs open.

- `doc_list`: 3 branches.
  - 1: reads list, member, member_link, share; scans member; l
  - 2: reads list, member, member_link, share; scans member; h
  - 3: reads item, list, member, member_link, share; scans member; i

| write        | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------ | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| tick an item |     10 |   10 |        0.94 |        0.95 |         0.55 (200) |     0.57 (200) |      0.63 (210) |         1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |     10 |   10 |        1.19 |        1.19 |         0.53 (205) |     0.55 (205) |      0.72 (215) |         1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |    100 |  100 |        0.89 |        5.60 |        2.98 (2000) |    4.86 (2000) |     4.20 (2100) |         1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |    100 |  100 |        1.23 |        4.96 |        2.84 (2005) |    5.26 (2005) |     4.30 (2105) |         1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |   1000 | 1000 |        2.04 |          26 |         30 (20000) |    257 (20000) |      43 (21000) |         1 of 3 |                1 / 1 |     0 / null |
| add an item  |   1000 | 1000 |        2.71 |          36 |         26 (20005) |    259 (20005) |      48 (21005) |         1 of 3 |                1 / 1 |     0 / null |

## a list each, 30 open

lists.sql: every member has a list of 20 items; 30 people have theirs open.

- `doc_list`: 3 branches.
  - 1: reads list, member, member_link, share; scans member; l
  - 2: reads list, member, member_link, share; scans member; h
  - 3: reads item, list, member, member_link, share; scans member; i

| write        | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------ | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| tick an item |     10 |   10 |        0.67 |        0.67 |         0.58 (200) |     0.53 (200) |      0.58 (210) |         1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |     10 |   10 |        0.73 |        0.73 |         0.57 (205) |     0.58 (205) |      0.69 (215) |         1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |    100 |   30 |        1.20 |        1.21 |         1.33 (600) |     1.63 (600) |      2.90 (630) |         1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |    100 |   30 |        1.32 |        1.33 |         1.53 (605) |     1.77 (605) |      2.99 (635) |         1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |   1000 |   30 |        1.94 |        1.95 |         6.88 (600) |     8.00 (600) |        24 (630) |         1 of 3 |                1 / 1 |     0 / null |
| add an item  |   1000 |   30 |        2.04 |        2.05 |         6.99 (605) |     8.24 (605) |        24 (635) |         1 of 3 |                1 / 1 |     0 / null |

## chat, rooms of 10

a room's last 50 messages (a correlated limit), and how many are in it; post, and leave and come back.

- `doc_room`: 2 branches.
  - 1: reads joined, member, member_link, room; scans member; j
  - 2: reads joined, member, member_link, message; scans member; m

| write                     | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| post a message            |     10 |   10 |        2.51 |        2.52 |         0.88 (500) |     2.45 (500) |      0.80 (510) |         1 of 2 |              20 / 20 |        0 / 0 |
| leave the room, come back |     10 |   10 |        1.96 |        1.97 |         0.84 (459) |     2.40 (459) |      0.88 (459) |         2 of 2 |              60 / 60 |        0 / 0 |
| post a message            |    100 |  100 |        0.85 |          10 |        8.31 (5000) |      26 (5000) |     9.18 (5100) |         1 of 2 |               2 / 20 |        0 / 0 |
| leave the room, come back |    100 |  100 |        0.82 |        9.94 |        8.83 (5049) |      25 (5049) |     8.35 (5049) |         2 of 2 |              51 / 60 |        0 / 0 |
| post a message            |   1000 | 1000 |        1.08 |          89 |         90 (50000) |    239 (50000) |      77 (51000) |         1 of 2 |               2 / 20 |     0 / null |
| leave the room, come back |   1000 | 1000 |        1.03 |          90 |         79 (50949) |    251 (50949) |      74 (50949) |         2 of 2 |              51 / 60 |     0 / null |

## chat, one room for everyone

a room's last 50 messages (a correlated limit), and how many are in it; post, and leave and come back.

- `doc_room`: 2 branches.
  - 1: reads joined, member, member_link, room; scans member; j
  - 2: reads joined, member, member_link, message; scans member; m

| write                     | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| post a message            |     10 |   10 |        2.04 |        2.04 |         0.75 (500) |     2.41 (500) |      0.76 (510) |         1 of 2 |              20 / 20 |        0 / 0 |
| leave the room, come back |     10 |   10 |        1.37 |        1.37 |         0.77 (459) |     2.33 (459) |      0.80 (459) |         2 of 2 |              60 / 60 |        0 / 0 |
| post a message            |    100 |  100 |        1.00 |          26 |        5.87 (5000) |      24 (5000) |     9.03 (5100) |         1 of 2 |              2 / 200 |        0 / 0 |
| leave the room, come back |    100 |  100 |        0.57 |        8.67 |        6.42 (5049) |      25 (5049) |     7.67 (5049) |         2 of 2 |             51 / 150 |        0 / 0 |
| post a message            |   1000 | 1000 |        1.18 |          81 |         88 (50000) |    248 (50000) |     108 (51000) |         1 of 2 |             2 / 2000 |     0 / null |
| leave the room, come back |   1000 | 1000 |        1.03 |          91 |         98 (50949) |    272 (50949) |     112 (50949) |         2 of 2 |            51 / 1050 |     0 / null |

## an inbox each

notes to me, and how many are unread; send one to someone, read one.

- `doc_inbox`: 2 branches.
  - 1: reads member, member_link, note; scans member; a
  - 2: reads member, member_link, note; scans member; n

| write                      | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| -------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| send a note                |     10 |   10 |        0.42 |        0.42 |         0.36 (215) |     0.29 (215) |      0.30 (215) |         2 of 2 |                2 / 2 |        0 / 0 |
| read a note, and unread it |     10 |   10 |        0.44 |        0.45 |         0.36 (215) |     0.34 (215) |      0.33 (215) |         2 of 2 |                2 / 2 |        0 / 0 |
| send a note                |    100 |  100 |        0.26 |        3.93 |        2.87 (2105) |    3.03 (2105) |     2.57 (2105) |         2 of 2 |                0 / 2 |        0 / 0 |
| read a note, and unread it |    100 |  100 |        0.40 |        3.98 |        2.71 (2105) |    3.11 (2105) |     2.68 (2105) |         2 of 2 |                2 / 2 |        0 / 0 |
| send a note                |   1000 | 1000 |        0.57 |          28 |         29 (21005) |     30 (21005) |      31 (21005) |         2 of 2 |                0 / 2 |     0 / null |
| read a note, and unread it |   1000 | 1000 |        0.89 |          27 |         34 (21005) |     28 (21005) |      27 (21005) |         2 of 2 |                2 / 2 |     0 / null |

## a poll everyone sees

a question and five choices, each with its count of votes (a sum by group), and mine; vote, change a vote.

- `doc_poll`: 2 branches.
  - 1: reads member, member_link, poll, vote; scans member; a; p
  - 2: reads choice, member, member_link, vote; scans member; a; c

| write          | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| -------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| change my vote |     10 |   10 |        0.43 |        0.43 |          0.20 (60) |      0.19 (60) |       0.20 (60) |         2 of 2 |              20 / 20 |        0 / 0 |
| change my vote |    100 |  100 |        0.33 |        3.42 |         1.21 (600) |     1.33 (600) |      1.16 (600) |         2 of 2 |              2 / 200 |        0 / 0 |
| change my vote |   1000 | 1000 |        0.72 |          36 |          26 (6000) |      29 (6000) |       27 (6000) |         2 of 2 |             2 / 2000 |     0 / null |

## a leaderboard everyone sees

the top 50 by points (a window, rank()), and my own place; score a little, and into the top and out.

- `doc_board`: 2 branches.
  - 1: reads member, member_link, score; scans member; (subquery-7); r; a
  - 2: reads member, member_link, score; scans member; (subquery-6); r

| write                       | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| --------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| score, outside the top 50   |     10 |   10 |        0.58 |        0.59 |         0.25 (110) |     0.42 (110) |      0.33 (110) |         2 of 2 |              11 / 11 |        0 / 0 |
| score into the top, and out |     10 |   10 |        0.63 |        0.63 |         0.25 (110) |     0.45 (110) |      0.41 (110) |         2 of 2 |              22 / 22 |        0 / 0 |
| score, outside the top 50   |    100 |  100 |        0.95 |          14 |        7.78 (5100) |      18 (5100) |     8.95 (5100) |         2 of 2 |                1 / 1 |        0 / 0 |
| score into the top, and out |    100 |  100 |        1.07 |          25 |        7.99 (5100) |      17 (5100) |     8.23 (5100) |         2 of 2 |            52 / 5180 |        0 / 0 |
| score, outside the top 50   |   1000 | 1000 |        2.94 |         104 |         59 (51000) |   1214 (51000) |      97 (51000) |         2 of 2 |                1 / 1 |     0 / null |
| score into the top, and out |   1000 | 1000 |        3.13 |         175 |         59 (51000) |   1289 (51000) |     119 (51000) |         2 of 2 |           52 / 51100 |     0 / null |

## bookings, a space each open

ten spaces of 200 bookings, each saying if it clashes with another (a row against its siblings); book, move one.

- `doc_space`: 2 branches.
  - 1: reads booking, member, member_link, space; scans member; a; s
  - 2: reads booking, member, member_link; scans member; b; a

| write                       | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| --------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| book a slot (a clash)       |     10 |   10 |          32 |          32 |          23 (2015) |      22 (2015) |       19 (2015) |         2 of 2 |                3 / 3 |        0 / 0 |
| move a booking onto another |     10 |   10 |          22 |          22 |          23 (2015) |      20 (2015) |       19 (2015) |         2 of 2 |                2 / 2 |        0 / 0 |
| book a slot (a clash)       |    100 |  100 |        3.07 |         247 |        193 (20150) |    207 (20150) |     327 (20150) |         2 of 2 |               3 / 30 |        0 / 0 |
| move a booking onto another |    100 |  100 |        2.88 |         224 |        197 (20150) |    203 (20150) |     319 (20150) |         2 of 2 |               2 / 20 |        0 / 0 |
| book a slot (a clash)       |   1000 | 1000 |        3.41 |        2339 |      2139 (201200) |  2018 (201200) |   2147 (201200) |         2 of 2 |              3 / 300 |     0 / null |
| move a booking onto another |   1000 | 1000 |        3.10 |        2049 |      2101 (201200) |  2529 (201200) |   1980 (201200) |         2 of 2 |              2 / 200 |     0 / null |

## reminders, each their own

my reminders, each saying if it is due (it reads the clock); add one, and take it away.

- `doc_reminders`: 1 branches.
  - 1: reads member, member_link, reminder; reads the clock; scans member; r

| write                 | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| --------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| add one, take it away |     10 |   10 |        0.67 |        0.68 |         0.32 (201) |     0.38 (201) |      0.31 (201) |         1 of 1 |                1 / 1 |        0 / 0 |
| add one, take it away |    100 |  100 |        0.56 |        4.58 |        3.04 (2001) |    3.06 (2001) |     2.51 (2001) |         1 of 1 |                1 / 1 |        0 / 0 |
| add one, take it away |   1000 | 1000 |        1.10 |          27 |         33 (20001) |     44 (20001) |      43 (20001) |         1 of 1 |                1 / 1 |     0 / null |

## a team below me

everyone below me in a tree of bosses (a recursive view, as Northwind's below); retitle someone, move them.

- `doc_team`: 1 branches.
  - 1: reads member, member_link, staff; scans member; b; s

| write                        | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |
| ---------------------------- | -----: | ---: | ----------: | ----------: | -----------------: | -------------: | --------------: | -------------: | -------------------: | -----------: |
| retitle someone              |     10 |   10 |        0.90 |        0.91 |          0.33 (29) |      0.57 (29) |       0.27 (29) |         1 of 1 |                4 / 4 |        0 / 0 |
| move someone to another boss |     10 |   10 |        0.83 |        0.84 |          0.36 (32) |      0.54 (32) |       0.22 (32) |         1 of 1 |                5 / 5 |        0 / 0 |
| retitle someone              |    100 |  100 |        1.90 |        6.90 |         2.17 (580) |       41 (580) |      2.01 (580) |         1 of 1 |                1 / 7 |        0 / 0 |
| move someone to another boss |    100 |  100 |        1.78 |        4.96 |         2.41 (616) |       44 (616) |      2.23 (616) |         1 of 1 |               1 / 38 |        0 / 0 |
| retitle someone              |   1000 | 1000 |          17 |          39 |          26 (8987) |    7470 (8987) |       23 (8987) |         1 of 1 |               1 / 10 |     0 / null |
| move someone to another boss |   1000 | 1000 |          17 |          39 |          41 (9475) |    7198 (9475) |       25 (9475) |         1 of 1 |              1 / 490 |     0 / null |
