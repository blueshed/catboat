// Undo and redo: each write that can be taken back is kept as a step, with what takes it back and what does it again,
// in the same transaction. A step is taken by a write to the `undo` doc (`{"step": "undo" | "redo"}`), and goes through
// the app's own docs, as its member: what they may not do, it doesn't.
// `undo(db, sql)` puts `catboat_undo` before the app's own SQL and `doc_undo` after; `serve(s)` keeps the steps, and
// takes them. What it does is said once, in `undoing`; what it asks of PostgreSQL is in `postgres-extras.ts`.
import type { Database } from "bun:sqlite";

import { both, type Catboat, No, type Who, type Write } from "./catboat.ts";
import { added, inSqlite, type InWrite, keptOnSqlite, type Thing } from "./in-write.ts";
import type { SQL } from "./members.ts";
import { has, migrations } from "./migrations.ts";
import { deepEqual, diffPatch, guardedPatch, parsePointer, PatchError, type PatchOp } from "./patch.ts";
import { applyWithHooks } from "./sqlite.ts";
import { now, of, type Soon, type Step } from "./step.ts";
import { type Around, isAppRefusal, isLocalDocStore, isPassing, type SqliteDocStore } from "./store.ts";
import { doing } from "./trail.ts";
import rules from "./undo.rules.sql" with { type: "text" };
import tables from "./undo.sql" with { type: "text" };

export type UndoOptions = {
  /** Max undo/redo entries kept for a member and their agents, together (default: 50). */
  max?: number;
  /** Doc root names excluded from undo history (`"undo"` is always excluded). */
  skip?: Iterable<string>;
};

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

// a credential is never undone: its value would be kept again, in words, in what undoes it (`catboat/compute`); nor a
// need set up, which is the cells it made, each taken away as any other
const SKIPPED = ["undo", "trail", "assemblies", "code", "members", "credentials", "needs"];

/** The most that the steps of a member and their agents hold between them, in bytes: past it the oldest go, but never the
 * last. A step holds what it changed as it was and as it is, each way, so one of a cell of 5 MiB is about 20. */
const MOST_HELD = 32 << 20;

const optionsOf = new WeakMap<Catboat, { max: number; skip: Set<string> }>();
/** What undo goes by in an app, for a Preview's copy of it to go by too. */
export const undoOptionsOf = (s: Catboat) => optionsOf.get(s);
/** Begin undo in an app, by these. */
export function undoBy(s: Catboat, { max = 50, skip = [] }: UndoOptions) {
  if (!Number.isInteger(max) || max < 1) throw new Error("undo max is a whole number above zero");
  const by = { max, skip: new Set([...SKIPPED, ...skip]) };
  optionsOf.set(s, by);
  return by;
}

/** Why a step can't be taken as things are now: it is over, and the one before it is next. */
class Over extends Error {}
const isOver = (e: unknown) => e instanceof Over || e instanceof PatchError;
/** What whoever asked for a step that is over is told. */
const overNow = (back: boolean, cause: unknown) =>
  new No(`that can't be ${back ? "undone" : "redone"} any more`, { cause });

/** What a write to `undo` asks for: a step back, or forward, and which, if it says; nothing, if it is no such write. */
type Asked = { back: boolean; id?: unknown };
function askedOf(me: Who, { kind, key, fields, patch }: Write): Asked | undefined {
  if (kind !== "the-undo" || patch != null || fields == null || (key != null && String(key) !== String(me))) return;
  const { step, id } = fields as { step?: unknown; id?: unknown };
  if (step !== "undo" && step !== "redo") throw new No('write {"step": "undo"} or {"step": "redo"} to undo');
  return { back: step === "undo", id };
}

/** Whether a step is of a thing that is there: to be changed, or taken away. The others add it again. */
const needsThing = ({ op }: Pick<UndoStep, "op">, back: boolean) => op === "edit" || (op === "add") === back;

/** There is no step to take. Where some were `over` as they were come to, that is said. */
const noStep = (back: boolean, over: number[]) =>
  over.length ? new Over("what it was of is gone") : new No(back ? "nothing to undo" : "nothing to redo");

/** Refuse another step than the one asked for by its id: one written since, by the member or an agent, isn't taken in its
 * place. */
function mustBeAsked({ back, id }: Asked, step: UndoStep) {
  if (id == null || id === step.id) return;
  const whose = step.whose == null ? "your own" : `${step.whose}'s`;
  throw new No(`a change of ${whose} comes first now: press ${back ? "Undo" : "Redo"} again if you mean it`);
}

const parseFields = (raw: string | null) => (JSON.parse(raw ?? "{}") ?? {}) as Record<string, unknown>;

/** What a step of an edit does to the thing as it is, unless a field it would add is there by now. */
function patchOf(step: UndoStep, back: boolean, now: string | null) {
  const patch = JSON.parse((back ? step.undo_data : step.redo_data)!) as PatchOp[];
  const tested = new Set(patch.filter((op) => op.op === "test").map((op) => op.path));
  const fields = parseFields(now);
  if (patch.some((op) => op.op === "add" && !tested.has(op.path) && Object.hasOwn(fields, parsePointer(op.path)[0]!)))
    throw new Over("it changed since");
  return patch;
}

/** What of a thing its writer says, to tell whether it is still as they left it: a cell's formula, or its value, its type
 * and who may read it, and not when it was set nor what its formula gives, which change with no one changing it. */
function saidOf(doc: string, raw: string | null) {
  const fields = parseFields(raw);
  if (doc !== "cells") return fields;
  const { json, formula, type, shared } = fields;
  return formula == null ? { json, type, shared } : { formula, type, shared };
}
/** A thing a step would take away is as it was left, or it isn't taken. */
function mustBeAsLeft({ doc, undo_data }: UndoStep, now: string | null) {
  if (!deepEqual(saidOf(doc, now), saidOf(doc, undo_data))) throw new Over("it changed since");
}

/** What a step that adds a thing again asks for it with. */
const askedWith = ({ op, undo_data, redo_data }: UndoStep) => parseFields(op === "add" ? redo_data : undo_data);
/** What of a thing taken away its doc didn't take, as it was added again. */
const leftOut = (step: UndoStep, now: string | null) =>
  step.op === "remove" ? diffPatch(parseFields(now), parseFields(step.undo_data)) : [];

type Named = (fields: string | null) => Record<string, unknown>;
/** The fields of a thing an edit names. They are what is undone: a field its doc's triggers set from them (a time it was
 * set, a result) is set again from what is undone, and is no reason to refuse a redo. */
function namedBy(w: Write): Named {
  const said = w.patch
    ? w.patch.flatMap((op) => [op.path, ...("from" in op ? [op.from] : [])].map((path) => parsePointer(path)[0]))
    : Object.keys(w.fields as Record<string, unknown>);
  // a cell's value and its formula are one: a formula sets the value, so the value it had is kept with it
  if (w.doc === "cells" && said.some((k) => k === "formula" || k === "json")) said.push("formula", "json");
  return (fields) =>
    said.includes(undefined)
      ? parseFields(fields)
      : Object.fromEntries(Object.entries(parseFields(fields)).filter(([k]) => said.includes(k)));
}

/** What takes a thing from one state to another, refused where it has changed since. The value a cell's formula gave it is
 * no one's change: what the formula reads may have changed it. */
function between(doc: string, from: Record<string, unknown>, to: Record<string, unknown>) {
  const ops = guardedPatch(from, to);
  return doc === "cells" && from.formula != null ? ops.filter((op) => op.op !== "test" || op.path !== "/json") : ops;
}
/** What an edit did to the fields it named, as the patch back and the patch forward; nothing, if they are as they were. */
function eachWay({ doc }: Write, named: Named, before: string | null, after: string | null) {
  const [was, is] = [named(before), named(after)];
  const back = between(doc, is, was);
  return back.length ? ([JSON.stringify(back), JSON.stringify(between(doc, was, is))] as const) : undefined;
}

/** What the store set beside a write (when a thing was changed, a count) is no one else's change: how a step that holds the
 * whole thing holds it now, its add or its remove, to tell whether it is as it was left. Nothing, if nothing was set. */
function setBeside(before: string | null, after: string | null, named: Named) {
  const [was, is, said] = [parseFields(before), parseFields(after), { ...named(before), ...named(after) }];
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
const NONE_NAMED: Named = () => ({});

/** What undo asks of a store in its own way. */
export type UndoStore = {
  /** The next step back, or forward, that someone would take: none, or one. */
  next: (t: InWrite, me: Who, back: boolean) => Soon<UndoStep[]>;
  /** Those of some steps in a doc whose thing isn't there, as each step's writer reads it. */
  gone: (t: InWrite, doc: string, steps: UndoStep[]) => Soon<UndoStep[]>;
  /** Drop some steps, apart from the write that found them over, which is taken back. */
  drop: (ids: number[]) => void;
};

/** The steps on one thing, of some: as SQL is given them by `these`. */
const onThing = (t: InWrite) => `who in ${t.names(1)} and doc = $2 and kind = $3 and key in (${t.key(4)}, ${t.key(5)})`;
const these = (t: InWrite, whos: string[], { doc, kind, key }: Thing) => [
  JSON.stringify(whos),
  doc,
  kind,
  ...both(key).map(t.kept),
];

/** A writer's member, as `catboat_undo` names them, and with them every agent whose link that member made. */
function* kin(t: InWrite, who: string): Step<{ member: string; all: string[] }> {
  const agents = `from catboat_link where label is not null and`;
  const links = yield* of(
    t.rows<{ member: string; who: string }>(
      `select cast(member as text) as member, 'agent/' || id as who ${agents} cast(member as text) =
        coalesce((select cast(member as text) ${agents} 'agent/' || id = $1), $1)`,
      who,
    ),
  );
  const member = links[0]?.member ?? who;
  return { member, all: [member, ...links.map((l) => l.who)] };
}

/** Whether a step's thing, no longer there, comes back by its writer's own steps: by the add before it, undone, or the
 * remove after it, not undone. */
function* comesBack(t: InWrite, step: UndoStep): Step<boolean> {
  const by = yield* of(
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
const setAside = (t: InWrite, whos: string[], thing: Thing) =>
  of(
    t.rows(
      `update catboat_undo set key = ${t.key(6)} where ${onThing(t)}`,
      ...these(t, whos, thing),
      t.kept(crypto.randomUUID()),
    ),
  );

/** Hold what the store set beside a write of one's own (`setBeside`). */
function* settle(
  t: InWrite,
  who: string,
  thing: Thing,
  before: string | null,
  after: string | null,
  named: Named,
): Step<void> {
  const asNow = setBeside(before, after, named);
  if (!asNow) return;
  const held = yield* of(
    t.rows<UndoStep>(
      `select id, undo_data from catboat_undo where ${onThing(t)} and op <> 'edit'`,
      ...these(t, (yield* kin(t, who)).all, thing),
    ),
  );
  for (const { id, undo_data } of held)
    yield* of(t.rows(`update catboat_undo set undo_data = $1 where id = $2`, asNow(undo_data), id));
}

/** A thing made again by another key is followed by the steps on it: those up to its remove, back to the thing before of
 * that key, if there was one (a remove undone since took nothing away); or those from its add on, to the next of that key. */
function* follow(t: InWrite, whos: string[], step: UndoStep, key: string | number): Step<void> {
  yield* setAside(t, whos, { ...step, key });
  yield* of(
    t.rows(
      `update catboat_undo set key = ${t.key(7)} where ${onThing(t)} and ${
        step.op === "remove"
          ? `id <= $6 and id > coalesce((select max(id) from catboat_undo where ${onThing(t)} and op = 'remove' and undone = 0 and id < $6), 0)`
          : `id >= $6 and id < coalesce((select min(id) from catboat_undo where ${onThing(t)} and op = 'add' and id > $6), id + 1)`
      }`,
      ...these(t, whos, step),
      step.id,
      t.kept(both(key)[0]),
    ),
  );
}

/** Whether a write can be made, and then it is `so`: tried, and taken back. */
function* wouldBe(t: InWrite, me: Who, w: Write, so: (t: InWrite) => Step<boolean>): Step<boolean> {
  let would = false;
  try {
    yield* of(
      t.within(function* (sp) {
        would = (yield* of(sp.write(me, w))) && (yield* so(sp));
        throw new Error("taken back");
      }),
    );
  } catch {
    // whatever came of it
  }
  return would;
}

/** Write to a doc with all that is done around a write, and recorded, but undo: whether it changed anything. */
type Again = (me: Who, w: Write) => Soon<boolean>;

/** Keep an app's steps, and take them, on whichever database: what is done around a write, and what is kept with it. */
export function undoing(store: UndoStore, { max, skip }: ReturnType<typeof undoBy>) {
  /** Spend the steps in a doc that need a thing no longer there, as each member reads it: the one removed, and any a
   * cascade took. A doc whose things are each member's own, as cells are, keeps another's of the same key. A member's and
   * their agents' steps on the removed thing itself are kept, for when it is added again: another agent's are the member's
   * from here, as only the member can step back past the remove. */
  function* spendRemoved(t: InWrite, who: string, thing: Thing): Step<void> {
    const { member, all } = yield* kin(t, who);
    const others = all.filter((a) => a !== member && a !== who);
    yield* of(
      t.rows(
        `update catboat_undo set who = $6, by = (select label from catboat_link where 'agent/' || id = catboat_undo.who)
         where ${onThing(t)}`,
        ...these(t, others, thing),
        member,
      ),
    );
    const steps = yield* of(
      t.rows<UndoStep>(
        `select id, who, doc, kind, key from catboat_undo
         where doc = $2 and (op <> 'remove' or undone = 1) and not (${onThing(t)})`,
        ...these(t, all, thing),
      ),
    );
    for (const step of yield* of(store.gone(t, thing.doc, steps)))
      if (!(yield* comesBack(t, step))) yield* of(t.rows(`delete from catboat_undo where id = $1`, step.id));
  }

  /** The next step, if the thing it is of is there where it needs one: those that come first and don't have theirs are
   * `over`. */
  function* nextStep(t: InWrite, me: Who, asked: Asked, over: number[]): Step<UndoStep> {
    for (;;) {
      const [step] = yield* of(store.next(t, me, asked.back));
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
  function* take(t: InWrite, me: Who, step: UndoStep, back: boolean, again: Again): Step<void> {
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
      yield* spendRemoved(t, who, step);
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

  /** Keep a step: with it goes what the write ends of what could be redone, and what is past the most kept. */
  function* keep(t: InWrite, who: string, step: Thing & Pick<UndoStep, "op" | "undo_data" | "redo_data">): Step<void> {
    const { member, all } = yield* kin(t, who);
    if (step.op === "add") yield* setAside(t, all, step);
    // a member's own write ends what they and their agents could redo; an agent's, what they could of the thing it wrote,
    // which is no longer as they left it
    yield* of(
      who === member
        ? t.rows(`delete from catboat_undo where who in ${t.names(1)} and undone = 1`, JSON.stringify(all))
        : t.rows(`delete from catboat_undo where ${onThing(t)} and undone = 1`, ...these(t, all, step)),
    );
    yield* of(
      t.rows(
        `insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data)
         values ($1, $2, $3, ${t.key(4)}, $5, $6, $7)`,
        ...[who, step.doc, step.kind, t.kept(both(step.key)[0]), step.op, step.undo_data, step.redo_data],
      ),
    );
    // a member and their agents have `max` between them, as the member steps back through them all, and `MOST_HELD`
    yield* of(
      t.rows(
        `delete from catboat_undo where id in (select id from (
           select id, row_number() over last as nth,
             sum(coalesce(octet_length(undo_data), 0) + coalesce(octet_length(redo_data), 0)) over last as held
           from catboat_undo where who in ${t.names(1)} and undone = 0
           window last as (order by id desc)) s where nth > $2 or nth > 1 and held > $3)`,
        ...[JSON.stringify(all), max, MOST_HELD],
      ),
    );
  }

  /** Around a write: one to `undo` takes a step, and `run` then marks it. */
  function* around(t: InWrite, me: Who, w: Write, run: () => Soon<void>, again: Again): Step<void> {
    if (w.doc !== "undo") return yield* of(run());
    const asked = askedOf(me, w);
    if (!asked) return;
    const over: number[] = [];
    let step: UndoStep | undefined;
    try {
      yield* of(
        t.within(function* (sp) {
          step = yield* nextStep(sp, me, asked, over);
          yield* take(sp, me, step, asked.back, again);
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

  /** With a write: the step that takes it back. */
  function* keeping(t: InWrite, me: Who, w: Write): Step<void | (() => Step<void>)> {
    const { doc, kind, key } = w;
    if (skip.has(doc.split("/")[0]!)) return;
    const who = String(me);
    const op = doing(w);
    if (key == null) {
      const since = yield* added(t, me, w);
      return function* () {
        const [made, ...others] = yield* since();
        if (made == null || others.length) return;
        const thing = { doc, kind, key: made };
        const gone = function* (sp: InWrite): Step<boolean> {
          return !(yield* of(sp.thing(me, thing)));
        };
        if (!(yield* wouldBe(t, me, { ...thing, fields: null }, gone))) return;
        const { fields } = (yield* of(t.thing(me, thing)))!;
        yield* keep(t, who, { ...thing, op, undo_data: fields, redo_data: JSON.stringify(w.fields ?? {}) });
      };
    }
    const thing = { doc, kind, key };
    const before = yield* of(t.thing(me, thing));
    if (!before) return;
    if (op === "remove")
      return function* () {
        if (yield* of(t.thing(me, thing))) return;
        yield* spendRemoved(t, who, thing);
        const since = yield* added(t, me, w);
        const one = function* (): Step<boolean> {
          return (yield* since()).length === 1;
        };
        if (yield* wouldBe(t, me, { doc, kind, fields: parseFields(before.fields) }, one))
          yield* keep(t, who, { ...thing, op, undo_data: before.fields, redo_data: null });
      };
    const named = namedBy(w);
    return function* () {
      const after = yield* of(t.thing(me, thing));
      if (!after) return;
      yield* settle(t, who, thing, before.fields, after.fields, named);
      const ways = eachWay(w, named, before.fields, after.fields);
      if (ways) yield* keep(t, who, { ...thing, op, undo_data: ways[0], redo_data: ways[1] });
    };
  }

  return { around, keeping };
}

/** Keep an app's steps, and take them. */
export function attachUndo(s: Catboat, options: UndoOptions = {}) {
  const store = s.store as SqliteDocStore;
  const { around, keeping } = undoing(
    {
      next: (t, me, back) =>
        t.rows<UndoStep>(
          `select u.*, o.${back ? "lastBy" : "nextBy"} whose from catboat_undo_next o
           join catboat_undo u on u.id = o.${back ? "lastId" : "nextId"} where o.who in ($1, $2)`,
          ...both(me),
        ),
      gone: (t, _doc, steps) => steps.filter((step) => !now(of(t.thing(step.who, step)))),
      drop(ids) {
        const gone = (db: Database) =>
          void db.run(`delete from catboat_undo where id in (select value from json_each(?))`, [JSON.stringify(ids)]);
        if (isLocalDocStore(store)) {
          gone(store.db);
          queueMicrotask(() => s.changed());
        }
        // one that couldn't be dropped is found over again when it is next come to
        else void Promise.allSettled([store.mutate(gone)]);
      },
    },
    undoBy(s, options),
  );
  const taking: Around = (me, w, run, on) =>
    now(
      around(inSqlite(on), me, w, run, (who, again) => {
        try {
          return applyWithHooks(store, on, who, again, taking, kept) > 0;
        } catch (e) {
          if (/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message)) return false;
          throw e;
        }
      }),
    );
  const kept = keptOnSqlite(keeping);
  s.around(taking);
  s.recorded(kept);
}

/** Puts undo around an app's SQL: `sql` to pass to `app` / `members`, and `serve(s)` to keep steps and take them. */
export function undo(db: Database, sql: SQL = "", options: UndoOptions = {}) {
  const step = migrations(db);
  step("catboat's undo table", tables);
  step("catboat's undo: whose a step was", () => {
    if (!has(db, "catboat_undo", "by")) db.run(`alter table catboat_undo add column by text`);
  });
  return {
    sql: (on: Database) => `${typeof sql === "string" ? sql : sql(on)}\n;\n${rules}`,
    serve: (s: Catboat) => attachUndo(s, options),
  };
}
