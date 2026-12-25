// Undo and redo: each write that can be taken back is kept as a step, with what takes it back and what does it again,
// in the same transaction. A step is taken by a write to the `undo` doc (`{"step": "undo" | "redo"}`), and goes through
// the app's own docs, as its member: what they may not do, it doesn't.
// `undo(db, sql)` puts `catboat_undo` before the app's own SQL and `doc_undo` after; `serve(s)` keeps the steps, and
// takes them. What is said here of a step, and not of SQLite, is PostgreSQL's too (`postgres-extras.ts`).
import type { Database } from "bun:sqlite";

import { both, type Catboat, No, viewOf, type Who, type Write } from "./catboat.ts";
import type { SQL } from "./members.ts";
import { has, migrations } from "./migrations.ts";
import { deepEqual, diffPatch, guardedPatch, parsePointer, PatchError, type PatchOp } from "./patch.ts";
import { applyWithHooks, applyWrite, viewIn } from "./sqlite.ts";
import { type Around, isAppRefusal, isLocalDocStore, type Recorded, type SqliteDocStore } from "./store.ts";
import { added, doing } from "./trail.ts";
import rules from "./undo.rules.sql" with { type: "text" };
import tables from "./undo.sql" with { type: "text" };

export type UndoOptions = {
  /** Max undo/redo entries kept for a member and their agents, together (default: 50). */
  max?: number;
  /** Doc root names excluded from undo history (`"undo"` is always excluded). */
  skip?: Iterable<string>;
};

/** Things of a kind, in a doc; and one of them. */
type Of = { doc: string; kind: string };
export type Thing = Of & { key: string | number };
/** A step, as `catboat_undo` has it. An add holds the thing as it was left, and what it was asked for with; a remove, the
 * thing as it was; an edit, a patch each way. */
export type Step = Thing & {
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
export const MOST_HELD = 32 << 20;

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
export class Over extends Error {}
export const isOver = (e: unknown) => e instanceof Over || e instanceof PatchError;
/** What whoever asked for a step that is over is told. */
export const overNow = (back: boolean, cause: unknown) =>
  new No(`that can't be ${back ? "undone" : "redone"} any more`, { cause });

/** What a write to `undo` asks for: a step back, or forward, and which, if it says; nothing, if it is no such write. */
export type Asked = { back: boolean; id?: unknown };
export function askedOf(me: Who, { kind, key, fields, patch }: Write): Asked | undefined {
  if (kind !== "the-undo" || patch != null || fields == null || (key != null && String(key) !== String(me))) return;
  const { step, id } = fields as { step?: unknown; id?: unknown };
  if (step !== "undo" && step !== "redo") throw new No('write {"step": "undo"} or {"step": "redo"} to undo');
  return { back: step === "undo", id };
}

/** Whether a step is of a thing that is there: to be changed, or taken away. The others add it again. */
export const needsThing = ({ op }: Pick<Step, "op">, back: boolean) => op === "edit" || (op === "add") === back;

/** There is no step to take. Where some were `over` as they were come to, that is said. */
export const noStep = (back: boolean, over: number[]) =>
  over.length ? new Over("what it was of is gone") : new No(back ? "nothing to undo" : "nothing to redo");

/** Refuse another step than the one asked for by its id: one written since, by the member or an agent, isn't taken in its
 * place. */
export function mustBeAsked({ back, id }: Asked, step: Step) {
  if (id == null || id === step.id) return;
  const whose = step.whose == null ? "your own" : `${step.whose}'s`;
  throw new No(`a change of ${whose} comes first now: press ${back ? "Undo" : "Redo"} again if you mean it`);
}

export const parseFields = (raw: string | null) => (JSON.parse(raw ?? "{}") ?? {}) as Record<string, unknown>;

/** What a step of an edit does to the thing as it is, unless a field it would add is there by now. */
export function patchOf(step: Step, back: boolean, now: string | null) {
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
export function mustBeAsLeft({ doc, undo_data }: Step, now: string | null) {
  if (!deepEqual(saidOf(doc, now), saidOf(doc, undo_data))) throw new Over("it changed since");
}

/** What a step that adds a thing again asks for it with. */
export const askedWith = ({ op, undo_data, redo_data }: Step) => parseFields(op === "add" ? redo_data : undo_data);
/** What of a thing taken away its doc didn't take, as it was added again. */
export const leftOut = (step: Step, now: string | null) =>
  step.op === "remove" ? diffPatch(parseFields(now), parseFields(step.undo_data)) : [];

type Named = (fields: string | null) => Record<string, unknown>;
/** The fields of a thing an edit names. They are what is undone: a field its doc's triggers set from them (a time it was
 * set, a result) is set again from what is undone, and is no reason to refuse a redo. */
export function namedBy(w: Write): Named {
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
export function eachWay({ doc }: Write, named: Named, before: string | null, after: string | null) {
  const [was, is] = [named(before), named(after)];
  const back = between(doc, is, was);
  return back.length ? ([JSON.stringify(back), JSON.stringify(between(doc, was, is))] as const) : undefined;
}

/** What the store set beside a write (when a thing was changed, a count) is no one else's change: how a step that holds the
 * whole thing holds it now, its add or its remove, to tell whether it is as it was left. Nothing, if nothing was set. */
export function setBeside(before: string | null, after: string | null, named: Named) {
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
export const NONE_NAMED: Named = () => ({});

const readThing = (on: Database, me: Who, { doc, kind, key }: Thing) =>
  on
    .query<{ fields: string | null }, [Who, string, string, string, string | number, string]>(
      `select '' || json(fields) fields from "${viewOf(doc)}"
       where who in (?, ?) and doc = ? and kind = ? and key in (?, ?) limit 1`,
    )
    .get(...both(me), doc, kind, ...both(key));

/** A writer's member, as `catboat_undo` names them, and with them every agent whose link that member made. */
function kin(on: Database, who: string) {
  const member =
    on
      .query<{ member: string }, [string]>(
        `select cast(member as text) member from catboat_link where label is not null and 'agent/' || id = ?`,
      )
      .get(who)?.member ?? who;
  const agents = on
    .query<{ who: string }, [string]>(
      `select 'agent/' || id who from catboat_link where label is not null and cast(member as text) = ?`,
    )
    .all(member);
  return { member, all: [member, ...agents.map((a) => a.who)] };
}

/** The steps on one thing, of some: as `on` is given them by `these`. */
const THESE = `who in (select value from json_each(?1)) and doc = ?2 and kind = ?3 and key in (?4, ?5)`;
const these = (whos: string[], { doc, kind, key }: Thing) =>
  [JSON.stringify(whos), doc, kind, ...both(key)] as [string, string, string, string | number, string];

/** Whether a step's thing, no longer there, comes back by its writer's own steps: by the add before it, undone, or the
 * remove after it, not undone. */
const comesBack = (on: Database, step: Thing & { id: number; who: string }) =>
  on
    .query(
      `select 1 from catboat_undo where ${THESE}
       and ((op = 'add' and undone = 1 and id <= ?6) or (op = 'remove' and undone = 0 and id > ?6))`,
    )
    .get(...these(kin(on, step.who).all, step), step.id) != null;

/** Spend the steps in a doc that need a thing no longer there, as each member reads it: the one removed, and any a
 * cascade took. A doc whose things are each member's own, as cells are, keeps another's of the same key. A member's and
 * their agents' steps on the removed thing itself are kept, for when it is added again: another agent's are the member's
 * from here, as only the member can step back past the remove. */
function spendRemoved(on: Database, who: string, thing: Thing) {
  const { member, all } = kin(on, who);
  const others = all.filter((a) => a !== member && a !== who);
  on.query(
    `update catboat_undo set who = ?6, by = (select label from catboat_link where 'agent/' || id = catboat_undo.who)
     where ${THESE}`,
  ).run(...these(others, thing), member);
  const steps = on
    .query<Thing & { id: number; who: string }, [string, string, string, string | number, string]>(
      `select id, who, doc, kind, key from catboat_undo where doc = ?2 and (op <> 'remove' or undone = 1) and not (${THESE})`,
    )
    .all(...these(all, thing));
  for (const step of steps)
    if (!readThing(on, step.who, step) && !comesBack(on, step))
      on.run(`delete from catboat_undo where id = ?`, [step.id]);
}

/** A key the store gives again may be one that another thing, gone, had: its steps wait under a key no thing has until it
 * comes back, or they would be taken for this one's. */
const setAside = (on: Database, whos: string[], thing: Thing) =>
  on.query(`update catboat_undo set key = ?6 where ${THESE}`).run(...these(whos, thing), crypto.randomUUID());

/** Hold what the store set beside a write of one's own (`setBeside`). */
function settle(on: Database, who: string, thing: Thing, before: string | null, after: string | null, named: Named) {
  const asNow = setBeside(before, after, named);
  if (!asNow) return;
  const held = on
    .query<{ id: number; undo_data: string | null }, [string, string, string, string | number, string]>(
      `select id, undo_data from catboat_undo where ${THESE} and op <> 'edit'`,
    )
    .all(...these(kin(on, who).all, thing));
  for (const { id, undo_data } of held)
    on.run(`update catboat_undo set undo_data = ? where id = ?`, [asNow(undo_data), id]);
}

/** A thing made again by another key is followed by the steps on it: those up to its remove, back to the thing before of
 * that key, if there was one (a remove undone since took nothing away); or those from its add on, to the next of that key. */
function follow(on: Database, whos: string[], step: Step, key: string | number) {
  setAside(on, whos, { ...step, key });
  on.query(
    `update catboat_undo set key = ?7 where ${THESE} and ${
      step.op === "remove"
        ? `id <= ?6 and id > coalesce((select max(id) from catboat_undo where ${THESE} and op = 'remove' and undone = 0 and id < ?6), 0)`
        : `id >= ?6 and id < coalesce((select min(id) from catboat_undo where ${THESE} and op = 'add' and id > ?6), 9223372036854775807)`
    }`,
  ).run(...these(whos, step), step.id, both(key)[0]);
}

/** Whether a write can be made, and then it is `so`: tried, and taken back. */
function wouldBe(on: Database, me: Who, w: Write, so: () => boolean) {
  let would = false;
  try {
    on.transaction(() => {
      would = applyWrite(on, viewOf(w.doc), me, w) > 0 && so();
      throw new Error("taken back");
    })();
  } catch {
    // whatever came of it
  }
  return would;
}

/** The next step, if the thing it is of is there where it needs one: those that come first and don't have theirs are
 * `over`. */
function nextStep(on: Database, me: Who, asked: Asked, over: number[]) {
  const next = on.query<Step, [Who, string]>(
    `select u.*, o.${asked.back ? "lastBy" : "nextBy"} whose from catboat_undo_next o
     join catboat_undo u on u.id = o.${asked.back ? "lastId" : "nextId"} where o.who in (?, ?)`,
  );
  for (;;) {
    const step = next.get(...both(me));
    if (!step) throw noStep(asked.back, over);
    if (!needsThing(step, asked.back) || (viewIn(on, step.doc) && readThing(on, me, step))) {
      mustBeAsked(asked, step);
      return step;
    }
    over.push(step.id);
    on.run(`delete from catboat_undo where id = ?`, [step.id]);
  }
}

/** Keep an app's steps, and take them. */
export function attachUndo(s: Catboat, options: UndoOptions = {}) {
  const { max, skip } = undoBy(s, options);

  /** Drop the steps that are over. What a step asked for is taken back with it, so they are dropped apart from it. */
  function drop(ids: number[], on: Database) {
    if (!ids.length) return;
    const gone = (db: Database) =>
      void db.run(`delete from catboat_undo where id in (select value from json_each(?))`, [JSON.stringify(ids)]);
    if (isLocalDocStore(s.store)) {
      gone(on);
      queueMicrotask(() => s.changed());
    }
    // one that couldn't be dropped is found over again when it is next come to
    else void Promise.allSettled([(s.store as SqliteDocStore).mutate(gone)]);
  }

  /** Do what a step says, as its member. */
  function take(on: Database, me: Who, step: Step, back: boolean) {
    const { doc, kind, key } = step;
    const who = String(me);
    const write = (w: Write) => {
      try {
        if (applyWithHooks(s.store as SqliteDocStore, on, me, w, around, recorded)) return;
      } catch (e) {
        if (!/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message)) throw e;
      }
      throw new Over("its doc doesn't take it");
    };
    if (step.op === "edit") {
      const { fields: was } = readThing(on, me, step)!;
      const again = { doc, kind, key, patch: patchOf(step, back, was) };
      write(again);
      const now = readThing(on, me, step);
      if (now) settle(on, who, step, was, now.fields, namedBy(again));
    } else if (needsThing(step, back)) {
      mustBeAsLeft(step, readThing(on, me, step)!.fields);
      write({ doc, kind, key, fields: null });
      spendRemoved(on, who, step);
    } else {
      if (!viewIn(on, doc)) throw new Over("its doc is gone");
      const since = added(on, me, step);
      write({ doc, kind, fields: askedWith(step) });
      const [made, ...others] = since();
      if (made == null) throw new Over("it wasn't added");
      if (!others.length) addedAgain(on, me, step, made);
    }
  }

  /** What a step added again is as it was, where its doc will have it so, and the steps on it follow it. */
  function addedAgain(on: Database, me: Who, step: Step, key: string | number) {
    const who = String(me);
    const thing = { doc: step.doc, kind: step.kind, key };
    let { fields } = readThing(on, me, thing)!;
    const patch = leftOut(step, fields);
    try {
      if (patch.length)
        on.transaction(() => {
          applyWrite(on, viewOf(thing.doc), me, { ...thing, patch });
          const whole = readThing(on, me, thing);
          if (!whole) throw new No("it is hidden so");
          fields = whole.fields;
        })();
    } catch (e) {
      if (!isAppRefusal(e)) throw e;
    }
    settle(on, who, step, step.undo_data, fields, NONE_NAMED);
    on.run(`update catboat_undo set undo_data = ? where id = ?`, [fields, step.id]);
    if (String(key) !== String(step.key)) follow(on, kin(on, who).all, step, key);
  }

  const around: Around = (me, w, run, on) => {
    if (w.doc !== "undo") return run();
    const asked = askedOf(me, w);
    if (!asked) return;
    const over: number[] = [];
    let step: Step | undefined;
    try {
      on.transaction(() => {
        step = nextStep(on, me, asked, over);
        take(on, me, step, asked.back);
        run();
      })();
    } catch (e) {
      // one the app refuses in its own words may be taken later; any other is over, or it would stay in the way
      if (step && (isOver(e) || !isAppRefusal(e))) over.push(step.id);
      drop(over, on);
      throw isOver(e) ? overNow(asked.back, e) : e;
    }
  };
  s.around(around);

  /** Keep a step: with it goes what the write ends of what could be redone, and what is past the most kept. */
  function keep(on: Database, who: string, step: Thing & Pick<Step, "op" | "undo_data" | "redo_data">) {
    const { member, all } = kin(on, who);
    if (step.op === "add") setAside(on, all, step);
    // a member's own write ends what they and their agents could redo; an agent's, what they could of the thing it wrote,
    // which is no longer as they left it
    on.query(
      `delete from catboat_undo where who in (select value from json_each(?1)) and undone = 1 and (?6 or (${THESE}))`,
    ).run(...these(all, step), who === member);
    on.query(
      `insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values (?, ?, ?, ?, ?, ?, ?)`,
    ).run(who, step.doc, step.kind, both(step.key)[0], step.op, step.undo_data, step.redo_data);
    // a member and their agents have `max` between them, as the member steps back through them all, and `MOST_HELD`
    on.query(
      `delete from catboat_undo where id in (select id from (
         select id, row_number() over last nth,
           sum(coalesce(octet_length(undo_data), 0) + coalesce(octet_length(redo_data), 0)) over last held
         from catboat_undo where who in (select value from json_each(?)) and undone = 0
         window last as (order by id desc)) where nth > ? or nth > 1 and held > ?)`,
    ).run(JSON.stringify(all), max, MOST_HELD);
  }

  const recorded: Recorded = (me, w, on) => {
    const { doc, kind, key } = w;
    if (skip.has(doc.split("/")[0]!)) return;
    const who = String(me);
    const op = doing(w);
    if (key == null) {
      const since = added(on, me, w);
      return () => {
        const [made, ...others] = since();
        if (made == null || others.length) return;
        const thing = { doc, kind, key: made };
        if (!wouldBe(on, me, { ...thing, fields: null }, () => !readThing(on, me, thing))) return;
        const { fields } = readThing(on, me, thing)!;
        keep(on, who, { ...thing, op, undo_data: fields, redo_data: JSON.stringify(w.fields ?? {}) });
      };
    }
    const thing = { doc, kind, key };
    const before = readThing(on, me, thing);
    if (!before) return;
    if (op === "remove")
      return () => {
        if (readThing(on, me, thing)) return;
        spendRemoved(on, who, thing);
        const since = added(on, me, w);
        if (wouldBe(on, me, { doc, kind, fields: parseFields(before.fields) }, () => since().length === 1))
          keep(on, who, { ...thing, op, undo_data: before.fields, redo_data: null });
      };
    const named = namedBy(w);
    return () => {
      const after = readThing(on, me, thing);
      if (!after) return;
      settle(on, who, thing, before.fields, after.fields, named);
      const ways = eachWay(w, named, before.fields, after.fields);
      if (ways) keep(on, who, { ...thing, op, undo_data: ways[0], redo_data: ways[1] });
    };
  };
  s.recorded(recorded);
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
