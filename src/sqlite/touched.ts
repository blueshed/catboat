// Which tables have been written, and so which docs may be different. A trigger on each table notes that it was written. The
// triggers are temporary: they belong to this connection, and are never kept in the store.
//
// No trigger notes a change to the store's shape, or a write by another connection. SQLite counts those (`schema_version`,
// `data_version`), and after either one, any doc may be different.
import type { Database } from "bun:sqlite";

import { type DocViewPart, type Invalidation, isAny, isSteady, merge, NOTHING } from "../core/store.ts";
import { quote } from "./sql.ts";
import { type Part, partQueries, tablesRead } from "./view-parts.ts";

const OPS = ["insert", "update", "delete"];
const text = (words: string) => `'${words.replaceAll("'", "''")}'`;

/** Counts what is written to any store in this process, so that no two of its moments have the same number. */
let times = 0;

export type ChangeTracker = ReturnType<typeof trackChanges>;

/** Track the changes to a store. With `watch` false it makes no triggers, and only `parts` is of use. */
export function trackChanges(db: Database, watch = true) {
  /** Changes whenever the store's shape does. */
  const shapeNow = () => db.query<{ schema_version: number }, []>(`pragma main.schema_version`).get()!.schema_version;
  /** Changes whenever another connection commits, and never for this one. */
  const othersNow = () => db.query<{ data_version: number }, []>(`pragma data_version`).get()!.data_version;

  /** Changes whenever a temporary table or trigger is made, and is as it was where that isn't kept. */
  const temporaryNow = () =>
    db.query<{ schema_version: number }, []>(`pragma temp.schema_version`).get()!.schema_version;

  let shape = -1;
  let madeAt = -1;
  let others = othersNow();
  let watchedTables = new Set<string>();
  /** A virtual table is read by its own code and takes no trigger. If the store has one, the rows written to other tables are
   * counted: when SQLite counts more, the virtual table was written. */
  let hasVirtual = false;
  let rowsCounted = 0;

  const partsByView = new Map<string, Part[]>();
  let partsShape = -1;

  if (watch) {
    db.run(`create temp table if not exists catboat_touched (name, op)`);
    db.function("catboat_tick", () => (++rowsCounted, 1));
  }

  /** Look at the store's tables as they are now, and put a trigger on each. */
  function watchTables() {
    const all = db
      .query<{ name: string; type: string }, []>(`select name, type from pragma_table_list where schema = 'main'`)
      .all();
    const tables = all.filter((t) => t.type === "table" && !t.name.startsWith("sqlite_")).map((t) => t.name);
    hasVirtual = all.some((t) => t.type === "virtual");
    watchedTables = new Set(tables);
    partsShape = -1;
    if (watch) {
      dropTriggers();
      for (const table of tables) createTriggers(table);
      db.run(`delete from catboat_touched`);
    }
    shape = shapeNow();
    madeAt = temporaryNow();
  }

  /** Whether the triggers are there. They go with the transaction they were made in, if that isn't kept. */
  function hasTriggers() {
    const now = temporaryNow();
    if (!watch || now === madeAt) return true;
    const { n } = db
      .query<{ n: number }, []>(`select count(*) n from temp.sqlite_master where name glob 'catboat_touched *'`)
      .get()!;
    if (n < watchedTables.size * OPS.length) return false;
    madeAt = now;
    return true;
  }

  function dropTriggers() {
    const all = db.query<{ name: string }, []>(
      `select name from temp.sqlite_master where name glob 'catboat_touched *'`,
    );
    for (const { name } of all.all()) db.run(`drop trigger temp.${quote(name)}`);
  }

  function createTriggers(table: string) {
    const count = hasVirtual ? "catboat_tick() and " : "";
    for (const op of OPS)
      // A table is noted once for each kind of write, not once a row. Asking that in `when`, not in the trigger's body, makes a
      // write of many rows ten times quicker. (`insert or ignore` wouldn't do: an upsert's own conflict clause overrules it.)
      db.run(`create temp trigger ${quote(`catboat_touched ${table} ${op}`)} after ${op} on main.${quote(table)}
        when ${count}not exists (select 1 from catboat_touched where name = ${text(table)} and op = ${text(op)})
        begin insert into catboat_touched values (${text(table)}, ${text(op)}); end`);
  }

  /** The parts of a view, and the tables that each reads. None, if there is no such view. */
  function parts(view: string): Part[] {
    // with no triggers, nothing else notices that the shape has changed
    if (!watch && shapeNow() !== shape) watchTables();
    if (shapeNow() !== partsShape) {
      partsByView.clear();
      partsShape = shapeNow();
    }
    let its = partsByView.get(view);
    if (!its) {
      const { queries = [], sort = false } = partQueries(db, view) ?? {};
      its = queries.map((sql) => ({ sql, ...tablesRead(db, sql, watchedTables), sort }));
      partsByView.set(view, its);
    }
    return its;
  }

  watchTables();
  /** What was written before the write that is being made now, and not taken yet. */
  let earlier = NOTHING;
  /** When each table was last found to have been written, and when any of them may have been. */
  const writtenAt = new Map<string, number>();
  let allWrittenAt = ++times;

  /** Everything written since this was last called. */
  function takeChanges(): Invalidation {
    const isReshaped = shapeNow() !== shape || !hasTriggers();
    if (isReshaped) watchTables();
    const othersBefore = others;
    others = othersNow();
    const rows = db.query<{ name: string }, []>(`select distinct name from catboat_touched`).all();
    if (rows.length) db.run(`delete from catboat_touched`);
    const latest = { whole: isReshaped || others !== othersBefore, blind: false, tables: rows.map((r) => r.name) };
    const all = merge(earlier, latest);
    earlier = NOTHING;
    times++;
    if (all.whole) allWrittenAt = times;
    for (const table of all.tables) writtenAt.set(table, times);
    return all;
  }

  /** Begin a write. `endWrite` then answers for that write alone. */
  function startWrite() {
    earlier = takeChanges();
    rowsCounted = 0;
  }

  /** End a write, given how many rows SQLite says it changed, and answer the tables it wrote. `["*"]` is any of them: one was
   * written that has no trigger, which is noted for `takeChanges` too. A write that left nothing changed is forgotten. */
  function endWrite(rowsChanged: number): string[] {
    const noted = db.query<{ name: string; op: string }, []>(`select name, op from catboat_touched`).all();
    const opsByTable = new Map<string, Set<string>>();
    for (const { name, op } of noted) opsByTable.set(name, (opsByTable.get(name) ?? new Set()).add(op));

    // SQLite's count has the rows that the triggers put in `catboat_touched` as well, one for each line that is noted
    const hasUnwatched = !noted.length || (hasVirtual && rowsChanged > rowsCounted + noted.length);
    if (hasUnwatched) {
      earlier = merge(earlier, { ...NOTHING, blind: true, tables: [...opsByTable.keys()] });
      return ["*"];
    }
    // rows may only have passed through a table that was empty before and is empty again, as a trigger's work table is
    const isPassedThrough = ([name, ops]: [string, Set<string>]) =>
      ops.has("insert") && ops.has("delete") && !db.query(`select 1 from main.${quote(name)} limit 1`).get();
    if (![...opsByTable].every(isPassedThrough)) return [...opsByTable.keys()];
    // though it isn't known that the table was empty before, so what reads it isn't sure to say what it did
    times++;
    for (const name of opsByTable.keys()) writtenAt.set(name, times);
    db.run(`delete from catboat_touched`);
    return [];
  }

  /** Whether nothing has been written since `takeChanges`. */
  const isUnchanged = () =>
    !isAny(earlier) &&
    !db.query(`select 1 from catboat_touched limit 1`).get() &&
    othersNow() === others &&
    shapeNow() === shape &&
    hasTriggers();

  return {
    parts,
    startWrite,
    endWrite,
    takeChanges,
    isUnchanged,
    /** The moment that it is now, for `isStill`. It isn't known where something written hasn't been taken yet, or nothing notes that. */
    at: () => (watch && isUnchanged() ? times : undefined),
    /** Whether these parts of a view say what they said at another moment. */
    isStill: (parts: DocViewPart[], at: unknown) => {
      const isSince = (time = 0) => time > (at as number);
      const isWritten = () =>
        isSince(allWrittenAt) || parts.some(({ reads }) => reads!.values().some((t) => isSince(writtenAt.get(t))));
      return at !== undefined && watch && isSteady(parts) && isUnchanged() && !isWritten();
    },
    /** Whether another connection has written since `takeChanges`. */
    othersWrote: () => earlier.whole || othersNow() !== others,
  };
}
