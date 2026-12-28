// Keeping a step: with each write that can be taken back, what takes it back and what does it again.
import { type InWrite, type Step, type Thing, trackAdded, waitFor } from "../../../../store/in-write.ts";
import { both, type Who } from "../../../../store/store.ts";
import { type Write } from "../../../../store/write.ts";
import { doing } from "../../trail/trail.ts";
import { spendRemoved, type UndoStore } from "./spent-steps.ts";
import { kin, onThing, setAside, settle, these } from "./step-rows.ts";
import { eachWay, namedBy, parseFields, type UndoStep } from "./step-rules.ts";

/** The most that the steps of a member and their agents hold between them, in bytes: past it the oldest go, but never the
 * last. A step holds what it changed as it was and as it is, each way, so one of a cell of 5 MiB is about 20. */
const MOST_HELD = 32 << 20;

/** Whether a write can be made, and then it is `so`: tried, and taken back. */
function* wouldBe(t: InWrite, me: Who, w: Write, so: (t: InWrite) => Step<boolean>): Step<boolean> {
  let would = false;
  try {
    yield* waitFor(
      t.savepoint(function* (sp) {
        would = (yield* waitFor(sp.write(me, w))) && (yield* so(sp));
        throw new Error("taken back");
      }),
    );
  } catch {
    // whatever came of it
  }
  return would;
}

/** Keep a step: with it goes what the write ends of what could be redone, and what is past the most kept. */
function* keep(
  t: InWrite,
  who: string,
  step: Thing & Pick<UndoStep, "op" | "undo_data" | "redo_data">,
  max: number,
): Step<void> {
  const { member, all } = yield* kin(t, who);
  if (step.op === "add") yield* setAside(t, all, step);
  // a member's own write ends what they and their agents could redo; an agent's, what they could of the thing it wrote,
  // which is no longer as they left it
  yield* waitFor(
    who === member
      ? t.rows(`delete from catboat_undo where who in ${t.listParam(1)} and undone = 1`, JSON.stringify(all))
      : t.rows(`delete from catboat_undo where ${onThing(t)} and undone = 1`, ...these(t, all, step)),
  );
  yield* waitFor(
    t.rows(
      `insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data)
       values ($1, $2, $3, ${t.keyParam(4)}, $5, $6, $7)`,
      ...[who, step.doc, step.kind, t.keyValue(both(step.key)[0]), step.op, step.undo_data, step.redo_data],
    ),
  );
  // a member and their agents have `max` between them, as the member steps through them all, and `MOST_HELD`: past
  // either, what goes is the last there is to redo, then the oldest there is to undo, so what is left is in reach
  yield* waitFor(
    t.rows(
      `delete from catboat_undo where id in (select id from (
         select id, row_number() over last as nth,
           sum(coalesce(octet_length(undo_data), 0) + coalesce(octet_length(redo_data), 0)) over last as held
         from catboat_undo where who in ${t.listParam(1)}
         window last as (order by undone, case undone when 0 then -id else id end)) s where nth > $2 or nth > 1 and held > $3)`,
      ...[JSON.stringify(all), max, MOST_HELD],
    ),
  );
}

/** What undo goes by in an app: the most steps kept, and the docs whose writes it keeps none of. */
export type UndoBy = { max: number; skip: Set<string> };

/** With a write: the step that takes it back. */
export function* keeping(
  store: UndoStore,
  { max, skip }: UndoBy,
  t: InWrite,
  me: Who,
  w: Write,
): Step<void | (() => Step<void>)> {
  const { doc, kind, key } = w;
  if (skip.has(doc.split("/")[0]!)) return;
  const who = String(me);
  const op = doing(w);
  if (key == null) {
    const since = yield* trackAdded(t, me, w);
    return function* () {
      const [made, ...others] = yield* since();
      if (made == null || others.length) return;
      const thing = { doc, kind, key: made };
      const gone = function* (sp: InWrite): Step<boolean> {
        return !(yield* waitFor(sp.thing(me, thing)));
      };
      if (!(yield* wouldBe(t, me, { ...thing, fields: null }, gone))) return;
      const { fields } = (yield* waitFor(t.thing(me, thing)))!;
      yield* keep(t, who, { ...thing, op, undo_data: fields, redo_data: JSON.stringify(w.fields ?? {}) }, max);
    };
  }
  const thing = { doc, kind, key };
  const before = yield* waitFor(t.thing(me, thing));
  if (!before) return;
  if (op === "remove")
    return function* () {
      if (yield* waitFor(t.thing(me, thing))) return;
      yield* spendRemoved(store, t, who, thing);
      const since = yield* trackAdded(t, me, w);
      const one = function* (): Step<boolean> {
        return (yield* since()).length === 1;
      };
      if (yield* wouldBe(t, me, { doc, kind, fields: parseFields(before.fields) }, one))
        yield* keep(t, who, { ...thing, op, undo_data: before.fields, redo_data: null }, max);
    };
  const named = namedBy(w);
  return function* () {
    const after = yield* waitFor(t.thing(me, thing));
    if (!after) return;
    yield* settle(t, who, thing, before.fields, after.fields, named);
    const ways = eachWay(named, before.fields, after.fields);
    if (ways) yield* keep(t, who, { ...thing, op, undo_data: ways[0], redo_data: ways[1] }, max);
  };
}
