// SQL read for what it makes, as SQLite would read it.
import { expect, test } from "bun:test";

test("SQL statements() parses views, triggers, unclosed comments/quotes, and viewsLeft tracks drops/renames", async () => {
  const { statements, notRemade: unmade } = await import("../../../../src/store/sqlite/sql.ts");

  const valid = `
    -- comment only statement;
    drop view if exists doc_demo;
    drop trigger if exists demo_tr;
    create view doc_demo (who, doc, kind, key, fields) as select 1, 'demo', 'a-demo', 1, '{}';
    create trigger demo_tr instead of insert on doc_demo when new.fields ->> 'x' <> 'begin' begin
      select raise(abort, 'no') where new.fields ->> 'x' = 'end';
      insert into demo (v) values (case when new.fields ->> 'x' = 'a' then 1 else 2 end);
      update demo set v = 3 where v = 1;
      delete from demo where v = 2;
      -- trailing comment before closing end
    end;
    create trigger demo_final after insert on demo begin select 1; end
  `;
  expect(statements(valid).every(({ head }) => unmade(head) === undefined)).toBe(true);
  expect(statements("")).toEqual([]);
  // a temp trigger's body is its own, as any trigger's
  for (const temp of ["", "temp ", "temporary "])
    expect(
      statements(`create ${temp}trigger tr after insert on t begin select 1; select 2; end; select 3`).length,
    ).toBe(2);
  expect(statements("  ; -- just comments\n /* block */ ; ")).toEqual([]);

  // unmade() identifies non-view/non-trigger statements (still used by 0.3.x upgrade carry)
  for (const [sql, bad] of [
    ["create table t (id integer primary key);", "create table"],
    ["create temp table t (id);", "create temp table"],
    ["create temporary table t (id);", "create temporary table"],
    ["create temp view v as select 1;", "create temp view"],
    ["create temporary view v as select 1;", "create temporary view"],
    ["create temp trigger tr after insert on t begin select 1; end;", "create temp trigger"],
    ["create temporary trigger tr after insert on t begin select 1; end;", "create temporary trigger"],
    ["create virtual table t using fts5(x);", "create virtual table"],
    ["create index idx on t (id);", "create index"],
    ["create unique index idx on t (id);", "create unique index"],
    ["alter table t add column b;", "alter table"],
    ["drop table t;", "drop table"],
    ["drop index idx;", "drop index"],
    ["insert into t values (1);", "insert"],
    ["update t set x = 1;", "update"],
    ["delete from t;", "delete"],
    ["replace into t values (1);", "replace"],
    ["with cte as (select 1) select * from cte;", "with"],
    ["select 1;", "select"],
    ["pragma foreign_keys = off;", "pragma"],
    ["explain select 1;", "explain"],
    ["analyze;", "analyze"],
    ["reindex;", "reindex"],
    ["'select' 1;", "that statement"],
    ['"select" 1;', '"select"'],
    ['create "foo" view v as select 1;', 'create "foo"'],
    ["create view temp.test_v as select 1;", "create view temp.…"],
    ['create view if not exists "temp".test_v as select 1;', "create view temp.…"],
    ["create trigger [temp].tr after insert on t begin select 1; end;", "create trigger temp.…"],
    ["create view aux.test_v as select 1;", "create view aux.…"],
    ["drop view if exists temp.test_v;", "drop view temp.…"],
    ["drop trigger `temp`.tr;", "drop trigger temp.…"],
    ["create trigger ok after insert on t begin insert into t values (1); end; insert into t values (2);", "insert"],
    ["create trigger broken; create table evil (x);", "create table"],
  ] as const) {
    const found = statements(sql)
      .map(({ head }) => unmade(head))
      .find((w) => w !== undefined);
    expect(found, sql).toBe(bad);
  }
  expect(
    statements('create view main.ok as select 1; create view if not exists "main".ok2 as select 2;').every(
      ({ head }) => unmade(head) === undefined,
    ),
  ).toBe(true);
  // unclosed quotes, bracketed identifiers, and block comments are refused
  expect(() => statements("create view v as select 1; /* unclosed")).toThrow("a comment `/*` is never closed by `*/`");
  expect(() => statements("create view v as select 'abc")).toThrow("a quoted token `'` is never closed");
  expect(() => statements('create view "unclosed as select 1')).toThrow('a quoted token `"` is never closed');
  expect(() => statements("create view `unclosed as select 1")).toThrow("a quoted token ``` is never closed");
  expect(() => statements("create view [unclosed as select 1")).toThrow("an identifier `[` is never closed by `]`");

  // viewsLeft follows multi-view drops, renames, dollar-quoted strings, and dialect identifier casing
  const { skipQuoted: past, tokens, viewsLeft } = await import("../../../../src/store/sqlite/sql.ts");
  const dollarSkip = (sql: string, i: number) => {
    if (sql[i] === "$") {
      const m = /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(i));
      if (m) {
        const end = sql.indexOf(m[0], i + m[0].length);
        return end < 0 ? sql.length : end + m[0].length;
      }
    }
    return past(sql, i);
  };
  const pgLike = { skip: dollarSkip, bodies: false, remade: ["view", "function", "trigger"], foldQuoted: false };
  expect([
    ...viewsLeft(
      [
        `create view a as select 1; create view "Keep" as select 1; create view c as select 1;
         drop view if exists public.a, c cascade; alter view "Keep" rename to "Kept";`,
      ],
      pgLike,
    ),
  ]).toEqual(["Kept"]);
  expect([...viewsLeft([`create view a as select 1; create view b as select 2; drop view a, b restrict;`])]).toEqual(
    [],
  );
  expect(
    [...tokens(`select $$a''b$$, $tag$don't''stop$tag$`, dollarSkip)]
      .filter((t) => t.kind === "string")
      .map((t) => t.value),
  ).toEqual(["a''b", "don't''stop"]);
});
