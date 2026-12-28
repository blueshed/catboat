// What a cell is, and how it shows, by its name, its value and its media type (`src/features/compute/page/card/cell-kinds.ts`).
import { expect, test } from "bun:test";

import {
  type Cell,
  cellFingerprint,
  isSourceEntry,
  kindOf,
  readMediaType,
  wayOf,
} from "../../../../../src/features/compute/page/card/cell-kinds.ts";

const cell = (more: Partial<Cell>): Cell => ({ key: "a", name: "a", value: undefined, shared: [], ...more });

test("a cell is what its formula, its name, its media type or its value says, in that order", () => {
  const cron = { kind: "cron", every: 60_000, into: "~/now" };
  const said: [Partial<Cell>, as: string, way: string][] = [
    [{ value: "words" }, "text", "text"],
    [{ value: 2.5 }, "number", "number"],
    [{ value: [1, 2] }, "json", "tree"],
    [{ value: "# Title", type: "text/markdown" }, "markdown", "markdown"],
    [{ value: "yield 1", type: "text/javascript" }, "code", "line"],
    [{ name: "sources/clock", value: cron }, "source", ""],
    // one no source is said by is JSON, to be put right; and one that isn't under sources/ is what it holds
    [{ name: "sources/clock", value: { kind: "no such" } }, "json", "tree"],
    [{ name: "clock", value: cron }, "json", "tree"],
    // a formula shows by what it came to, unless it says
    [{ formula: "{~/b}", value: 1 }, "formula", "number"],
    [{ formula: "{~/b}", value: "one" }, "formula", "text"],
    [{ formula: "{~/b}", value: "one", type: "text/markdown" }, "formula", "markdown"],
    [{ formula: "{~/b}" }, "formula", "tree"],
    [{ value: 12, type: "application/json; shows=money; currency=EUR" }, "number", "money"],
  ];
  for (const [more, as, way] of said) expect([more, kindOf(cell(more)), wayOf(cell(more))]).toEqual([more, as, way]);
});

test("a media type is read as its value's, the way it shows, and that way's options", () => {
  expect(readMediaType("application/json; shows=money; currency=EUR")).toEqual({
    media: "application/json",
    shows: "money",
    options: { currency: "EUR" },
  });
  expect(readMediaType()).toEqual({ media: "", shows: undefined, options: {} });
});

test("a source is straight under sources/", () => {
  expect(["sources/a", "sources/a/b", "a", "my/sources/a"].map(isSourceEntry)).toEqual([true, false, false, false]);
});

test("a cell is changed by its formula, its value, its type or who it is shared with, and not by what a formula comes to", () => {
  const was = cellFingerprint(cell({ value: 1 }));
  expect(cellFingerprint(cell({ value: 2 }))).not.toBe(was);
  expect(cellFingerprint(cell({ value: 1, shared: ["*"] }))).not.toBe(was);
  expect(cellFingerprint(cell({ value: 1, error: "late", at: "now" }))).toBe(was);
  expect(cellFingerprint(cell({ formula: "{~/b}", value: 1 }))).toBe(
    cellFingerprint(cell({ formula: "{~/b}", value: 2 })),
  );
});
