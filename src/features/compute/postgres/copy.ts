// A copy of compute's tables in a SQLite database in memory, for compute's own code to work on.
//
//   changesSince(tx)   the rows changed since the last that the copy has, as `tx` reads them
//   apply(changes)     puts them in the copy
//   work(tx, …)        in one write: takes in what is new, does the work on the copy, writes what that changed to PostgreSQL,
//                      and puts the copy back, as nothing is committed yet
import { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import { seals } from "../../../store/sqlite/who/seal.ts";
import type { CellAddress } from "../cells/cells.ts";
import { keepReads, settle as settleCells } from "../cells/recalculate.ts";
import type { Json } from "../cells/shinko/formula.ts";
import rules from "../compute.sql" with { type: "text" };
import { computeTables } from "../compute.ts";
import { bagTables, recordBag, recordBagValues } from "./bags.ts";
import { COPIED_TABLE_KEYS, COPIED_TABLES, type CopiedTable, matchesRow, setWorkedOut } from "./tables.ts";

/** Which row of which table: whose it is, and its name among theirs, empty where the table's key is its owner alone. */
type RowKey = { tbl: CopiedTable; owner: string; name: string };
/** A row that PostgreSQL has changed: when, by its number, and what it is now, as JSON text, or null where it is gone. */
type StoreChange = RowKey & { seq: number; json: string | null };
/** A row that work on the copy has changed: what it is now, or null where it is gone. */
type CopyChange = RowKey & { row: Record<string, unknown> | null };

/** A copy with nothing in it until it is told of changes. Credentials are sealed in it with `secret`, as in the store. */
export function createCopy(secret: string) {
  const db = copyDatabase(secret);
  const upserts = upsertsFor(db);
  /** The number of the last change that the copy has. */
  let last = 0;

  const changesSince = async (tx: TransactionSQL) =>
    (await tx.unsafe(
      `select c.tbl, c.owner, c.name, c.seq::float8 as seq, case c.tbl ${COPIED_TABLE_KEYS.map(
        ([table, key]) => `when '${table}' then (select to_jsonb(t) from ${table} t where ${matchesRow(key, "c")})`,
      ).join(" ")} end::text as json
       from catboat_compute_log c
       -- a server of a later version may run beside this one, and log tables that this one doesn't know
       where c.seq > $1 and c.tbl in (${COPIED_TABLE_KEYS.map(([table]) => `'${table}'`).join(", ")}) order by c.seq`,
      [last],
    )) as StoreChange[];

  function apply(changes: StoreChange[]) {
    for (const change of changes.toSorted((a, b) => applyOrder(a) - applyOrder(b))) {
      const { tbl, owner, name, json } = change;
      if (json === null) db.query(`delete from ${tbl} where ${isKey(tbl)}`).run(...keyValues(change));
      else putRow(tbl, JSON.parse(json) as Record<string, string | number | null>);
      if (tbl === "catboat_cell") recordCell(Number(owner), name);
    }
    last = Math.max(last, changes.at(-1)?.seq ?? 0);
    // the write that made these changes worked them out, and they come from the store: nothing here is left to do
    db.run(`delete from catboat_cell_dirty; delete from catboat_compute_log`);
  }

  function putRow(tbl: CopiedTable, row: Record<string, string | number | null>) {
    const { columns, onConflict } = upserts[tbl];
    const values = columns.map((column) => (column === "shared" ? JSON.stringify(row[column]) : row[column]!));
    db.query(
      `insert into ${tbl} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")}) ${onConflict}`,
    ).run(...values);
  }

  /** Record what a cell's formula reads, or a bag, so that a change of that finds it. */
  function recordCell(member: number, path: string) {
    try {
      keepReads(db, member, path);
    } catch {
      // a formula that can't be read reads nothing, and its cell says why
    }
    if (path.startsWith("sources/")) recordBag(db, member, path);
  }

  const changesMade = () =>
    db
      .query<RowKey, []>(`select distinct tbl, owner, name from catboat_compute_log`)
      .all()
      .map((key): CopyChange => {
        const row = db.query<Record<string, unknown>, string[]>(`select * from ${key.tbl} where ${isKey(key.tbl)}`);
        return { ...key, row: row.get(...keyValues(key)) };
      });

  /** Write to the store what work on the copy has changed. */
  async function writeBack(tx: TransactionSQL, changes: CopyChange[]) {
    if (!changes.length) return;
    await setWorkedOut(tx, true);
    for (const [tbl, ofTable] of Map.groupBy(changes, (change) => change.tbl)) {
      const gone = ofTable.filter(({ row }) => !row).map(({ owner, name }) => ({ owner, name }));
      if (gone.length)
        await tx.unsafe(
          `delete from ${tbl} t using jsonb_to_recordset($1::text::jsonb) as g (owner text, name text)
           where ${matchesRow(COPIED_TABLES[tbl], "g")}`,
          [JSON.stringify(gone)],
        );
      const rows = ofTable.flatMap(({ row }) => (row ? [asStoreRow(row)] : []));
      const { columns, onConflict } = upserts[tbl];
      if (rows.length)
        await tx.unsafe(
          `insert into ${tbl} (${columns.join(", ")}) select ${columns.join(", ")}
           from jsonb_populate_recordset(null::${tbl}, $1::text::jsonb) ${onConflict}`,
          [JSON.stringify(rows)],
        );
    }
    await setWorkedOut(tx, false);
  }

  /** Do `work` on the copy as `tx` has the store, and write what that changes in `tx`. `changed` are the cells that `tx` has
   * changed itself already. */
  async function work(tx: TransactionSQL, doWork: (on: Database) => void, changed: CellAddress[] = []) {
    const news = await changesSince(tx);
    const lastBefore = last;
    let made: CopyChange[];
    db.run(`savepoint catboat_compute_turn`);
    try {
      apply(news);
      doWork(db);
      recordBagValues(db, changed, last + 1);
      made = changesMade();
    } finally {
      db.run(`rollback to catboat_compute_turn`);
      db.run(`release catboat_compute_turn`);
      last = lastBefore;
    }
    await writeBack(tx, made);
  }

  /** Work out the formulas that the cells `tx` has changed reach, as a write ends (`settle`, in `cells/recalculate.ts`).
   * `first`, on a Preview's copy, puts in what its sources would bring. */
  async function settle(tx: TransactionSQL, bySql = false, first?: (on: Database) => void) {
    const marked = (await tx`delete from catboat_cell_dirty returning member, path`) as CellAddress[];
    if (!marked.length && !first) return;
    const doWork = (on: Database) => {
      const mark = on.query(`insert into catboat_cell_dirty (member, path) values (?, ?)`);
      for (const { member, path } of marked) mark.run(member, path);
      first?.(on);
      settleCells(on, bySql);
    };
    await work(tx, doWork, marked);
  }

  return { db, changesSince, apply: (changes: StoreChange[]) => db.transaction(() => apply(changes))(), work, settle };
}

/** Work out what `tx` has changed of the cells where no member's write does: an assembly's migrations, as they are tried and
 * as they are approved. */
export async function settlePg(tx: TransactionSQL, secret: string) {
  const { db, settle } = createCopy(secret);
  try {
    await settle(tx);
  } finally {
    db.close();
  }
}

/** The copy's database: compute's own tables and rules, the members it asks about, and a log of each row that work on it
 * changes. */
function copyDatabase(secret: string) {
  const db = new Database(":memory:");
  seals(db, secret);
  db.run(`create table member (id integer primary key, name text, agent integer not null);
    create view asks (who, member, agent) as select id, id, agent from member`);
  computeTables(db);
  bagTables(db);
  db.run(rules);
  // the rows that work on the copy changed, to be written back. The store's table of this name has the same keys, each numbered
  db.run(`create table catboat_compute_log (tbl text, owner text, name text)`);
  for (const [table, [owner, name]] of COPIED_TABLE_KEYS)
    for (const [change, row] of [
      ["insert", "new"],
      ["update", "new"],
      ["delete", "old"],
    ])
      db.run(`create trigger catboat_change_${table}_${change} after ${change} on ${table} begin
        insert into catboat_compute_log values ('${table}', ${row}.${owner}, ${name ? `${row}.${name}` : "''"});
      end`);
  return db;
}

/** For each table, its columns, and the SQL that ends an insert so that a row already there is replaced. */
const upsertsFor = (db: Database) =>
  Object.fromEntries(
    COPIED_TABLE_KEYS.map(([table, key]) => {
      const columns = db
        .query<{ name: string }, []>(`pragma table_info(${table})`)
        .all()
        .map(({ name }) => name);
      const replaced = columns.map((column) => `${column} = excluded.${column}`).join(", ");
      return [table, { columns, onConflict: `on conflict (${key.join(", ")}) do update set ${replaced}` }];
    }),
  ) as Record<CopiedTable, { columns: string[]; onConflict: string }>;

/** The order that changes go into the copy in. Its own rules change other rows after a member or a source's entry, so those
 * go first, and the other rows are then put as the store has them. */
function applyOrder({ tbl, name }: RowKey) {
  if (tbl === "member") return 0;
  if (tbl !== "catboat_cell") return 3;
  return name.startsWith("sources/") ? 1 : 2;
}

/** SQL for the row whose key is given in order, and those values. */
const isKey = (tbl: CopiedTable) =>
  COPIED_TABLES[tbl].map((column: string, n: number) => `${column} = ?${n + 1}`).join(" and ");
const keyValues = ({ tbl, owner, name }: RowKey) => (COPIED_TABLES[tbl].length > 1 ? [owner, name] : [owner]);

/** A row of the copy's as PostgreSQL takes it. Its text can't hold a NUL, which a formula's own words may (in a value it is
 * written \u0000); and who a cell is shared with is JSON there, not text. */
function asStoreRow(row: Record<string, unknown>) {
  const stored = Object.fromEntries(
    Object.entries(row).map(([column, value]) => [
      column,
      typeof value === "string" ? value.replaceAll("\0", "") : value,
    ]),
  );
  return typeof stored.shared === "string" ? { ...stored, shared: JSON.parse(stored.shared) as Json } : stored;
}
