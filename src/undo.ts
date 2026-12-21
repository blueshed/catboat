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
  viewIn,
} from "./store.ts";
import rules from "./undo.rules.sql" with { type: "text" };
import tables from "./undo.sql" with { type: "text" };

export type UndoOptions = {
  /** Max undo/redo entries kept per member (default: 50). */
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
const DEFAULT_SKIP = ["undo", "trail", "assemblies", "code", "members", "credentials", "needs"];

const optionsByServer = new WeakMap<Catboat, UndoOptions>();
const pendingDrops = new WeakMap<Catboat, Promise<unknown>>();
/** Return the resolved `UndoOptions` attached to `s` so Preview copies mirror the live app's config. */
export const undoOptionsOf = (s: Catboat) => optionsByServer.get(s);

function checkMax(max: number) {
  if (!Number.isInteger(max) || max < 1) throw new Error("undo max is a whole number above zero");
  return max;
}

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
      { id: number; who: string; kind: string; key: string | number },
      [string, string, string, string | number, string]
    >(
      `select id, who, kind, key from catboat_undo
       where doc = ? and op <> 'remove' and not (who in (select value from json_each(?)) and kind = ? and key in (?, ?))`,
    )
    .all(doc, among(all), kind, ...keys);
  for (const r of rows) {
    if (!readRow(on, view, r.who, doc, r.kind, r.key)) on.run(`delete from catboat_undo where id = ?`, [r.id]);
  }
}

const whoKey = (me: Who) => String(both(me)[0]);
const parseFields = (raw: string | null) => JSON.parse(raw ?? "{}") as Record<string, unknown>;

/** What of a thing its writer says, to tell whether it is still as they left it: a cell's formula, or its value, its type
 * and who may read it, and not when it was set nor what its formula gives, which change with no one changing it. */
function saidOf(doc: string, raw: string | null) {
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
      const drop: Promise<void> = s.store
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
    const { step, by } = w.fields as { step?: unknown; by?: unknown };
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
            .query<Entry, [Who, string, number]>(
              `select u.*, o.by whose from catboat_undo_of o join catboat_undo u on u.id = o.id
               where o.who in (?, ?) and o.undone = ? order by ${isUndo ? "o.id desc" : "o.id asc"} limit 1`,
            )
            .get(...both(me), isUndo ? 0 : 1);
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
          // asked for by whose it was: one an agent, or the member, has written since is not taken in its place
          if (by !== undefined && by !== entry.whose)
            throw new No(
              `${entry.whose == null ? "your own" : `${entry.whose}'s`} change comes first now: press ${isUndo ? "Undo" : "Redo"} again if you mean it`,
            );
          entryId = entry.id;
          break;
        }
        const curEntry = entry;
        const targetView = viewIn(on, curEntry.doc);
        if (!targetView) throw new SpentError(`that couldn't be ${verb}`);
        const runTarget = (msg: Write) => {
          let delta: number;
          try {
            delta = applyWithHooks(s.store, on, me, msg, undoAround, undoRecorder);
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
          runTarget({ doc: curEntry.doc, kind: curEntry.kind, key: curEntry.key, patch });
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
            on.run(`update catboat_undo set undo_data = ? where id = ?`, [snapshot, curEntry.id]);
            if (String(createdKey) !== String(curEntry.key)) {
              const whos = among(kin(on, who).all);
              const oldKeys = both(curEntry.key);
              const newKey = both(createdKey)[0];
              if (curEntry.op === "remove")
                on.run(
                  `update catboat_undo set key = ?
                   where who in (select value from json_each(?)) and doc = ? and kind = ? and key in (?, ?) and id <= ?
                     and id > coalesce((select max(id) from catboat_undo
                       where who in (select value from json_each(?)) and doc = ? and kind = ? and key in (?, ?) and op = 'remove' and id < ?), 0)`,
                  [
                    newKey,
                    whos,
                    curEntry.doc,
                    curEntry.kind,
                    ...oldKeys,
                    curEntry.id,
                    whos,
                    curEntry.doc,
                    curEntry.kind,
                    ...oldKeys,
                    curEntry.id,
                  ],
                );
              else
                on.run(
                  `update catboat_undo set key = ?
                   where who in (select value from json_each(?)) and doc = ? and kind = ? and key in (?, ?) and id >= ?
                     and id < coalesce((select min(id) from catboat_undo
                       where who in (select value from json_each(?)) and doc = ? and kind = ? and key in (?, ?) and op = 'add' and id > ?), 9223372036854775807)`,
                  [
                    newKey,
                    whos,
                    curEntry.doc,
                    curEntry.kind,
                    ...oldKeys,
                    curEntry.id,
                    whos,
                    curEntry.doc,
                    curEntry.kind,
                    ...oldKeys,
                    curEntry.id,
                  ],
                );
            }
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
    if (w.doc === "members" && w.key != null && w.fields == null && w.patch == null) {
      if (w.kind === "a-member") {
        const linkWhos = on
          .query<{ id: number }, [string | number, string]>(`select id from catboat_link where member in (?, ?)`)
          .all(...both(w.key))
          .map((r) => `agent/${r.id}`);
        const memberWho = String(both(w.key)[0]);
        return () => {
          on.run(`delete from catboat_undo where who = ?`, [memberWho]);
          for (const lw of linkWhos) on.run(`delete from catboat_undo where who = ?`, [lw]);
        };
      }
      if (w.kind === "a-link") {
        // what an agent did can be taken back once its link is gone: its member has its steps, under its name
        const linkWho = `agent/${w.key}`;
        const { member } = kin(on, linkWho);
        const { label } = on
          .query<{ label: string }, [string]>(`select label from catboat_link where 'agent/' || id = ?`)
          .get(linkWho) ?? { label: null };
        return () => {
          on.run(`update catboat_undo set who = ?, by = ? where who = ?`, [member, label, linkWho]);
        };
      }
    }
    if (skipped.has(w.doc.split("/")[0]!)) return;
    const view = viewOf(w.doc);
    const who = whoKey(me);
    const push = (op: Entry["op"], key: string | number, undoData: string | null, redoData: string | null) => {
      // a member's own write ends what they could redo, their agents' too; an agent's, its own alone
      const { member, all } = kin(on, who);
      on.run(`delete from catboat_undo where who in (select value from json_each(?)) and undone = 1`, [
        among(who === member ? all : [who]),
      ]);
      on.run(`insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data) values (?, ?, ?, ?, ?, ?, ?)`, [
        who,
        w.doc,
        w.kind,
        key,
        op,
        undoData,
        redoData,
      ]);
      on.run(
        `delete from catboat_undo where id in (select id from catboat_undo where who = ? and undone = 0 order by id desc limit -1 offset ?)`,
        [who, max],
      );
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

    // what the write said is what is undone: a field its doc's triggers set from it (a time it was set, a result) is
    // set again from what is undone, and is no reason to refuse a redo
    const said = w.patch
      ? w.patch.flatMap((op) => [op.path, ...("from" in op ? [op.from] : [])].map((path) => parsePointer(path)[0]))
      : Object.keys(w.fields as Record<string, unknown>);
    // a cell's value and its formula are one: a formula sets the value, so the value it had is kept with it
    if (w.doc === "cells" && said.some((k) => k === "formula" || k === "json")) said.push("formula", "json");
    const named = (fields: string | null) =>
      said.includes(undefined)
        ? parseFields(fields)
        : Object.fromEntries(Object.entries(parseFields(fields)).filter(([k]) => said.includes(k)));
    return () => {
      const after = readRow(on, view, me, w.doc, w.kind, w.key!);
      if (!after) return;
      const beforeObj = named(before.fields);
      const afterObj = named(after.fields);
      const undoOps = guardedPatch(afterObj, beforeObj);
      if (!undoOps.length) return;
      const redoOps = guardedPatch(beforeObj, afterObj);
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
