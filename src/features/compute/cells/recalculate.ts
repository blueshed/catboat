// Works out every formula that a write reaches, inside that write, so a cell and all that reads it change together.
import type { Database } from "bun:sqlite";

import { No } from "../../../store/write.ts";
import { type CellAddress, type CellRow, keyOf, pathAndParents, resolve, rowOf } from "./cells.ts";
import { FUNCTIONS } from "./functions.ts";
import { lookup, type ReadableCell } from "./lookup.ts";
import { inReadingOrder } from "./reading-order.ts";
import { check, FormulaError, refs, run } from "./shinko/formula.ts";

/** The most formulas one write works out. */
const MOST_FORMULAS = 10_000;
/** The most steps one formula takes, about a tenth of a second, so that one which would run on holds nobody up for long. */
const MOST_STEPS = 10_000_000;

/** A formula of `owner`'s as shinko's language reads it: each `{~/x}` in it is written as `{/<owner>/x}`. */
export function absolute(formula: string, owner: number) {
  let written = "";
  let from = 0;
  for (const { ref, start, end } of refs(formula, true)) {
    if (!ref.startsWith("~/")) continue;
    written += `${formula.slice(from, start)}{/${owner}/${ref.slice(2)}}`;
    from = end;
  }
  return written + formula.slice(from);
}

/** Record what the formula of the cell at `path` reads, so that a change to any of it finds this cell. A formula that can't
 * be read is recorded as reading nothing, and why is thrown. */
export function keepReads(db: Database, member: number, path: string) {
  db.run(`delete from catboat_cell_input where member = ? and path = ?`, [member, path]);
  const formula = rowOf(db, member, path)?.formula;
  if (formula == null) return;
  check(absolute(formula, member));
  for (const { ref } of refs(formula, true)) {
    const target = resolve(member, path, ref);
    if (!target) continue;
    const readFrom = target.member === "*" ? null : target.member;
    db.run(`insert into catboat_cell_input (member, path, ref_member, ref_path) values (?, ?, ?, ?)`, [
      member,
      path,
      readFrom,
      target.path,
    ]);
  }
}

/** Work out again every formula that the cells marked changed (`catboat_cell_dirty`) reach: each once, after all it reads,
 * and only where something it reads has changed. Formulas that read each other in a circle keep their values and say so.
 * Answers each cell that has changed, as `<member>/<path>`.
 *
 * A formula that can't be read is refused, and the write with it. `bySql` says that the app's own SQL changed the cells, so
 * there is no member's write to refuse: the formula says why on its own cell instead. */
export function settle(db: Database, bySql = false) {
  const changedCells = new Set<string>();
  let writtenHere = new Set<string>();
  let workedOut = 0;
  for (;;) {
    // what this function wrote in the last round is marked too, and its readers are worked out already
    const changed = takeMarkedCells(db).filter((cell) => !writtenHere.has(keyOf(cell)));
    if (!changed.length) return changedCells;
    for (const cell of changed) {
      changedCells.add(keyOf(cell));
      recordReads(db, cell, bySql);
    }

    writtenHere = new Set();
    const { formulas, readers } = formulasReached(db, changed);
    const needsWork = new Set(changed.flatMap((cell) => [keyOf(cell), ...readers.get(keyOf(cell))!]));
    // everyone's cells at a path are read once for all the formulas here, as each is worked out after all it reads
    const cache = new Map<string, Map<number, ReadableCell[]>>();

    for (const group of inReadingOrder(formulas.keys(), readers)) {
      if (!group.some((key) => needsWork.has(key))) continue;
      const isCircular = group.length > 1 || readers.get(group[0]!)!.includes(group[0]!);
      for (const key of group) {
        if (++workedOut > MOST_FORMULAS) {
          if (bySql) return changedCells; // no write to refuse: the rest keep their last values
          throw new No("that is more to work out than one write may do");
        }
        const row = formulas.get(key)!;
        const result = isCircular
          ? { value: row.value, error: "it reads itself, round about", trouble: null }
          : workOut(db, row, cache);
        if (!writeResult(db, row, result)) continue;
        writtenHere.add(key);
        changedCells.add(key);
        for (const reader of readers.get(key)!) needsWork.add(reader);
      }
    }
  }
}

const takeMarkedCells = (db: Database) =>
  db.query<CellAddress, []>(`delete from catboat_cell_dirty returning member, path`).all();

function recordReads(db: Database, { member, path }: CellAddress, bySql: boolean) {
  try {
    keepReads(db, member, path);
  } catch (e) {
    if (!bySql) throw new No(`${path}: ${(e as Error).message}`);
  }
}

/** Every formula that a change to these cells may reach, by its key: those among them, those that read them, those that read
 * those, and so on. `readers` gives the keys of the formulas that read each of these. */
function formulasReached(db: Database, changed: CellAddress[]) {
  const formulas = new Map<string, CellRow>();
  const readers = new Map<string, string[]>();
  const follow = (cell: CellAddress) => {
    const found = readersOf(db, cell);
    readers.set(keyOf(cell), found.map(keyOf));
    for (const reader of found)
      if (!formulas.has(keyOf(reader))) formulas.set(keyOf(reader), rowOf(db, reader.member, reader.path)!);
  };
  for (const cell of changed) {
    const row = rowOf(db, cell.member, cell.path);
    if (row?.formula != null) formulas.set(keyOf(cell), row);
    follow(cell);
  }
  // this goes on through the formulas that `follow` adds as it runs
  for (const [key, row] of formulas) if (!readers.has(key)) follow(row);
  return { formulas, readers };
}

/** The cells whose formulas read this one, or one above or below it (`keepReads` recorded which). */
const readersOf = (db: Database, { member, path }: CellAddress) =>
  db
    .query<CellAddress, [number, string, string, string]>(
      `select member, path from catboat_cell_input
       where ref_path in (select value from json_each(?2)) and (ref_member = ?1 or ref_member is null)
       union
       select member, path from catboat_cell_input
       where ref_path > ?3 and ref_path < ?4 and (ref_member = ?1 or ref_member is null)`,
    )
    .all(member, pathAndParents(path), `${path}/`, `${path}0`);

type Result = Pick<CellRow, "value" | "error" | "trouble">;

/** What a formula comes to: its value; or, where it fails, the value it had and why. Where it reads a cell that is out of
 * date, `trouble` says why, of the first such. Of another member's it says no more than that it is, as the cell where that
 * began may be one they share with no one. */
function workOut(
  db: Database,
  { member, path, value, formula }: CellRow,
  cache: Map<string, Map<number, ReadableCell[]>>,
): Result {
  let trouble: string | null = null;
  const onStale = (whose: number, cell: ReadableCell) =>
    (trouble ??= whose === member ? cell.stale! : `/${whose}/${cell.path}: it isn't up to date`);
  try {
    const result = run(absolute(formula!, member), (ref) => lookup(db, member, path, ref, cache, onStale), {
      steps: MOST_STEPS,
      functions: FUNCTIONS,
    });
    return { value: result === undefined ? null : JSON.stringify(result), error: null, trouble };
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
    return { value, error: e.message, trouble: null };
  }
}

/** Keep a formula's result; answers whether it differs from what was there. */
const writeResult = (db: Database, { member, path }: CellAddress, { value, error, trouble }: Result) =>
  db
    .query<unknown, [string | null, string | null, string | null, number, string]>(
      `update catboat_cell set value = ?1, error = ?2, trouble = ?3
       where member = ?4 and path = ?5 and (value is not ?1 or error is not ?2 or trouble is not ?3)`,
    )
    .run(value, error, trouble, member, path).changes > 0;
