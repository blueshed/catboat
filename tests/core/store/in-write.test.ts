// A step, as what is kept inside a write is said (`src/store/in-write.ts`): once, for a store that answers at once and one that
// answers later.
import { expect, test } from "bun:test";

import { now, of, soon, type Step } from "../../../src/store/in-write.ts";
import type { Soon } from "../../../src/store/store.ts";

/** Asks for one number and then another, and goes on where the second can't be had. */
function* sum(ask: (n: number) => Soon<number>): Step<string> {
  const one = yield* of(ask(1));
  try {
    return `${one + (yield* of(ask(2)))}`;
  } catch (e) {
    return `${one}, and ${(e as Error).message}`;
  }
}
const refuse = (n: number) => {
  if (n === 2) throw new Error("no two");
  return n;
};

test("a step is run straight through where each answer is there already", () => {
  expect(now(sum((n) => n))).toBe("3");
  expect(now(sum(refuse))).toBe("1, and no two");
});

test("the same step waits where they come later, and what fails is thrown where it was asked", async () => {
  expect(await soon(sum(async (n) => n))).toBe("3");
  expect(await soon(sum(async (n) => refuse(n)))).toBe("1, and no two");
});
