// Undo and redo. With each write, what it takes to undo it is kept in the same transaction (`changes/keep.ts`). A write to the doc
// `undo`, `{"step": "undo"}` or `{"step": "redo"}`, then undoes the last change, or redoes the next (`changes/undo-or-redo.ts`), by
// writing to the app's own docs as the member who asked. The rules of what can be undone are in `changes/rules.ts`.
//
//   const u = undo(db, sql);
//   const { s } = app(db, u.sql, { root });
//   u.serve(s);
//
// All of that is written once, for both databases. Here is what SQLite needs, and PostgreSQL's is `postgres/undo.ts`.
import type { Database } from "bun:sqlite";

import { onCopy } from "../../../runtime/feature.ts";
import type { Catboat } from "../../../runtime/loop.ts";
import { type InWrite, runSync, waitFor } from "../../../store/in-write.ts";
import { has, migrations } from "../../../store/sqlite/migrations.ts";
import { recordedBy, sqliteInWrite } from "../../../store/sqlite/write/in-write.ts";
import { applyWithHooks } from "../../../store/sqlite/write/write.ts";
import {
  type Around,
  isLocalDocStore,
  madeAround,
  type MaybePromise,
  type SQL,
  type SqliteDocStore,
  type Who,
} from "../../../store/store.ts";
import { type Write } from "../../../store/write.ts";
import { OWN_DOCS } from "../catboat-docs.ts";
import { keepChange, type UndoLimits } from "./changes/keep.ts";
import type { UndoStore } from "./changes/removed-things.ts";
import { type Again, aroundWrite } from "./changes/undo-or-redo.ts";
import rules from "./undo.rules.sql" with { type: "text" };
import tables from "./undo.sql" with { type: "text" };

export type { UndoStore };
export type UndoOptions = {
  /** The most changes kept for a member and their agents, together (default: 50). */
  max?: number;
  /** Docs whose changes can't be undone, by the first part of their names. */
  skip?: Iterable<string>;
};

/** catboat's own docs that can't be undone. */
const NEVER_UNDONE = Object.keys(OWN_DOCS).filter((doc) => !OWN_DOCS[doc]!.undone);

const limitsOf = new WeakMap<Catboat, UndoLimits>();
/** The limits of undo in an app. */
export const undoOptionsOf = (s: Catboat) => limitsOf.get(s);

/** Check the options of an app's undo, and note its limits. */
export function undoBy(s: Catboat, { max = 50, skip = [] }: UndoOptions) {
  if (!Number.isInteger(max) || max < 1) throw new Error("undo max is a whole number above zero");
  const limits: UndoLimits = { max, skip: new Set([...NEVER_UNDONE, ...skip]) };
  limitsOf.set(s, limits);
  return limits;
}

/** The two parts of undo, on either database. `around` runs around each write, and does what one to the doc `undo` asks. `keeping` keeps
 * what undoes any other write, and is a `WriteHook`: it runs before the write, and answers what runs after. */
export const undoing = (store: UndoStore, limits: UndoLimits) => ({
  around: (t: InWrite, me: Who, w: Write, run: () => MaybePromise<void>, again: Again) =>
    aroundWrite(store, t, me, w, run, again),
  keeping: (t: InWrite, me: Who, w: Write) => keepChange(store, limits, t, me, w),
});

/** What undo asks of SQLite in its own way. */
const undoStoreOn = (s: Catboat, store: SqliteDocStore): UndoStore => ({
  gone: (t, _doc, changes) => changes.filter((change) => !runSync(waitFor(t.thing(change.who, change)))),
  drop(ids) {
    const drop = (db: Database) =>
      void db.run(`delete from catboat_undo where id in (select value from json_each(?))`, [JSON.stringify(ids)]);
    if (isLocalDocStore(store)) {
      drop(store.db);
      queueMicrotask(() => void s.changed());
      return;
    }
    // if this fails, they are found outdated again the next time
    void Promise.allSettled([store.mutate(drop)]);
  },
});

/** Begin undo in an app whose store has its table, and in each copy of the app. */
export function attachUndo(s: Catboat, options: UndoOptions = {}) {
  const store = s.store as SqliteDocStore;
  const limits = undoBy(s, options);
  const { around, keeping } = undoing(undoStoreOn(s, store), limits);

  const recorder = recordedBy(keeping);
  const hook: Around = (me, w, run, on) => {
    // the write that undoes something goes through the app's other hooks, and not these two again
    const again: Again = (who, write) => {
      try {
        return applyWithHooks(store, on, who, write, hook, recorder) > 0;
      } catch (e) {
        // the doc has no trigger for such a write, so nothing changed
        if (/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message)) return false;
        throw e;
      }
    };
    return runSync(around(sqliteInWrite(on), me, w, run, again));
  };
  s.around(hook);
  s.recorded(recorder);
  onCopy(s, (copy) => attachUndo(copy, limits));
}

/** Put undo around an app's SQL. Give `sql` to `app()` in its place, and call `serve(s)` before the app is served. */
export function undo(db: Database, sql: SQL = "", options: UndoOptions = {}) {
  const runOnce = migrations(db);
  runOnce("catboat's undo table", tables);
  runOnce("catboat's undo: whose a step was", () => {
    if (!has(db, "catboat_undo", "by")) db.run(`alter table catboat_undo add column by text`);
  });
  return {
    sql: madeAround(sql, (on: Database) => `${typeof sql === "string" ? sql : sql(on)}\n;\n${rules}`),
    serve: (s: Catboat) => attachUndo(s, options),
  };
}
