import { trail, type TrailOptions } from "../../../../src/features/history/trail/trail.ts";
import { undo, type UndoOptions } from "../../../../src/features/history/undo/undo.ts";
// People in a store that keeps what they did, for the tests of the trail and of undo, and of the layers above.
import type { Catboat } from "../../../../src/features/people/catboat.ts";
import type { SQL } from "../../../../src/store/store.ts";
import { household, type HouseholdOptions, storeAt } from "../people/household.ts";

type Keeping = HouseholdOptions & {
  trail?: boolean | TrailOptions;
  undo?: boolean | UndoOptions;
  /** What is put on the app's server between the two, where a test's layer does. */
  between?: (s: Catboat) => void;
};

/** An app's SQL with a trail and undo around it, as asked for, and the people who use it. */
export function keeping(sql: SQL = "", { trail: audit, undo: steps, between, ...options }: Keeping = {}) {
  const db = options.db ?? storeAt();
  const audited = audit ? trail(db, sql, audit === true ? {} : audit) : undefined;
  const undone = steps ? undo(db, audited?.sql ?? sql, steps === true ? {} : steps) : undefined;
  const its = household(undone?.sql ?? audited?.sql ?? sql, { ...options, db });
  audited?.serve(its.s);
  between?.(its.s);
  undone?.serve(its.s);
  return its;
}
