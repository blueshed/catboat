// A table's rows, read from SQLite and put in PostgreSQL: each value as its column takes it.
import type { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import { quoteName } from "../../store/postgres/sql.ts";

export type Row = Record<string, unknown>;

type SqliteValue = string | number | bigint | Uint8Array | null;
const FALSE = /^(?:|0|f|false|n|no|off)$/i;

/** One of SQLite's values as a column of Postgres's takes it. What SQLite keeps as JSON of its own (`jsonb()`) is bytes,
 * and only it reads them. */
function coerceValue(db: Database, v: SqliteValue, pgType: string): unknown {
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
type Cols = [name: string, type: string][];

/** Put a table's rows in PostgreSQL's. It keeps no NUL in words, so one is taken out, and said. A value that can't be moved
 * stops it, and the table is said. */
export async function put(
  db: Database,
  tx: TransactionSQL,
  table: string,
  cols: Cols,
  rows: Row[],
  warnings: string[],
) {
  const cleaned = new Set<string>();
  const names = cols.map(([name]) => quoteName(name)).join(", ");
  // a statement takes at most 65,535 values
  const most = Math.max(1, Math.min(200, Math.floor(30_000 / Math.max(1, cols.length))));
  for (let at = 0; at < rows.length; at += most) {
    const values: unknown[] = [];
    const tuples = rows.slice(at, at + most).map((row) => {
      const holders = cols.map(([name, type]) => {
        let value: unknown;
        try {
          value = coerceValue(db, (row[name] ?? null) as SqliteValue, type);
        } catch (e) {
          throw new Error(`${table}.${name} can't be moved: ${(e as Error).message}`, { cause: e });
        }
        if (typeof value === "string" && value.includes("\0")) {
          value = value.replaceAll("\0", "");
          cleaned.add(name);
        }
        return `$${values.push(value)}${type === "jsonb" ? "::text::jsonb" : ""}`;
      });
      return `(${holders.join(", ")})`;
    });
    await tx
      .unsafe(`insert into ${quoteName(table)} (${names}) overriding system value values ${tuples.join(", ")}`, values)
      .catch((e: Error) => {
        throw new Error(`${table} can't be moved: ${e.message}`, { cause: e });
      });
  }
  for (const name of cleaned)
    warnings.push(`table ${table}.${name}: took a NUL character out of its words, which PostgreSQL doesn't keep`);
}

/** Number a table on from the highest id it has given: the highest it holds, or `given`, what SQLite kept of an
 * `autoincrement` table, whose ids aren't given again. */
export async function syncIdentity(tx: TransactionSQL, table: string, col: string, given = 0) {
  await tx.unsafe(
    `select setval(pg_get_serial_sequence($1, $2), n)
     from (select greatest(max(${quoteName(col)}), $3::bigint) as n from ${quoteName(table)}) as at where n > 0`,
    [quoteName(table), col, given],
  );
}

/** A table's rows, its whole numbers as they are: SQLite's may be more than a `number` holds. */
export const rowsOf = (db: Database, table: string) =>
  db
    .query<Row, []>(`select * from ${quoteName(table)}`)
    .safeIntegers(true)
    .all();
