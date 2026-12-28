// Moves catboat's own tables, which have the same names and columns in both databases, so their rows are copied as they are.
import type { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import { COPIED_TABLES, setWorkedOut } from "../../features/compute/postgres/tables.ts";
import { continueNumbering, insertRows, type Row } from "./rows.ts";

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
