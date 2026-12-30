// Copies a table's rows from SQLite to PostgreSQL, each value turned into what its column holds there.
import type { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import { COPIED_TABLES, setWorkedOut } from "../compute/tables.pg.ts";
import { quoteName } from "../postgres/sql.ts";

export type Row = Record<string, unknown>;

type SqliteValue = string | number | bigint | Uint8Array | null;
const FALSE = /^(?:|0|f|false|n|no|off)$/i;

/** A SQLite value as a PostgreSQL column of this type takes it. JSON that SQLite keeps in its own binary form (`jsonb()`) is
 * bytes that only SQLite can read, so it is asked for the words. */
function toColumnValue(db: Database, v: SqliteValue, pgType: string): unknown {
  if (v === null) return null;
  if (pgType === "boolean") return typeof v === "string" ? !FALSE.test(v.trim()) : Boolean(v);
  if (pgType === "bytea") return Buffer.from(v instanceof Uint8Array ? v : new TextEncoder().encode(String(v)));
  if (pgType === "jsonb") {
    if (v instanceof Uint8Array) return db.query<{ json: string }, [Uint8Array]>(`select json(?) as json`).get(v)!.json;
    return typeof v === "string" ? v : String(v);
  }
  if (pgType === "bigint" && typeof v === "number" && !Number.isInteger(v))
    throw new Error(`${v} isn't a whole number, as its column says it is`);
  return pgType === "text" && !(v instanceof Uint8Array) ? String(v) : v;
}

/** The columns of a table, each with its type in PostgreSQL. */
type Columns = [name: string, type: string][];

/** Insert a table's rows. PostgreSQL keeps no NUL character in text, so each is taken out, with a warning. A value that can't
 * be moved stops the move, with an error that names its table and column. */
export async function insertRows(
  db: Database,
  tx: TransactionSQL,
  table: string,
  cols: Columns,
  rows: Row[],
  warnings: string[],
) {
  const hadNul = new Set<string>();
  const names = cols.map(([name]) => quoteName(name)).join(", ");
  // a statement takes at most 65,535 values
  const rowsAtOnce = Math.max(1, Math.min(200, Math.floor(30_000 / Math.max(1, cols.length))));
  for (let at = 0; at < rows.length; at += rowsAtOnce) {
    const values: unknown[] = [];
    const tuples = rows.slice(at, at + rowsAtOnce).map((row) => {
      const placeholders = cols.map(([name, type]) => {
        let value: unknown;
        try {
          value = toColumnValue(db, (row[name] ?? null) as SqliteValue, type);
        } catch (e) {
          throw new Error(`${table}.${name} can't be moved: ${(e as Error).message}`, { cause: e });
        }
        if (typeof value === "string" && value.includes("\0")) {
          value = value.replaceAll("\0", "");
          hadNul.add(name);
        }
        return `$${values.push(value)}${type === "jsonb" ? "::text::jsonb" : ""}`;
      });
      return `(${placeholders.join(", ")})`;
    });
    await tx
      .unsafe(`insert into ${quoteName(table)} (${names}) overriding system value values ${tuples.join(", ")}`, values)
      .catch((e: Error) => {
        throw new Error(`${table} can't be moved: ${e.message}`, { cause: e });
      });
  }
  for (const name of hadNul)
    warnings.push(`table ${table}.${name}: took a NUL character out of its words, which PostgreSQL doesn't keep`);
}

/** Have a table number its next row after the highest id it has, or after `lastId` where that is higher: SQLite remembers the
 * last id of an `autoincrement` table, so that a deleted row's id isn't given again. */
export async function continueNumbering(tx: TransactionSQL, table: string, col: string, lastId = 0) {
  await tx.unsafe(
    `select setval(pg_get_serial_sequence($1, $2), n)
     from (select greatest(max(${quoteName(col)}), $3::bigint) as n from ${quoteName(table)}) as at where n > 0`,
    [quoteName(table), col, lastId],
  );
}

/** Read a table's rows. Whole numbers are read as `bigint`, as SQLite's may be more than a `number` holds. */
export const readRows = (db: Database, table: string) =>
  db
    .query<Row, []>(`select * from ${quoteName(table)}`)
    .safeIntegers(true)
    .all();

// Moves catboat's own tables, which have the same names and columns in both databases, so their rows are copied as they are.

/** The tables that are moved after `member`, in this order, as rows of one may point at rows of one before it. An encrypted link
 * or credential is copied encrypted, and the same `LINK_KEY` reads it. */
export const MOVED = [
  "catboat_link",
  "catboat_account",
  "catboat_auth",
  "catboat_session",
  "catboat_file",
  "catboat_trail",
  "catboat_trail_limit",
  ...Object.keys(COPIED_TABLES).filter((name) => name !== "member"),
  "catboat_cell_dirty",
];

/** The tables that aren't moved. The assemblies' code is written in a folder instead, and the rest a server fills again. */
export const NOT_MOVED = new Set([
  "catboat_assembly",
  "catboat_assembly_code",
  "catboat_assembly_live",
  "catboat_assembly_seen",
  "catboat_cell_input",
  "catboat_forward",
  "catboat_present",
  "catboat_sweeping",
]);

/** Insert the rows of catboat's tables, with the columns that both databases have: an older store may lack some, or have others. */
export async function insertCatboatRows(
  db: Database,
  tx: TransactionSQL,
  schema: string,
  rowsByTable: Map<string, Row[]>,
  lastIds: Map<string, number>,
  warnings: string[],
) {
  const columns = (await tx`
    select c.relname as tbl, a.attname as col, format_type(a.atttypid, a.atttypmod) as type, a.attidentity <> '' as numbered
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = ${schema}::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
  `) as { tbl: string; col: string; type: string; numbered: boolean }[];
  // the cells' results are moved with them, so the triggers needn't mark any to be worked out again
  await setWorkedOut(tx, true);
  for (const [table, rows] of rowsByTable) {
    const shared = columns.filter(({ tbl, col }) => tbl === table && rows[0] && col in rows[0]);
    await insertRows(
      db,
      tx,
      table,
      shared.map(({ col, type }) => [col, type]),
      rows,
      warnings,
    );
    for (const { col } of shared.filter((c) => c.numbered)) await continueNumbering(tx, table, col, lastIds.get(table));
  }
  await setWorkedOut(tx, false);
}
