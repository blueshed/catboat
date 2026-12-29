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

test("nor does one wait for a promise there: it fails where it asked, whatever comes of the promise", async () => {
  const late = async (n: number) => (await Bun.sleep(0), refuse(n));
  const second = (n: number) => (n === 1 ? 1 : late(n));
  expect(runSync(sum(second))).toBe("1, and on SQLite this must be answered at once, and not by a promise");
  expect(() => runSync(sum(late))).toThrow("must be answered at once");
  await Bun.sleep(1); // and what is refused later is nobody's to catch
});

test("the same step waits where they come later, and what fails is thrown where it was asked", async () => {
  expect(await runAsync(sum(async (n) => n))).toBe("3");
  expect(await runAsync(sum(async (n) => refuse(n)))).toBe("1, and no two");
});
