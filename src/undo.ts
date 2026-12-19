// Per-member undo/redo ledger (todo 300): records reversible edits as precondition-guarded RFC 6902 patches
// (`catboat/patch`) and replays them through the app's own doc triggers inside the same transaction.
// `undo(db, sql)` puts `catboat_undo` before the app's own SQL and `doc_undo` after; `serve(s)` records writes and
// handles `doc: "undo"` writes (`{"step": "undo" | "redo"}`).
import type { Database } from "bun:sqlite";

import { both, type Catboat, No, viewOf, type Who, type Write } from "./catboat.ts";
import { forward } from "./forward.ts";
import type { SQL } from "./members.ts";
import { deepEqual, diffPatch, guardedPatch, parsePointer, type PatchOp } from "./patch.ts";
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
};

const DEFAULT_SKIP = ["undo", "trail", "assemblies", "code", "members"];

const optionsByServer = new WeakMap<Catboat, UndoOptions>();
const pendingDrops = new WeakMap<Catboat, Promise<unknown>>();
/** Return the resolved `UndoOptions` attached to `s` so Preview copies mirror the live app's config. */
export const undoOptionsOf = (s: Catboat) => optionsByServer.get(s);

function checkMax(max: number) {
  if (!Number.isInteger(max) || max < 1) throw new Error("undo max is a whole number above zero");
  return max;
}

/** Whether `view` has an `instead of <event>` trigger that may handle `kind` (header checked before `begin`). */
function canReverse(on: Database, view: string, event: "insert" | "update" | "delete", kind: string): boolean {
  const triggers = on
    .query<{ sql: string }, [string]>(
      `select sql from sqlite_master where type = 'trigger' and tbl_name = ? and sql is not null`,
    )
    .all(view);
  const re = new RegExp(`\\binstead\\s+of\\s+${event}\\b`, "i");
  for (const { sql } of triggers) {
    const head = sql.split(/\bbegin\b/i)[0]!;
    if (!re.test(head)) continue;
    const mentions = [...head.matchAll(/\b(?:new|old)\.kind\s*(?:=\s*'([^']*)'|in\s*\(([^)]*)\))/gi)];
    if (!mentions.length) return true;
    for (const m of mentions) {
      if (m[1] === kind) return true;
      if (m[2] && [...m[2].matchAll(/'([^']*)'/g)].some((x) => x[1] === kind)) return true;
    }
  }
  return false;
}

const whoKey = (me: Who) => String(both(me)[0]);
const parseFields = (raw: string | null) => JSON.parse(raw ?? "{}") as Record<string, unknown>;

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

  const undoAround: Around = (me, w, run, on) => {
    if (w.doc !== "undo") return run();
    const who = whoKey(me);
    if (w.kind !== "the-undo" || w.patch != null || w.fields == null || (w.key != null && String(w.key) !== who))
      return;
    const step = (w.fields as { step?: unknown }).step;
    if (step !== "undo" && step !== "redo") throw new No('write {"step": "undo"} or {"step": "redo"} to undo');
    const isUndo = step === "undo";
    const entry = on
      .query<Entry, [string, number]>(
        `select * from catboat_undo where who = ? and undone = ? order by ${isUndo ? "id desc" : "id asc"} limit 1`,
      )
      .get(who, isUndo ? 0 : 1);
    if (!entry) throw new No(isUndo ? "nothing to undo" : "nothing to redo");

    try {
      on.transaction(() => {
        const verb = isUndo ? "undone" : "redone";
        const targetView = viewIn(on, entry.doc);
        if (!targetView) throw new No(`that couldn't be ${verb}`);
        const runTarget = (msg: Write) => {
          let delta: number;
          try {
            delta = applyWithHooks(s.store, on, me, msg, undoAround, undoRecorder);
          } catch (e) {
            if (/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message))
              throw new No(`that couldn't be ${verb}`, { cause: e });
            throw e;
          }
          if (delta === 0) throw new No(`that couldn't be ${verb}`);
        };

        if (entry.op === "edit") {
          const cur = readRow(on, targetView, me, entry.doc, entry.kind, entry.key);
          if (!cur) throw new No("it changed since you read it");
          const curObj = parseFields(cur.fields);
          const patch = JSON.parse(isUndo ? entry.undo_data! : entry.redo_data!) as PatchOp[];
          const tested = new Set(patch.filter((op) => op.op === "test").map((op) => op.path));
          for (const op of patch) {
            if (op.op === "add" && !tested.has(op.path) && Object.hasOwn(curObj, parsePointer(op.path)[0]!))
              throw new No("it changed since you read it");
          }
          runTarget({ doc: entry.doc, kind: entry.kind, key: entry.key, patch });
        } else if ((entry.op === "add" && isUndo) || (entry.op === "remove" && !isUndo)) {
          const cur = readRow(on, targetView, me, entry.doc, entry.kind, entry.key);
          if (!cur || !deepEqual(parseFields(cur.fields), parseFields(entry.undo_data)))
            throw new No("it changed since you read it");
          runTarget({ doc: entry.doc, kind: entry.kind, key: entry.key, fields: null });
        } else {
          const before = new Set(allKeys(on, targetView, me, entry.doc, entry.kind).map(String));
          runTarget({
            doc: entry.doc,
            kind: entry.kind,
            fields: parseFields(entry.op === "add" ? entry.redo_data : entry.undo_data),
          });
          const added = allKeys(on, targetView, me, entry.doc, entry.kind).filter((k) => !before.has(String(k)));
          if (added.length === 1) {
            const createdKey = added[0]!;
            const created = readRow(on, targetView, me, entry.doc, entry.kind, createdKey);
            let snapshot = created?.fields ?? "{}";
            if (entry.op === "remove") {
              const rest = diffPatch(parseFields(created?.fields ?? "{}"), parseFields(entry.undo_data));
              if (rest.length) {
                on.run(`savepoint catboat_undo_restore`);
                try {
                  applyWrite(on, targetView, me, { doc: entry.doc, kind: entry.kind, key: createdKey, patch: rest });
                  const after = readRow(on, targetView, me, entry.doc, entry.kind, createdKey);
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
            on.run(`update catboat_undo set undo_data = ? where id = ?`, [snapshot, entry.id]);
            if (String(createdKey) !== String(entry.key)) {
              const oldKeys = both(entry.key);
              const newKey = both(createdKey)[0];
              if (entry.op === "remove")
                on.run(
                  `update catboat_undo set key = ?
                   where who = ? and doc = ? and kind = ? and key in (?, ?) and id <= ?
                     and id > coalesce((select max(id) from catboat_undo
                       where who = ? and doc = ? and kind = ? and key in (?, ?) and op = 'remove' and id < ?), 0)`,
                  [
                    newKey,
                    who,
                    entry.doc,
                    entry.kind,
                    ...oldKeys,
                    entry.id,
                    who,
                    entry.doc,
                    entry.kind,
                    ...oldKeys,
                    entry.id,
                  ],
                );
              else
                on.run(
                  `update catboat_undo set key = ?
                   where who = ? and doc = ? and kind = ? and key in (?, ?) and id >= ?
                     and id < coalesce((select min(id) from catboat_undo
                       where who = ? and doc = ? and kind = ? and key in (?, ?) and op = 'add' and id > ?), 9223372036854775807)`,
                  [
                    newKey,
                    who,
                    entry.doc,
                    entry.kind,
                    ...oldKeys,
                    entry.id,
                    who,
                    entry.doc,
                    entry.kind,
                    ...oldKeys,
                    entry.id,
                  ],
                );
            }
          }
        }
        run();
      })();
    } catch (e) {
      if (!isAppRefusal(e)) throw e;
      if (isLocalDocStore(s.store)) {
        on.run(`delete from catboat_undo where id = ?`, [entry.id]);
        queueMicrotask(() => s.changed());
      } else {
        const cleanup = () => {
          if (pendingDrops.get(s) === drop) pendingDrops.delete(s);
        };
        const drop: Promise<void> = s.store
          .mutate((db) => {
            db.run(`delete from catboat_undo where id = ?`, [entry.id]);
          })
          .then(cleanup, cleanup);
        pendingDrops.set(s, drop);
      }
      throw new No(`that can't be ${isUndo ? "undone" : "redone"} any more`, { cause: e });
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
        const linkWho = `agent/${w.key}`;
        return () => {
          on.run(`delete from catboat_undo where who = ?`, [linkWho]);
        };
      }
    }
    if (skipped.has(w.doc.split("/")[0]!)) return;
    const view = viewOf(w.doc);
    const who = whoKey(me);
    const push = (op: Entry["op"], key: string | number, undoData: string | null, redoData: string | null) => {
      on.run(`delete from catboat_undo where who = ? and undone = 1`, [who]);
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
      if (!canReverse(on, view, "delete", w.kind)) return;
      const before = new Set(allKeys(on, view, me, w.doc, w.kind).map(String));
      return () => {
        const added = allKeys(on, view, me, w.doc, w.kind).filter((k) => !before.has(String(k)));
        if (added.length !== 1) return;
        const key = added[0]!;
        const row = readRow(on, view, me, w.doc, w.kind, key);
        push("add", both(key)[0], row?.fields ?? "{}", JSON.stringify(w.fields ?? {}));
      };
    }

    const before = readRow(on, view, me, w.doc, w.kind, w.key);
    if (!before) return;
    if (w.fields == null && w.patch == null) {
      const reversible = canReverse(on, view, "insert", w.kind);
      return () => {
        if (readRow(on, view, me, w.doc, w.kind, w.key!)) return;
        const key = both(w.key!);
        on.run(`delete from catboat_undo where who <> ? and doc = ? and kind = ? and key in (?, ?)`, [
          who,
          w.doc,
          w.kind,
          ...key,
        ]);
        if (reversible) push("remove", key[0], before.fields ?? "{}", null);
      };
    }

    if (!canReverse(on, view, "update", w.kind)) return;
    return () => {
      const after = readRow(on, view, me, w.doc, w.kind, w.key!);
      if (!after) return;
      const beforeObj = parseFields(before.fields);
      const afterObj = parseFields(after.fields);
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
