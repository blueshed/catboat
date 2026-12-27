// What each bag is still to keep, on the copy compute works on: a bag keeps every value of what it reads, one a commit, though
// its source is run later, by whichever server runs the sources.
import type { Database } from "bun:sqlite";

import { lookup, MAX_VALUE, resolve, rowOf } from "../cells/cells.ts";
import type { Json } from "../cells/shinko/formula.ts";
import { sourceOf } from "../sources/source-entry.ts";

/** A cell a write has changed. */
export type Mark = { member: number; path: string };
/** What a bag is still to keep, as `catboat_bag_due` has it: each by its commit's turn, with no value where there was none. */
export type Due = [turn: number, value?: Json][];
/** What the copy keeps of them: what each is to keep (`catboat_bag_due`), and what each reads. */
export const bagTables = (db: Database) =>
  db.run(`create table catboat_bag_due (member integer, source text, due text not null, primary key (member, source));
    create table bag (member integer, source text, of integer, path text, "from" text, primary key (member, source))`);

/** Keep what the bag at `path` reads, where it is one, so a change of that is kept for it (`keepDue`). */
export function keepBag(db: Database, member: number, path: string) {
  const id = path.slice("sources/".length);
  db.query(`delete from bag where member = ? and source = ?`).run(member, id);
  const source = sourceOf(JSON.parse(rowOf(db, member, path)?.value ?? "null") as Json);
  if (typeof source === "string" || source.kind !== "bag") return;
  const to = resolve(member, "", source.from)!;
  db.query(`insert into bag values (?, ?, ?, ?, ?)`).run(
    member,
    id,
    to.member === "*" ? null : to.member,
    to.path,
    source.from,
  );
}

/** Keep, for each bag that reads what this commit has changed, by `marks` or by the copy's work, what it now is, by the commit's turn. */
export function keepDue(db: Database, marks: Mark[], turn: number) {
  const bags = db
    .query<{ member: number; source: string; from: string; due: string | null }, [string]>(
      `with changed (member, path) as (select value ->> 'member', value ->> 'path' from json_each(?)
         union select cast(owner as integer), name from catboat_compute_log where tbl = 'catboat_cell')
       select distinct b.member, b.source, b."from", d.due
       from bag b join changed c on (b.of is null or b.of = c.member)
           and (instr(c.path || '/', b.path || '/') = 1 or instr(b.path || '/', c.path || '/') = 1)
         left join catboat_bag_due d on d.member = b.member and d.source = b.source`,
    )
    .all(JSON.stringify(marks));
  for (const { member, source, from, due } of bags) {
    const value = lookup(db, member, "", from);
    const had = JSON.parse(due ?? "[]") as Due;
    // nothing there still, as of one another member hasn't shared: kept once, however often it changes
    if (value === undefined && had.at(-1)?.length === 1) continue;
    const all: Due = [...had, value === undefined ? [turn] : [turn, value]];
    // one that can't run keeps none of them: no more is held for it than a cell may hold
    let text = JSON.stringify(all);
    while (all.length > 1 && Buffer.byteLength(text) > MAX_VALUE) {
      all.splice(0, Math.ceil(all.length / 2));
      text = JSON.stringify(all);
    }
    db.query(`insert into catboat_bag_due values (?1, ?2, ?3) on conflict do update set due = ?3`).run(
      member,
      source,
      text,
    );
  }
}
