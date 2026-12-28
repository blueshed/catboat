// A step, as what is kept inside a write is said (`src/store/in-write.ts`): once, for a store that answers at once and one that
// answers later.
import { expect, test } from "bun:test";

import { runAsync, runSync, type Step, waitFor } from "../../../src/store/in-write.ts";
import type { MaybePromise } from "../../../src/store/store.ts";

/** Asks for one number and then another, and goes on where the second can't be had. */
function* sum(ask: (n: number) => MaybePromise<number>): Step<string> {
  const one = yield* waitFor(ask(1));
  try {
    return `${one + (yield* waitFor(ask(2)))}`;
  } catch (e) {
    return `${one}, and ${(e as Error).message}`;
  }
}
const refuse = (n: number) => {
  if (n === 2) throw new Error("no two");
  return n;
};

test("a step is run straight through where each answer is there already", () => {
  expect(runSync(sum((n) => n))).toBe("3");
  expect(runSync(sum(refuse))).toBe("1, and no two");
});

test("the same step waits where they come later, and what fails is thrown where it was asked", async () => {
  expect(await runAsync(sum(async (n) => n))).toBe("3");
  expect(await runAsync(sum(async (n) => refuse(n)))).toBe("1, and no two");
});
