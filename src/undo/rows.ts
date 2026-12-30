// The changes that can be undone or redone, as rows of `catboat_undo`, read and written inside one write. At the end is what happens to
// them when the thing they are of is removed.
import { type InWrite, type Step, type Thing, waitFor } from "../store/in-write.ts";
import { both, type MaybePromise, type Who } from "../store/store.ts";
import { type Change, type NamedFields, updaterForOtherFields } from "./rules.ts";

/** A condition that finds the changes some people made to one thing. `thingValues` gives its values, which are `$1` to `$5`. */
export const isThing = (t: InWrite) =>
  `who in ${t.listParam(1)} and doc = $2 and kind = $3 and key in (${t.keyParam(4)}, ${t.keyParam(5)})`;
export const thingValues = (t: InWrite, whos: string[], { doc, kind, key }: Thing) => [
  JSON.stringify(whos),
  doc,
  kind,
  ...both(key).map(t.keyValue),
];

/** A member and their agents undo each other's changes, so they are often asked for together. Given one of them, this answers the
 * `member`, and `all` of them. */
export function* memberAndAgents(t: InWrite, who: string): Step<{ member: string; all: string[] }> {
  const agents = `from catboat_link where label is not null and`;
  const links = yield* waitFor(
    t.rows<{ member: string; who: string }>(
      `select cast(member as text) as member, 'agent/' || id as who ${agents} cast(member as text) =
        coalesce((select cast(member as text) ${agents} 'agent/' || id = $1), $1)`,
      who,
    ),
  );
  const member = links[0]?.member ?? who;
  return { member, all: [member, ...links.map((link) => link.who)] };
}

/** The change that somebody would undo next, or redo. */
export function* nextChange(t: InWrite, me: Who, isUndo: boolean): Step<Change | undefined> {
  const [by, id] = isUndo ? ["lastBy", "lastId"] : ["nextBy", "nextId"];
  const [change] = yield* waitFor(
    t.rows<Change>(
      `select u.*, n.${by} as whose from catboat_undo_next n
       join catboat_undo u on u.id = n.${id} where n.who in ($1, $2)`,
      ...t.asWho(me),
    ),
  );
  return change;
}

export const dropChange = (t: InWrite, { id }: Pick<Change, "id">) =>
  waitFor(t.rows(`delete from catboat_undo where id = $1`, id));

/** Whether a thing that is gone can still be brought back by another change: redoing the add before this one, or undoing the remove
 * after it. */
export function* canComeBack(t: InWrite, change: Change): Step<boolean> {
  const { all } = yield* memberAndAgents(t, change.who);
  const found = yield* waitFor(
    t.rows(
      `select 1 as yes from catboat_undo where ${isThing(t)}
       and ((op = 'add' and undone = 1 and id <= $6) or (op = 'remove' and undone = 0 and id > $6)) limit 1`,
      ...thingValues(t, all, change),
      change.id,
    ),
  );
  return found.length > 0;
}

/** Give the changes of a thing that is gone a key that no thing has. A store may give its key to a new thing, and they aren't that
 * one's. They are given the right key again if the thing comes back (`moveToKey`). */
export const setAside = (t: InWrite, whos: string[], thing: Thing) =>
  waitFor(
    t.rows(
      `update catboat_undo set key = ${t.keyParam(6)} where ${isThing(t)}`,
      ...thingValues(t, whos, thing),
      t.keyValue(crypto.randomUUID()),
    ),
  );

/** Bring the changes that have a thing's fields in full up to date with what the store set by itself (`updaterForOtherFields`). */
export function* updateFields(
  t: InWrite,
  who: string,
  thing: Thing,
  before: string | null,
  after: string | null,
  named: NamedFields,
): Step<void> {
  const update = updaterForOtherFields(thing.doc, before, after, named);
  if (!update) return;
  const { all } = yield* memberAndAgents(t, who);
  const changes = yield* waitFor(
    t.rows<Change>(
      `select id, undo_data from catboat_undo where ${isThing(t)} and op <> 'edit'`,
      ...thingValues(t, all, thing),
    ),
  );
  for (const { id, undo_data } of changes)
    yield* waitFor(t.rows(`update catboat_undo set undo_data = $1 where id = $2`, update(undo_data), id));
}

/** A thing that is added again may be given another key. Give it to the other changes of that thing too, which are those from its add
 * up to its remove. The same key may have been another thing's before that or after, and those changes are left alone. */
export function* moveToKey(t: InWrite, whos: string[], change: Change, key: string | number): Step<void> {
  // first out of the way: changes that have this key already, and are another thing's
  yield* setAside(t, whos, { ...change, key });
  // then those of this thing, by where they are in the order: between its add and its remove
  const removedBefore = `select max(id) from catboat_undo where ${isThing(t)} and op = 'remove' and undone = 0 and id < $6`;
  const addedAfter = `select min(id) from catboat_undo where ${isThing(t)} and op = 'add' and id > $6`;
  const isSameThing =
    change.op === "remove"
      ? `id <= $6 and id > coalesce((${removedBefore}), 0)`
      : `id >= $6 and id < coalesce((${addedAfter}), id + 1)`;
  yield* waitFor(
    t.rows(
      `update catboat_undo set key = ${t.keyParam(7)} where ${isThing(t)} and ${isSameThing}`,
      ...thingValues(t, whos, change),
      change.id,
      t.keyValue(both(key)[0]),
    ),
  );
}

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
