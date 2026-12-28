// Undoes a change, or redoes one. It is done by writing to the app's own docs as the member who asked, so an undo can do only what they
// may do themself.
import { type InWrite, type Step, trackAdded, waitFor } from "../../../../store/in-write.ts";
import { type MaybePromise, type Who } from "../../../../store/store.ts";
import { isAppRefusal, isPassing, No, type Write } from "../../../../store/write.ts";
import { dropGone, type UndoStore } from "./removed-things.ts";
import { dropChange, memberAndAgents, moveToKey, nextChange, updateFields } from "./rows.ts";
import {
  type Asked,
  cannotAnyMore,
  type Change,
  checkIsAsked,
  checkIsAsLeft,
  fieldsNotTaken,
  fieldsToAdd,
  isOutdated,
  needsThing,
  NO_FIELDS,
  nothingLeft,
  Outdated,
  patchFor,
  pickNamedFields,
  readAsked,
} from "./rules.ts";

/** Makes a write with all that the app does around one, except to keep it for undo. It answers whether anything changed. */
export type Again = (me: Who, w: Write) => MaybePromise<boolean>;

/** Runs around every write. Any but one to the doc `undo` is just run. One to `undo` is done in two halves: here the change is undone or
 * redone, in the app's docs, and then `run` makes the write itself, by which the triggers of `doc_undo` mark that change as undone or
 * not (`undo.rules.sql`). */
export function* aroundWrite(
  store: UndoStore,
  t: InWrite,
  me: Who,
  w: Write,
  run: () => MaybePromise<void>,
  again: Again,
): Step<void> {
  if (w.doc !== "undo") return yield* waitFor(run());
  const asked = readAsked(me, w);
  if (!asked) return;
  const outdated: number[] = [];
  let change: Change | undefined;
  try {
    yield* waitFor(
      t.savepoint(function* (sp) {
        change = yield* findChange(sp, me, asked, outdated);
        yield* undoOrRedo(store, sp, me, change, asked.isUndo, again);
        yield* waitFor(run());
      }),
    );
  } catch (e) {
    // If the app refused it, or the database couldn't take it just then, it may work later. Anything else would fail each time, and be
    // in the way of the change before it
    const mayWorkLater = !isOutdated(e) && (isAppRefusal(e) || isPassing(e));
    if (change && !mayWorkLater) outdated.push(change.id);
    if (outdated.length) store.drop(outdated);
    throw isOutdated(e) ? cannotAnyMore(asked.isUndo, e) : e;
  }
}

/** The change to undo or redo. Any that comes first and is of a thing that is no longer there is dropped, and noted in `outdated`. */
function* findChange(t: InWrite, me: Who, asked: Asked, outdated: number[]): Step<Change> {
  for (;;) {
    const change = yield* nextChange(t, me, asked.isUndo);
    if (!change) throw nothingLeft(asked.isUndo, outdated);
    const isReady =
      !needsThing(change, asked.isUndo) ||
      ((yield* waitFor(t.hasView(change.doc))) && (yield* waitFor(t.thing(me, change))));
    if (isReady) {
      checkIsAsked(asked, change);
      return change;
    }
    outdated.push(change.id);
    yield* dropChange(t, change);
  }
}

function* undoOrRedo(store: UndoStore, t: InWrite, me: Who, change: Change, isUndo: boolean, again: Again): Step<void> {
  function* write(w: Write): Step<void> {
    if (!(yield* waitFor(again(me, w)))) throw new Outdated("its doc doesn't take it");
  }
  const { doc, kind, key } = change;
  if (!needsThing(change, isUndo)) return yield* addAgain(t, me, change, write);

  const before = (yield* waitFor(t.thing(me, change)))!.fields;
  if (change.op === "edit") {
    const edit = { doc, kind, key, patch: patchFor(change, isUndo, before) };
    yield* write(edit);
    const after = yield* waitFor(t.thing(me, change));
    if (after) yield* updateFields(t, String(me), change, before, after.fields, pickNamedFields(edit));
  } else {
    checkIsAsLeft(change, before);
    yield* write({ doc, kind, key, fields: null });
    yield* dropGone(store, t, String(me), change);
  }
}

/** Add a thing that was removed, or whose add was undone. */
function* addAgain(t: InWrite, me: Who, change: Change, write: (w: Write) => Step<void>): Step<void> {
  const { doc, kind } = change;
  if (!(yield* waitFor(t.hasView(doc)))) throw new Outdated("its doc is gone");
  const added = yield* trackAdded(t, me, change);
  yield* write({ doc, kind, fields: fieldsToAdd(change) });
  const [key, ...others] = yield* added();
  if (key == null) throw new Outdated("it wasn't added");
  if (others.length) return;

  const who = String(me);
  const fields = yield* restoreFields(t, me, change, key);
  yield* updateFields(t, who, change, change.undo_data, fields, NO_FIELDS);
  yield* waitFor(t.rows(`update catboat_undo set undo_data = $1 where id = $2`, fields, change.id));
  if (String(key) === String(change.key)) return;
  const { all } = yield* memberAndAgents(t, who);
  yield* moveToKey(t, all, change, key);
}

/** An add may not take every field that the thing had, so write those that it didn't. If the app refuses, the thing stays as it was
 * added. It answers the fields it has now. */
function* restoreFields(t: InWrite, me: Who, change: Change, key: string | number): Step<string | null> {
  const thing = { doc: change.doc, kind: change.kind, key };
  const { fields: added } = (yield* waitFor(t.thing(me, thing)))!;
  const patch = fieldsNotTaken(change, added);
  if (!patch.length) return added;
  try {
    return yield* waitFor(
      t.savepoint(function* (sp) {
        yield* waitFor(sp.write(me, { ...thing, patch }));
        const whole = yield* waitFor(sp.thing(me, thing));
        if (!whole) throw new No("it is hidden so");
        return whole.fields;
      }),
    );
  } catch (e) {
    if (!isAppRefusal(e)) throw e;
    return added;
  }
}
