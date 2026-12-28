// What the trial of an assembly says about the speed of a store's doc views. (`docs/spec.md`, building 3.) It is advice: it
// never makes a trial fail. Run it on a copy of the store, as it writes to it.
import type { Database } from "bun:sqlite";

import { quote } from "../sql.ts";
import { trackChanges } from "../write/touched.ts";
import { type Part, splitUnion } from "./view-parts.ts";

/** How each doc view is asked, and what a write to each table costs, in words.
 *
 * For a view: its parts, or why it is only one; whether it may read the clock, and so is asked again each minute; whether it has no
 * `sort`, and so no promised order; and each table it reads through row by row, which an index would mend. */
export function health(db: Database, only?: ReadonlySet<string>): string {
  forgetSizes(db);
  const tracker = trackChanges(db);
  const views = db
    .query<{ name: string; sql: string }, []>(
      `select name, sql from sqlite_master where type = 'view' and name glob 'doc_[a-z]*' order by name`,
    )
    .all()
    .filter(({ name }) => !only || only.has(name))
    .map(({ name, sql }) => ({ name, sql, parts: tracker.parts(name) }));

  const partsByTable = new Map<string, Part[]>();
  let unwatched = 0;
  for (const part of views.flatMap((view) => view.parts)) {
    if (!part.reads) unwatched++;
    for (const table of part.reads ?? []) partsByTable.set(table, [...(partsByTable.get(table) ?? []), part]);
  }
  const writes = [...partsByTable]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([table, parts]) => `${table} ${costOfWrite(db, table, parts)}`);

  const said = [`Its doc views, as asked for one doc: ${views.map((view) => describe(db, view)).join(" ") || "none."}`];
  if (writes.length)
    said.push(
      `A write to each table, on this copy: the write itself, and the parts it asks again, asked for one doc each: ${writes.join("; ")}.`,
    );
  if (unwatched === 1) said.push("A part reads what no trigger notes, and is asked again at every write.");
  if (unwatched > 1) said.push(`${unwatched} parts read what no trigger notes, and are asked again at every write.`);
  return said.join(" ");
}

/** Have SQLite forget how large each table is, or it would plan to read every row of a small one, and hide that an index is
 * missing. */
function forgetSizes(db: Database) {
  if (db.query(`select 1 from sqlite_master where name = 'sqlite_stat1'`).get())
    db.run(`delete from sqlite_stat1; analyze sqlite_schema`);
}

function describe(db: Database, { name, sql, parts }: { name: string; sql: string; parts: Part[] }) {
  const isSplit = parts.length > 1;
  const { why } = splitUnion(sql);
  const said = [isSplit ? `${parts.length} parts` : why ? `one part (${why})` : "one part"];
  if (!parts[0]?.sort) said.push("no sort");
  if (parts.some((part) => part.clock)) said.push("may read the clock");
  for (const [i, part] of parts.entries()) {
    const scans = tablesScanned(db, `select * from (${part.sql}) where who = ? and doc = ?`);
    if (scans.length) said.push(`${isSplit ? `part ${i + 1} ` : ""}reads every row of ${scans.join(", ")}`);
  }
  return `${name}: ${said.join(", ")}.`;
}

/** What one write to a table costs: the write itself, and asking each part that reads the table for one doc. */
function costOfWrite(db: Database, table: string, parts: Part[]) {
  const docs = parts.map((part) =>
    db.query<{ who: string; doc: string }, []>(`select who, doc from (${part.sql}) limit 1`).get(),
  );
  const asked = quickestOf3(() => {
    for (const [i, part] of parts.entries()) {
      const doc = docs[i];
      const ask = `select json_group_array(json_array(kind, key, fields)) from (${part.sql}) where who = ? and doc = ?`;
      if (doc) db.query(ask).get(doc.who, doc.doc);
    }
  });
  const count = `${parts.length} part${parts.length > 1 ? "s" : ""}`;
  return `${timeToWrite(db, table)}, ${count} ${docs.some(Boolean) ? asked : "(nothing in them yet)"}`;
}

/** How long it takes to write one of a table's rows as it already is, with whatever its triggers do. It is undone each time. */
function timeToWrite(db: Database, table: string) {
  const name = `main.${quote(table)}`;
  if (!db.query(`select 1 from ${name} limit 1`).get()) return "holds no row";
  const column = quote(
    db.query<{ name: string }, [string]>(`select name from pragma_table_info(?) limit 1`).get(table)!.name,
  );
  const key = rowKey(db, table);
  try {
    return quickestOf3(() => {
      db.run(`savepoint catboat_health`);
      try {
        db.run(`update ${name} set ${column} = ${column} where (${key}) = (select ${key} from ${name} limit 1)`);
      } finally {
        db.run(`rollback to catboat_health`);
        db.run(`release catboat_health`);
      }
    });
  } catch {
    // a trigger may refuse even a row that is written as it was
    return "can't be written so";
  }
}

/** What finds one row of a table: its rowid, or its primary key if it has none (`without rowid`). */
function rowKey(db: Database, table: string) {
  const hasNoRowid = db.query(`select 1 from pragma_table_list where schema = 'main' and name = ? and wr`).get(table);
  if (!hasNoRowid) return "rowid";
  const columns = db.query<{ name: string }, [string]>(`select name from pragma_table_info(?) where pk order by pk`);
  return columns
    .all(table)
    .map((c) => quote(c.name))
    .join(", ");
}

/** Do something three times, and answer the quickest, in words. */
function quickestOf3(work: () => unknown) {
  const times = [1, 2, 3].map(() => {
    const began = performance.now();
    work();
    return performance.now() - began;
  });
  const ms = Math.min(...times);
  return `${ms < 10 ? ms.toFixed(2) : ms.toFixed(0)} ms`;
}

/** The tables that a query reads through from their first row, by the steps SQLite says it would take (`explain`): it opens a
 * table by its first page (`OpenRead`), and goes to the start of it (`Rewind`). */
function tablesScanned(db: Database, sql: string) {
  const tables = db
    .query<{ rootpage: number; name: string }, []>(
      `select rootpage, name from main.sqlite_master where type = 'table' and rootpage > 0`,
    )
    .all();
  const tableAt = new Map(tables.map((t) => [t.rootpage, t.name]));
  // not kept for next time, as Bun would keep a query: while a plan is kept, its tables can't be dropped
  const explain = db.prepare<{ opcode: string; p1: number; p2: number; p3: number }, []>(`explain ${sql}`);
  const steps = explain.all();
  explain.finalize();
  const cursors = new Map<number, string>();
  for (const { opcode, p1: cursor, p2: page, p3: schema } of steps)
    if (opcode === "OpenRead" && schema === 0 && tableAt.has(page)) cursors.set(cursor, tableAt.get(page)!);
  const scanned = steps.flatMap(({ opcode, p1: cursor }) =>
    opcode === "Rewind" && cursors.has(cursor) ? [cursors.get(cursor)!] : [],
  );
  return [...new Set(scanned)].sort();
}
