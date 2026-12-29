// Which writes a reading saw, told from PostgreSQL's numbers of transactions alone.
import { expect, test } from "bun:test";

import { createMoments } from "../../../../src/store/postgres/read/moments.ts";

test("a write that is over by a reading, and wasn't before, is known only once it is heard of", () => {
  const moments = createMoments();
  expect(moments.isAllHeard("10:10:", "10:10:")).toBe(true);
  expect(moments.isAllHeard("10:10:", "11:11:")).toBe(false);
  moments.heard("10");
  expect(moments.isAllHeard("10:10:", "11:11:")).toBe(true);
  // 11 isn't over yet, and 12 is
  expect(moments.isAllHeard("10:10:", "11:13:11")).toBe(false);
  moments.heard("12");
  expect(moments.isAllHeard("10:10:", "11:13:11")).toBe(true);
  // and then 11 is, which was begun before
  expect(moments.isAllHeard("11:13:11", "13:13:")).toBe(false);
  moments.heard("11");
  expect(moments.isAllHeard("11:13:11", "13:13:")).toBe(true);
});

test("moments far apart, and a write heard of long ago, count as unknown", () => {
  const moments = createMoments();
  for (let xid = 1; xid <= 1025; xid++) moments.heard(String(xid));
  expect(moments.isAllHeard("2:2:", "1026:1026:")).toBe(true);
  expect(moments.isAllHeard("1:1:", "2:2:")).toBe(false);
  expect(moments.isAllHeard("1:1:", "1026:1026:")).toBe(false);
});

test("the moment the open docs were asked at is said once", () => {
  const moments = createMoments();
  moments.asked("1:1:");
  expect([moments.takeAsked(), moments.takeAsked()]).toEqual(["1:1:", undefined]);
});
