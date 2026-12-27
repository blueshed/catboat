// Which docs a write could have changed: the tables it wrote, noted by a trigger on each (temp: this connection's own, never
// kept in the store), beside those each part of a doc's view reads (`view-parts.ts`). A part that reads none of the tables
// written is not asked again. When the store's shape changes, any doc may read otherwise, and every part is asked; so too when
// another connection has written to it, which no trigger here notes (`data_version`).
import type { Database } from "bun:sqlite";

import { type Part, partQueries, readsOf } from "../read/view-parts.ts";
import { quote } from "../sql.ts";

const said = (words: string) => `'${words.replaceAll("'", "''")}'`;

/** What was written: the tables it changed; or `whole`, anything may read otherwise (the store's shape changed, or another
 * connection wrote); or `blind`, a table changed that no trigger here can watch. `clock`: a minute has gone by. */
export type Invalidation = { whole: boolean; blind: boolean; tables: string[]; clock?: boolean };
export const NOTHING: Invalidation = { whole: false, blind: false, tables: [] };
export const EVERYTHING: Invalidation = { ...NOTHING, whole: true };

/** Whether anything was. */
export const anything = (i: Invalidation) => i.whole || i.blind || !!i.clock || i.tables.length > 0;

/** What was written, of two. */
export const merged = (a: Invalidation, b: Invalidation): Invalidation => ({
  whole: a.whole || b.whole,
  blind: a.blind || b.blind,
  clock: a.clock || b.clock,
  tables: [...new Set([...a.tables, ...b.tables])],
});

/** Whether a part of a doc's view could read otherwise after it. */
export const couldChange = ({ whole, clock, tables }: Invalidation, part: Pick<Part, "reads" | "clock">) =>
  whole || !part.reads || (!!clock && part.clock) || tables.some((t) => part.reads!.has(t));

export type Touched = ReturnType<typeof touched>;

export function touched(db: Database, watch = true) {
  if (watch) db.run(`create temp table if not exists catboat_touched (name, op)`);
  let shape = -1;
  /** The tables noted. */
  let noted = new Set<string>();
  /** Whether the store holds a virtual table: one read by its own code, not as a table. */
  let virtual = false;
  /** Watched-table rows changed during the current write (counted only when `virtual`, so excess `total_changes()`
   * proves an unwatched virtual table changed). */
  let watched = 0;
  if (watch) db.function("catboat_tick", () => (++watched, 1));
  /** Each view's parts, and what each reads, worked out once a shape (`at`): null, it may read what no trigger notes. */
  const views = new Map<string, Part[]>();
  let at = -1;
  const version = () => db.query<{ schema_version: number }, []>(`pragma main.schema_version`).get()!.schema_version;
  /** What another connection has committed: it changes when one does, never for this one's own. */
  const theirs = () => db.query<{ data_version: number }, []>(`pragma data_version`).get()!.data_version;
  let seen = theirs();

  /** Note each table's writes again, as the store is shaped now. */
  function note() {
    if (watch) {
      const old = db.query<{ name: string }, []>(
        `select name from temp.sqlite_master where name glob 'catboat_touched *'`,
      );
      for (const { name } of old.all()) db.run(`drop trigger temp.${quote(name)}`);
    }
    // the store's own tables: not a virtual table's (shadow), which take no trigger, nor SQLite's own
    const all = db
      .query<{ name: string; type: string }, []>(`select name, type from pragma_table_list where schema = 'main'`)
      .all();
    const tables = all.filter((t) => t.type === "table" && !t.name.startsWith("sqlite_")).map((t) => t.name);
    virtual = all.some((t) => t.type === "virtual");
    if (watch) {
      const count = virtual ? "catboat_tick() and " : "";
      for (const t of tables)
        for (const op of ["insert", "update", "delete"])
          // noted once per op: asked first in `when`, the trigger runs no more for its table's other rows (ten times
          // quicker than asked in its body; `or ignore` would be overruled by an upsert's own conflict clause)
          db.run(`create temp trigger ${quote(`catboat_touched ${t} ${op}`)} after ${op} on main.${quote(t)}
            when ${count}not exists (select 1 from catboat_touched where name = ${said(t)} and op = ${said(op)})
            begin insert into catboat_touched values (${said(t)}, ${said(op)}); end`);
    }
    noted = new Set(tables);
    // and each view's parts are worked out again, by what is noted now
    at = -1;
    if (watch) db.run(`delete from catboat_touched`);
    shape = version();
  }

  /** A view's parts, each a query of its own and the tables it reads; [] if there's no such view. */
  function partsOf(view: string): Part[] {
    // one that doesn't watch is drained by no write: its tables are noted again here, as the shape changes, so a table
    // made since, or made again on another's page, is read as itself
    if (!watch && version() !== shape) note();
    // a view made since the shape was last noted is worked out now, and again once it is noted
    if (version() !== at) {
      views.clear();
      at = version();
    }
    if (!views.has(view)) {
      const found = partQueries(db, view);
      const parts: Part[] = found
        ? found.queries.map((sql) => ({ sql, ...readsOf(db, sql, noted), sort: found.sort }))
        : [];
      views.set(view, parts);
    }
    return views.get(view)!;
  }

  note();
  /** What was written before `drain` was last asked, and not taken yet: a write asks only of itself. */
  let before = NOTHING;
  /** Put aside what was written until now, so that what `written` answers is the next write's alone. */
  const drain = () => {
    before = take();
    watched = 0;
  };
  /** The tables a write of `delta` rows changed: `["*"]` where one of them is watched by no trigger; none, where rows
   * were only put in a table that was empty and taken out again. */
  const written = (delta: number): string[] => {
    const rows = db.query<{ name: string; op: string }, []>(`select name, op from catboat_touched`).all();
    const ops = new Map<string, Set<string>>();
    for (const { name, op } of rows) (ops.get(name) ?? ops.set(name, new Set()).get(name)!).add(op);
    if (!ops.size || (virtual && delta > watched + rows.length)) {
      before = merged(before, { ...NOTHING, blind: true, tables: [...ops.keys()] });
      return ["*"];
    }
    if (
      [...ops].some(
        ([name, done]) =>
          !done.has("insert") || !done.has("delete") || db.query(`select 1 from main.${quote(name)} limit 1`).get(),
      )
    )
      return [...ops.keys()];
    db.run(`delete from catboat_touched`);
    return [];
  };
  /** What was written since this was last asked. */
  const take = (): Invalidation => {
    const others = theirs();
    const reshaped = version() !== shape;
    if (reshaped) note();
    const whole = reshaped || others !== seen;
    seen = others;
    const rows = db.query<{ name: string }, []>(`select distinct name from catboat_touched`).all();
    if (rows.length) db.run(`delete from catboat_touched`);
    const all = merged(before, { whole, blind: false, tables: rows.map((r) => r.name) });
    before = NOTHING;
    return all;
  };
  /** Whether nothing has been written since it was last asked. */
  const still = () =>
    !anything(before) &&
    !db.query(`select 1 from catboat_touched limit 1`).get() &&
    theirs() === seen &&
    version() === shape;
  /** Whether another connection has written since it was last asked. */
  const others = () => before.whole || theirs() !== seen;
  return { parts: partsOf, still, others, drain, written, take };
}
