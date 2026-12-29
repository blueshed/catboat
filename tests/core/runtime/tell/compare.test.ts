// What is new in a doc, from two readings of it, alone. Each is checked by doing to one list of things what a page would do with what
// it is told, which is then to be what the doc says now.
import { heapStats } from "bun:jsc";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { drawnOnce, element, type Held } from "../../../../src/runtime/page/attrs.ts";
import { createReadings } from "../../../../src/runtime/read/parts.ts";
import { difference, type Said } from "../../../../src/runtime/tell/compare.ts";
import { alone } from "../alone.ts";

type Row = [kind: string, key: number, fields: object, sort?: number | null];
const read = (parts: Row[][]) =>
  createReadings().read(
    "x",
    parts.map((rows) =>
      JSON.stringify(rows.map(([kind, key, fields, ...sort]) => [kind, key, JSON.stringify(fields), ...sort])),
    ),
  );
const named = ({ kind, key }: Pick<Held, "kind" | "key">) => `${kind} ${key}`;

/** What a page has once it is told these. */
function told(things: Held[], said: Said[]) {
  const page = [...things];
  const placeOf = (n: string) => page.findIndex((thing) => named(thing) === n);
  for (const { kind, key, fields, some, after } of said) {
    const at = placeOf(named({ kind, key }));
    if (fields === null) {
      page.splice(at, 1);
      continue;
    }
    const is = Object.entries({ ...(some && page[at]!.fields), ...fields }).filter(([, value]) => value !== null);
    const thing = { kind, key, fields: Object.fromEntries(is) };
    if (at >= 0) page.splice(at, 1);
    if (after !== undefined) page.splice(after ? placeOf(`${after[0]} ${after[1]}`) + 1 : 0, 0, thing);
    else page.splice(at >= 0 ? at : page.length, 0, thing);
  }
  return page;
}
const drawn = (parts: Row[][]) => drawnOnce(read(parts).top).filter((thing) => element(thing.kind));
/** What is told from one to the other, having checked that a page told it has what the doc says now. */
function between(was: Row[][], now: Row[][]) {
  const said = difference(read(was), read(now));
  expect(told(drawn(was), said)).toEqual(drawn(now));
  return said;
}
const item = (key: number, n: number, sort?: number): Row =>
  ["an-item", key, { n }, ...(sort === undefined ? [] : [sort])] as Row;

test("two parts that swap what they say of one thing change the doc, and are told", () => {
  const [was, now] = [
    [[item(1, 1)], [item(1, 2)]],
    [[item(1, 2)], [item(1, 1)]],
  ];
  expect(read(was).rev).not.toBe(read(now).rev);
  expect(between(was, now)).toEqual([{ kind: "an-item", key: 1, fields: { n: 1 }, some: 1 }]);
});

test("a new thing is told where it goes, where two parts give one thing and places are tied", () => {
  const was = [[item(1, 1, 10), item(2, 2, 10), item(3, 3, 30)], [item(1, 1, 5)]];
  const [said] = between(was, [[...was[0]!, item(4, 4, 20)], was[1]!]);
  expect(said!.after).toEqual(["an-item", 2]);
});

test("things in one place go by kind and key, however the database gives them", () => {
  const [was, now] = [
    [item(9, 9, 10), item(10, 10, 10), item(3, 3, 20)],
    [item(10, 10, 10), item(9, 9, 10), item(3, 3, 20)],
  ];
  expect(between([was], [now])).toEqual([]);
  const [said] = between([was], [[...now, item(4, 4, 15)]]);
  expect(said!.after).toEqual(["an-item", 10]);
  // one that comes to where another is stands by its key too, for what is put after it
  between([was], [[item(3, 3, 10), ...now.slice(0, 2), item(5, 5, 15)]]);
});

const child = { kind: "a-child", key: 1 };
const parent = (key: number, children: object[], n = 1): Row => ["a-parent", key, { n, children }];

test("what only the first of two parents with one name held goes from the page, as the last holds nothing", () => {
  const its: Row = ["a-child", 1, { n: 1 }];
  const was = [[parent(1, []), its]];
  const now = [[parent(1, [child]), its], [parent(1, [], 2)]];
  expect(between(was, now)).toContainEqual({ ...child, fields: null });
});

test("a thing with an empty list hasn't changed where another begins to hold things, or no longer does", () => {
  const its: Row = ["a-child", 1, { n: 1 }];
  const [flat, nested] = [[[parent(1, []), parent(2, []), its]], [[parent(1, [child]), parent(2, []), its]]];
  const keys = (said: Said[]) => said.filter(({ kind }) => kind === "a-parent").map(({ key }) => key);
  expect(keys(difference(read(flat), read(nested)))).toEqual([1]);
  expect(keys(difference(read(nested), read(flat)))).toEqual([1]);
});

test("a thing that one part gives twice is as the last of the two says it", () => {
  expect(between([[item(1, 1), item(1, 2)]], [[item(1, 1), item(1, 3)]])).toMatchObject([{ key: 1, fields: { n: 3 } }]);
  expect(between([[item(1, 1), item(1, 2)]], [[item(1, 4), item(1, 2)]])).toEqual([]);
});

test("a text is read once until it hasn't been asked for since the time before last", () => {
  const readings = createReadings();
  const one = () => readings.toCompare(['[["an-item",1,null]]']);
  const first = one();
  readings.forget();
  expect(one()).toBe(first);
  readings.forget();
  readings.forget();
  expect(one()).not.toBe(first);
});

test("the order of a doc's things counts only where its view has a `sort`", () => {
  expect(difference(read([[item(1, 1), item(2, 2)]]), read([[item(2, 2), item(1, 1)]]))).toEqual([]);
  expect(read([[item(1, 1), item(2, 2)]]).rev).toBe(read([[item(2, 2), item(1, 1)]]).rev);
  expect(between([[item(1, 1, 1), item(2, 2, 2)]], [[item(1, 1, 3), item(2, 2, 2)]])).toMatchObject([
    { key: 1, after: ["an-item", 2] },
  ]);
});

test("whatever changes, a page that is told it has what the doc says now", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  // places are far apart in each part, but for one that both may give, and some are tied
  const part = () =>
    Array.from({ length: random(7) }, () => item(1 + random(9), random(3), random(6))).filter(
      ([, key], i, its) => its.findIndex((one) => one[1] === key) === i,
    );
  for (let i = 0; i < 3000; i++) {
    const [was, now] = [
      [part(), part()],
      [part(), part()],
    ];
    const said = difference(read(was), read(now));
    const page = told(drawn(was), said);
    const by = (things: Held[]) => new Map(things.map((thing) => [named(thing), thing.fields]));
    expect(by(page)).toEqual(by(drawn(now)));
  }
});

test("a doc that is written without a pause doesn't hold what it said before", async () => {
  const db = new Database(":memory:");
  const rows = "with recursive i(n) as (select 1 union all select n + 1 from i where n < 100)";
  const s = alone(
    db,
    `create table word (id integer primary key, text text);
     ${rows} insert into word select n, 'word ' || n from i;
     create view doc_words (who, doc, kind, key, fields) as
       select m.id, 'words', 'a-word', w.id, json_object('text', w.text) from member m, word w;
     create trigger edit_word instead of update on doc_words begin
       update word set text = new.fields ->> 'text' where id = new.key;
     end;`,
    { people: 1 },
  );
  await s.open(1, "words");
  const heldAfter = async (writes: number) => {
    for (let i = 0; i < writes; i++)
      await s.write(1, { doc: "words", kind: "a-word", key: 1 + (i % 100), fields: { text: `${writes} ${i}` } });
    Bun.gc(true);
    return heapStats().heapSize / 1024 / 1024;
  };
  const before = await heldAfter(50);
  // each reading takes about 50 KB, so all of them would be 20 MB
  expect((await heldAfter(400)) - before).toBeLessThan(5);
});
