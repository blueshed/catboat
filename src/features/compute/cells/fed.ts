// What a member's source writes: the cell it feeds, and, where it can't run, why, on its own cell and on that one.
import type { Database } from "bun:sqlite";

import { MAX_VALUE } from "../sources/credentials/credentials.ts";
import type { By } from "../sources/kept.ts";
import { fedBy, parsed, rowOf } from "./cells.ts";
import { settle } from "./settle.ts";
import type { Json } from "./shinko/formula.ts";

/** Set the cell a source of `member`'s feeds, and work out all that reads it, while the source's entry says what it said
 * as it began: one changed or taken away since sets nothing. The cell takes the type said, but where that is the type it
 * has, the way the member chose to show it is kept. Answers each cell that has changed (`settle`), or nothing where it
 * isn't set. */
export function setCell(db: Database, member: number, into: string, value: Json, type: string | undefined, by: By) {
  const entry = rowOf(db, member, `sources/${by.id}`);
  if (!entry || JSON.stringify(parsed(entry.value)) !== by.said) return;
  const json = value === undefined ? null : JSON.stringify(value);
  if (json !== null && Buffer.byteLength(json) > MAX_VALUE) throw new Error("a value is at most 5 MiB, as JSON");
  db.run(
    `insert into catboat_cell (member, path, value, type, at) values (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ'))
     on conflict (member, path) do update set value = ?3, formula = null, error = null, trouble = null,
       type = iif(substr(type, 1, length(?4) + 1) = ?4 || ';', type, coalesce(?4, type)),
       at = strftime('%Y-%m-%dT%H:%M:%fZ')`,
    [member, fedBy(into), json, type ?? null],
  );
  // when the source set it, as the cell says it: one set since, by anyone, says another time
  db.run(
    `insert into catboat_source_set (member, source, at) select ?1, ?2, at from catboat_cell where member = ?1 and path = ?3
     on conflict (member, source) do update set at = excluded.at`,
    [member, by.id, fedBy(into)],
  );
  return settle(db);
}

/** Say on a source's own cell (`sources/<id>`) why it can't run, and on the cell it feeds why that isn't kept up (`behind`);
 * or, with no why, take each away. */
export function sayCell(
  db: Database,
  member: number,
  source: string,
  why: string | undefined,
  into?: string,
  behind?: string,
) {
  db.run(`update catboat_cell set error = ?3 where member = ?1 and path = ?2 and error is not ?3`, [
    member,
    source,
    why ?? null,
  ]);
  if (into !== undefined) {
    trouble(db, member, source, into, behind);
    const target = fedBy(into);
    if (!rowOf(db, member, target))
      db.run(
        `insert into catboat_cell_dirty (member, path) select ?1, ?2
         where not exists (select 1 from catboat_cell_dirty where member = ?1 and path = ?2)`,
        [member, target],
      );
  }
  settle(db);
}

/** Say on the cell a source feeds why it isn't kept up; or, with no why, take away what that source said. A cell since
 * made a formula isn't the source's to say of, nor is one it no longer feeds, as it was changed or taken away since. */
function trouble(db: Database, member: number, source: string, into: string, why: string | undefined) {
  if (why === undefined)
    db.run(
      `update catboat_cell set trouble = null where member = ?1 and path = ?2 and formula is null
         and substr(trouble, 1, length(?3)) = ?3`,
      [member, fedBy(into), `${source}: `],
    );
  else
    db.run(
      `update catboat_cell set trouble = ?3 where member = ?1 and path = ?2 and formula is null and trouble is not ?3
         and exists (select 1 from catboat_cell where member = ?1 and path = ?4 and value ->> 'into' = ?5)`,
      [member, fedBy(into), `${source}: ${why}`, source, into],
    );
}
