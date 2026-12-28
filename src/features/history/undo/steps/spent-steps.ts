// What a thing's removal does to the steps on it, and what undo asks of a store in its own way.
import { type InWrite, type Step, type Thing, waitFor } from "../../../../store/in-write.ts";
import type { MaybePromise } from "../../../../store/store.ts";
import { comesBack, kin, onThing, these } from "./step-rows.ts";
import type { UndoStep } from "./step-rules.ts";

/** What undo asks of a store in its own way. */
export type UndoStore = {
  /** Those of some steps in a doc whose thing isn't there, as each step's writer reads it. */
  gone: (t: InWrite, doc: string, steps: UndoStep[]) => MaybePromise<UndoStep[]>;
  /** Drop some steps, apart from the write that found them over, which is taken back. */
  drop: (ids: number[]) => void;
};

/** Spend the steps in a doc that need a thing no longer there, as each member reads it: the one removed, and any a
 * cascade took. A doc whose things are each member's own, as cells are, keeps another's of the same key. A member's and
 * their agents' steps on the removed thing itself are kept, for when it is added again: another agent's are the member's
 * from here, as only the member can step back past the remove. */
export function* spendRemoved(store: UndoStore, t: InWrite, who: string, thing: Thing): Step<void> {
  const { member, all } = yield* kin(t, who);
  const others = all.filter((a) => a !== member && a !== who);
  yield* waitFor(
    t.rows(
      `update catboat_undo set who = $6, by = (select label from catboat_link where 'agent/' || id = catboat_undo.who)
       where ${onThing(t)}`,
      ...these(t, others, thing),
      member,
    ),
  );
  const steps = yield* waitFor(
    t.rows<UndoStep>(
      `select id, who, doc, kind, key from catboat_undo
       where doc = $2 and (op <> 'remove' or undone = 1) and not (${onThing(t)})`,
      ...these(t, all, thing),
    ),
  );
  for (const step of yield* waitFor(store.gone(t, thing.doc, steps)))
    if (!(yield* comesBack(t, step))) yield* waitFor(t.rows(`delete from catboat_undo where id = $1`, step.id));
}
