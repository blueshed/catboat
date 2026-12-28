// What the server writes for a member's source: the cell it feeds, and, where it can't run, why.
import type { Database } from "bun:sqlite";

import type { SetBy } from "../sources/source-types.ts";
import { cellFedBy, MAX_VALUE, parsed, rowOf } from "./cells.ts";
import { settle } from "./recalculate.ts";
import type { Json } from "./shinko/formula.ts";

/** Set the cell that a source of `member`'s feeds, and work out all that reads it. Answers each cell that has changed, as
 * `settle` does; or nothing, where the source's entry has changed or gone since it began, and so nothing is set.
 *
 * The cell takes the media type given. Where it has that type already, it keeps the options the member chose for how it
 * shows (`application/json; shows=money`). */
export function setFedCell(
  db: Database,
  member: number,
  into: string,
  value: Json,
  type: string | undefined,
  by: SetBy,
) {
  const source = rowOf(db, member, `sources/${by.id}`);
  if (!source || JSON.stringify(parsed(source.value)) !== by.entry) return;
  const json = value === undefined ? null : JSON.stringify(value);
  if (json !== null && Buffer.byteLength(json) > MAX_VALUE) throw new Error("a value is at most 5 MiB, as JSON");
  const cell = cellFedBy(into);
  db.run(
    `insert into catboat_cell (member, path, value, type, at) values (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ'))
     on conflict (member, path) do update set value = ?3, formula = null, error = null, trouble = null,
       type = iif(substr(type, 1, length(?4) + 1) = ?4 || ';', type, coalesce(?4, type)),
       at = strftime('%Y-%m-%dT%H:%M:%fZ')`,
    [member, cell, json, type ?? null],
  );
  // the cell's own time, copied: once anyone else sets the cell the two differ, so the source knows it wasn't the last
  db.run(
    `insert into catboat_source_set (member, source, at) select ?1, ?2, at from catboat_cell where member = ?1 and path = ?3
     on conflict (member, source) do update set at = excluded.at`,
    [member, by.id, cell],
  );
  return settle(db);
}

/** Say why a source can't run: on its own cell (`sources/<id>`), and on the cell it feeds (`into`) why that is out of date
 * (`trouble`). With neither given, what each said is taken away. */
export function reportSource(
  db: Database,
  member: number,
  source: string,
  error: string | undefined,
  into?: string,
  trouble?: string,
) {
  db.run(`update catboat_cell set error = ?3 where member = ?1 and path = ?2 and error is not ?3`, [
    member,
    source,
    error ?? null,
  ]);
  if (into !== undefined) {
    if (trouble === undefined) clearTrouble(db, member, source, into);
    else setTrouble(db, member, source, into, trouble);
    if (!rowOf(db, member, cellFedBy(into))) markChanged(db, member, cellFedBy(into));
  }
  settle(db);
}

/** Say on the cell that a source feeds why it is out of date. A cell since made a formula isn't the source's to speak of,
 * nor is one that the source's entry no longer names. */
const setTrouble = (db: Database, member: number, source: string, into: string, trouble: string) =>
  db.run(
    `update catboat_cell set trouble = ?3 where member = ?1 and path = ?2 and formula is null and trouble is not ?3
       and exists (select 1 from catboat_cell where member = ?1 and path = ?4 and value ->> 'into' = ?5)`,
    [member, cellFedBy(into), `${source}: ${trouble}`, source, into],
  );

/** Take away what this source said on the cell, and nothing that another did. */
const clearTrouble = (db: Database, member: number, source: string, into: string) =>
  db.run(
    `update catboat_cell set trouble = null where member = ?1 and path = ?2 and formula is null
       and substr(trouble, 1, length(?3)) = ?3`,
    [member, cellFedBy(into), `${source}: `],
  );

/** Mark a cell that isn't there as changed, so that the formulas which read it say what its source does. */
const markChanged = (db: Database, member: number, path: string) =>
  db.run(
    `insert into catboat_cell_dirty (member, path) select ?1, ?2
     where not exists (select 1 from catboat_cell_dirty where member = ?1 and path = ?2)`,
    [member, path],
  );
