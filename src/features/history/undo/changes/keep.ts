// Keeps what it takes to undo each write, and to redo it, in the same transaction as the write.
import { type InWrite, type Step, type Thing, trackAdded, waitFor } from "../../../../store/in-write.ts";
import { both, type Who } from "../../../../store/store.ts";
import { type Write } from "../../../../store/write.ts";
import { doing } from "../../trail/trail.ts";
import { dropGone, type UndoStore } from "./removed-things.ts";
import { isThing, memberAndAgents, setAside, thingValues, updateFields } from "./rows.ts";
import { type Change, parseFields, patchesOf, pickNamedFields } from "./rules.ts";

/** The most that is kept for a member and their agents together, in bytes. A change of a cell of 5 MiB is about 20, as it has the cell
 * before and after, for undo and for redo. */
const MAX_BYTES = 32 << 20;

/** The most changes kept for a member and their agents, and the docs whose changes aren't kept. */
export type UndoLimits = { max: number; skip: Set<string> };

/** Keep what undoes a write. The step it answers runs once the write has changed something. */
export function* keepChange(
  store: UndoStore,
  { max, skip }: UndoLimits,
  t: InWrite,
  me: Who,
  w: Write,
): Step<void | (() => Step<void>)> {
  if (skip.has(w.doc.split("/")[0]!)) return undefined;
  if (w.key == null) return yield* keepAdd(t, me, w, max);
  const thing = { doc: w.doc, kind: w.kind, key: w.key };
  const before = yield* waitFor(t.thing(me, thing));
  if (!before) return undefined;
  return doing(w) === "remove"
    ? () => keepRemove(store, t, me, thing, before.fields, max)
    : () => keepEdit(t, me, w, thing, before.fields, max);
}

/** An add is kept if it added one thing, and a remove would take that away. */
function* keepAdd(t: InWrite, me: Who, w: Write, max: number): Step<() => Step<void>> {
  const added = yield* trackAdded(t, me, w);
  return function* () {
    const [key, ...others] = yield* added();
    if (key == null || others.length) return;
    const thing = { doc: w.doc, kind: w.kind, key };
    const isGone = function* (sp: InWrite): Step<boolean> {
      return !(yield* waitFor(sp.thing(me, thing)));
    };
    if (!(yield* wouldWork(t, me, { ...thing, fields: null }, isGone))) return;
    const { fields } = (yield* waitFor(t.thing(me, thing)))!;
    const redo_data = JSON.stringify(w.fields ?? {});
    yield* insertChange(t, String(me), { ...thing, op: "add", undo_data: fields, redo_data }, max);
  };
}

/** A remove is kept if the thing is gone, and an add would bring it back. */
function* keepRemove(
  store: UndoStore,
  t: InWrite,
  me: Who,
  thing: Thing,
  before: string | null,
  max: number,
): Step<void> {
  if (yield* waitFor(t.thing(me, thing))) return;
  yield* dropGone(store, t, String(me), thing);
  const added = yield* trackAdded(t, me, thing);
  const isBack = function* (): Step<boolean> {
    return (yield* added()).length === 1;
  };
  if (yield* wouldWork(t, me, { doc: thing.doc, kind: thing.kind, fields: parseFields(before) }, isBack))
    yield* insertChange(t, String(me), { ...thing, op: "remove", undo_data: before, redo_data: null }, max);
}

function* keepEdit(t: InWrite, me: Who, w: Write, thing: Thing, before: string | null, max: number): Step<void> {
  const after = yield* waitFor(t.thing(me, thing));
  if (!after) return;
  const named = pickNamedFields(w);
  yield* updateFields(t, String(me), thing, before, after.fields, named);
  const patches = patchesOf(named, before, after.fields);
  if (patches)
    yield* insertChange(t, String(me), { ...thing, op: "edit", undo_data: patches.undo, redo_data: patches.redo }, max);
}

/** Whether the app would take a write, and then it is as it should be. The write is made, looked at, and undone. */
function* wouldWork(t: InWrite, me: Who, w: Write, isRight: (t: InWrite) => Step<boolean>): Step<boolean> {
  let works = false;
  try {
    yield* waitFor(
      t.savepoint(function* (sp) {
        works = (yield* waitFor(sp.write(me, w))) && (yield* isRight(sp));
        throw new Error("only tried");
      }),
    );
  } catch {
    // it always throws: the write was refused, or was only tried
  }
  return works;
}

type NewChange = Thing & Pick<Change, "op" | "undo_data" | "redo_data">;

function* insertChange(t: InWrite, who: string, change: NewChange, max: number): Step<void> {
  const { member, all } = yield* memberAndAgents(t, who);
  if (change.op === "add") yield* setAside(t, all, change);
  // After a new change, what was undone before it can't be redone. After an agent's, that is so only of the thing the agent changed,
  // so that an agent at work doesn't take away its member's redo
  yield* waitFor(
    who === member
      ? t.rows(`delete from catboat_undo where who in ${t.listParam(1)} and undone = 1`, JSON.stringify(all))
      : t.rows(`delete from catboat_undo where ${isThing(t)} and undone = 1`, ...thingValues(t, all, change)),
  );
  yield* waitFor(
    t.rows(
      `insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data)
       values ($1, $2, $3, ${t.keyParam(4)}, $5, $6, $7)`,
      ...[who, change.doc, change.kind, t.keyValue(both(change.key)[0])],
      ...[change.op, change.undo_data, change.redo_data],
    ),
  );
  yield* dropOldest(t, all, max);
}

/** Drop what is over either limit: first what would be redone last, and then what would be undone last. The newest is always kept. */
const dropOldest = (t: InWrite, all: string[], max: number) =>
  waitFor(
    t.rows(
      `delete from catboat_undo where id in (select id from (
         select id, row_number() over last as nth,
           sum(coalesce(octet_length(undo_data), 0) + coalesce(octet_length(redo_data), 0)) over last as held
         from catboat_undo where who in ${t.listParam(1)}
         window last as (order by undone, case undone when 0 then -id else id end)) s where nth > $2 or nth > 1 and held > $3)`,
      ...[JSON.stringify(all), max, MAX_BYTES],
    ),
  );
