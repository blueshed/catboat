// Which docs a write could have changed, known from the queries alone: the tables each part of a doc's view reads, by
// the names its SQL says, and the tables a write changed, noted by a trigger on each (temp: this connection's
// own, never kept in the store). A view's parts are its top-level `union all`'s, where it is cut there safely, else
// the view whole; a part that reads none of the tables written is not asked again. When the store's shape changes,
// any doc may read otherwise, and every part is asked; so too when another connection has written to it, which no
// trigger here notes (`data_version`).
import type { Database } from "bun:sqlite";

import { folded, past, quote, type Token, tokens } from "./sql.ts";

const COLUMNS = "who, doc, kind, key, fields";

/** The functions that read the clock where they are given no time, or a time that is `now` or `subsec`. */
const DATES = /^(current_(date|time|timestamp)|date|time|datetime|julianday|unixepoch|strftime|timediff)$/i;

/** Whether a query (its `words`) reads the clock: by `current_time`, `current_date` or `current_timestamp`, or by one of
 * `DATES`. `now` is looked for anywhere in the query, as a time may come from a part of it. One put together as it runs
 * (`'no' || 'w'`) isn't seen. */
function clocked(words: Token[]) {
  const now = words.some(({ value }) => /^now$/i.test(value));
  return words.some(({ kind, value }, i) => {
    const next = words[i + 1];
    if (next?.kind !== "mark" || next.value !== "(")
      return kind === "word" && /^current_(date|time|timestamp)$/.test(value);
    if (!DATES.test(value)) return false;
    const [first = [], second = []] = given(words.slice(i + 2));
    // `strftime` is given a format, then a time; `timediff`, two times; any other, a time
    const times = /^strftime$/i.test(value) ? [second] : /^timediff$/i.test(value) ? [first, second] : [first];
    return now || times.some((time) => !time.length || time.some((said) => /^subsec(ond)?$/i.test(said.value)));
  });
}

/** What a function is given, from the words after its bracket opens: each thing's own words, to where the bracket closes. */
function given(words: Token[]) {
  const things: Token[][] = [[]];
  let depth = 0;
  for (const word of words) {
    const mark = word.kind === "mark" ? word.value : "";
    if (mark === ")" && !depth) break;
    if (mark === "," && !depth) things.push([]);
    else things.at(-1)!.push(word);
    depth += mark === "(" ? 1 : mark === ")" ? -1 : 0;
  }
  return things;
}

/** A view's query after its `as`, cut at each top-level `union all`: one piece, and why, where that isn't safe (a
 * `with` before it, a plain `union`, `intersect` or `except`, or an `order by` or `limit` after its last part). `skip`
 * finds its quoted words and comments. */
export function cut(sql: string, skip = past): { parts: string[]; why?: string } {
  const words: { word: string; at: number }[] = [];
  let depth = 0;
  let body = -1;
  for (const { kind, value, from, to } of tokens(sql, skip)) {
    if (kind === "mark") depth += value === "(" ? 1 : value === ")" ? -1 : 0;
    if (kind !== "word" || depth) continue;
    if (body >= 0) words.push({ word: value, at: from });
    else if (value === "as") body = to;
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
function partQueries(db: Database, view: string): { queries: string[]; sort: boolean } | null {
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
      : [`select ${columns} from main.${quote(view)}`];
  return { queries, sort };
}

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

  /** The tables one query reads: each its SQL names where a table may stand, and each that a view named there reads. Null,
   * one of them is a table no trigger notes. And whether it, or a view it reads, reads the clock. */
  function reads(sql: string) {
    const store = new Map(
      db
        .query<{ name: string; type: string; sql: string }, []>(
          `select name, type, sql from main.sqlite_master where type in ('table', 'view')`,
        )
        .all()
        .map((it) => [folded(it.name), it]),
    );
    const found = new Set<string>();
    const words: Token[] = [];
    const walk = (text: string) => {
      // whether a table may stand here: from a `from` or an `in` to the word that ends it, in each bracket open
      let may = [false];
      for (const token of tokens(text)) {
        words.push(token);
        const { kind, value } = token;
        const said = kind === "word" || kind === "mark" ? value : "";
        if (said === "(") may.push(may.at(-1)!);
        else if (said === ")") may.pop();
        else if (/^(from|in)$/.test(said)) may = may.with(-1, true);
        else if (/^(select|where|group|having|order|limit)$/.test(said)) may = may.with(-1, false);
        else if (may.at(-1)) {
          const it = store.get(folded(value));
          // each is looked up once
          store.delete(folded(value));
          if (it?.type === "table") found.add(it.name);
          else if (it) walk(it.sql);
        }
      }
    };
    walk(sql);
    return { reads: [...found].every((name) => noted.has(name)) ? found : null, clock: clocked(words) };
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
    /** The table each page of the store starts. */
    const roots = new Map(
      db
        .query<{ rootpage: number; name: string }, []>(
          `select rootpage, name from main.sqlite_master where type = 'table' and rootpage > 0`,
        )
        .all()
        .map((t) => [t.rootpage, t.name]),
    );
    // asked once and let go: a plan kept, its statement holds the store's tables (a table then can't be dropped)
    const asked = db.prepare<{ opcode: string; p1: number; p2: number; p3: number }, []>(`explain ${sql}`);
    const all = asked.all();
    asked.finalize();
    const open = new Map(
      all.filter((o) => o.opcode === "OpenRead" && o.p3 === 0 && roots.has(o.p2)).map((o) => [o.p1, roots.get(o.p2)!]),
    );
    const rewound = all.filter((o) => o.opcode === "Rewind" && open.has(o.p1)).map((o) => open.get(o.p1)!);
    return [...new Set(rewound)].sort();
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
  return { parts: partsOf, scans, still, others, drain, written, take };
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
      else for (const t of p.reads) (asks.get(t) ?? asks.set(t, []).get(t)!).push(p);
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
  const t = quote(table);
  const column = db.query<{ name: string }, [string]>(`select name from pragma_table_info(?) limit 1`).get(table)!.name;
  // a row of it, found by its rowid, or by its key where it has none (`without rowid`)
  const rowless = !!db.query(`select 1 from pragma_table_list where schema = 'main' and name = ? and wr`).get(table);
  const key = rowless
    ? db
        .query<{ name: string }, [string]>(`select name from pragma_table_info(?) where pk order by pk`)
        .all(table)
        .map((c) => quote(c.name))
        .join(", ")
    : "rowid";
  let write = "holds no row";
  if (db.query(`select 1 from main.${t} limit 1`).get()) {
    // written in a savepoint and undone: what its triggers do is timed, and nothing is kept
    const once = () => {
      db.run(`savepoint catboat_health`);
      try {
        db.run(
          `update main.${t} set ${quote(column)} = ${quote(column)} where (${key}) = (select ${key} from main.${t} limit 1)`,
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
