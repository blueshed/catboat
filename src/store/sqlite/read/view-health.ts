// What a trial says of a store's doc views (docs/spec.md, building 3): the parts of each, what they read through row by row,
// and what a write to each table costs. It fails nothing.
import type { Database } from "bun:sqlite";

import { quote } from "../sql.ts";
import { touched } from "../write/touched.ts";
import { cut, type Part } from "./view-parts.ts";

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
    const scans = parts.map((p) => scansOf(db, `select * from (${p.sql}) where who = ? and doc = ?`));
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

/** The store's tables one query reads through, row by row, as SQLite would run it: a table's cursor rewound to its
 * start, not sought. */
function scansOf(db: Database, sql: string) {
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
