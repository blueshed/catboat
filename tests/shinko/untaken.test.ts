// What shinko's own tests (brought beside this by `bun run shinko`) leave untaken in its formula language: one side of
// a choice each, which shinko's coverage counts as taken because it writes the choice on one line. Catboat's, not
// shinko's: `bring.ts` doesn't write it.
import { expect, test } from "bun:test";

import { run } from "../../src/features/compute/cells/shinko/formula.ts";

const f = (fn: string) => {
  try {
    return run(fn, () => undefined);
  } catch (e) {
    return `refused: ${(e as Error).message}`;
  }
};

test("a list read at what is no index is nothing; at an index written as text, what is there", () => {
  expect([f("[1, 2][1.5]"), f("[1, 2][-1]"), f('[1, 2]["1"]')]).toEqual([undefined, undefined, 2]);
});

test("texts are compared in order, either way and equal", () => {
  expect([f('"a" < "b"'), f('"b" < "a"'), f('"a" <= "a"')]).toEqual([true, false, true]);
});

test("Number() keeps a number and reads text, and refuses a list; String() refuses a list", () => {
  expect([f("Number(4)"), f('Number("4")'), f("Number([1])"), f("String([1])")]).toEqual([
    4,
    4,
    "refused: can't turn list into a number",
    "refused: can't put list into text",
  ]);
});
