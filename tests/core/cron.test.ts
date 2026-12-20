// A schedule said as cron says it (`src/cron.ts`): its fields, the next minute it says in UTC, and what it refuses.
import { expect, test } from "bun:test";

import { next, schedule } from "../../src/cron.ts";

const after = (said: string, from: string) => next(schedule(said), new Date(from)).toISOString();

test("the next minute a schedule says, after the one given, in UTC", () => {
  expect(after("* * * * *", "2026-12-21T08:59:30Z")).toBe("2026-12-21T09:00:00.000Z");
  expect(after("0 9 * * 1", "2026-12-21T09:00:00Z")).toBe("2026-12-28T09:00:00.000Z");
  expect(after("*/15 * * * *", "2026-12-21T08:16:00Z")).toBe("2026-12-21T08:30:00.000Z");
  expect(after("30 8-10/2 * * *", "2026-12-21T08:31:00Z")).toBe("2026-12-21T10:30:00.000Z");
  expect(after("0 0 1 1,7 *", "2026-12-21T00:00:00Z")).toBe("2027-01-01T00:00:00.000Z");
  expect(after("0 0 29 2 *", "2026-12-21T00:00:00Z")).toBe("2028-02-29T00:00:00.000Z");
  // a Sunday is 0 or 7
  expect(after("0 12 * * 7", "2026-12-21T00:00:00Z")).toBe("2026-12-27T12:00:00.000Z");
  // both days said: either one
  expect(after("0 0 25 * 1", "2026-12-22T00:00:00Z")).toBe("2026-12-25T00:00:00.000Z");
  expect(after("0 0 31 * 1", "2026-12-25T00:00:00Z")).toBe("2026-12-28T00:00:00.000Z");
});

test("what a schedule can't be is refused, saying which field", () => {
  expect(() => schedule("* * * *")).toThrow('a schedule is five fields (minute hour day month weekday): "* * * *"');
  expect(() => schedule("x * * * *")).toThrow('the minute is a number, a range, * or a step: "x"');
  expect(() => schedule("* 24 * * *")).toThrow('the hour is 0 to 23: "24"');
  expect(() => schedule("* * 0 * *")).toThrow('the day of the month is 1 to 31: "0"');
  expect(() => schedule("* * * 5-3 *")).toThrow('the month is 1 to 12: "5-3"');
  expect(() => schedule("* * * * */0")).toThrow('the day of the week is 0 to 7: "*/0"');
  expect(() => next(schedule("0 0 31 2 *"), new Date())).toThrow("the schedule never comes");
});
