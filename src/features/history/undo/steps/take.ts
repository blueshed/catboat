// Taking a step: the next back, or forward, done through the app's own docs as its member, and marked.
import { added, type InWrite } from "../../../../store/in-write.ts";
import { of, type Soon, type Step } from "../../../../store/step.ts";
import { type Who } from "../../../../store/store.ts";
import { isAppRefusal, isPassing, No, type Write } from "../../../../store/write.ts";
import { follow, kin, next, settle } from "./kept.ts";
import { spendRemoved, type UndoStore } from "./spend.ts";
import {
  type Asked,
  askedOf,
  askedWith,
  isOver,
  leftOut,
  mustBeAsked,
  mustBeAsLeft,
  namedBy,
  needsThing,
  NONE_NAMED,
  noStep,
  Over,
  overNow,
  patchOf,
  type UndoStep,
} from "./step.ts";

/** Write to a doc with all that is done around a write, and recorded, but undo: whether it changed anything. */
export type Again = (me: Who, w: Write) => Soon<boolean>;

/** The next step, if the thing it is of is there where it needs one: those that come first and don't have theirs are
 * `over`. */
function* nextStep(t: InWrite, me: Who, asked: Asked, over: number[]): Step<UndoStep> {
  for (;;) {
    const [step] = yield* of(next(t, me, asked.back));
    if (!step) throw noStep(asked.back, over);
    if (!needsThing(step, asked.back) || ((yield* of(t.has(step.doc))) && (yield* of(t.thing(me, step))))) {
      mustBeAsked(asked, step);
      return step;
    }
    over.push(step.id);
    yield* of(t.rows(`delete from catboat_undo where id = $1`, step.id));
  }
}

/** Do what a step says, as its member. */
function* take(store: UndoStore, t: InWrite, me: Who, step: UndoStep, back: boolean, again: Again): Step<void> {
  const { doc, kind, key } = step;
  const who = String(me);
  function* write(w: Write): Step<void> {
    if (!(yield* of(again(me, w)))) throw new Over("its doc doesn't take it");
  }
  if (step.op === "edit") {
    const { fields: was } = (yield* of(t.thing(me, step)))!;
    const edit = { doc, kind, key, patch: patchOf(step, back, was) };
    yield* write(edit);
    const is = yield* of(t.thing(me, step));
    if (is) yield* settle(t, who, step, was, is.fields, namedBy(edit));
  } else if (needsThing(step, back)) {
    mustBeAsLeft(step, (yield* of(t.thing(me, step)))!.fields);
    yield* write({ doc, kind, key, fields: null });
    yield* spendRemoved(store, t, who, step);
  } else {
    if (!(yield* of(t.has(doc)))) throw new Over("its doc is gone");
    const since = yield* added(t, me, step);
    yield* write({ doc, kind, fields: askedWith(step) });
    const [made, ...others] = yield* since();
    if (made == null) throw new Over("it wasn't added");
    if (!others.length) yield* addedAgain(t, me, step, made);
  }
}

/** What a step added again is as it was, where its doc will have it so, and the steps on it follow it. */
function* addedAgain(t: InWrite, me: Who, step: UndoStep, key: string | number): Step<void> {
  const who = String(me);
  const thing = { doc: step.doc, kind: step.kind, key };
  let { fields } = (yield* of(t.thing(me, thing)))!;
  const patch = leftOut(step, fields);
  try {
    if (patch.length)
      yield* of(
        t.within(function* (sp) {
          yield* of(sp.write(me, { ...thing, patch }));
          const whole = yield* of(sp.thing(me, thing));
          if (!whole) throw new No("it is hidden so");
          fields = whole.fields;
        }),
      );
  } catch (e) {
    if (!isAppRefusal(e)) throw e;
  }
  yield* settle(t, who, step, step.undo_data, fields, NONE_NAMED);
  yield* of(t.rows(`update catboat_undo set undo_data = $1 where id = $2`, fields, step.id));
  if (String(key) !== String(step.key)) yield* follow(t, (yield* kin(t, who)).all, step, key);
}

/** Around a write: one to `undo` takes a step, and `run` then marks it. */
export function* around(
  store: UndoStore,
  t: InWrite,
  me: Who,
  w: Write,
  run: () => Soon<void>,
  again: Again,
): Step<void> {
  if (w.doc !== "undo") return yield* of(run());
  const asked = askedOf(me, w);
  if (!asked) return;
  const over: number[] = [];
  let step: UndoStep | undefined;
  try {
    yield* of(
      t.within(function* (sp) {
        step = yield* nextStep(sp, me, asked, over);
        yield* take(store, sp, me, step, asked.back, again);
        yield* of(run());
      }),
    );
  } catch (e) {
    // one the app refuses in its own words may be taken later, or one the database couldn't take just then; any other
    // is over, or it would stay in the way
    if (step && (isOver(e) || !(isAppRefusal(e) || isPassing(e)))) over.push(step.id);
    if (over.length) store.drop(over);
    throw isOver(e) ? overNow(asked.back, e) : e;
  }
}
