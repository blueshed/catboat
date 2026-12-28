// The rules of undo: what is kept of a change, whether it can still be undone or redone, and what to write to do so. Nothing here asks
// a database.
//
// A change is undone only if the thing is still as its writer left it, so that nobody's later work is undone with it. What counts is
// what the writer wrote. A field that the store sets by itself, such as the time of a change or a cell's result, doesn't.
import type { Thing } from "../../../../store/in-write.ts";
import { deepEqual, diffPatch, guardedPatch, parsePointer, PatchError, type PatchOp } from "../../../../store/patch.ts";
import { type Who } from "../../../../store/store.ts";
import { No, type Write } from "../../../../store/write.ts";
import type { doing } from "../../trail/trail.ts";

/** A change that can be undone, or redone, as a row of `catboat_undo`. What its data is depends on `op`:
 *
 *   add      undo_data is the thing's fields as they were left, and redo_data those it was added with
 *   remove   undo_data is the thing's fields as they were
 *   edit     each is a patch: undo_data back to what was, and redo_data to what was written */
export type Change = Thing & {
  id: number;
  who: string;
  op: ReturnType<typeof doing>;
  undo_data: string | null;
  redo_data: string | null;
  /** The name of the agent who made it, or null if the member did. */
  whose: string | null;
};
type Fields = Record<string, unknown>;

/** A change can no longer be undone or redone, as things are now. It is dropped, so that it isn't in the way of the one before it. */
export class Outdated extends Error {}
export const isOutdated = (e: unknown) => e instanceof Outdated || e instanceof PatchError;
export const cannotAnyMore = (isUndo: boolean, cause: unknown) =>
  new No(`that can't be ${isUndo ? "undone" : "redone"} any more`, { cause });

/** What a write to the doc `undo` asks for: to undo or to redo, and which change, if it says. */
export type Asked = { isUndo: boolean; id?: unknown };

/** Read what is asked for, or nothing if the write is of another kind. */
export function readAsked(me: Who, { kind, key, fields, patch }: Write): Asked | undefined {
  const isMine = key == null || String(key) === String(me);
  if (kind !== "the-undo" || patch != null || fields == null || !isMine) return undefined;
  const { step, id } = fields as { step?: unknown; id?: unknown };
  if (step !== "undo" && step !== "redo") throw new No('write {"step": "undo"} or {"step": "redo"} to undo');
  return { isUndo: step === "undo", id };
}

/** Refuse to undo another change than the one asked for, if one was made since the button was pressed. */
export function checkIsAsked({ isUndo, id }: Asked, change: Change) {
  if (id == null || id === change.id) return;
  const whose = change.whose == null ? "your own" : `${change.whose}'s`;
  throw new No(`a change of ${whose} comes first now: press ${isUndo ? "Undo" : "Redo"} again if you mean it`);
}

/** Why there is nothing to undo or redo. `dropped` are those that were, until now. */
export const nothingLeft = (isUndo: boolean, dropped: number[]) =>
  dropped.length ? new Outdated("what it was of is gone") : new No(isUndo ? "nothing to undo" : "nothing to redo");

/** Whether the thing must be there, to be edited or removed. If not, it is to be added again. */
export const needsThing = ({ op }: Pick<Change, "op">, isUndo: boolean) => op === "edit" || (op === "add") === isUndo;

export const parseFields = (json: string | null) => (JSON.parse(json ?? "{}") ?? {}) as Fields;

/** The fields of a thing that its writer sets. Of a cell, one of a member's values or formulas (`src/features/compute/`), that is its formula, or its value if it has none, its type, and who may read
 * it. When it was set, and what its formula gives, change by themselves. */
function writtenFields(doc: string, json: string | null): Fields {
  const fields = parseFields(json);
  if (doc !== "cells") return fields;
  const { json: value, formula, type, shared } = fields;
  return formula == null ? { json: value, type, shared } : { formula, type, shared };
}

/** The patch that undoes or redoes an edit. It tests each field it changes, so it fails if one has changed since. A field that it adds
 * has nothing to test, so that is checked here. */
export function patchFor(change: Change, isUndo: boolean, now: string | null) {
  const patch = JSON.parse((isUndo ? change.undo_data : change.redo_data)!) as PatchOp[];
  const tested = new Set(patch.filter(({ op }) => op === "test").map(({ path }) => path));
  const fields = writtenFields(change.doc, now);
  const isThereNow = ({ path }: PatchOp) => Object.hasOwn(fields, parsePointer(path)[0]!);
  if (patch.some((step) => step.op === "add" && !tested.has(step.path) && isThereNow(step)))
    throw new Outdated("it changed since");
  return patch;
}

/** Refuse to remove a thing that isn't as it was left. */
export function checkIsAsLeft({ doc, undo_data }: Change, now: string | null) {
  if (!deepEqual(writtenFields(doc, now), writtenFields(doc, undo_data))) throw new Outdated("it changed since");
}

/** The fields to add a thing again with. */
export const fieldsToAdd = ({ op, undo_data, redo_data }: Change) => parseFields(op === "add" ? redo_data : undo_data);

/** A patch of what a removed thing had, and doesn't have now that it is added again, as its doc may not take every field. */
export const fieldsNotTaken = (change: Change, now: string | null) =>
  change.op === "remove" ? diffPatch(parseFields(now), parseFields(change.undo_data)) : [];

/** Picks the fields that a write names, out of a thing's fields as JSON. */
export type NamedFields = (json: string | null) => Fields;
export const NO_FIELDS: NamedFields = () => ({});

/** What picks the fields that an edit names, which are the ones it is undone by. */
export function pickNamedFields(w: Write): NamedFields {
  const named = w.patch
    ? w.patch.flatMap((op) => [op.path, ...("from" in op ? [op.from] : [])].map((path) => parsePointer(path)[0]))
    : Object.keys(w.fields as Fields);
  // a cell has a value or a formula, and writing one takes the other away
  if (w.doc === "cells" && named.some((name) => name === "formula" || name === "json")) named.push("formula", "json");
  // a patch of the whole thing has no name in its path
  const isWhole = named.includes(undefined);
  return (json) => {
    const fields = Object.entries(writtenFields(w.doc, json));
    return Object.fromEntries(isWhole ? fields : fields.filter(([name]) => named.includes(name)));
  };
}

/** The patches that undo and redo an edit, or nothing if it changed none of the fields it named. */
export function patchesOf(named: NamedFields, before: string | null, after: string | null) {
  const [was, is] = [named(before), named(after)];
  const undo = guardedPatch(is, was);
  return undo.length ? { undo: JSON.stringify(undo), redo: JSON.stringify(guardedPatch(was, is)) } : undefined;
}

/** An edit may make the store set other fields too, such as a count. Nobody else changed those, so an add or a remove of the same
 * thing, which has the thing's fields in full, is to have them as they are now, or the thing would seem to have been changed since. It
 * answers a function that brings such a change's data up to date, or nothing if no other field was set. */
export function updaterForOtherFields(doc: string, before: string | null, after: string | null, named: NamedFields) {
  const [was, is] = [writtenFields(doc, before), writtenFields(doc, after)];
  const written = { ...named(before), ...named(after) };
  const others = Object.keys({ ...was, ...is }).filter(
    (name) => !Object.hasOwn(written, name) && !deepEqual(was[name], is[name]),
  );
  if (!others.length) return undefined;
  return (data: string | null) => {
    const fields = parseFields(data);
    for (const name of others)
      if (Object.hasOwn(is, name)) fields[name] = is[name];
      else delete fields[name];
    return JSON.stringify(fields);
  };
}
