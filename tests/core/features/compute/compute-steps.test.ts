// The parts of compute that need no app (`src/features/compute/`): the order formulas are worked out in, how deep one source's set
// follows another's, and writes done together.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { computeTables, lookup, settle } from "catboat/compute";

import { batchWrites } from "../../../../src/features/compute/sources/running/batch-writes.ts";
import { trackChainDepth } from "../../../../src/features/compute/sources/running/chain-depth.ts";

/** Cells of member 1's, each a value or a formula, marked changed. */
function cells(db: Database, said: Record<string, number | string>) {
  computeTables(db);
  for (const [path, is] of Object.entries(said)) {
    const formula = typeof is === "string" ? is : null;
    db.run(`insert into catboat_cell (member, path, value, formula) values (1, ?, ?, ?)`, [
      path,
      formula === null ? String(is) : null,
      formula,
    ]);
    db.run(`insert into catboat_cell_dirty values (1, ?)`, [path]);
  }
}

test("each formula is worked out after all it reads, and those that read each other say so", () => {
  using db = new Database(":memory:");
  cells(db, { total: "{~/both} + 1", both: "{~/a} * 2", a: 3, round: "{~/about}", about: "{~/round}" });
  expect([...settle(db)].sort()).toEqual(["1/a", "1/about", "1/both", "1/round", "1/total"]);
  expect(lookup(db, 1, "", "~/total")).toBe(7);
  const errors = db.query<{ path: string; error: string }, []>(
    `select path, error from catboat_cell where error is not null order by path`,
  );
  expect(errors.all()).toEqual([
    { path: "about", error: "it reads itself, round about" },
    { path: "round", error: "it reads itself, round about" },
  ]);
  // one cell changed: what reads it is worked out again, and nothing else
  db.run(`update catboat_cell set value = '4' where path = 'a'; insert into catboat_cell_dirty values (1, 'a')`);
  expect([...settle(db)].sort()).toEqual(["1/a", "1/both", "1/total"]);
  expect(lookup(db, 1, "", "~/total")).toBe(9);
});

test("a set is as deep as the sets that led to what it read", () => {
  const sets = trackChainDepth();
  sets.recordSet(1, new Set(["1/a", "1/a/b"]));
  const first = sets.setCount();
  sets.recordSet(2, new Set(["2/c"]));
  expect(sets.deepestSince(0)).toBe(2);
  expect(sets.deepestSince(0, { member: 1, path: "a" })).toBe(1);
  // what is below a path is part of it; another member's isn't, unless everyone's is asked for
  expect(sets.deepestSince(0, { member: 1, path: "c" })).toBe(0);
  expect(sets.deepestSince(0, { member: "*", path: "c" })).toBe(2);
  expect(sets.deepestSince(first, { member: 1, path: "a" })).toBe(0);
  expect(sets.deepestSince(sets.setCount())).toBe(0);
});

test("what is asked for at once is one commit; one refused is done without, and none is begun once stopped", async () => {
  using db = new Database(":memory:");
  const did: string[] = [];
  let commits = 0;
  let stopped = false;
  const ask = batchWrites(
    (work) => {
      commits++;
      return Promise.resolve().then(() => work(db));
    },
    () => stopped,
  );
  await Promise.all([ask(() => void did.push("a")), ask(() => void did.push("b"))]);
  expect([commits, did]).toEqual([1, ["a", "b"]]);
  did.length = 0;
  const refuse = () => {
    throw new Error("no");
  };
  const all = await Promise.allSettled([ask(() => void did.push("a")), ask(refuse), ask(() => void did.push("b"))]);
  expect(all.map((one) => one.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  // the first try got as far as the one refused, and the store undoes it; the second did the rest
  expect([commits, did]).toEqual([3, ["a", "a", "b"]]);
  stopped = true;
  await expect(ask(() => void did.push("c"))).rejects.toThrow("compute has stopped");
  expect(commits).toBe(3);
});
