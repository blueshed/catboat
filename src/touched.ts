// Which docs a write could have changed, known from the queries alone: the tables each part of a doc's view reads, as
// SQLite plans it (`explain`), and the tables a write changed, noted by a trigger on each (temp: this connection's
// own, never kept in the store). A view's parts are its top-level `union all`'s, where it is cut there safely, else
// the view whole; a part that reads none of the tables written is not asked again. When the store's shape changes,
// any doc may read otherwise, and every part is asked; so too when another connection has written to it, which no
// trigger here notes (`data_version`).
import type { Database } from "bun:sqlite";

const named = (name: string) => `"${name.replaceAll('"', '""')}"`;
const COLUMNS = "who, doc, kind, key, fields";

/** A view's query after its `as`, cut at each top-level `union all`: one piece where that isn't safe (a `with`
 * before it, a plain `union`, `intersect` or `except`, or an `order by` or `limit` after its last part). Read past
 * quoted words and comments; nothing else of the SQL is read. */
export function split(sql: string): string[] {
  const words: { word: string; at: number }[] = [];
  let depth = 0;
  let body = -1;
  for (let i = 0; i < sql.length;) {
    const c = sql[i]!;
    if (c === "'" || c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      i = sql.indexOf(close, i + 1);
      // a quote said twice is one quote inside, and the words go on
      while (i >= 0 && close !== "]" && sql[i + 1] === close) i = sql.indexOf(close, i + 2);
      i = i < 0 ? sql.length : i + 1;
    } else if (sql.startsWith("--", i)) i = sql.includes("\n", i) ? sql.indexOf("\n", i) + 1 : sql.length;
    else if (sql.startsWith("/*", i)) i = sql.includes("*/", i) ? sql.indexOf("*/", i) + 2 : sql.length;
    else if (c === "(") (depth++, i++);
    else if (c === ")") (depth--, i++);
    else if (/[A-Za-z_]/.test(c)) {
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
    if (word === "with" && w === 0) return [text];
    if (word === "intersect" || word === "except") return [text];
    if (word === "union") {
      const all = words[w + 1];
      if (all?.word !== "all") return [text];
      cuts.push([at - body, all.at + 3 - body]);
    }
    if ((word === "order" || word === "limit") && cuts.length) return [text];
  }
  const parts: string[] = [];
  let from = 0;
  for (const [at, end] of cuts) (parts.push(text.slice(from, at)), (from = end));
  parts.push(text.slice(from));
  return parts;
}
const said = (words: string) => `'${words.replaceAll("'", "''")}'`;

export function touched(db: Database) {
  db.run(`create temp table if not exists touched (name)`);
  let shape = -1;
  /** The table each page of the store starts (the first is its list of what it holds), and those noted. */
  let roots = new Map<number, string>();
  let noted = new Set<string>();
  /** Whether the store holds a virtual table: one read by its own code, not as a table. */
  let virtual = false;
  /** Each view's parts, and what each reads, worked out once a shape (`at`): null, it may read what no trigger notes. */
  const views = new Map<string, Part[]>();
  let at = -1;
  const version = () => db.query<{ schema_version: number }, []>(`pragma main.schema_version`).get()!.schema_version;
  /** What another connection has committed: it changes when one does, never for this one's own. */
  const theirs = () => db.query<{ data_version: number }, []>(`pragma data_version`).get()!.data_version;
  let seen = theirs();

  /** Note each table's writes again, as the store is shaped now. */
  function note() {
    const old = db.query<{ name: string }, []>(`select name from temp.sqlite_master where name glob 'touched *'`);
    for (const { name } of old.all()) db.run(`drop trigger temp.${named(name)}`);
    // the store's own tables: not a virtual table's (shadow), which take no trigger, nor SQLite's own
    const all = db
      .query<{ name: string; type: string }, []>(`select name, type from pragma_table_list where schema = 'main'`)
      .all();
    const tables = all.filter((t) => t.type === "table" && !t.name.startsWith("sqlite_")).map((t) => t.name);
    for (const t of tables)
      for (const op of ["insert", "update", "delete"])
        // noted once: asked first in `when`, the trigger runs no more for its table's other rows (ten times quicker
        // than asked in its body; `or ignore` would be overruled by an upsert's own conflict clause)
        db.run(`create temp trigger ${named(`touched ${t} ${op}`)} after ${op} on main.${named(t)}
          when not exists (select 1 from touched where name = ${said(t)}) begin insert into touched values (${said(t)}); end`);
    // a change to the store's list of what it holds is a change of its shape
    noted = new Set(["sqlite_master", ...tables]);
    const pages = db.query<{ rootpage: number; tbl_name: string }, []>(
      `select rootpage, tbl_name from main.sqlite_master where rootpage > 0`,
    );
    roots = new Map([[1, "sqlite_master"], ...pages.all().map((t) => [t.rootpage, t.tbl_name] as const)]);
    virtual = all.some((t) => t.type === "virtual");
    // and each view's parts are worked out again, by what is noted now
    at = -1;
    db.run(`delete from touched`);
    shape = version();
  }

  /** The tables one query reads (a view of the store reads only the store's own); null, it may read what no
   * trigger notes. And whether it may read the clock, through every view it reads: `current_time`, `current_date`
   * or `current_timestamp`, or a date function, which reads it asked of `'now'` or of nothing (`explain` doesn't say
   * what it is asked of, so any is taken to). */
  function reads(sql: string) {
    // asked once and let go: a plan kept, its statement holds the store's tables (a table then can't be dropped)
    const asked = db.prepare<{ opcode: string; p2: number; p3: number; p4: string | null }, []>(`explain ${sql}`);
    const all = asked.all();
    asked.finalize();
    const plan = all.filter((o) => o.opcode === "OpenRead" || o.opcode === "ReopenIdx" || o.opcode === "VOpen");
    const opened = plan.filter((o) => o.opcode !== "VOpen" && o.p3 === 0).map((o) => roots.get(o.p2)!);
    const blind = (virtual && plan.some((o) => o.opcode === "VOpen")) || opened.some((t) => !noted.has(t));
    const clock = all.some(
      (o) =>
        o.opcode === "Function" &&
        /^(current_(time|date|timestamp)|date|time|datetime|julianday|unixepoch|strftime|timediff)\(/.test(o.p4!),
    );
    return { reads: blind ? null : new Set(opened), clock };
  }

  /** A view's parts, each a query of its own and the tables it reads; [] if there's no such view. */
  function partsOf(view: string): Part[] {
    // a view made since the shape was last noted is worked out now, and again once it is noted
    if (version() !== at) (views.clear(), (at = version()));
    if (!views.has(view)) {
      const made = db
        .query<{ sql: string }, [string]>(`select sql from main.sqlite_master where type = 'view' and name = ?`)
        .get(view);
      let parts: Part[] = [];
      if (made) {
        // a view may say each thing's place, its sixth column
        const sort = !!db.query(`select 1 from pragma_table_info(?) where name = 'sort'`).get(view);
        const columns = sort ? `${COLUMNS}, sort` : COLUMNS;
        const cut = split(made.sql);
        const queries =
          cut.length > 1
            ? cut.map((p) => `select * from (with catboat_part (${columns}) as (${p}) select * from catboat_part)`)
            : [`select ${columns} from main.${named(view)}`];
        parts = queries.map((sql) => ({ sql, ...reads(sql), sort }));
      }
      views.set(view, parts);
    }
    return views.get(view)!;
  }

  note();
  /** Whether the clock has moved on since it was last asked: a part that reads it is asked again (`tick`). */
  let ticked = false;
  /** What was written since it was last asked, as a test of a part of a doc's view (any part, if none is said):
   * whether what it says could have changed. */
  const since = () => {
    const others = theirs() !== seen;
    seen = theirs();
    const reshaped = version() !== shape;
    if (reshaped) note();
    const whole = reshaped || others;
    const clock = ticked;
    ticked = false;
    const written = new Set(db.query<{ name: string }, []>(`select name from touched`).values().flat() as string[]);
    db.run(`delete from touched`);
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
  const still = () => !db.query(`select 1 from touched limit 1`).get() && theirs() === seen && version() === shape;
  /** The clock has moved on: each part that reads it could say otherwise, when next it is asked. */
  const tick = () => void (ticked = true);
  /** Whether another connection has written since it was last asked. */
  const others = () => theirs() !== seen;
  return Object.assign(since, { parts: partsOf, still, tick, others });
}

/** A part of a doc's view: its query, giving who, doc, kind, key and fields (and sort, where the view says each
 * thing's place); the tables it reads (null: it may read what no trigger notes); and whether it reads the clock. */
export type Part = { sql: string; reads: Set<string> | null; clock: boolean; sort: boolean };
