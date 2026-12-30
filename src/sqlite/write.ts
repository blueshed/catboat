// A write on SQLite. (`docs/spec.md`, runtime 8.) It is given to the doc's view, whose triggers do it, with the app's own hooks
// run around it.
import type { Database } from "bun:sqlite";

import { runSync } from "../core/in-write.ts";
import { applyPatch, deepEqual } from "../core/patch.ts";
import { textsIn } from "../core/read.ts";
import {
  type Around,
  both,
  docKey,
  type DocTexts,
  type Invalidation,
  isAny,
  type Recorded,
  type SqliteDocStore,
  viewOf,
  type Watcher,
  type Who,
  type Writer,
} from "../core/store.ts";
import { isAppRefusal, logged, type Outcome, refusal, RevokedError, type Write } from "../core/write.ts";
import { askParts, viewIn } from "./ask.ts";
import type { ChangeTracker } from "./touched.ts";

const totalChanges = (db: Database) => db.query<{ n: number }, []>(`select total_changes() n`).get()!.n;

/** Write to a view. Answers how many rows were changed, in it and by its triggers. */
export function applyWrite(db: Database, view: string, me: Who, write: Write) {
  const before = totalChanges(db);
  runWrite(db, view, me, write);
  return totalChanges(db) - before;
}

function runWrite(db: Database, view: string, me: Who, { doc, kind, key, fields, patch }: Write) {
  if (key == null) {
    const add = db.query(`insert into ${view} (who, doc, kind, fields) values (?, ?, ?, ?)`);
    return void add.run(both(me)[0], doc, kind, JSON.stringify(fields ?? {}));
  }
  const isThing = `who in (?, ?) and doc = ? and kind = ? and key in (?, ?)`;
  const thing = [...both(me), doc, kind, ...both(key)] as const;

  if (patch != null) {
    type Found = { fields: string | null };
    const find = db.query<Found, (string | number)[]>(
      `select '' || json(fields) fields from ${view} where ${isThing} limit 1`,
    );
    const found = find.get(...thing);
    if (!found) return;
    const before = (found.fields ? (JSON.parse(found.fields) ?? {}) : {}) as Record<string, unknown>;
    const after = applyPatch(before, patch);
    if (!deepEqual(after, before))
      db.query(`update ${view} set fields = ? where ${isThing}`).run(JSON.stringify(after), ...thing);
  } else if (fields == null) db.query(`delete from ${view} where ${isThing}`).run(...thing);
  else
    db.query(`update ${view} set fields = json_patch(fields, ?) where ${isThing}`).run(
      JSON.stringify(fields),
      ...thing,
    );
}

/** What an app has run around each write (`arounds`), and what it has recorded with each (`recorders`). */
export type AppHooks = { arounds: Around[]; recorders: Recorded[] };
export const appHooksOf = new WeakMap<SqliteDocStore, AppHooks>();

/** Do a write inside the app's hooks. `apply` makes it, and answers whether it changed anything: if so, what the recorders
 * answered is run. */
function runWithHooks(db: Database, me: Who, write: Write, { arounds, recorders }: AppHooks, apply: () => boolean) {
  const record = () => {
    const afters = recorders.map((recorder) => recorder(me, write, db));
    if (apply()) for (const after of afters) after?.();
  };
  // a transaction only if something is recorded, as a trigger's own `raise(rollback, …)` loses its words inside one
  const isAtomic = recorders.length && !db.inTransaction;
  const innermost = () => (isAtomic ? db.transaction(record)() : record());
  arounds.reduce<() => void>((inner, around) => () => around(me, write, inner, db), innermost)();
}

/** Do a write from inside one of the store's own hooks, with every hook but that one, which would otherwise hear itself.
 * `catboat/undo` does. Answers how many rows were changed. */
export function applyWithHooks(
  store: SqliteDocStore,
  db: Database,
  me: Who,
  msg: Write,
  skipAround?: Around,
  skipRecorder?: Recorded,
): number {
  const view = viewIn(db, msg.doc);
  if (!view) return 0;
  const { arounds, recorders } = appHooksOf.get(store)!;
  const others = {
    arounds: arounds.filter((f) => f !== skipAround),
    recorders: recorders.filter((f) => f !== skipRecorder),
  };
  let rows = 0;
  runWithHooks(db, me, msg, others, () => (rows = applyWrite(db, view, me, msg)) > 0);
  return rows;
}

/** Refuse a write if its sender's link was taken away, or given to somebody else, since it was sent. */
export function checkStillAllowed(writer: Writer | undefined, me: Who) {
  if (!writer?.who) return;
  const now = writer.who();
  // an answer that has to be waited for can't be had in time, and so allows nothing
  if (now instanceof Promise || String(now) !== String(me)) throw new RevokedError();
}

/** Say to whoever is writing that the write is kept. It is, so what fails here isn't a failure of the write. */
export function sayKept(writer: Writer | undefined) {
  try {
    if (writer?.renew) runSync(writer.renew());
  } catch (e) {
    logged("a page couldn't be given its new link:", e);
  }
}

/** Do one write to a doc, and read it before and after if its writer asked for that (`reads`). Nothing here waits, so nothing else can
 * be written between. `was` is the database that `db` is a copy of, if it is one: it
 * holds the same, and has its queries ready. A refusal in the app's own words is an answer. Anything else that goes wrong is thrown. */
export function executeWrite(
  db: Database,
  tracker: ChangeTracker,
  me: Who,
  write: Write,
  hooks: AppHooks,
  { reads }: Writer = {},
  was = { db, tracker },
): Outcome {
  const asked = { who: both(me)[0], doc: write.doc };
  const read = (from: Database, tracker: ChangeTracker): DocTexts | undefined => {
    try {
      const view = viewOf(write.doc);
      const parts = tracker.parts(view);
      const texts = askParts(from, view, parts, [...parts.keys()], [asked]).get(docKey(asked.who, asked.doc));
      return { said: textsIn(texts, parts.length), at: tracker.at() };
    } catch {
      return; // its view fails, which is said as it is told
    }
  };
  const last = reads?.last;
  const isKnown = last && was.tracker.isStill(was.tracker.parts(viewOf(write.doc)), last.at);
  const before = isKnown ? { said: last.said } : reads && read(was.db, was.tracker);
  const outcome = makeWrite(db, tracker, me, write, hooks);
  if (!reads || "no" in outcome || !outcome.wrote) return outcome;
  // where the views may be others now, what the first tracker knows is of those before
  const after = read(db, outcome.wrote.whole ? tracker : was.tracker);
  return { ...outcome, across: { ...asked, before, after } };
}

function makeWrite(db: Database, tracker: ChangeTracker, me: Who, write: Write, hooks: AppHooks): Outcome {
  const view = viewIn(db, write.doc);
  tracker.startWrite();
  let isWritten = false;
  const apply = () => {
    const rows = view ? applyWrite(db, view, me, write) : 0;
    isWritten = rows > 0 && tracker.endWrite(rows).length > 0;
    return isWritten;
  };
  try {
    runWithHooks(db, me, write, view ? hooks : { ...hooks, recorders: [] }, apply);
  } catch (e) {
    const hasNoTrigger = /^cannot modify doc_\w+ because it is a view$/.test((e as Error).message);
    if (hasNoTrigger) return { wrote: null };
    if (isAppRefusal(e)) return { no: refusal(e) };
    throw e;
  }
  return { wrote: isWritten ? tracker.takeChanges() : null };
}

/** Do something to the store that isn't a write to a doc. Answers what `work` did, and what was written. */
export function executeWork<T>(db: Database, tracker: ChangeTracker, work: (db: Database) => T) {
  tracker.startWrite();
  const before = totalChanges(db);
  const value = work(db);
  if (value != null && typeof (value as { then?: unknown }).then === "function")
    throw new Error("mutate() must be synchronous");
  const rows = totalChanges(db) - before;
  if (rows > 0) tracker.endWrite(rows); // for what it notes, which `takeChanges` then answers
  return { value, wrote: tracker.takeChanges() };
}

/** Say in the store that somebody has a page open, or no longer has. */
export const markPresent = (db: Database, who: Who, isHere: boolean) =>
  void db.run(
    isHere ? `insert or ignore into catboat_present (who) values (?)` : `delete from catboat_present where who = ?`,
    [who],
  );

// Tells everyone watching a store on SQLite of each write, once it is kept.

export function createWatchers() {
  const all = new Set<Watcher>();
  return {
    /** Answers a function that stops watching. */
    watch: (watcher: Watcher) => {
      all.add(watcher);
      return () => void all.delete(watcher);
    },
    notify: (what: Invalidation, skip?: Watcher) => {
      if (!isAny(what)) return;
      const tables = what.whole || what.blind ? ["*"] : what.tables;
      for (const watcher of [...all]) {
        // one told before it may have stopped this one
        if (!all.has(watcher) || watcher === skip) continue;
        void Promise.try(watcher, tables, what).catch((e: Error) => console.error("store watcher failed:", e.message));
      }
    },
  };
}
