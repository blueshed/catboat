// What each bag is still to keep, on PostgreSQL. A bag keeps every value of the cell it reads, one for each commit; but there
// a server may hear of two commits together, and for a while no server may run the sources at all. So each write records,
// for every bag that reads what it changed, what that now is, and whichever server runs the bag takes them from there.
import type { Database } from "bun:sqlite";

import { type CellAddress, MAX_VALUE, resolve, rowOf } from "../cells/cells.ts";
import { lookup } from "../cells/lookup.ts";
import type { Json } from "../cells/shinko/formula.ts";
import { sourceOf } from "../sources/source-entry.ts";

/** The values a bag is still to keep, each with the number of its commit, and no value where the cell was gone. */
export type BagValues = [commit: number, value?: Json][];

/** `catboat_bag_due` is copied from the store: each bag's `BagValues`. `bag` is the copy's alone: what each bag reads. */
export const bagTables = (db: Database) =>
  db.run(`create table catboat_bag_due (member integer, source text, due text not null, primary key (member, source));
    create table bag (member integer, source text, of integer, path text, "from" text, primary key (member, source))`);

/** Record what the source at `path` reads, where it is a bag, so that a change of that finds it. */
export function recordBag(db: Database, member: number, path: string) {
  const id = path.slice("sources/".length);
  db.query(`delete from bag where member = ? and source = ?`).run(member, id);
  const source = sourceOf(JSON.parse(rowOf(db, member, path)?.value ?? "null") as Json);
  if (typeof source === "string" || source.kind !== "bag") return;
  const target = resolve(member, "", source.from)!;
  const readFrom = target.member === "*" ? null : target.member;
  db.query(`insert into bag values (?, ?, ?, ?, ?)`).run(member, id, readFrom, target.path, source.from);
}

/** For each bag that reads a cell this commit has changed, record what it now reads. Those cells are the ones the write
 * marked (`changed`), and those that working it out here has changed since. */
export function recordBagValues(db: Database, changed: CellAddress[], commit: number) {
  const bags = db
    .query<{ member: number; source: string; from: string; due: string | null }, [string]>(
      `with changed (member, path) as (select value ->> 'member', value ->> 'path' from json_each(?)
         union select cast(owner as integer), name from catboat_compute_log where tbl = 'catboat_cell')
       select distinct b.member, b.source, b."from", d.due
       from bag b join changed c on (b.of is null or b.of = c.member)
           and (instr(c.path || '/', b.path || '/') = 1 or instr(b.path || '/', c.path || '/') = 1)
         left join catboat_bag_due d on d.member = b.member and d.source = b.source`,
    )
    .all(JSON.stringify(changed));
  for (const { member, source, from, due } of bags) {
    const values = JSON.parse(due ?? "[]") as BagValues;
    const value = lookup(db, member, "", from);
    // still nothing there, as with a cell that another member hasn't shared: recorded once, however often that changes
    const wasNothing = values.at(-1)?.length === 1;
    if (value === undefined && wasNothing) continue;
    values.push(value === undefined ? [commit] : [commit, value]);
    db.query(`insert into catboat_bag_due values (?1, ?2, ?3) on conflict do update set due = ?3`).run(
      member,
      source,
      withinLimit(values),
    );
  }
}

/** The values as JSON text, the oldest dropped until it is no more than a cell may hold. A bag that can't run takes none of
 * them, and they would grow for ever. */
function withinLimit(values: BagValues) {
  let kept = values;
  let text = JSON.stringify(kept);
  while (kept.length > 1 && Buffer.byteLength(text) > MAX_VALUE) {
    kept = kept.slice(Math.ceil(kept.length / 2));
    text = JSON.stringify(kept);
  }
  return text;
}
