// Per-member undo/redo ledger (todo 300): records reversible edits as precondition-guarded RFC 6902 patches
// (`catboat/patch`) and replays them through the app's own doc triggers inside the same transaction.
// `undo(db, sql)` puts `catboat_undo` before the app's own SQL and `doc_undo` after; `serve(s)` records writes and
// handles `doc: "undo"` writes (`{"step": "undo" | "redo"}`).
import type { Database } from "bun:sqlite";

import { both, type Catboat, No, viewOf, type Who, type Write } from "./catboat.ts";
import { forward, has } from "./forward.ts";
import type { SQL } from "./members.ts";
import { deepEqual, diffPatch, guardedPatch, parsePointer, PatchError, type PatchOp } from "./patch.ts";
import { remade } from "./sql.ts";
import {
  applyWithHooks,
  applyWrite,
  type Around,
  isAppRefusal,
  isLocalDocStore,
  type Recorded,
  type SqliteDocStore,
  viewIn,
} from "./store.ts";
import rules from "./undo.rules.sql" with { type: "text" };
import tables from "./undo.sql" with { type: "text" };

export type UndoOptions = {
  /** Max undo/redo entries kept for a member and their agents, together (default: 50). */
  max?: number;
  /** Doc root names excluded from undo history (`"undo"` is always excluded). */
  skip?: Iterable<string>;
};

type Entry = {
  id: number;
  who: string;
  doc: string;
  kind: string;
  key: string | number;
  op: "add" | "edit" | "remove";
  undo_data: string | null;
  redo_data: string | null;
  undone: number;
  /** The agent whose step it is, by name; null for one's own. */
  whose: string | null;
};

// a credential is never undone: its value would be kept again, in words, in what undoes it (`catboat/compute`); nor a
// need set up, which is the cells it made, each taken away as any other
export const DEFAULT_SKIP = ["undo", "trail", "assemblies", "code", "members", "credentials", "needs"];

const optionsByServer = new WeakMap<Catboat, UndoOptions>();
const pendingDrops = new WeakMap<Catboat, Promise<unknown>>();
/** Return the resolved `UndoOptions` attached to `s` so Preview copies mirror the live app's config. */
export const undoOptionsOf = (s: Catboat) => optionsByServer.get(s);

export function checkMax(max: number) {
  if (!Number.isInteger(max) || max < 1) throw new Error("undo max is a whole number above zero");
  return max;
}

/** The most that the steps of a member and their agents hold between them, in bytes: past it the oldest go, but never the
 * last. A step holds what it changed as it was and as it is, each way, so one of a cell of 5 MiB is about 20. */
export const MOST_HELD = 32 << 20;

/** Why a step asked for by its id isn't taken: another, whose it says, has been written since. */
export const comesFirst = (whose: string | null, isUndo: boolean) =>
  `a change of ${whose == null ? "your own" : `${whose}'s`} comes first now: press ${isUndo ? "Undo" : "Redo"} again if you mean it`;

class SpentError extends No {}

/** Probe whether deleting `(doc, kind, key)` works and removes the row, then roll back via savepoint. */
function probeReverseDelete(
  on: Database,
  view: string,
  me: Who,
  doc: string,
  kind: string,
  key: string | number,
): boolean {
  on.run(`savepoint catboat_undo_probe`);
  try {
    const delta = applyWrite(on, view, me, { doc, kind, key, fields: null });
    return delta > 0 && !readRow(on, view, me, doc, kind, key);
  } catch {
    return false;
  } finally {
    on.run(`rollback to catboat_undo_probe`);
    on.run(`release catboat_undo_probe`);
  }
}

/** Probe whether re-inserting `(doc, kind, fieldsJson)` creates exactly one row of `kind`, then roll back. */
function probeReverseInsert(
  on: Database,
  view: string,
  me: Who,
  doc: string,
  kind: string,
  fieldsJson: string | null,
): boolean {
  const before = new Set(allKeys(on, view, me, doc, kind).map(String));
  on.run(`savepoint catboat_undo_probe`);
  try {
    const delta = applyWrite(on, view, me, { doc, kind, fields: parseFields(fieldsJson) });
    if (delta === 0) return false;
    return allKeys(on, view, me, doc, kind).filter((k) => !before.has(String(k))).length === 1;
  } catch {
    return false;
  } finally {
    on.run(`rollback to catboat_undo_probe`);
    on.run(`release catboat_undo_probe`);
  }
}

/** A list, as SQL reads it: `who in (select value from json_each(?))`. */
const among = (whos: string[]) => JSON.stringify(whos);

/** A writer's member, as `catboat_undo` names them, and every agent whose link that member made. */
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
    .all(member)
    .map((r) => r.who);
  return { member, agents, all: [member, ...agents] };
}

/** Give a member the steps of agents of theirs, under each agent's name: all, or those on one thing. */
function handOver(on: Database, member: string, agents: string[], only?: Pick<Write, "doc" | "kind" | "key">) {
  on.run(
    `update catboat_undo set who = ?, by = (select label from catboat_link where 'agent/' || id = catboat_undo.who)
     where who in (select value from json_each(?))${only ? " and doc = ? and kind = ? and key in (?, ?)" : ""}`,
    [member, among(agents), ...(only ? [only.doc, only.kind, ...both(only.key!)] : [])],
  );
}

/** Whether a step's row, no longer there, comes back by its writer's own steps: by the add before it, undone, or the remove
 * after it, not undone. */
function comesBack(on: Database, step: Pick<Entry, "id" | "who" | "doc" | "kind" | "key">) {
  return Boolean(
    on
      .query(
        `select 1 from catboat_undo where who in (select value from json_each(?1)) and doc = ?2 and kind = ?3 and key in (?4, ?5)
         and ((op = 'add' and undone = 1 and id <= ?6) or (op = 'remove' and undone = 0 and id > ?6))`,
      )
      .get(among(kin(on, step.who).all), step.doc, step.kind, ...both(step.key), step.id),
  );
}

/** Spend the steps in `doc` that need a row no longer there, as each member reads it: the removed one, and any a
 * cascade took. A doc whose rows are each member's own, as cells are, keeps another's of the same key. A member's and
 * their agents' steps on the removed row itself are kept, for when it is added again: another agent's are the member's
 * from here, as only the member can step back past the remove. */
function spendRemoved(on: Database, view: string, who: string, doc: string, kind: string, key: string | number) {
  const keys = both(key);
  const { member, agents, all } = kin(on, who);
  handOver(
    on,
    member,
    agents.filter((a) => a !== who),
    { doc, kind, key },
  );
  const rows = on
    .query<
      { id: number; who: string; doc: string; kind: string; key: string | number },
      [string, string, string, string | number, string]
    >(
      `select id, who, doc, kind, key from catboat_undo
       where doc = ? and (op <> 'remove' or undone = 1) and not (who in (select value from json_each(?)) and kind = ? and key in (?, ?))`,
    )
    .all(doc, among(all), kind, ...keys);
  for (const r of rows) {
    if (!readRow(on, view, r.who, doc, r.kind, r.key) && !comesBack(on, r))
      on.run(`delete from catboat_undo where id = ?`, [r.id]);
  }
}

/** The steps on one thing, of a member and their agents. */
const its = `who in (select value from json_each(?1)) and doc = ?2 and kind = ?3 and key in (?4, ?5)`;
type Of = Pick<Entry, "doc" | "kind">;

/** A key the store gives again may be one that another thing, gone, had: its steps wait under a key no row has until it
 * comes back, or they would be taken for this one's. */
const setAside = (on: Database, whos: string[], { doc, kind }: Of, key: string | number) =>
  on.run(`update catboat_undo set key = ?6 where ${its}`, [among(whos), doc, kind, ...both(key), crypto.randomUUID()]);

/** The fields of a thing that a write changed and didn't name: what its doc's triggers set (when it was changed, a count). */
export function setBeside(before: string | null, after: string | null, named: (fields: string | null) => object) {
  const [was, is, said] = [parseFields(before), parseFields(after), { ...named(before), ...named(after) }];
  return Object.keys({ ...was, ...is }).filter((k) => !Object.hasOwn(said, k) && !deepEqual(was[k], is[k]));
}
/** A thing as it was, with these of its fields as they are now. */
export function withThese(names: string[], was: string | null, now: string | null) {
  const [fields, is] = [parseFields(was), parseFields(now)];
  for (const k of names)
    if (Object.hasOwn(is, k)) fields[k] = is[k];
    else delete fields[k];
  return JSON.stringify(fields);
}
/** What the store set beside a write of one's own is no one else's change: the steps that hold the whole thing, to tell
 * whether it is as it was left (its add, its remove), hold it as it is now. */
function settle(
  on: Database,
  who: string,
  { doc, kind, key }: Of & { key: string | number },
  before: string | null,
  after: string | null,
  named: (fields: string | null) => object,
) {
  const names = setBeside(before, after, named);
  if (!names.length) return;
  const held = on
    .query<{ id: number; undo_data: string | null }, [string, string, string, string | number, string]>(
      `select id, undo_data from catboat_undo where ${its} and op <> 'edit'`,
    )
    .all(among(kin(on, who).all), doc, kind, ...both(key));
  for (const h of held)
    on.run(`update catboat_undo set undo_data = ? where id = ?`, [withThese(names, h.undo_data, after), h.id]);
}

/** A thing made again by another key is followed by the steps on it: those up to its remove, back to the thing before of
 * that key, if there was one (a remove undone since took nothing away); or those from its add on, to the next of that key. */
function follow(on: Database, whos: string[], step: Entry, key: string | number) {
  setAside(on, whos, step, key);
  on.run(
    `update catboat_undo set key = ?7 where ${its} and ${
      step.op === "remove"
        ? `id <= ?6 and id > coalesce((select max(id) from catboat_undo where ${its} and op = 'remove' and undone = 0 and id < ?6), 0)`
        : `id >= ?6 and id < coalesce((select min(id) from catboat_undo where ${its} and op = 'add' and id > ?6), 9223372036854775807)`
    }`,
    [among(whos), step.doc, step.kind, ...both(step.key), step.id, key],
  );
}

const whoKey = (me: Who) => String(both(me)[0]);
const parseFields = (raw: string | null) => JSON.parse(raw ?? "{}") as Record<string, unknown>;

/** The fields of a thing an edit names. They are what is undone: a field its doc's triggers set from them (a time it was
 * set, a result) is set again from what is undone, and is no reason to refuse a redo. */
export function namedBy(w: Write) {
  const said = w.patch
    ? w.patch.flatMap((op) => [op.path, ...("from" in op ? [op.from] : [])].map((path) => parsePointer(path)[0]))
    : Object.keys(w.fields as Record<string, unknown>);
  // a cell's value and its formula are one: a formula sets the value, so the value it had is kept with it
  if (w.doc === "cells" && said.some((k) => k === "formula" || k === "json")) said.push("formula", "json");
  return (fields: string | null) =>
    said.includes(undefined)
      ? parseFields(fields)
      : Object.fromEntries(Object.entries(parseFields(fields)).filter(([k]) => said.includes(k)));
}

/** What takes a thing from one state to another, refused where it has changed since. The value a cell's formula gave it is
 * no one's change: what the formula reads may have changed it. */
export function between(doc: string, from: Record<string, unknown>, to: Record<string, unknown>) {
  const ops = guardedPatch(from, to);
  return doc === "cells" && from.formula != null ? ops.filter((op) => op.op !== "test" || op.path !== "/json") : ops;
}

/** What of a thing its writer says, to tell whether it is still as they left it: a cell's formula, or its value, its type
 * and who may read it, and not when it was set nor what its formula gives, which change with no one changing it. */
export function saidOf(doc: string, raw: string | null) {
  const fields = parseFields(raw);
  if (doc !== "cells") return fields;
  const { json, formula, type, shared } = fields;
  return formula == null ? { json, type, shared } : { formula, type, shared };
}

const readRow = (on: Database, view: string, me: Who, doc: string, kind: string, key: string | number) =>
  on
    .query<{ fields: string | null }, [Who, string, string, string, string | number, string]>(
      `select '' || json(fields) fields from "${view}" where who in (?, ?) and doc = ? and kind = ? and key in (?, ?) limit 1`,
    )
    .get(...both(me), doc, kind, ...both(key));

const allKeys = (on: Database, view: string, me: Who, doc: string, kind: string) =>
  on
    .query<{ key: string | number }, [Who, string, string, string]>(
      `select key from "${view}" where who in (?, ?) and doc = ? and kind = ?`,
    )
    .all(...both(me), doc, kind)
    .map((r) => r.key);

/** Attach undo/redo capture and replay hooks directly onto `s` (reused by Preview copies in `catboat/assemblies`). */
export function attachUndo(s: Catboat, options: UndoOptions = {}) {
  const max = checkMax(options.max ?? 50);
  const skipped = new Set([...DEFAULT_SKIP, ...(options.skip ?? [])]);
  optionsByServer.set(s, { max, skip: skipped });

  const dropIds = (ids: number[], on: Database) => {
    if (!ids.length) return;
    const marks = ids.map(() => "?").join(",");
    if (isLocalDocStore(s.store)) {
      on.run(`delete from catboat_undo where id in (${marks})`, ids);
      queueMicrotask(() => s.changed());
    } else {
      const cleanup = () => {
        if (pendingDrops.get(s) === drop) pendingDrops.delete(s);
      };
      const drop: Promise<void> = (s.store as SqliteDocStore)
        .mutate((db) => {
          db.run(`delete from catboat_undo where id in (${marks})`, ids);
        })
        .then(cleanup, cleanup);
      pendingDrops.set(s, drop);
    }
  };

  const undoAround: Around = (me, w, run, on) => {
    if (w.doc !== "undo") return run();
    const who = whoKey(me);
    if (w.kind !== "the-undo" || w.patch != null || w.fields == null || (w.key != null && String(w.key) !== who))
      return;
    const { step, id } = w.fields as { step?: unknown; id?: unknown };
    if (step !== "undo" && step !== "redo") throw new No('write {"step": "undo"} or {"step": "redo"} to undo');
    const isUndo = step === "undo";
    const verb = isUndo ? "undone" : "redone";
    const staleIds: number[] = [];
    let entryId: number | null = null;

    try {
      on.transaction(() => {
        let entry: Entry | null;
        for (;;) {
          entry = on
            .query<Entry, [Who, string]>(
              `select u.*, o.${isUndo ? "lastBy" : "nextBy"} whose from catboat_undo_next o
               join catboat_undo u on u.id = o.${isUndo ? "lastId" : "nextId"} where o.who in (?, ?)`,
            )
            .get(...both(me));
          if (!entry) {
            if (staleIds.length) throw new SpentError(`that can't be ${verb} any more`);
            throw new No(isUndo ? "nothing to undo" : "nothing to redo");
          }
          const view = viewIn(on, entry.doc);
          const needsRow = entry.op === "edit" || (entry.op === "add" && isUndo) || (entry.op === "remove" && !isUndo);
          if (needsRow && (!view || !readRow(on, view, me, entry.doc, entry.kind, entry.key))) {
            staleIds.push(entry.id);
            on.run(`delete from catboat_undo where id = ?`, [entry.id]);
            continue;
          }
          // asked for by the step it was: one written since, by the member or an agent, is not taken in its place
          if (id != null && id !== entry.id) throw new No(comesFirst(entry.whose, isUndo));
          entryId = entry.id;
          break;
        }
        const curEntry = entry;
        const targetView = viewIn(on, curEntry.doc);
        if (!targetView) throw new SpentError(`that couldn't be ${verb}`);
        const runTarget = (msg: Write) => {
          let delta: number;
          try {
            delta = applyWithHooks(s.store as SqliteDocStore, on, me, msg, undoAround, undoRecorder);
          } catch (e) {
            if (/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message))
              throw new SpentError(`that couldn't be ${verb}`, { cause: e });
            throw e;
          }
          if (delta === 0) throw new SpentError(`that couldn't be ${verb}`);
        };

        if (curEntry.op === "edit") {
          const cur = readRow(on, targetView, me, curEntry.doc, curEntry.kind, curEntry.key)!;
          const curObj = parseFields(cur.fields);
          const patch = JSON.parse(isUndo ? curEntry.undo_data! : curEntry.redo_data!) as PatchOp[];
          const tested = new Set(patch.filter((op) => op.op === "test").map((op) => op.path));
          for (const op of patch) {
            if (op.op === "add" && !tested.has(op.path) && Object.hasOwn(curObj, parsePointer(op.path)[0]!))
              throw new SpentError("it changed since you read it");
          }
          const again: Write = { doc: curEntry.doc, kind: curEntry.kind, key: curEntry.key, patch };
          runTarget(again);
          const after = readRow(on, targetView, me, curEntry.doc, curEntry.kind, curEntry.key);
          if (after) settle(on, who, curEntry, cur.fields, after.fields, namedBy(again));
        } else if ((curEntry.op === "add" && isUndo) || (curEntry.op === "remove" && !isUndo)) {
          const cur = readRow(on, targetView, me, curEntry.doc, curEntry.kind, curEntry.key)!;
          if (!deepEqual(saidOf(curEntry.doc, cur.fields), saidOf(curEntry.doc, curEntry.undo_data)))
            throw new SpentError("it changed since you read it");
          runTarget({ doc: curEntry.doc, kind: curEntry.kind, key: curEntry.key, fields: null });
          spendRemoved(on, targetView, who, curEntry.doc, curEntry.kind, curEntry.key);
        } else {
          const before = new Set(allKeys(on, targetView, me, curEntry.doc, curEntry.kind).map(String));
          runTarget({
            doc: curEntry.doc,
            kind: curEntry.kind,
            fields: parseFields(curEntry.op === "add" ? curEntry.redo_data : curEntry.undo_data),
          });
          const added = allKeys(on, targetView, me, curEntry.doc, curEntry.kind).filter((k) => !before.has(String(k)));
          if (added.length === 0) throw new SpentError(`that couldn't be ${verb}`);
          if (added.length === 1) {
            const createdKey = added[0]!;
            const created = readRow(on, targetView, me, curEntry.doc, curEntry.kind, createdKey);
            let snapshot = created?.fields ?? "{}";
            if (curEntry.op === "remove") {
              const rest = diffPatch(parseFields(created?.fields ?? "{}"), parseFields(curEntry.undo_data));
              if (rest.length) {
                on.run(`savepoint catboat_undo_restore`);
                try {
                  applyWrite(on, targetView, me, {
                    doc: curEntry.doc,
                    kind: curEntry.kind,
                    key: createdKey,
                    patch: rest,
                  });
                  const after = readRow(on, targetView, me, curEntry.doc, curEntry.kind, createdKey);
                  if (!after) {
                    on.run(`rollback to catboat_undo_restore`);
                    on.run(`release catboat_undo_restore`);
                  } else {
                    on.run(`release catboat_undo_restore`);
                    snapshot = after.fields ?? "{}";
                  }
                } catch (e) {
                  on.run(`rollback to catboat_undo_restore`);
                  on.run(`release catboat_undo_restore`);
                  if (!isAppRefusal(e)) throw e;
                }
              }
            }
            settle(on, who, curEntry, curEntry.undo_data, snapshot, () => ({}));
            on.run(`update catboat_undo set undo_data = ? where id = ?`, [snapshot, curEntry.id]);
            if (String(createdKey) !== String(curEntry.key))
              follow(on, kin(on, who).all, curEntry, both(createdKey)[0]);
          }
        }
        run();
      })();
    } catch (e) {
      if (e instanceof SpentError || e instanceof PatchError) {
        dropIds(entryId != null ? [...staleIds, entryId] : staleIds, on);
        throw new No(`that can't be ${verb} any more`, { cause: e });
      }
      if (!isAppRefusal(e)) {
        dropIds(entryId != null ? [...staleIds, entryId] : staleIds, on);
        throw e;
      }
      dropIds(staleIds, on);
      throw e;
    }
  };
  s.around(undoAround);

  const undoRecorder: Recorded = (me, w, on) => {
    if (skipped.has(w.doc.split("/")[0]!)) return;
    const view = viewOf(w.doc);
    const who = whoKey(me);
    const push = (op: Entry["op"], key: string | number, undoData: string | null, redoData: string | null) => {
      const { member, all } = kin(on, who);
      if (op === "add") setAside(on, all, w, key);
      // a member's own write ends what they and their agents could redo; an agent's, what they could of the thing it wrote,
      // which is no longer as they left it
      on.query(
        `delete from catboat_undo where who in (select value from json_each(?1)) and undone = 1
         and (?6 or (doc = ?2 and kind = ?3 and key in (?4, ?5)))`,
      ).run(among(all), w.doc, w.kind, ...both(key), who === member);
      on.query(
        `insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values (?, ?, ?, ?, ?, ?, ?)`,
      ).run(who, w.doc, w.kind, key, op, undoData, redoData);
      // a member and their agents have `max` between them, as the member steps back through them all, and `MOST_HELD`
      on.query(
        `delete from catboat_undo where id in (select id from (
           select id, row_number() over last nth,
             sum(coalesce(octet_length(undo_data), 0) + coalesce(octet_length(redo_data), 0)) over last held
           from catboat_undo where who in (select value from json_each(?)) and undone = 0
           window last as (order by id desc)) where nth > ? or nth > 1 and held > ?)`,
      ).run(among(all), max, MOST_HELD);
    };

    if (w.key == null) {
      const before = new Set(allKeys(on, view, me, w.doc, w.kind).map(String));
      return () => {
        const added = allKeys(on, view, me, w.doc, w.kind).filter((k) => !before.has(String(k)));
        if (added.length !== 1) return;
        const key = added[0]!;
        if (!probeReverseDelete(on, view, me, w.doc, w.kind, key)) return;
        const row = readRow(on, view, me, w.doc, w.kind, key);
        push("add", both(key)[0], row?.fields ?? "{}", JSON.stringify(w.fields ?? {}));
      };
    }

    const before = readRow(on, view, me, w.doc, w.kind, w.key);
    if (!before) return;
    if (w.fields == null && w.patch == null) {
      return () => {
        if (readRow(on, view, me, w.doc, w.kind, w.key!)) return;
        spendRemoved(on, view, who, w.doc, w.kind, w.key!);
        if (probeReverseInsert(on, view, me, w.doc, w.kind, before.fields))
          push("remove", both(w.key!)[0], before.fields ?? "{}", null);
      };
    }

    const named = namedBy(w);
    return () => {
      const after = readRow(on, view, me, w.doc, w.kind, w.key!);
      if (!after) return;
      const beforeObj = named(before.fields);
      const afterObj = named(after.fields);
      settle(on, who, { ...w, key: w.key! }, before.fields, after.fields, named);
      const undoOps = between(w.doc, afterObj, beforeObj);
      if (!undoOps.length) return;
      const redoOps = between(w.doc, beforeObj, afterObj);
      push("edit", both(w.key!)[0], JSON.stringify(undoOps), JSON.stringify(redoOps));
    };
  };
  s.recorded(undoRecorder);
}

/** Puts the undo ledger around an app's SQL: `sql` to pass to `app` / `members`, `serve(s)` to record and replay
 * writes, and convenience `undo`/`redo`/`undoAsync`/`redoAsync` helpers. */
export function undo(db: Database, sql: SQL = "", options: UndoOptions = {}) {
  checkMax(options.max ?? 50);
  forward(db)("catboat's undo table", () => {
    db.run(tables);
  });
  forward(db)("catboat's undo: whose a step was", () => {
    if (!has(db, "catboat_undo", "by")) db.run(`alter table catboat_undo add column by text`);
  });

  let server: Catboat | undefined;
  const requireServer = () => {
    if (!server) throw new Error("call undo.serve(s) first");
    return server;
  };
  const composed = (on: Database) => {
    const body = typeof sql === "string" ? sql : sql(on);
    return `${remade(body)}\n;\n${remade(rules, "undo.rules.sql")}`;
  };

  return {
    sql: composed,
    serve(s: Catboat) {
      server = s;
      attachUndo(s, options);
    },
    undo: (me: Who) => requireServer().write(me, { doc: "undo", kind: "the-undo", fields: { step: "undo" } }),
    redo: (me: Who) => requireServer().write(me, { doc: "undo", kind: "the-undo", fields: { step: "redo" } }),
    undoAsync: async (me: Who) => {
      const s = requireServer();
      try {
        return await s.writeAsync(me, { doc: "undo", kind: "the-undo", fields: { step: "undo" } });
      } finally {
        await pendingDrops.get(s);
      }
    },
    redoAsync: async (me: Who) => {
      const s = requireServer();
      try {
        return await s.writeAsync(me, { doc: "undo", kind: "the-undo", fields: { step: "redo" } });
      } finally {
        await pendingDrops.get(s);
      }
    },
  };
}
