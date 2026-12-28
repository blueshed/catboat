// Undo and redo: each write that can be taken back is kept as a step, with what takes it back and what does it again,
// in the same transaction. A step is taken by a write to the `undo` doc (`{"step": "undo" | "redo"}`), and goes through
// the app's own docs, as its member: what they may not do, it doesn't.
// `undo(db, sql)` puts `catboat_undo` before the app's own SQL and `doc_undo` after; `serve(s)` keeps the steps, and
// takes them. What a step says and the rules it is taken by are in `src/features/history/undo/steps/step-rules.ts`; how one is kept is in
// `src/features/history/undo/steps/keep-step.ts`, and how one is taken in `src/features/history/undo/steps/take-step.ts`. What it asks of PostgreSQL is in `postgres-extras.ts`.
import type { Database } from "bun:sqlite";

import type { Catboat } from "../../../runtime/loop.ts";
import { type InWrite, runSync, waitFor } from "../../../store/in-write.ts";
import { has, migrations } from "../../../store/sqlite/migrations.ts";
import { recordedBy, sqliteInWrite } from "../../../store/sqlite/write/in-write.ts";
import { applyWithHooks } from "../../../store/sqlite/write/write.ts";
import {
  type Around,
  isLocalDocStore,
  type MaybePromise,
  type SQL,
  type SqliteDocStore,
  type Who,
} from "../../../store/store.ts";
import { type Write } from "../../../store/write.ts";
import { OWN_DOCS } from "../catboat-docs.ts";
import { keeping } from "./steps/keep-step.ts";
import type { UndoStore } from "./steps/spent-steps.ts";
import { type Again, around } from "./steps/take-step.ts";
import rules from "./undo.rules.sql" with { type: "text" };
import tables from "./undo.sql" with { type: "text" };

export type { UndoStore };
export type UndoOptions = {
  /** Max undo/redo entries kept for a member and their agents, together (default: 50). */
  max?: number;
  /** Doc root names excluded from undo history (`"undo"` is always excluded). */
  skip?: Iterable<string>;
};

/** Those of catboat's own docs that are never undone. */
const SKIPPED = Object.keys(OWN_DOCS).filter((doc) => !OWN_DOCS[doc]!.undone);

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

/** Keep an app's steps, and take them, on whichever database: what is done around a write, and what is kept with it. */
export function undoing(store: UndoStore, { max, skip }: ReturnType<typeof undoBy>) {
  return {
    around: (t: InWrite, me: Who, w: Write, run: () => MaybePromise<void>, again: Again) =>
      around(store, t, me, w, run, again),
    keeping: (t: InWrite, me: Who, w: Write) => keeping(store, { max, skip }, t, me, w),
  };
}

/** Keep an app's steps, and take them. */
export function attachUndo(s: Catboat, options: UndoOptions = {}) {
  const store = s.store as SqliteDocStore;
  const { around, keeping } = undoing(
    {
      gone: (t, _doc, steps) => steps.filter((step) => !runSync(waitFor(t.thing(step.who, step)))),
      drop(ids) {
        const gone = (db: Database) =>
          void db.run(`delete from catboat_undo where id in (select value from json_each(?))`, [JSON.stringify(ids)]);
        if (isLocalDocStore(store)) {
          gone(store.db);
          queueMicrotask(() => void s.changed());
        }
        // one that couldn't be dropped is found over again when it is next come to
        else void Promise.allSettled([store.mutate(gone)]);
      },
    },
    undoBy(s, options),
  );
  const taking: Around = (me, w, run, on) =>
    runSync(
      around(sqliteInWrite(on), me, w, run, (who, again) => {
        try {
          return applyWithHooks(store, on, who, again, taking, kept) > 0;
        } catch (e) {
          if (/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message)) return false;
          throw e;
        }
      }),
    );
  const kept = recordedBy(keeping);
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
