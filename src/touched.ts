// Which docs a write could have changed, known from the queries alone: the tables each part of a doc's view reads, as
// SQLite plans it (`explain`), and the tables a write changed, noted by a trigger on each (temp: this connection's
// own, never kept in the store). A view's parts are its top-level `union all`'s, where it is cut there safely, else
// the view whole; a part that reads none of the tables written is not asked again. When the store's shape changes,
// any doc may read otherwise, and every part is asked; so too when another connection has written to it, which no
// trigger here notes (`data_version`).
import type { Database } from "bun:sqlite";

import { past } from "./sql.ts";

const named = (name: string) => `"${name.replaceAll('"', '""')}"`;
const COLUMNS = "who, doc, kind, key, fields";

/** A view's query after its `as`, cut at each top-level `union all`: one piece, and why, where that isn't safe (a
 * `with` before it, a plain `union`, `intersect` or `except`, or an `order by` or `limit` after its last part). Read
 * past quoted words and comments, as `skip` finds them; nothing else of the SQL is read. */
export function cut(sql: string, skip = past): { parts: string[]; why?: string } {
  const words: { word: string; at: number }[] = [];
  let depth = 0;
  let body = -1;
  for (let i = 0; i < sql.length;) {
    const c = sql[i]!;
    const end = skip(sql, i);
    if (end > i) i = end;
    else if (c === "(") {
      depth++;
      i++;
    } else if (c === ")") {
      depth--;
      i++;
    } else if (/[A-Za-z_]/.test(c)) {
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i))![0];
      if (depth === 0) {
        if (body < 0) {
          if (word.toLowerCase() === "as") body = i + word.length;
        } else words.push({ word: word.toLowerCase(), at: i });
      }
      i += word.length;
    } else i++;
  }
  const text = sql.slice(body);
  const cuts: [number, number][] = [];
  for (let w = 0; w < words.length; w++) {
    const { word, at } = words[w]!;
    if (word === "with" && w === 0) return { parts: [text], why: "it starts with a `with`" };
    if (word === "intersect" || word === "except") return { parts: [text], why: `it says \`${word}\`` };
    if (word === "union") {
      const all = words[w + 1];
      if (all?.word !== "all") return { parts: [text], why: "it says `union`, not `union all`" };
      cuts.push([at - body, all.at + 3 - body]);
    }
    if (/^(?:order|limit|offset|fetch|for)$/.test(word) && cuts.length)
      return { parts: [text], why: `its last part says \`${word}\`` };
  }
  const parts: string[] = [];
  let from = 0;
  for (const [at, end] of cuts) {
    parts.push(text.slice(from, at));
    from = end;
  }
  parts.push(text.slice(from));
  return { parts };
}
const said = (words: string) => `'${words.replaceAll("'", "''")}'`;

/** A doc view's per-part queries (cut at top-level `union all`) and whether it exposes a sixth `sort` column.
 * Returns `null` if no view of that name exists. Shared by `touched()` and `readDoc()`. */
export function partQueries(db: Database, view: string): { queries: string[]; sort: boolean } | null {
  const made = db
    .query<{ sql: string }, [string]>(`select sql from main.sqlite_master where type = 'view' and name = ?`)
    .get(view);
  if (!made) return null;
  // a view may say each thing's place, its sixth column
  const sort = !!db.query(`select 1 from pragma_table_info(?) where name = 'sort'`).get(view);
  const columns = sort ? `${COLUMNS}, sort` : COLUMNS;
  const said = cut(made.sql).parts;
  const queries =
    said.length > 1
      ? said.map((p) => `select * from (with catboat_part (${columns}) as (${p}) select * from catboat_part)`)
      : [`select ${columns} from main.${named(view)}`];
  return { queries, sort };
}

export type Invalidation = { whole: boolean; blind: boolean; tables: string[]; clock?: boolean };

export type Touched = ReturnType<typeof touched>;

export function touched(db: Database, watch = true) {
  if (watch) db.run(`create temp table if not exists catboat_touched (name, op)`);
  let shape = -1;
  /** The table each page of the store starts (the first is its list of what it holds), and those noted. */
  let roots = new Map<number, string>();
  /** The pages that start a table, not an index. */
  let pages = new Set<number>();
  let noted = new Set<string>();
  /** Whether the store holds a virtual table: one read by its own code, not as a table. */
  let virtual = false;
  /** Watched-table rows changed during the current write (counted only when `virtual`, so excess `total_changes()`
   * proves an unwatched virtual table changed, todo 188). */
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
      for (const { name } of old.all()) db.run(`drop trigger temp.${named(name)}`);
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
          db.run(`create temp trigger ${named(`catboat_touched ${t} ${op}`)} after ${op} on main.${named(t)}
            when ${count}not exists (select 1 from catboat_touched where name = ${said(t)} and op = ${said(op)})
            begin insert into catboat_touched values (${said(t)}, ${said(op)}); end`);
    }
    // a change to the store's list of what it holds is a change of its shape
    noted = new Set(["sqlite_master", ...tables]);
    const rooted = db
      .query<{ rootpage: number; tbl_name: string; type: string }, []>(
        `select rootpage, tbl_name, type from main.sqlite_master where rootpage > 0`,
      )
      .all();
    roots = new Map([[1, "sqlite_master"], ...rooted.map((t) => [t.rootpage, t.tbl_name] as const)]);
    pages = new Set(rooted.filter((t) => t.type === "table").map((t) => t.rootpage));
    // and each view's parts are worked out again, by what is noted now
    at = -1;
    if (watch) db.run(`delete from catboat_touched`);
    shape = version();
  }

  /** The tables one query reads (a view of the store reads only the store's own); null, it may read what no
   * trigger notes. And whether it may read the clock, through every view it reads: `current_time`, `current_date`
   * or `current_timestamp`; a date function asked of nothing; or one asked of something where the query says `'now'`
   * (`explain` doesn't say what each is asked of). A date function of a column alone reads no clock (review 025). */
  function reads(sql: string) {
    // asked once and let go: a plan kept, its statement holds the store's tables (a table then can't be dropped)
    const asked = db.prepare<{ opcode: string; p2: number; p3: number; p4: string | null }, []>(`explain ${sql}`);
    const all = asked.all();
    asked.finalize();
    const plan = all.filter((o) => o.opcode === "OpenRead" || o.opcode === "ReopenIdx" || o.opcode === "VOpen");
    const opened = plan.filter((o) => o.opcode !== "VOpen" && o.p3 === 0).map((o) => roots.get(o.p2)!);
    const blind = (virtual && plan.some((o) => o.opcode === "VOpen")) || opened.some((t) => !noted.has(t));
    // a date function's arguments are in the registers from p2: asked of nothing, it has none (p2 is 0)
    const now = all.some((o) => o.opcode === "String8" && o.p4?.toLowerCase() === "now");
    const clock = all.some(
      (o) =>
        o.opcode === "Function" &&
        (/^current_(time|date|timestamp)\(/.test(o.p4!) ||
          (/^(date|time|datetime|julianday|unixepoch|strftime|timediff)\(/.test(o.p4!) && (now || o.p2 === 0))),
    );
    return { reads: blind ? null : new Set(opened), clock };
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
      const parts: Part[] = found ? found.queries.map((sql) => ({ sql, ...reads(sql), sort: found.sort })) : [];
      views.set(view, parts);
    }
    return views.get(view)!;
  }

  /** The store's tables one query reads through, row by row, as SQLite would run it: a table's cursor rewound to its
   * start, not sought. */
  function scans(sql: string) {
    const asked = db.prepare<{ opcode: string; p1: number; p2: number; p3: number }, []>(`explain ${sql}`);
    const all = asked.all();
    asked.finalize();
    const open = new Map(
      all.filter((o) => o.opcode === "OpenRead" && o.p3 === 0 && pages.has(o.p2)).map((o) => [o.p1, o.p2]),
    );
    const rewound = all.filter((o) => o.opcode === "Rewind" && open.has(o.p1)).map((o) => roots.get(open.get(o.p1)!)!);
    return [...new Set(rewound)].sort();
  }

  note();
  /** Whether the clock has moved on since it was last asked: a part that reads it is asked again (`tick`). */
  let ticked = false;
  /** Tables touched before a write drained `touched`, kept until `since()` asks so direct `db.run` writes aren't lost. */
  const prior = new Set<string>();
  /** Whether the store's shape changed and was noted during `drain()` before `since()` asked. */
  let reshapedBefore = false;
  /** Whether an unwatched or virtual table changed during `written()` before `since()` asked (todo 310). */
  let blindBefore = false;
  /** Drain prior touches into `prior` before a write so `real()` sees only that write's tables and rollbacks stay clean. */
  const drain = () => {
    if (version() !== shape) {
      note();
      reshapedBefore = true;
    }
    watched = 0;
    const rows = db.query<{ name: string }, []>(`select distinct name from catboat_touched`).all();
    if (!rows.length) return;
    for (const { name } of rows) prior.add(name);
    db.run(`delete from catboat_touched`);
  };
  /** Table names touched by a write that changed `delta` rows, or `["*"]` when an unwatched/virtual table may have
   * changed (recording `blindBefore` separately from `reshapedBefore` so `catboat` re-asks only `reads == null`
   * parts, todo 310). Empty when only staging tables were inserted into and emptied again (clears `catboat_touched`). */
  const written = (delta: number): string[] => {
    const rows = db.query<{ name: string; op: string }, []>(`select name, op from catboat_touched`).all();
    const ops = new Map<string, Set<string>>();
    for (const { name, op } of rows) (ops.get(name) ?? ops.set(name, new Set()).get(name)!).add(op);
    if (!ops.size || (virtual && delta > watched + rows.length)) {
      blindBefore = true;
      for (const name of ops.keys()) prior.add(name);
      return ["*"];
    }
    if (
      [...ops].some(
        ([name, done]) =>
          !done.has("insert") || !done.has("delete") || db.query(`select 1 from main.${named(name)} limit 1`).get(),
      )
    )
      return [...ops.keys()];
    db.run(`delete from catboat_touched`);
    return [];
  };
  const consume = () => {
    const others = theirs() !== seen;
    seen = theirs();
    const reshaped = version() !== shape;
    if (reshaped) note();
    const whole = reshaped || reshapedBefore || others;
    const blind = blindBefore;
    reshapedBefore = false;
    blindBefore = false;
    const written = new Set<string>([
      ...prior,
      ...(db.query<{ name: string }, []>(`select distinct name from catboat_touched`).values().flat() as string[]),
    ]);
    prior.clear();
    db.run(`delete from catboat_touched`);
    return { whole, blind, written };
  };
  /** Consume and return structured invalidation distinguishing DDL/external writes (`whole`) from unwatched/virtual
   * table writes (`blind`) while keeping any regular table names written alongside them (todo 310). */
  const takeDetail = (): Invalidation => {
    const { whole, blind, written } = consume();
    return { whole, blind, tables: [...written] };
  };
  /** Consume and return all tables touched since last read (`prior` included), or `["*"]` on DDL, external, or
   * unwatched/virtual table writes. */
  const take = (): string[] => {
    const { whole, blind, written } = consume();
    return whole || blind ? ["*"] : [...written];
  };
  /** What was written since it was last asked, as a test of a part of a doc's view (any part, if none is said):
   * whether what it says could have changed. */
  const since = () => {
    const clock = ticked;
    ticked = false;
    const { whole, written } = consume();
    return (view: string, part?: number) => {
      const parts = partsOf(view);
      if (!parts.length) return false;
      const could = (p: Part) =>
        whole || p.reads == null || (clock && p.clock) || [...p.reads].some((t) => written.has(t));
      return part == null ? parts.some(could) : could(parts[part]!);
    };
  };
  /** Whether nothing has been written since it was last asked: no table here, nor by another connection, nor the
   * store's shape. */
  const still = () =>
    !prior.size &&
    !reshapedBefore &&
    !blindBefore &&
    !db.query(`select 1 from catboat_touched limit 1`).get() &&
    theirs() === seen &&
    version() === shape;
  /** The clock has moved on: each part that reads it could say otherwise, when next it is asked. */
  const tick = () => void (ticked = true);
  /** Whether another connection has written since it was last asked. */
  const others = () => theirs() !== seen;
  return Object.assign(since, { parts: partsOf, still, tick, others, scans, drain, written, take, takeDetail });
}

/** A part of a doc's view: its query, giving who, doc, kind, key and fields (and sort, where the view says each
 * thing's place); the tables it reads (null: it may read what no trigger notes); and whether it reads the clock. */
export type Part = { sql: string; reads: Set<string> | null; clock: boolean; sort: boolean };

/** Words for the health of a store's doc views, as catboat asks them (the trial's, building 3; it fails nothing).
 * Each view's parts, or why it is one where it says `union`; that it may read the clock (asked again each minute
 * while open); that it gives no `sort`, so its things come in no order it promises; and each table a part scans to
 * be asked for one doc, by SQLite's plan with what it knows of the tables' sizes forgotten (`sqlite_stat1`, on this
 * store: give it a copy), so a table of five rows hides no missing index. Then how many parts a write to each table
 * asks again. */
export function health(db: Database, only?: ReadonlySet<string>): string {
  if (db.query(`select 1 from sqlite_master where name = 'sqlite_stat1'`).get())
    db.run(`delete from sqlite_stat1; analyze sqlite_schema`);
  const since = touched(db);
  const views = db
    .query<{ name: string; sql: string }, []>(
      `select name, sql from sqlite_master where type = 'view' and name glob 'doc_[a-z]*' order by name`,
    )
    .all()
    .filter(({ name }) => !only || only.has(name));
  const asks = new Map<string, Part[]>();
  let blind = 0;
  const said = views.map(({ name, sql }) => {
    const parts = since.parts(name);
    const { why } = cut(sql);
    const scans = parts.map((p) => since.scans(`select * from (${p.sql}) where who = ? and doc = ?`));
    for (const p of parts)
      if (!p.reads) blind++;
      else for (const t of p.reads) if (t !== "sqlite_master") (asks.get(t) ?? asks.set(t, []).get(t)!).push(p);
    const of = [
      parts.length > 1 ? `${parts.length} parts` : why ? `one part (${why})` : "one part",
      parts[0]?.sort ? "" : "no sort",
      parts.some((p) => p.clock) ? "may read the clock" : "",
      ...scans.map((s, i) =>
        s.length ? `${parts.length > 1 ? `part ${i + 1} ` : ""}reads every row of ${s.join(", ")}` : "",
      ),
    ];
    return `${name}: ${of.filter(Boolean).join(", ")}.`;
  });
  const writes = [...asks].sort(([a], [b]) => (a < b ? -1 : 1)).map(([t, parts]) => `${t} ${cost(db, t, parts)}`);
  return [
    `Its doc views, as asked for one doc: ${said.join(" ") || "none."}`,
    writes.length
      ? `A write to each table, on this copy: the write itself, and the parts it asks again, asked for one doc each: ${writes.join("; ")}.`
      : "",
    blind === 1 ? "A part reads what no trigger notes, and is asked again at every write." : "",
    blind > 1 ? `${blind} parts read what no trigger notes, and are asked again at every write.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** What a write to a table costs, on a copy of the store: one of its rows written as it is (with what its triggers
 * do, then undone), and each part that reads it asked for one doc it says, each the quickest of three. */
function cost(db: Database, table: string, parts: Part[]) {
  const ms = (f: () => unknown) =>
    Math.min(
      ...[0, 1, 2].map(() => {
        const t = performance.now();
        f();
        return performance.now() - t;
      }),
    );
  const said = (n: number) => `${n < 10 ? n.toFixed(2) : n.toFixed(0)} ms`;
  const t = named(table);
  const column = db.query<{ name: string }, [string]>(`select name from pragma_table_info(?) limit 1`).get(table)!.name;
  // a row of it, found by its rowid, or by its key where it has none (`without rowid`, review 025)
  const rowless = !!db.query(`select 1 from pragma_table_list where schema = 'main' and name = ? and wr`).get(table);
  const key = rowless
    ? db
        .query<{ name: string }, [string]>(`select name from pragma_table_info(?) where pk order by pk`)
        .all(table)
        .map((c) => named(c.name))
        .join(", ")
    : "rowid";
  let write = "holds no row";
  if (db.query(`select 1 from main.${t} limit 1`).get()) {
    // written in a savepoint and undone: what its triggers do is timed, and nothing is kept
    const once = () => {
      db.run(`savepoint catboat_health`);
      try {
        db.run(
          `update main.${t} set ${named(column)} = ${named(column)} where (${key}) = (select ${key} from main.${t} limit 1)`,
        );
      } finally {
        db.run(`rollback to catboat_health`);
        db.run(`release catboat_health`);
      }
    };
    try {
      write = said(ms(once));
    } catch {
      // a trigger that refuses a row written as it is
      write = "can't be written so";
    }
  }
  const one = parts.map((p) =>
    db.query<{ who: unknown; doc: string }, []>(`select who, doc from (${p.sql}) limit 1`).get(),
  );
  const asked = ms(() =>
    parts.forEach((p, i) => {
      const row = one[i];
      if (row)
        db.query(
          `select json_group_array(json_array(kind, key, fields)) from (${p.sql}) where who = ? and doc = ?`,
        ).get(row.who as string, row.doc);
    }),
  );
  const n = `${parts.length} part${parts.length > 1 ? "s" : ""}`;
  return `${write}, ${n} ${one.some(Boolean) ? said(asked) : "(nothing in them yet)"}`;
}
