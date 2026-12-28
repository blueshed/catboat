// Catboat's own tables, moved as they are.
import type { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import { COPIED_TABLES, setWorkedOut } from "../../features/compute/postgres/tables.ts";
import { put, type Row, syncIdentity } from "./rows.ts";

/** Catboat's own tables beside `member`, moved as they are, in the order their rows point at each other. A sealed link or
 * credential stays sealed, and opens with the same `LINK_KEY`. */
export const OWN = [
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

/** Those that aren't: an assembly's are put in a folder, and the rest are made again as a server runs. */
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

/** Put catboat's own tables' rows in, each column that is in both: a store from an older version may have fewer, or more. */
export async function moveOwn(
  db: Database,
  tx: TransactionSQL,
  schema: string,
  own: Map<string, Row[]>,
  given: Map<string, number>,
  warnings: string[],
) {
  const columns = (await tx`
    select c.relname as tbl, a.attname as col, format_type(a.atttypid, a.atttypmod) as type, a.attidentity <> '' as numbered
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = ${schema}::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
  `) as { tbl: string; col: string; type: string; numbered: boolean }[];
  // what the cells work out is moved too, so nothing is marked to be worked out again
  await setWorkedOut(tx, true);
  for (const [table, rows] of own) {
    const mine = columns.filter(({ tbl, col }) => tbl === table && rows[0] && col in rows[0]);
    await put(
      db,
      tx,
      table,
      mine.map(({ col, type }) => [col, type]),
      rows,
      warnings,
    );
    for (const { col } of mine.filter((c) => c.numbered)) await syncIdentity(tx, table, col, given.get(table));
  }
  await setWorkedOut(tx, false);
}
