// Which docs a write could have changed, known from the queries alone: the tables each doc's view reads, as SQLite
// plans it (`explain`), and the tables a write changed, noted by a trigger on each (temp: this connection's own,
// never kept in the store). A doc whose view reads none of them is not asked again. When the store's shape
// changes, any doc may read otherwise, and every one is asked.
import type { Database } from "bun:sqlite";

const named = (name: string) => `"${name.replaceAll('"', '""')}"`;
const said = (words: string) => `'${words.replaceAll("'", "''")}'`;

export function touched(db: Database) {
  db.run(`create temp table if not exists touched (name)`);
  let shape = -1;
  /** The table each page of the store starts (the first is its list of what it holds), and those noted. */
  let roots = new Map<number, string>();
  let noted = new Set<string>();
  /** Whether the store holds a virtual table: one read by its own code, not as a table. */
  let virtual = false;
  /** What each view reads, worked out once a shape: null, it may read what no trigger notes. */
  const reads = new Map<string, Set<string> | null>();
  const version = () => db.query<{ schema_version: number }, []>(`pragma main.schema_version`).get()!.schema_version;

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
        db.run(`create temp trigger ${named(`touched ${t} ${op}`)} after ${op} on main.${named(t)} begin
          insert into touched select ${said(t)} where not exists (select 1 from touched where name = ${said(t)}); end`);
    // a change to the store's list of what it holds is a change of its shape
    noted = new Set(["sqlite_master", ...tables]);
    const pages = db.query<{ rootpage: number; tbl_name: string }, []>(
      `select rootpage, tbl_name from main.sqlite_master where rootpage > 0`,
    );
    roots = new Map([[1, "sqlite_master"], ...pages.all().map((t) => [t.rootpage, t.tbl_name] as const)]);
    virtual = all.some((t) => t.type === "virtual");
    reads.clear();
    db.run(`delete from touched`);
    shape = version();
  }

  /** The tables a view reads (a view of the store reads only the store's own); null if there's no such view. */
  function of(view: string) {
    if (!reads.has(view)) {
      const plan = db
        .query<{ opcode: string; p2: number }, []>(`explain select * from main.${named(view)}`)
        .all()
        .filter((o) => o.opcode === "OpenRead" || o.opcode === "ReopenIdx" || o.opcode === "VOpen");
      const opened = plan.filter((o) => o.opcode !== "VOpen").map((o) => roots.get(o.p2)!);
      const blind = (virtual && plan.some((o) => o.opcode === "VOpen")) || opened.some((t) => !noted.has(t));
      reads.set(view, blind ? null : new Set(opened));
    }
    return reads.get(view)!;
  }
  const tried = (view: string) => {
    try {
      return of(view);
    } catch {
      return null;
    }
  };

  note();
  /** What was written since it was last asked, as a test of a doc's view: whether the doc could have changed. */
  return () => {
    const whole = version() !== shape;
    if (whole) note();
    const written = new Set(db.query<{ name: string }, []>(`select name from touched`).values().flat() as string[]);
    db.run(`delete from touched`);
    return (view: string) => {
      const tables = whole ? null : tried(view);
      return tables == null || [...tables].some((t) => written.has(t));
    };
  };
}
