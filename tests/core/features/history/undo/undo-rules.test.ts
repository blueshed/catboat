// The rules of undo (`src/features/history/undo/changes/rules.ts`), with no store.
import { expect, test } from "bun:test";

import { No } from "catboat";

import {
  type Change,
  checkIsAsked,
  checkIsAsLeft,
  fieldsNotTaken,
  fieldsToAdd,
  needsThing,
  Outdated,
  patchesOf,
  patchFor,
  pickNamedFields,
  readAsked,
  updaterForOtherFields,
} from "../../../../../src/features/history/undo/changes/rules.ts";

const change = (over: Partial<Change>): Change => ({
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

test("a write to the doc `undo` asks to undo or to redo, and any other write asks for neither", () => {
  const w = (fields: object, more = {}) => ({ doc: "undo", kind: "the-undo", key: 1, fields, ...more }) as never;
  expect(readAsked(1, w({ step: "undo" }))).toEqual({ isUndo: true, id: undefined });
  expect(readAsked(1, w({ step: "redo", id: 7 }))).toEqual({ isUndo: false, id: 7 });
  expect(readAsked(2, w({ step: "undo" }))).toBeUndefined();
  expect(readAsked(1, w({ step: "undo" }, { kind: "a-note" }))).toBeUndefined();
  expect(() => readAsked(1, w({ step: "back" }))).toThrow(No);
});

test("the thing must be there, but to redo an add or undo a remove, which make it again", () => {
  const needs = (op: Change["op"]) => [needsThing({ op }, true), needsThing({ op }, false)];
  expect([needs("edit"), needs("add"), needs("remove")]).toEqual([
    [true, true],
    [true, false],
    [false, true],
  ]);
});

test("another change than the one asked for is refused, and its writer is named", () => {
  checkIsAsked({ isUndo: true }, change({}));
  checkIsAsked({ isUndo: true, id: 7 }, change({}));
  expect(() => checkIsAsked({ isUndo: true, id: 6 }, change({}))).toThrow(
    "a change of your own comes first now: press Undo",
  );
  expect(() => checkIsAsked({ isUndo: false, id: 6 }, change({ whose: "Ada" }))).toThrow(
    "a change of Ada's comes first now",
  );
});

test("an edit is undone and redone by the fields it named, unless one has changed since", () => {
  const named = pickNamedFields({ doc: "notes", kind: "a-note", key: 3, fields: { text: "b" } });
  const [was, is] = [json({ text: "a", at: 1 }), json({ text: "b", at: 2 })];
  const { undo, redo } = patchesOf(named, was, is)!;
  expect([JSON.parse(undo), JSON.parse(redo)]).toEqual([
    [
      { op: "test", path: "/text", value: "b" },
      { op: "replace", path: "/text", value: "a" },
    ],
    [
      { op: "test", path: "/text", value: "a" },
      { op: "replace", path: "/text", value: "b" },
    ],
  ]);
  expect(patchesOf(named, was, json({ text: "a", at: 2 }))).toBeUndefined();
  // a field that it would add is there by now
  const adds = change({ undo_data: json([{ op: "add", path: "/text", value: "a" }]) });
  expect(patchFor(adds, true, json({ at: 2 }))).toHaveLength(1);
  expect(() => patchFor(adds, true, is)).toThrow(Outdated);
});

test("a cell is as its writer left it whatever its formula gives, or when it was set", () => {
  const left = change({
    doc: "cells",
    undo_data: json({ formula: "{./a}", json: 1, at: "then", type: null, shared: [] }),
  });
  checkIsAsLeft(left, json({ formula: "{./a}", json: 2, at: "now", type: null, shared: [] }));
  expect(() => checkIsAsLeft(left, json({ formula: "{./b}", json: 1, type: null, shared: [] }))).toThrow(Outdated);
});

test("a removed thing is added again with all it had, and what its doc didn't take is known", () => {
  const gone = change({ op: "remove", undo_data: json({ text: "a", done: 1 }) });
  expect(fieldsToAdd(gone)).toEqual({ text: "a", done: 1 });
  expect(fieldsNotTaken(gone, json({ text: "a", done: 0 }))).toEqual([{ op: "replace", path: "/done", value: 1 }]);
  const added = change({ op: "add", undo_data: json({ text: "a", done: 0 }), redo_data: json({ text: "a" }) });
  expect(fieldsToAdd(added)).toEqual({ text: "a" });
  expect(fieldsNotTaken(added, json({ text: "a", done: 1 }))).toEqual([]);
});

test("a field that the store sets by itself is nobody else's change", () => {
  const named = pickNamedFields({ doc: "notes", kind: "a-note", key: 3, fields: { text: "b" } });
  const [was, is] = [json({ text: "a", at: 1, old: 1 }), json({ text: "b", at: 2 })];
  expect(JSON.parse(updaterForOtherFields("notes", was, is, named)!(json({ text: "a", at: 1, old: 1 })))).toEqual({
    text: "a",
    at: 2,
  });
  expect(updaterForOtherFields("notes", was, json({ text: "b", at: 1, old: 1 }), named)).toBeUndefined();
});
