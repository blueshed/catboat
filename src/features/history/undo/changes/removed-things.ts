// What happens to the changes that can be undone when the thing they are of is removed.
import { type InWrite, type Step, type Thing, waitFor } from "../../../../store/in-write.ts";
import type { MaybePromise } from "../../../../store/store.ts";
import { canComeBack, dropChange, isThing, memberAndAgents, thingValues } from "./rows.ts";
import type { Change } from "./rules.ts";

/** What undo asks of each database in its own way. */
export type UndoStore = {
  /** Those of some changes in a doc whose thing isn't there, as whoever made each one sees the doc. */
  gone: (t: InWrite, doc: string, changes: Change[]) => MaybePromise<Change[]>;
  /** Drop some changes, in a write of its own, as the one that found them outdated is undone. */
  drop: (ids: number[]) => void;
};

/** Drop the changes of things that are no longer in a doc: the one just removed, and any that the store removed with it. Whether a
 * thing is there is asked as each member sees the doc, as a doc may have things of each member's own under the same key.
 *
 * The changes that this member and their agents made to the removed thing are kept, as they may bring it back. They are the member's
 * from now on, as only the member can undo past the remove. */
export function* dropGone(store: UndoStore, t: InWrite, who: string, removed: Thing): Step<void> {
  const { member, all } = yield* memberAndAgents(t, who);
  const otherAgents = all.filter((one) => one !== member && one !== who);
  // `thingValues` gives $1 to $5
  yield* waitFor(
    t.rows(
      `update catboat_undo set who = $6, by = (select label from catboat_link where 'agent/' || id = catboat_undo.who)
       where ${isThing(t)}`,
      ...thingValues(t, otherAgents, removed),
      member,
    ),
  );
  // the changes of the doc's other things. One whose thing was added and is there no more has nothing left to change
  const mayBeGone = yield* waitFor(
    t.rows<Change>(
      `select id, who, doc, kind, key from catboat_undo
       where doc = $2 and (op <> 'remove' or undone = 1) and not (${isThing(t)})`,
      ...thingValues(t, all, removed),
    ),
  );
  for (const change of yield* waitFor(store.gone(t, removed.doc, mayBeGone)))
    if (!(yield* canComeBack(t, change))) yield* dropChange(t, change);
}
