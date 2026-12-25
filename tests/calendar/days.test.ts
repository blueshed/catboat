// The days of Japan and Calendar, with no page: how a day and a time are reckoned (`examples/days.ts`), and what a drag
// comes to and which lanes events are in (`examples/week-and-month.ts`).
import { afterAll, beforeAll, expect, test } from "bun:test";

import {
  addDays,
  addMonths,
  clock,
  dayLabel,
  daysBetween,
  minutesOf,
  monday,
  month,
  monthLabel,
  timeAt,
  weekday,
  weekLabel,
} from "../../examples/days.ts";
import type { Entry } from "../../examples/week-and-month.ts";
import { enter, leave } from "../dom.ts";

let of: typeof import("../../examples/week-and-month.ts");
beforeAll(async () => {
  enter("http://localhost/");
  of = await import("../../examples/week-and-month.ts");
});
afterAll(leave);

const at = (starts: string, ends: string): Entry => ({
  ...{ key: `${starts} ${ends}`, title: "", href: "", hue: "", editable: true },
  starts,
  ends,
});

test("a day is reckoned over the ends of months and years, and said", () => {
  expect([addDays("2027-01-31", 2), addDays("2027-01-01", -1)]).toEqual(["2027-02-02", "2026-12-31"]);
  expect(daysBetween("2027-01-29", "2027-02-02")).toBe(4);
  expect([weekday("2027-01-11"), weekday("2027-01-17"), monday("2027-01-17")]).toEqual([0, 6, "2027-01-11"]);
  // a 31st has none in most months
  expect([addMonths("2027-01-31", 1), addMonths("2027-01-31", -1)]).toEqual(["2027-02-15", "2026-12-15"]);
  // whole weeks, from the one its 1st is in to the one its last is in
  const january = month("2027-01-15");
  expect([january.length, january[0]![0], january.at(-1)![6]]).toEqual([5, "2026-12-28", "2027-01-31"]);
  expect(month("2026-11-14").length).toBe(6);
  expect([dayLabel("2027-01-15"), monthLabel("2027-01-15")]).toEqual(["Fri 15 Jan", "January 2027"]);
  expect([weekLabel("2027-01-11"), weekLabel("2026-12-28")]).toEqual(["11 – 17 Jan 2027", "28 Dec – 3 Jan 2027"]);
  expect([minutesOf("2027-01-15T09:30"), minutesOf("07:05"), clock(570)]).toEqual([570, 425, "09:30"]);
  expect(timeAt("2027-01-15", 1440)).toBe("2027-01-15T24:00");
});

test("what is dragged goes by quarters of an hour, and stays within its day", () => {
  const { quarter, taken, longer, daysOn, until } = of;
  // as it was until it is moved by one: 10:35 to another day is 10:35 there
  expect([quarter(635, 0), quarter(635, 7), quarter(635, 9), quarter(635, -20)]).toEqual([635, 635, 645, 615]);
  const late = at("2027-01-15T22:00", "2027-01-15T23:30");
  expect(taken(late, "2027-01-16")).toEqual({ starts: "2027-01-16T22:00", ends: "2027-01-16T23:30" });
  expect(taken(late, "2027-01-16", 300)).toEqual({ starts: "2027-01-16T22:30", ends: "2027-01-16T24:00" });
  expect(taken(late, "2027-01-16", -2000)).toEqual({ starts: "2027-01-16T00:00", ends: "2027-01-16T01:30" });
  expect(longer(late, 15).ends).toBe("2027-01-15T23:45");
  expect(longer(late, 500).ends).toBe("2027-01-15T24:00");
  expect(longer(late, -500).ends).toBe("2027-01-15T22:15");

  const freeze = at("2027-01-29T15:00", "2027-02-02T10:00");
  expect(daysOn(freeze, 2)).toEqual({ starts: "2027-01-31T15:00", ends: "2027-02-04T10:00" });
  expect(until(freeze, "2027-01-31").ends).toBe("2027-01-31T10:00");
  // on its first day, where it would end before it starts, it is an hour
  expect(until(freeze, "2027-01-28").ends).toBe("2027-01-29T16:00");
});

test("events at the same time are side by side, and a row's bars are one above another", () => {
  const day = [
    at("2027-01-15T12:00", "2027-01-15T13:00"),
    at("2027-01-15T09:30", "2027-01-15T10:30"),
    at("2027-01-15T09:00", "2027-01-15T10:00"),
    at("2027-01-15T10:00", "2027-01-15T11:00"),
  ];
  expect(of.sideBySide(day).map((spot) => [spot.entry.starts.slice(11), spot.lane, spot.lanes.length])).toEqual([
    ["09:00", 0, 2],
    ["09:30", 1, 2],
    ["10:00", 0, 2],
    ["12:00", 0, 1],
  ]);
  const week = Array.from({ length: 7 }, (_, n) => addDays("2027-01-25", n));
  const row = of.bars(week, [
    at("2027-01-26T10:00", "2027-01-26T11:00"),
    at("2027-01-24T09:00", "2027-01-26T17:00"),
    at("2027-01-26T09:00", "2027-02-02T17:00"),
    at("2027-01-20T09:00", "2027-01-21T10:00"),
  ]);
  expect(row.map((bar) => [bar.from, bar.to, bar.before, bar.after, bar.lane])).toEqual([
    [0, 1, true, false, 0],
    [1, 6, false, true, 1],
    [1, 1, false, false, 2],
  ]);
});
