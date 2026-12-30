// Whether a doc says what it said at another moment of PostgreSQL: what each transaction that is over since then means for it.
import { expect, test } from "bun:test";

import { createMoments, seenIn } from "../../../src/postgres/moments.ts";

const part = (tables: string[] | null, clock = false) => ({ reads: tables && new Set(tables), clock, sort: false });
const notes = [part(["note"]), part(["member"])];

test("a doc says what it said where all that is over since is known to have changed nothing of it", () => {
  const moments = createMoments();
  const at = { seen: "10:20:12,15", own: "19" };
  const now = (seen: string) => moments.isStill(notes, at, { seen });
  expect(now("10:20:12,15")).toBe(true);
  // one that had begun by then is over, or one that began since; and either may be under way still
  expect(now("10:20:12")).toBe(false);
  expect(now("10:21:12,15")).toBe(false);
  expect(now("10:22:12,15,20,21")).toBe(true);

  // this server's own writes, to another table and to one that it reads
  moments.wrote("20", ["jot", "catboat_trail"]);
  expect(now("10:21:12,15")).toBe(true);
  moments.wrote("21", ["jot", "member"]);
  expect(now("10:22:12,15")).toBe(false);
  // as it is asked for, last of several statements; and the write that the reading was part of
  expect(moments.isStill(notes, { seen: "20:20:" }, seenIn([[], [{ seen: "20:20:" }]]))).toBe(true);
  expect(moments.isStill(notes, { seen: "20:20:", own: "20" }, { seen: "21:21:" })).toBe(true);
  expect(moments.isStill(notes, { seen: "20:20:", own: null }, { seen: "22:22:" })).toBe(false);
});

test("and it isn't known where that is too long ago, or its view may say something else by itself", () => {
  const moments = createMoments();
  const at = { seen: "5:5:" };
  expect(moments.isStill(notes, undefined, at)).toBe(false);
  expect(moments.isStill([part(["note"], true)], at, at)).toBe(false);
  expect(moments.isStill([part(null)], at, at)).toBe(false);
  // only so many writes are remembered, and looked at
  for (let id = 5; id < 1006; id++) moments.wrote(String(id), ["jot"]);
  expect(moments.isStill(notes, at, { seen: "1006:1006:" })).toBe(false);
  expect(moments.isStill(notes, at, { seen: "1005:1005:" })).toBe(false);
  expect(moments.isStill(notes, { seen: "6:6:" }, { seen: "1006:1006:" })).toBe(true);
});
