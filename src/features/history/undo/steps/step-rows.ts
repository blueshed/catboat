// The steps kept in `catboat_undo`, asked for and changed inside one write.
import { type InWrite, type Step, type Thing, waitFor } from "../../../../store/in-write.ts";
import { both, type Who } from "../../../../store/store.ts";
import { type Named, setBeside, type UndoStep } from "./step-rules.ts";

/** The steps on one thing, of some: as SQL is given them by `these`. */
export const onThing = (t: InWrite) =>
  `who in ${t.listParam(1)} and doc = $2 and kind = $3 and key in (${t.keyParam(4)}, ${t.keyParam(5)})`;
export const these = (t: InWrite, whos: string[], { doc, kind, key }: Thing) => [
  JSON.stringify(whos),
  doc,
  kind,
  ...both(key).map(t.keyValue),
];

/** A writer's member, as `catboat_undo` names them, and with them every agent whose link that member made. */
export function* kin(t: InWrite, who: string): Step<{ member: string; all: string[] }> {
  const agents = `from catboat_link where label is not null and`;
  const links = yield* waitFor(
    t.rows<{ member: string; who: string }>(
      `select cast(member as text) as member, 'agent/' || id as who ${agents} cast(member as text) =
        coalesce((select cast(member as text) ${agents} 'agent/' || id = $1), $1)`,
      who,
    ),
  );
  const member = links[0]?.member ?? who;
  return { member, all: [member, ...links.map((l) => l.who)] };
}

/** The next step back, or forward, that someone would take: none, or one. */
export const next = (t: InWrite, me: Who, back: boolean) =>
  t.rows<UndoStep>(
    `select u.*, n.${back ? "lastBy" : "nextBy"} as whose from catboat_undo_next n
     join catboat_undo u on u.id = n.${back ? "lastId" : "nextId"} where n.who in ($1, $2)`,
    ...t.asWho(me),
  );

/** Whether a step's thing, no longer there, comes back by its writer's own steps: by the add before it, undone, or the
 * remove after it, not undone. */
export function* comesBack(t: InWrite, step: UndoStep): Step<boolean> {
  const by = yield* waitFor(
    t.rows(
      `select 1 as yes from catboat_undo where ${onThing(t)}
       and ((op = 'add' and undone = 1 and id <= $6) or (op = 'remove' and undone = 0 and id > $6)) limit 1`,
      ...these(t, (yield* kin(t, step.who)).all, step),
      step.id,
    ),
  );
  return by.length > 0;
}

/** A key the store gives again may be one that another thing, gone, had: its steps wait under a key no thing has until it
 * comes back, or they would be taken for this one's. */
export const setAside = (t: InWrite, whos: string[], thing: Thing) =>
  waitFor(
    t.rows(
      `update catboat_undo set key = ${t.keyParam(6)} where ${onThing(t)}`,
      ...these(t, whos, thing),
      t.keyValue(crypto.randomUUID()),
    ),
  );

/** Hold what the store set beside a write of one's own (`setBeside`). */
export function* settle(
  t: InWrite,
  who: string,
  thing: Thing,
  before: string | null,
  after: string | null,
  named: Named,
): Step<void> {
  const asNow = setBeside(thing.doc, before, after, named);
  if (!asNow) return;
  const held = yield* waitFor(
    t.rows<UndoStep>(
      `select id, undo_data from catboat_undo where ${onThing(t)} and op <> 'edit'`,
      ...these(t, (yield* kin(t, who)).all, thing),
    ),
  );
  for (const { id, undo_data } of held)
    yield* waitFor(t.rows(`update catboat_undo set undo_data = $1 where id = $2`, asNow(undo_data), id));
}

/** A thing made again by another key is followed by the steps on it: those up to its remove, back to the thing before of
 * that key, if there was one (a remove undone since took nothing away); or those from its add on, to the next of that key. */
export function* follow(t: InWrite, whos: string[], step: UndoStep, key: string | number): Step<void> {
  yield* setAside(t, whos, { ...step, key });
  yield* waitFor(
    t.rows(
      `update catboat_undo set key = ${t.keyParam(7)} where ${onThing(t)} and ${
        step.op === "remove"
          ? `id <= $6 and id > coalesce((select max(id) from catboat_undo where ${onThing(t)} and op = 'remove' and undone = 0 and id < $6), 0)`
          : `id >= $6 and id < coalesce((select min(id) from catboat_undo where ${onThing(t)} and op = 'add' and id > $6), id + 1)`
      }`,
      ...these(t, whos, step),
      step.id,
      t.keyValue(both(key)[0]),
    ),
  );
}
