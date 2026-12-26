# Withdrawn proposal · Tracking column dependencies

**Keep the existing table checks. Do not implement this prototype.**

Addendum · [The delta, phase 9](../spec.md#9-the-delta) · catboat 0.5.0 · 26 December 2026

The original recommendation overstated the evidence. It highlighted writes that avoided expensive queries before
testing bulk updates or measuring setup. The experiments found no general speed advantage. More importantly,
**the tracking trigger made valid SQLite writes fail**.

## What the first tests missed

- **Failed writes.** In a two-row test, both `UPDATE OR ABORT` and `INSERT … ON CONFLICT DO UPDATE` succeeded
  without the prototype. With it, the second row tried to record the same column twice. A uniqueness error in
  the tracking table rolled back the entire statement. Checking `NOT EXISTS` first fixed those two cases in isolation.
  The full benchmark used the original trigger.
- **Missed reads.** SQLite omitted join keys for `USING` and `NATURAL JOIN`. The prototype fell back to table checks
  for those cases. The 2,282 comparisons below covered selected examples and could not establish safety for arbitrary SQL.
- **Limited PostgreSQL evidence.** Three changes on one Lists fixture matched fresh reads in one session.
  We measured neither PostgreSQL performance nor delivery between servers.

### Resetting a list with one reader

Every item changed, so tracking columns added work and saved no query. Each run measured the median of 90 resets
per version with SQLite in memory. Times are in milliseconds.

| Items | Tables → columns, first run | Tables → columns, repeat | Slowdown |
| ----: | --------------------------: | -----------------------: | -------: |
|    10 |               0.083 → 0.089 |            0.083 → 0.089 |       7% |
|   100 |               0.227 → 0.262 |            0.227 → 0.259 |   14–15% |
| 1,000 |               1.724 → 2.000 |            1.711 → 2.009 |   16–17% |

Discovering dependencies and installing triggers with an empty cache took another **1.5–1.6 ms** for Lists,
**2.1 ms** for Café and **5.6 ms** for Northwind. The earlier write timings excluded this work.

<details>
<summary>Reproduce the two-row failure in a fresh SQLite database</summary>

Run the last two statements separately. Each fails on the tracking table's primary key. Dropping the trigger
lets both succeed. An ordinary `UPDATE` succeeds with or without the trigger.

```sql
create table t(id integer primary key, x);
insert into t values (1, 0), (2, 0);
create temp table tracked(tbl, col, primary key(tbl, col)) without rowid;
create temp trigger record_update after update on t begin
  insert or ignore into tracked select 't', 'x' where old.x is not new.x;
end;

update or abort t set x = x + 1;
insert into t values (1, 9), (2, 9) on conflict(id) do update set x = t.x + 1;
```

</details>

## Original experiment

Renaming a list changes only its heading. Changing the maker can take the whole list off someone's page.
In 0.5.0 catboat reruns [all three parts of the query](../../examples/lists/lists.migration.sql) for either write.
The experiment tested this rule.

1. **At setup and after schema changes**, discover which columns each query part reads. The app supplies nothing extra.
2. **On update**, compare old and new values across every row and trigger in the transaction.
3. **On both stores**, skip a part only when we know it reads none of the changed columns.

**When in doubt, run the query.** Keep today's checks for inserts, deletes, changes from outside the app and incomplete
information. A live doc must still [agree with a fresh read](../spec.md#the-runtime-loop).

## SQLite results

Median server time per write in milliseconds, with the same app SQL.

| Write                                     | Tables | Columns | Things returned by the queries |
| ----------------------------------------- | -----: | ------: | -----------------------------: |
| Northwind · change a customer's phone     |  3.470 |   0.097 |                      1,309 → 2 |
| Northwind · change freight                |  4.250 |   0.623 |                      1,237 → 4 |
| Northwind · change the company name       |  4.133 |   4.161 |                  1,309 → 1,309 |
| Lists · rename a list shared by 30 people |  0.931 |   0.170 |                     1,200 → 30 |
| Café · relabel one of 40 orders           |  0.383 |   0.273 |                       322 → 82 |
| Café · change a quantity                  |  0.522 |   0.522 |                      306 → 306 |

Northwind's orders show the company name, so changing it still costs as much. In the café, relabelling a ticket
lets the kitchen skip all 240 dish lines.

**2,282 document revisions matched fresh reads** across both versions. Checks included changing a manager,
removing access to a list, clearing a kitchen ticket and restoring stock after a cancellation.

<details>
<summary>How we measured it, including the first Lists experiment</summary>

**First experiment.** In [the delta model](../../tests/bench/design.ts), 300 people shared one ten-item list.
Picking the heading query by hand cut a rename from 93,000 rows to 300 and from 45 ms to 0.58 ms.
Using the same shortcut for a change of maker left **two people with stale docs**.

**Server experiment.** We compared [the existing checks](../../src/touched.ts) with a prototype that added temporary
triggers to track changed columns. Both ran at `61e71b4` with SQLite in memory on macOS arm64 and Bun 1.5.0.
The prototype first used the SQLite shell to discover reads. The figures here come from the repeat entirely in Bun.

- **Northwind** used its [830 orders](../../examples/northwind/data.sql) and 15 open docs across three employees and a customer.
- **Café** had six dishes per ticket and seven docs open across front of house, kitchen and a customer.
- **Lists** opened the same ten-item list for 30 members.

| Other writes and workloads                           | Tables (ms) | Columns (ms) |
| ---------------------------------------------------- | ----------: | -----------: |
| Northwind · freight with only order 11019 open       |       0.660 |        0.435 |
| Northwind · change a quantity                        |       4.642 |        4.657 |
| Northwind · change a manager                         |       4.555 |        4.556 |
| Café · relabel with 5 tickets                        |       0.150 |        0.130 |
| Café · relabel with 100 tickets                      |       0.780 |        0.516 |
| Café · relabel with 40 tickets, front of house alone |       0.141 |        0.145 |
| Café · change a dish price with 40 tickets           |       0.067 |        0.070 |

Each of four rounds timed `s.write()` for 14 writes after four warm-ups, alternating which version ran first.
The median covers 56 writes per version and change. It includes the extra triggers and excludes schema analysis,
network delivery and browser work.

Separate runs counted the things [`askParts()`](../../src/sqlite.ts) returned. We checked each open doc's `rev`
against a fresh read after each write in those runs and at the end of each timing batch. Both versions together
ran 2,616 writes.

</details>

## Where SQLite needs a fallback

The app kept using `bun:sqlite`. We prepared each query part on an empty copy of the schema using Bun's built-in
[`node:sqlite` interface](https://bun.sh/reference/node/sqlite/DatabaseSync/setAuthorizer).
[`SQLITE_READ`](https://www.sqlite.org/c3ref/c_alter_table.html) reported the table and column to `setAuthorizer()`.

**A join can hide a dependency.** Changing a join key removed the row in all three cases.

| Join                   | Keys SQLite reported | Decision      |
| ---------------------- | -------------------- | ------------- |
| `ON a.token = b.token` | Both                 | Check columns |
| `USING (token)`        | Neither              | Check tables  |
| `NATURAL JOIN`         | Neither              | Check tables  |

The prototype kept table checks for the whole schema when it found either implicit join, a virtual table or a
generated column. It also kept them if a query failed to prepare.

<details>
<summary>Repeat the join experiment with Bun 1.5.0</summary>

Save as `join.ts` and run `bun join.ts`. Each query should return one row before the update and none afterwards.
The output shows which columns SQLite reported while preparing the query.

```ts
import { constants, DatabaseSync } from "node:sqlite";

for (const join of ["join b on a.token=b.token", "join b using(token)", "natural join b"]) {
  const db = new DatabaseSync(":memory:");
  db.exec("create table a(token, v); create table b(token, label);");
  db.exec("insert into a values(10, 'a'); insert into b values(10, 'b');");
  const reads = new Set<string>();
  db.setAuthorizer((action, table, column) => {
    if (action === constants.SQLITE_READ) reads.add(table + "." + column);
    return constants.SQLITE_OK;
  });
  const query = db.prepare("select a.v, b.label from a " + join);
  db.setAuthorizer(null);
  const before = query.all().length;
  db.exec("update b set token = 11");
  console.log(join, [...reads], before, query.all().length);
  db.close();
}
```

</details>

## PostgreSQL results

On PostgreSQL 17.12 all three parts of [the Lists test view](../../tests/core/postgres.test.ts) read `list.maker`.
Only the heading read `list.name`. We tested correctness in one session.

| Change             | Parts run again | Rows different from a full read |
| ------------------ | --------------: | ------------------------------: |
| Name               |          1 of 3 |                               0 |
| Maker              |          3 of 3 |                               0 |
| Both in one update |          3 of 3 |                               0 |

<details>
<summary>How we checked each part of the PostgreSQL view</summary>

1. Split `doc_list` at `UNION ALL` as [the store](../../src/postgres-store.ts) does. Create one temporary view per part.
2. Follow [`pg_rewrite`](https://www.postgresql.org/docs/17/catalog-pg-rewrite.html) and
   [`pg_depend`](https://www.postgresql.org/docs/17/catalog-pg-depend.html) through nested views. Look up
   `refobjsubid` in `pg_attribute`. A whole-row read or `count(*)` keeps the table check.
3. Start with a copy of the rows in `doc_list`. Use an `AFTER UPDATE` trigger to compare `OLD` and `NEW` with
   `IS DISTINCT FROM`. Replace the rows for each part that reads a changed column.
4. Compare the result with a fresh read using `EXCEPT ALL` in both directions. Roll back before the next case.

PostgreSQL refused to create a temporary view in a read-only transaction. The experiment needed a separate
writable transaction. It did not cover [functions whose reads are hidden](https://www.postgresql.org/docs/17/ddl-depend.html).

</details>
