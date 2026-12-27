// The rules a step of undo is taken by (`src/features/history/undo/steps/step-rules.ts`), with no store.
import { expect, test } from "bun:test";

import { No } from "catboat";

import {
  askedOf,
  askedWith,
  eachWay,
  leftOut,
  mustBeAsked,
  mustBeAsLeft,
  namedBy,
  needsThing,
  Over,
  patchOf,
  setBeside,
  type UndoStep,
} from "../../../../../src/features/history/undo/steps/step-rules.ts";

const step = (over: Partial<UndoStep>): UndoStep => ({
  ...{
    id: 7,
    who: "1",
    doc: "notes",
    kind: "a-note",
    key: 3,
    op: "edit",
    undo_data: null,
    redo_data: null,
    whose: null,
  },
  ...over,
});
const json = JSON.stringify;

test("a write to undo asks for a step back, or forward, and any other write asks for none", () => {
  const w = (fields: object, more = {}) => ({ doc: "undo", kind: "the-undo", key: 1, fields, ...more }) as never;
  expect(askedOf(1, w({ step: "undo" }))).toEqual({ back: true, id: undefined });
  expect(askedOf(1, w({ step: "redo", id: 7 }))).toEqual({ back: false, id: 7 });
  expect(askedOf(2, w({ step: "undo" }))).toBeUndefined();
  expect(askedOf(1, w({ step: "undo" }, { kind: "a-note" }))).toBeUndefined();
  expect(() => askedOf(1, w({ step: "back" }))).toThrow(No);
});

test("a step is of a thing that is there, but an add done again and a remove undone, which make it", () => {
  const needs = (op: UndoStep["op"]) => [needsThing({ op }, true), needsThing({ op }, false)];
  expect([needs("edit"), needs("add"), needs("remove")]).toEqual([
    [true, true],
    [true, false],
    [false, true],
  ]);
});

test("another step than the one asked for is refused, and says whose it is", () => {
  mustBeAsked({ back: true }, step({}));
  mustBeAsked({ back: true, id: 7 }, step({}));
  expect(() => mustBeAsked({ back: true, id: 6 }, step({}))).toThrow(
    "a change of your own comes first now: press Undo",
  );
  expect(() => mustBeAsked({ back: false, id: 6 }, step({ whose: "Ada" }))).toThrow(
    "a change of Ada's comes first now",
  );
});

test("an edit goes each way by the fields it named, and refuses one changed since", () => {
  const named = namedBy({ doc: "notes", kind: "a-note", key: 3, fields: { text: "b" } });
  const [was, is] = [json({ text: "a", at: 1 }), json({ text: "b", at: 2 })];
  const [back, on] = eachWay(named, was, is)!;
  expect([JSON.parse(back), JSON.parse(on)]).toEqual([
    [
      { op: "test", path: "/text", value: "b" },
      { op: "replace", path: "/text", value: "a" },
    ],
    [
      { op: "test", path: "/text", value: "a" },
      { op: "replace", path: "/text", value: "b" },
    ],
  ]);
  expect(eachWay(named, was, json({ text: "a", at: 2 }))).toBeUndefined();
  // a field it would add is one said by now
  const adds = step({ undo_data: json([{ op: "add", path: "/text", value: "a" }]) });
  expect(patchOf(adds, true, json({ at: 2 }))).toHaveLength(1);
  expect(() => patchOf(adds, true, is)).toThrow(Over);
});

test("a cell is as its writer left it whatever its formula gives, or when it was set", () => {
  const left = step({
    doc: "cells",
    undo_data: json({ formula: "{./a}", json: 1, at: "then", type: null, shared: [] }),
  });
  mustBeAsLeft(left, json({ formula: "{./a}", json: 2, at: "now", type: null, shared: [] }));
  expect(() => mustBeAsLeft(left, json({ formula: "{./b}", json: 1, type: null, shared: [] }))).toThrow(Over);
});

test("a thing taken away is added again with all it held, and what its doc left out is known", () => {
  const gone = step({ op: "remove", undo_data: json({ text: "a", done: 1 }) });
  expect(askedWith(gone)).toEqual({ text: "a", done: 1 });
  expect(leftOut(gone, json({ text: "a", done: 0 }))).toEqual([{ op: "replace", path: "/done", value: 1 }]);
  const added = step({ op: "add", undo_data: json({ text: "a", done: 0 }), redo_data: json({ text: "a" }) });
  expect(askedWith(added)).toEqual({ text: "a" });
  expect(leftOut(added, json({ text: "a", done: 1 }))).toEqual([]);
});

test("what the store set beside a write is no one else's change", () => {
  const named = namedBy({ doc: "notes", kind: "a-note", key: 3, fields: { text: "b" } });
  const [was, is] = [json({ text: "a", at: 1, old: 1 }), json({ text: "b", at: 2 })];
  expect(JSON.parse(setBeside("notes", was, is, named)!(json({ text: "a", at: 1, old: 1 })))).toEqual({
    text: "a",
    at: 2,
  });
  expect(setBeside("notes", was, json({ text: "b", at: 1, old: 1 }), named)).toBeUndefined();
});
