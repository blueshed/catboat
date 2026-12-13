# What a write costs, by pattern

The patterns bench (`bun tests/bench/run.ts`), run 13 Dec 2026 with Bun 1.4.4 on a 4-core Linux container (Xeon,
2.30 GHz), each store in memory. Peter asked for it: "we need examples that we can use to bench standard patterns -
so we can test/prove our assetions". What it measures is `docs/12/design.md`'s delta against today's.

## How it is measured

Each pattern (`patterns.ts`) is the smallest catboat app of one kind of doc, as an agent might write it, with a store
for 10, 100 and 1,000 people and every one of them with their doc open (or 30, where it says). Each write is made the
same number of times on each side (five, or as many as today's makes in two seconds, at least one), and its median
time is given.

- **today**: today's catboat (`catboat()`, `s.open`, `s.write`): the write and its delta, with no sockets.
- **together**: the design's delta (`design.ts`) on a store of its own: each doc view split at its top-level
  `union all`, each part's tables from SQLite's `explain`, and after a write only the parts that read a table it
  changed asked again, once for everyone who has one of the view's docs open (joined to a temp table
  `asking (who, doc)`), each row's `fields` hashed and compared with a hash kept per thing.
- **each**: the same, each open doc asked alone (`where who = ? and doc = ?`).
- **whole**: the view not split: asked whole, once for everyone, as together is.
- **rows**: the rows asked and hashed. **parts asked**: of the open views' parts, how many the write asked.
- **told**: what the write's first making told, on each side: things changed, come and gone.
- **oracle wrong**: after the last making, the open docs whose things or hashes differ from asking each whole, as
  today's does (together, then each; each is not checked at 1,000 people, where it takes as long as today's).

Not measured: sending the messages, and the page drawing them.

## What it shows

- **The oracle found nothing wrong**, in any pattern, at any size, and the design told what today's told, to the
  thing, in every write.
- **Asking everyone at once is where the time is saved, not splitting the view.** One open doc at a time costs about
  what today's does: a recursive view (the team) or a window (the leaderboard) is worked out again for each person.
  Asked together, it is worked out once.

  | at 1,000 people                     |  today | together |
  | ----------------------------------- | -----: | -------: |
  | a list shared, tick an item         | 38.2 s |    25 ms |
  | a team below me, move someone       |  7.4 s |    25 ms |
  | chat, one room for everyone, post   |  2.1 s |    75 ms |
  | a leaderboard, score                |  1.2 s |    59 ms |
  | a list each, all open, tick an item | 465 ms |    25 ms |

- **Splitting saves where a write reaches one part of a doc.** On the shared list, a tick asks the items alone
  (10,000 rows); asked whole, 1,010,000 rows and 2.9 s. A write to the list or its shares asks every part, as
  each part reads `sees`, which reads both: 1.7 to 1.9 s for 1,000 people, each holding 1,000 shares. That is
  1,000 people each told the same 1,000 shares: the doc shared by everyone who may see it (gemini-plan.md's Tier 2) is what would cut it.
- **Every part reads `member` and `member_link`**, through `asks`: any write to who's in asks every part of every
  open doc.
- **The ceiling is visible.** With a list each, a tick on one list asks all 1,000 open (20,000 rows, 25 ms) to
  change one thing. An inbox each and reminders each are slower than today (25 to 30 ms, against 20): one person's
  write asks everyone's doc in one query, where today's asks each through its index. Narrowing by key is for this.
- **A slow view stays slow.** Bookings: each booking asks whether another overlaps it, for every person, about 2 s
  at 1,000 people however the delta asks. What the trial's health says (`scans`, below) is what would mend it: a
  clash worked out once, not once for each person.
- **A view that reads the clock is seen** (reminders, and catboat's own `members`, through `explain`).

The figures at 1,000 people for the shared list are of one making each, as today's takes 38 s one.

## a list shared with everyone

lists.sql: one list of 10 items, shared with every member, open on everyone's page.

- `doc_list`: 3 branches.
  - 1: reads list, member, member_link, share; scans member; member_link; l
  - 2: reads list, member, member_link, share; scans member; member_link; h
  - 3: reads item, list, member, member_link, share; scans member; member_link; i

| write                     | people | open | today ms | together ms (rows) |  each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| ------------------------- | -----: | ---: | -------: | -----------------: | --------------: | --------------: | ----------: | -------------------: | -----------: |
| tick an item              |     10 |   10 |     1.33 |         0.36 (100) |      0.45 (100) |      0.49 (200) |      1 of 3 |              10 / 10 |        0 / 0 |
| tick an item              |    100 |  100 |       60 |        1.47 (1000) |     4.83 (1000) |      19 (11000) |      1 of 3 |            100 / 100 |        0 / 0 |
| tick an item              |   1000 | 1000 |    38181 |         25 (10000) |     379 (10000) |  2945 (1010000) |      1 of 3 |          1000 / 1000 |     0 / null |
| add an item               |     10 |   10 |     1.19 |         0.43 (150) |      0.58 (150) |      0.66 (250) |      1 of 3 |              10 / 10 |        0 / 0 |
| add an item               |    100 |  100 |       60 |        1.85 (1500) |     4.99 (1500) |      18 (11500) |      1 of 3 |            100 / 100 |        0 / 0 |
| add an item               |   1000 | 1000 |    38249 |         19 (11000) |     381 (11000) |  2892 (1011000) |      1 of 3 |          1000 / 1000 |     0 / null |
| rename the list           |     10 |   10 |     1.08 |         0.55 (250) |      0.84 (250) |      0.56 (250) |      3 of 3 |              10 / 10 |        0 / 0 |
| rename the list           |    100 |  100 |       60 |         13 (11500) |      61 (11500) |      19 (11500) |      3 of 3 |            100 / 100 |        0 / 0 |
| rename the list           |   1000 | 1000 |    37988 |     1672 (1011000) | 38647 (1011000) |  2773 (1011000) |      3 of 3 |          1000 / 1000 |     0 / null |
| stop sharing, share again |     10 |   10 |     1.19 |         0.48 (216) |      0.69 (216) |      0.54 (216) |      3 of 3 |              34 / 34 |        0 / 0 |
| stop sharing, share again |    100 |  100 |       60 |         12 (11286) |      64 (11286) |      18 (11286) |      3 of 3 |            214 / 214 |        0 / 0 |
| stop sharing, share again |   1000 | 1000 |    38656 |     1921 (1008990) | 39014 (1008990) |  2632 (1008990) |      3 of 3 |          2010 / 2010 |     0 / null |

## a list each, all open

lists.sql: every member has a list of 20 items; everyone has theirs open.

- `doc_list`: 3 branches.
  - 1: reads list, member, member_link, share; scans member; member_link; l
  - 2: reads list, member, member_link, share; scans member; member_link; h
  - 3: reads item, list, member, member_link, share; scans member; member_link; i

| write        | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| ------------ | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| tick an item |     10 |   10 |     0.60 |         0.40 (200) |     0.41 (200) |      0.52 (210) |      1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |    100 |  100 |     6.84 |        2.46 (2000) |    3.92 (2000) |     3.42 (2100) |      1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |   1000 | 1000 |      465 |         25 (20000) |    243 (20000) |      37 (21000) |      1 of 3 |                1 / 1 |     0 / null |
| add an item  |     10 |   10 |     0.79 |         0.48 (205) |     0.50 (205) |      0.59 (215) |      1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |    100 |  100 |     6.70 |        2.20 (2005) |    4.53 (2005) |     3.48 (2105) |      1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |   1000 | 1000 |      475 |         25 (20005) |    239 (20005) |      39 (21005) |      1 of 3 |                1 / 1 |     0 / null |

## a list each, 30 open

lists.sql: every member has a list of 20 items; 30 people have theirs open.

- `doc_list`: 3 branches.
  - 1: reads list, member, member_link, share; scans member; member_link; l
  - 2: reads list, member, member_link, share; scans member; member_link; h
  - 3: reads item, list, member, member_link, share; scans member; member_link; i

| write        | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| ------------ | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| tick an item |     10 |   10 |     0.80 |         0.42 (200) |     0.39 (200) |      0.51 (210) |      1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |    100 |   30 |     2.23 |         1.25 (600) |     1.43 (600) |      2.52 (630) |      1 of 3 |                1 / 1 |        0 / 0 |
| tick an item |   1000 |   30 |       15 |         6.66 (600) |     8.06 (600) |        23 (630) |      1 of 3 |                1 / 1 |     0 / null |
| add an item  |     10 |   10 |     0.68 |         0.49 (205) |     0.54 (205) |      0.54 (215) |      1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |    100 |   30 |     2.34 |         1.28 (605) |     1.51 (605) |      2.58 (635) |      1 of 3 |                1 / 1 |        0 / 0 |
| add an item  |   1000 |   30 |       15 |         6.48 (605) |     8.01 (605) |        25 (635) |      1 of 3 |                1 / 1 |     0 / null |

## chat, rooms of 10

a room's last 50 messages (a correlated limit), and how many are in it; post, and leave and come back.

- `doc_room`: 2 branches.
  - 1: reads joined, member, member_link, room; scans member; member_link; j
  - 2: reads joined, member, member_link, message; scans member; member_link; m

| write                     | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| ------------------------- | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| post a message            |     10 |   10 |     3.36 |         0.79 (500) |     2.57 (500) |      0.76 (510) |      1 of 2 |              20 / 20 |        0 / 0 |
| post a message            |    100 |  100 |       35 |        6.87 (5000) |      35 (5000) |     6.97 (5100) |      1 of 2 |              20 / 20 |        0 / 0 |
| post a message            |   1000 | 1000 |     1208 |         79 (50000) |   1167 (50000) |      84 (51000) |      1 of 2 |              20 / 20 |     0 / null |
| leave the room, come back |     10 |   10 |     3.23 |         0.76 (459) |     2.64 (459) |      0.72 (459) |      2 of 2 |              60 / 60 |        0 / 0 |
| leave the room, come back |    100 |  100 |       34 |        7.36 (5049) |      34 (5049) |     7.46 (5049) |      2 of 2 |              60 / 60 |        0 / 0 |
| leave the room, come back |   1000 | 1000 |     1165 |         79 (50949) |   1169 (51000) |      83 (50949) |      2 of 2 |              60 / 60 |     0 / null |

## chat, one room for everyone

a room's last 50 messages (a correlated limit), and how many are in it; post, and leave and come back.

- `doc_room`: 2 branches.
  - 1: reads joined, member, member_link, room; scans member; member_link; j
  - 2: reads joined, member, member_link, message; scans member; member_link; m

| write                     | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| ------------------------- | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| post a message            |     10 |   10 |     3.37 |         0.77 (500) |     2.58 (500) |      0.76 (510) |      1 of 2 |              20 / 20 |        0 / 0 |
| post a message            |    100 |  100 |       48 |        5.95 (5000) |      44 (5000) |     6.03 (5100) |      1 of 2 |            200 / 200 |        0 / 0 |
| post a message            |   1000 | 1000 |     2084 |         75 (50000) |   2024 (50000) |      91 (51000) |      1 of 2 |          2000 / 2000 |     0 / null |
| leave the room, come back |     10 |   10 |     3.56 |         0.72 (459) |     2.59 (459) |      0.76 (459) |      2 of 2 |              60 / 60 |        0 / 0 |
| leave the room, come back |    100 |  100 |       47 |        5.67 (5049) |      42 (5049) |     4.74 (5049) |      2 of 2 |            150 / 150 |        0 / 0 |
| leave the room, come back |   1000 | 1000 |     2098 |         78 (50949) |   2056 (50949) |      81 (50949) |      2 of 2 |          1050 / 1050 |     0 / null |

## an inbox each

notes to me, and how many are unread; send one to someone, read one.

- `doc_inbox`: 2 branches.
  - 1: reads member, member_link, note; scans member; member_link; a
  - 2: reads member, member_link, note; scans member; member_link; n

| write                      | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| -------------------------- | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| send a note                |     10 |   10 |     0.33 |         0.27 (215) |     0.26 (215) |      0.26 (215) |      2 of 2 |                2 / 2 |        0 / 0 |
| send a note                |    100 |  100 |     2.13 |        2.13 (2105) |    3.29 (2105) |     4.09 (2105) |      2 of 2 |                2 / 2 |        0 / 0 |
| send a note                |   1000 | 1000 |       21 |         26 (21005) |     28 (21005) |      30 (21005) |      2 of 2 |                2 / 2 |     0 / null |
| read a note, and unread it |     10 |   10 |     0.34 |         0.29 (215) |     0.27 (215) |      0.27 (215) |      2 of 2 |                2 / 2 |        0 / 0 |
| read a note, and unread it |    100 |  100 |     2.11 |        2.13 (2105) |    2.71 (2105) |     2.50 (2105) |      2 of 2 |                2 / 2 |        0 / 0 |
| read a note, and unread it |   1000 | 1000 |       20 |         25 (21005) |     29 (21005) |      28 (21005) |      2 of 2 |                2 / 2 |     0 / null |

## a poll everyone sees

a question and five choices, each with its count of votes (a sum by group), and mine; vote, change a vote.

- `doc_poll`: 2 branches.
  - 1: reads member, member_link, poll, vote; scans member; member_link; a; p
  - 2: reads choice, member, member_link, vote; scans member; member_link; a; c

| write          | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| -------------- | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| change my vote |     10 |   10 |     0.45 |          0.17 (60) |      0.43 (60) |       0.22 (60) |      2 of 2 |              20 / 20 |        0 / 0 |
| change my vote |    100 |  100 |     2.35 |         1.34 (600) |     1.67 (600) |      1.14 (600) |      2 of 2 |            200 / 200 |        0 / 0 |
| change my vote |   1000 | 1000 |       35 |          28 (6000) |      31 (6000) |       26 (6000) |      2 of 2 |          2000 / 2000 |     0 / null |

## a leaderboard everyone sees

the top 50 by points (a window, rank()), and my own place; score a little, and into the top and out.

- `doc_board`: 2 branches.
  - 1: reads member, member_link, score; scans member; member_link; (subquery-7); r; a
  - 2: reads member, member_link, score; scans member; member_link; (subquery-6); r

| write                       | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| --------------------------- | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| score, outside the top 50   |     10 |   10 |     1.09 |         0.31 (110) |     0.49 (110) |      0.32 (110) |      2 of 2 |              11 / 11 |        0 / 0 |
| score, outside the top 50   |    100 |  100 |       16 |        6.94 (5100) |      19 (5100) |     8.99 (5100) |      2 of 2 |                1 / 1 |        0 / 0 |
| score, outside the top 50   |   1000 | 1000 |     1222 |         59 (51000) |   1249 (51000) |      87 (51000) |      2 of 2 |                1 / 1 |     0 / null |
| score into the top, and out |     10 |   10 |     0.98 |         0.30 (110) |     0.49 (110) |      0.31 (110) |      2 of 2 |              22 / 22 |        0 / 0 |
| score into the top, and out |    100 |  100 |       36 |        7.32 (5100) |      19 (5100) |     8.76 (5100) |      2 of 2 |          5180 / 5180 |        0 / 0 |
| score into the top, and out |   1000 | 1000 |     1451 |         56 (51000) |   1326 (51000) |      93 (51000) |      2 of 2 |        51100 / 51100 |     0 / null |

## bookings, a space each open

ten spaces of 200 bookings, each saying if it clashes with another (a row against its siblings); book, move one.

- `doc_space`: 2 branches.
  - 1: reads booking, member, member_link, space; scans member; member_link; a; s
  - 2: reads booking, member, member_link; scans member; member_link; b; a

| write                       | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| --------------------------- | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| book a slot (a clash)       |     10 |   10 |       20 |          19 (2015) |      19 (2015) |       20 (2015) |      2 of 2 |                3 / 3 |        0 / 0 |
| book a slot (a clash)       |    100 |  100 |      199 |        189 (20150) |    198 (20150) |     184 (20150) |      2 of 2 |              30 / 30 |        0 / 0 |
| book a slot (a clash)       |   1000 | 1000 |     2015 |      2461 (201100) |  2056 (201100) |   2664 (201100) |      2 of 2 |            300 / 300 |     0 / null |
| move a booking onto another |     10 |   10 |       20 |          19 (2015) |      20 (2015) |       20 (2015) |      2 of 2 |                2 / 2 |        0 / 0 |
| move a booking onto another |    100 |  100 |      200 |        188 (20150) |    195 (20150) |     193 (20150) |      2 of 2 |              20 / 20 |        0 / 0 |
| move a booking onto another |   1000 | 1000 |     2682 |      2152 (201100) |  2239 (201100) |   2395 (201100) |      2 of 2 |            300 / 300 |     0 / null |

## reminders, each their own

my reminders, each saying if it is due (it reads the clock); add one, and take it away.

- `doc_reminders`: 1 branches.
  - 1: reads member, member_link, reminder; reads the clock; scans member; member_link; r

| write                 | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| --------------------- | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| add one, take it away |     10 |   10 |     0.29 |         0.25 (201) |     0.27 (201) |      0.22 (201) |      1 of 1 |                1 / 1 |        0 / 0 |
| add one, take it away |    100 |  100 |     1.96 |        2.04 (2001) |    2.08 (2001) |     1.83 (2001) |      1 of 1 |                1 / 1 |        0 / 0 |
| add one, take it away |   1000 | 1000 |       20 |         26 (20001) |     25 (20001) |      21 (20001) |      1 of 1 |                1 / 1 |     0 / null |

## a team below me

everyone below me in a tree of bosses (a recursive view, as Northwind's below); retitle someone, move them.

- `doc_team`: 1 branches.
  - 1: reads member, member_link, staff; scans member; member_link; b; s

| write                        | people | open | today ms | together ms (rows) | each ms (rows) | whole ms (rows) | parts asked | told, today / design | oracle wrong |
| ---------------------------- | -----: | ---: | -------: | -----------------: | -------------: | --------------: | ----------: | -------------------: | -----------: |
| retitle someone              |     10 |   10 |     0.46 |          0.14 (29) |      0.31 (29) |       0.13 (29) |      1 of 1 |                4 / 4 |        0 / 0 |
| retitle someone              |    100 |  100 |       29 |         1.36 (580) |       29 (580) |      1.27 (580) |      1 of 1 |                7 / 7 |        0 / 0 |
| retitle someone              |   1000 | 1000 |     6831 |          24 (8987) |    6762 (8987) |       24 (8987) |      1 of 1 |              10 / 10 |     0 / null |
| move someone to another boss |     10 |   10 |     0.43 |          0.13 (32) |      0.28 (32) |       0.12 (32) |      1 of 1 |                5 / 5 |        0 / 0 |
| move someone to another boss |    100 |  100 |       30 |         1.45 (616) |       31 (616) |      1.35 (616) |      1 of 1 |              38 / 38 |        0 / 0 |
| move someone to another boss |   1000 | 1000 |     7385 |          25 (9475) |    7314 (9475) |       25 (9475) |      1 of 1 |            490 / 490 |     0 / null |
