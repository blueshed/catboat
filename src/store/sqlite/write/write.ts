// The write on SQLite (docs/spec.md, runtime 8): given to the doc's view, whose triggers answer it, with what the app does
// around it and records; and which tables it changed.
import type { Database } from "bun:sqlite";

import { applyPatch, deepEqual } from "../../patch.ts";
import { type Around, both, type Recorded, type SqliteDocStore, type Who, type Writer } from "../../store.ts";
import { isAppRefusal, type Outcome, refusal, RevokedError, type Write } from "../../write.ts";
import { viewIn } from "../read/view.ts";
import type { Touched } from "./touched.ts";

const totalChanges = (db: Database) => db.query<{ n: number }, []>(`select total_changes() n`).get()!.n;

/** Execute one doc write against `view` and return `total_changes()` delta. */
export function applyWrite(db: Database, view: string, me: Who, { doc, kind, key, fields, patch }: Write) {
  const keys = both(key ?? "");
  const at = `who in (?, ?) and doc = ? and kind = ? and key in (?, ?)`;
  const n = totalChanges(db);
  if (patch != null) {
    const row = db
      .query<{ fields: string | null }, [Who, Who, string, string, string | number, string]>(
        `select '' || json(fields) fields from ${view} where ${at} limit 1`,
      )
      .get(...both(me), doc, kind, ...keys);
    if (!row) return 0;
    const current = (row.fields ? (JSON.parse(row.fields) ?? {}) : {}) as Record<string, unknown>;
    const next = applyPatch(current, patch);
    if (deepEqual(next, current)) return 0;
    db.query(`update ${view} set fields = ? where ${at}`).run(JSON.stringify(next), ...both(me), doc, kind, ...keys);
    return totalChanges(db) - n;
  }
  const json = JSON.stringify(fields ?? {});
  if (key == null)
    db.query(`insert into ${view} (who, doc, kind, fields) values (?, ?, ?, ?)`).run(both(me)[0], doc, kind, json);
  else if (fields == null) db.query(`delete from ${view} where ${at}`).run(...both(me), doc, kind, ...keys);
  else
    db.query(`update ${view} set fields = json_patch(fields, ?) where ${at}`).run(
      json,
      ...both(me),
      doc,
      kind,
      ...keys,
    );
  return totalChanges(db) - n;
}

/** What an app does around a write, and records with it. */
export type Hooks = { arounds: Around[]; recorders: Recorded[] };
export const storeHooks = new WeakMap<SqliteDocStore, Hooks>();

/** Do a write (`apply` answers whether it wrote) with what is done around it, and what is recorded once it wrote. */
function hooked(db: Database, me: Who, msg: Write, { arounds, recorders }: Hooks, apply: () => boolean) {
  const step = () => {
    const done = recorders.map((f) => f(me, msg, db));
    if (apply()) for (const f of done) f?.();
  };
  // a transaction of its own only where something is recorded: in one, a trigger's `raise(rollback, …)` loses its words
  const run = () => (recorders.length && !db.inTransaction ? db.transaction(step)() : step());
  arounds.reduce<() => void>((inner, f) => () => f(me, msg, inner, db), run)();
}

/** Do a write again from inside one of the store's own hooks (`catboat/undo`), without that hook: it would hear itself. */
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
  const { arounds, recorders } = storeHooks.get(store)!;
  let rows = 0;
  const others = {
    arounds: arounds.filter((f) => f !== skipAround),
    recorders: recorders.filter((f) => f !== skipRecorder),
  };
  hooked(db, me, msg, others, () => (rows = applyWrite(db, view, me, msg)) > 0);
  return rows;
}

/** Refuse a write whose link has come to be another's, or nobody's, since it was sent. It is asked in the write's own moment: an
 * answer that would come later is nobody's. */
export function stillTheirs(writer: Writer | undefined, me: Who) {
  if (!writer) return;
  const now = writer.who();
  if (now instanceof Promise || String(now) !== String(me)) throw new RevokedError();
}

/** One write through its doc's view. Only what the app itself refuses is answered so; anything else that fails is thrown. */
export function executeWrite(db: Database, since: Touched, me: Who, msg: Write, its: Hooks): Outcome {
  const view = viewIn(db, msg.doc);
  since.drain();
  let wrote = false;
  const apply = () => {
    const rows = view ? applyWrite(db, view, me, msg) : 0;
    return (wrote = rows > 0 && since.written(rows).length > 0);
  };
  try {
    hooked(db, me, msg, view ? its : { ...its, recorders: [] }, apply);
  } catch (e) {
    // a view with no trigger for it can't be written so
    if (/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message)) return { wrote: null };
    if (isAppRefusal(e)) return { no: refusal(e) };
    throw e;
  }
  // one that wrote nothing leaves what was written before it for whoever asks next
  return { wrote: wrote ? since.take() : null };
}

/** Do something else to the store, and answer it with what it wrote. */
export function executeWork<T>(db: Database, since: Touched, work: (db: Database) => T) {
  since.drain();
  const before = totalChanges(db);
  const value = work(db);
  if (value != null && typeof (value as { then?: unknown }).then === "function")
    throw new Error("mutate() must be synchronous");
  const rows = totalChanges(db) - before;
  if (rows > 0) since.written(rows);
  return { value, wrote: since.take() };
}

/** Say in the store who has a page open. */
export const markPresent = (db: Database, who: Who, here: boolean) =>
  void db.run(
    here ? `insert or ignore into catboat_present (who) values (?)` : `delete from catboat_present where who = ?`,
    [who],
  );
