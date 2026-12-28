// What a doc's view reads, from its SQL alone (`src/store/sqlite/read/view-parts.ts`): where it is cut, its tables, and the clock.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { partQueries, splitUnion, tablesRead } from "../../../../src/store/sqlite/read/view-parts.ts";

test("a view is cut at each `union all` at its top, where each piece can stand alone", () => {
  const of = (select: string) => splitUnion(`create view doc_a as ${select}`);
  expect(of("select 1 union all select 2").parts.map((p) => p.trim())).toEqual(["select 1", "select 2"]);
  // one in a bracket, a quote or a comment isn't at the top
  for (const whole of [
    "select * from (select 1 union all select 2)",
    "select 'a union all b'",
    "select 1 /* union all */",
  ])
    expect(of(whole)).toEqual({ parts: [` ${whole}`] });
  for (const [select, why] of [
    ["with a as (select 1) select 1 union all select 2", "it starts with a `with`"],
    ["select 1 union select 2", "it says `union`, not `union all`"],
    ["select 1 except select 2", "it says `except`"],
    ["select 1 union all select 2 limit 1", "its last part says `limit`"],
  ] as const)
    expect(of(select)).toEqual({ parts: [` ${select}`], why });
});

test("a query reads the tables it names, those a view it names reads, and the clock", () => {
  using db = new Database(":memory:");
  db.run(`create table item (id, note); create table list (id); create table hidden (id);
    create view late as select * from item where note < date('now')`);
  const noted = new Set(["item", "list"]);
  expect(tablesRead(db, `select note from ITEM where id in (select id from "list")`, noted)).toEqual({
    reads: new Set(["item", "list"]),
    clock: false,
  });
  expect(tablesRead(db, `select * from late`, noted)).toEqual({ reads: new Set(["item"]), clock: true });
  // a table no trigger notes: what it reads isn't known
  expect(tablesRead(db, `select * from item, hidden`, noted).reads).toBeNull();
});

test("a view that isn't there has no parts, and one with a `sort` says so", () => {
  using db = new Database(":memory:");
  db.run(`create view doc_a as select 1 who, 'a' doc, 'k' kind, 1 key, '{}' fields union all select 2, 'a', 'k', 1, '{}';
    create view doc_b as select 1 who, 'b' doc, 'k' kind, 1 key, '{}' fields, 1 sort`);
  expect(partQueries(db, "doc_none")).toBeNull();
  const a = partQueries(db, "doc_a")!;
  expect(a.sort).toBe(false);
  expect(a.queries.map((q) => db.query<{ who: number }, []>(q).get()!.who)).toEqual([1, 2]);
  expect(partQueries(db, "doc_b")).toMatchObject({ sort: true });
});
