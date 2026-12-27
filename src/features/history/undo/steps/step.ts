// What a step of undo says, and the rules it is taken by: whether it is of a thing still there, still as its writer left it,
// and what it does to it. Nothing here asks a database.
import type { Thing } from "../../../../store/in-write.ts";
import { deepEqual, diffPatch, guardedPatch, parsePointer, PatchError, type PatchOp } from "../../../../store/patch.ts";
import { type Who } from "../../../../store/store.ts";
import { No, type Write } from "../../../../store/write.ts";
import type { doing } from "../../trail/trail.ts";

/** A step, as `catboat_undo` has it. An add holds the thing as it was left, and what it was asked for with; a remove, the
 * thing as it was; an edit, a patch each way. */
export type UndoStep = Thing & {
  id: number;
  who: string;
  op: ReturnType<typeof doing>;
  undo_data: string | null;
  redo_data: string | null;
  /** The agent whose step it is, by name; null for one's own. */
  whose: string | null;
};

/** Why a step can't be taken as things are now: it is over, and the one before it is next. */
export class Over extends Error {}
export const isOver = (e: unknown) => e instanceof Over || e instanceof PatchError;
/** What whoever asked for a step that is over is told. */
export const overNow = (back: boolean, cause: unknown) =>
  new No(`that can't be ${back ? "undone" : "redone"} any more`, { cause });

/** What a write to `undo` asks for: a step back, or forward, and which, if it says; nothing, if it is no such write. */
export type Asked = { back: boolean; id?: unknown };
export function askedOf(me: Who, { kind, key, fields, patch }: Write): Asked | undefined {
  if (kind !== "the-undo" || patch != null || fields == null || (key != null && String(key) !== String(me))) return;
  const { step, id } = fields as { step?: unknown; id?: unknown };
  if (step !== "undo" && step !== "redo") throw new No('write {"step": "undo"} or {"step": "redo"} to undo');
  return { back: step === "undo", id };
}

/** Whether a step is of a thing that is there: to be changed, or taken away. The others add it again. */
export const needsThing = ({ op }: Pick<UndoStep, "op">, back: boolean) => op === "edit" || (op === "add") === back;

/** There is no step to take. Where some were `over` as they were come to, that is said. */
export const noStep = (back: boolean, over: number[]) =>
  over.length ? new Over("what it was of is gone") : new No(back ? "nothing to undo" : "nothing to redo");

/** Refuse another step than the one asked for by its id: one written since, by the member or an agent, isn't taken in its
 * place. */
export function mustBeAsked({ back, id }: Asked, step: UndoStep) {
  if (id == null || id === step.id) return;
  const whose = step.whose == null ? "your own" : `${step.whose}'s`;
  throw new No(`a change of ${whose} comes first now: press ${back ? "Undo" : "Redo"} again if you mean it`);
}

export const parseFields = (raw: string | null) => (JSON.parse(raw ?? "{}") ?? {}) as Record<string, unknown>;

/** What of a thing its writer says: what is undone and done again, and what tells whether it is still as they left it. Of a
 * cell, that is its formula, or its value where it has none, its type and who may read it: not when it was set, nor what
 * its formula gives, which change with no one changing it. */
function saidOf(doc: string, raw: string | null): Record<string, unknown> {
  const fields = parseFields(raw);
  if (doc !== "cells") return fields;
  const { json, formula, type, shared } = fields;
  return formula == null ? { json, type, shared } : { formula, type, shared };
}

/** What a step of an edit does to the thing as it is, unless a field it would add is said by now. */
export function patchOf(step: UndoStep, back: boolean, now: string | null) {
  const patch = JSON.parse((back ? step.undo_data : step.redo_data)!) as PatchOp[];
  const tested = new Set(patch.filter((op) => op.op === "test").map((op) => op.path));
  const fields = saidOf(step.doc, now);
  if (patch.some((op) => op.op === "add" && !tested.has(op.path) && Object.hasOwn(fields, parsePointer(op.path)[0]!)))
    throw new Over("it changed since");
  return patch;
}

/** A thing a step would take away is as it was left, or it isn't taken. */
export function mustBeAsLeft({ doc, undo_data }: UndoStep, now: string | null) {
  if (!deepEqual(saidOf(doc, now), saidOf(doc, undo_data))) throw new Over("it changed since");
}

/** What a step that adds a thing again asks for it with. */
export const askedWith = ({ op, undo_data, redo_data }: UndoStep) => parseFields(op === "add" ? redo_data : undo_data);
/** What of a thing taken away its doc didn't take, as it was added again. */
export const leftOut = (step: UndoStep, now: string | null) =>
  step.op === "remove" ? diffPatch(parseFields(now), parseFields(step.undo_data)) : [];

export type Named = (fields: string | null) => Record<string, unknown>;
/** The fields of a thing an edit names. They are what is undone: a field its doc's triggers set from them (a time it was
 * set, a result) is set again from what is undone, and is no reason to refuse a redo. */
export function namedBy(w: Write): Named {
  const said = w.patch
    ? w.patch.flatMap((op) => [op.path, ...("from" in op ? [op.from] : [])].map((path) => parsePointer(path)[0]))
    : Object.keys(w.fields as Record<string, unknown>);
  // a cell's value and its formula are one: one takes the place of the other
  if (w.doc === "cells" && said.some((k) => k === "formula" || k === "json")) said.push("formula", "json");
  return (raw) => {
    const fields = saidOf(w.doc, raw);
    return said.includes(undefined)
      ? fields
      : Object.fromEntries(Object.entries(fields).filter(([k]) => said.includes(k)));
  };
}

/** What an edit did to the fields it named, as the patch back and the patch forward, each refused where they have changed
 * since; nothing, if they are as they were. */
export function eachWay(named: Named, before: string | null, after: string | null) {
  const [was, is] = [named(before), named(after)];
  const back = guardedPatch(is, was);
  return back.length ? ([JSON.stringify(back), JSON.stringify(guardedPatch(was, is))] as const) : undefined;
}

/** What the store set beside a write (when a thing was changed, a count) is no one else's change: how a step that holds the
 * whole thing holds it now, its add or its remove, to tell whether it is as it was left. Nothing, if nothing was set. */
export function setBeside(doc: string, before: string | null, after: string | null, named: Named) {
  const [was, is, said] = [saidOf(doc, before), saidOf(doc, after), { ...named(before), ...named(after) }];
  const set = Object.keys({ ...was, ...is }).filter((k) => !Object.hasOwn(said, k) && !deepEqual(was[k], is[k]));
  if (!set.length) return undefined;
  return (held: string | null) => {
    const fields = parseFields(held);
    for (const k of set)
      if (Object.hasOwn(is, k)) fields[k] = is[k];
      else delete fields[k];
    return JSON.stringify(fields);
  };
}
/** Named by a step that adds a thing again: none, as what its doc made of it is all its own. */
export const NONE_NAMED: Named = () => ({});
