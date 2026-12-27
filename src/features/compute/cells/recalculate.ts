// Every formula a write reaches, worked out inside that write: once each, in the order they read each other.
import type { Database } from "bun:sqlite";

import { No } from "../../../store/write.ts";
import { keyOf, lookup, type Near, resolve, type Row, rowOf, type Spot, upTo } from "./cells.ts";
import { check, FormulaError, type HostFunction, refs, run } from "./shinko/formula.ts";

/** The most formulas one write works out. */
const MOST = 10_000;
/** The most steps one formula does, about a tenth of a second, so one that would run on holds nobody up for long. */
const STEPS = 10_000_000;

/** An ISO time that says its zone, or a day alone (a day in UTC): any server reads it the same. */
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;
/** How far ahead of UTC a time says it is, in milliseconds: its day is said in that zone. */
const offset = (at: string) => {
  const zone = /([+-])(\d{2}):(\d{2})$/.exec(at);
  return zone ? (zone[1] === "-" ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3])) * 60_000 : 0;
};
/** What a formula may call beside shinko's language: `time(at)`, a time in milliseconds since 1970, so a deadline or an age
 * is worked out; and `json(value)`, a value as JSON text, so what a post asks can hold a cell. */
export const FUNCTIONS: Record<string, HostFunction> = {
  time: ([at]) => {
    const ms = typeof at === "string" && ISO.test(at) ? Date.parse(at) : Number.NaN;
    // a day the calendar hasn't (2026-02-31) is one Date.parse rolls into the next month: it is no time
    if (
      Number.isNaN(ms) ||
      new Date(ms + offset(at as string)).toISOString().slice(0, 10) !== (at as string).slice(0, 10)
    )
      throw new Error(
        `time reads an ISO time that says its zone, as 2026-12-21T09:00:00Z, or a day, not ${JSON.stringify(at)}`,
      );
    return ms;
  },
  json: ([value]) => (value === undefined ? undefined : JSON.stringify(value)),
};

/** A formula of `owner`'s with each `{~/x}` written as theirs, `{/<owner>/x}`, as shinko's language reads it. */
export function absolute(formula: string, owner: number) {
  let out = "";
  let at = 0;
  for (const { ref, start, end } of refs(formula, true))
    if (ref.startsWith("~/")) {
      out += `${formula.slice(at, start)}{/${owner}/${ref.slice(2)}}`;
      at = end;
    }
  return out + formula.slice(at);
}

/** Keep what the formula of the cell at `path` reads, as it is written now, so what reads a cell is found by it; one that
 * can't be read reads nothing, and why is thrown. */
export function keepReads(db: Database, member: number, path: string) {
  db.run(`delete from catboat_cell_input where member = ? and path = ?`, [member, path]);
  const formula = rowOf(db, member, path)?.formula;
  if (formula == null) return;
  check(absolute(formula, member));
  for (const { ref } of refs(formula, true)) {
    const to = resolve(member, path, ref);
    if (to)
      db.run(`insert into catboat_cell_input (member, path, ref_member, ref_path) values (?, ?, ?, ?)`, [
        member,
        path,
        to.member === "*" ? null : to.member,
        to.path,
      ]);
  }
}

/** The formulas that read a cell, a cell above it or one below it, by the paths they are kept with (`keepReads`). */
const readersOf = (db: Database, { member, path }: Spot) =>
  db
    .query<Spot, [number, string, string, string]>(
      `select member, path from catboat_cell_input
       where ref_path in (select value from json_each(?2)) and (ref_member = ?1 or ref_member is null)
       union
       select member, path from catboat_cell_input
       where ref_path > ?3 and ref_path < ?4 and (ref_member = ?1 or ref_member is null)`,
    )
    .all(member, upTo(path), `${path}/`, `${path}0`);

/** What a formula comes to: its value; or, where it fails, the value it had, and why (`error`). Where it reads a cell
 * that isn't kept up, why that isn't is its `trouble`: the first it reads, and of another member's cell no more than
 * that it isn't, as where that began may be a cell they share with no one. */
function comesTo(db: Database, { member, path, value, formula }: Row, kept: Map<string, Map<number, Near[]>>) {
  let trouble: string | null = null;
  const told = (of: number, cell: Near) =>
    (trouble ??= of === member ? cell.late! : `/${of}/${cell.path}: it isn't up to date`);
  try {
    const now = run(absolute(formula!, member), (ref) => lookup(db, member, path, ref, kept, told), {
      steps: STEPS,
      functions: FUNCTIONS,
    });
    return { value: now === undefined ? null : JSON.stringify(now), error: null, trouble };
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
    return { value, error: e.message, trouble: null };
  }
}

/** Work out again every formula the cells marked changed reach, inside the write that changed them: once each, in the
 * order they read each other, and only where what it reads has changed. Formulas that read each other round about keep
 * their values and say so. One that can't be read is refused, and the write with it; but where no member's write is
 * there to refuse (`bySql`: the app's own SQL changed the cells), it says why, as one that fails as it runs does.
 * Answers each cell that has changed, as `<member>/<path>`. */
export function settle(db: Database, bySql = false) {
  const taken = db.query<Spot, []>(`delete from catboat_cell_dirty returning member, path`);
  const put = db.query<unknown, [string | null, string | null, string | null, number, string]>(
    `update catboat_cell set value = ?1, error = ?2, trouble = ?3
     where member = ?4 and path = ?5 and (value is not ?1 or error is not ?2 or trouble is not ?3)`,
  );
  const all = new Set<string>();
  /** What the last round put: marked by that, and what reads it is worked out already. */
  let ours = new Set<string>();
  let work = 0;
  for (;;) {
    const changed = taken.all().filter((cell) => !ours.has(keyOf(cell)));
    if (!changed.length) return all;
    ours = new Set();
    for (const cell of changed) {
      all.add(keyOf(cell));
      try {
        keepReads(db, cell.member, cell.path);
      } catch (e) {
        if (!bySql) throw new No(`${cell.path}: ${(e as Error).message}`);
      }
    }
    /** Each formula the change reaches. */
    const due = new Map<string, Row>();
    /** The formulas that read each cell changed, and each formula reached. */
    const readers = new Map<string, string[]>();
    const reach = (cell: Spot) => {
      const keys = readersOf(db, cell).map((reader) => {
        const key = keyOf(reader);
        if (!due.has(key)) due.set(key, rowOf(db, reader.member, reader.path)!);
        return key;
      });
      readers.set(keyOf(cell), keys);
      return keys;
    };
    /** Those to work out: written anew, or reading a cell that has changed. */
    const stirred = new Set<string>();
    for (const cell of changed) {
      const row = rowOf(db, cell.member, cell.path);
      if (row?.formula != null) {
        due.set(keyOf(cell), row);
        stirred.add(keyOf(cell));
      }
      for (const reader of reach(cell)) stirred.add(reader);
    }
    // and what reads those, and so on: a map goes through what is added to it meanwhile
    for (const [key, row] of due) if (!readers.has(key)) reach(row);
    /** Everyone's cells at a path, read once for all the formulas here: each is worked out after all it reads. */
    const kept = new Map<string, Map<number, Near[]>>();
    for (const group of inOrder(due.keys(), readers)) {
      if (!group.some((key) => stirred.has(key))) continue;
      const round = group.length > 1 || readers.get(group[0]!)!.includes(group[0]!);
      for (const key of group) {
        if (++work > MOST) {
          // no write to refuse: what is past the bound keeps its last value
          if (bySql) return all;
          throw new No("that is more to work out than one write may do");
        }
        const row = due.get(key)!;
        const { value, error, trouble } = round
          ? { value: row.value, error: "it reads itself, round about", trouble: null }
          : comesTo(db, row, kept);
        if (!put.run(value, error, trouble, row.member, row.path).changes) continue;
        ours.add(key);
        all.add(key);
        for (const reader of readers.get(key)!) stirred.add(reader);
      }
    }
  }
}

/** Formulas in the order they read each other, what one reads before it: each group one formula, or those that read
 * each other round about (Tarjan's strongly connected components, walked without recursion, so a long chain fits). */
function inOrder(keys: Iterable<string>, next: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const held = new Set<string>();
  const stack: string[] = [];
  const groups: string[][] = [];
  const visit = (key: string) => {
    index.set(key, index.size);
    low.set(key, index.get(key)!);
    stack.push(key);
    held.add(key);
  };
  for (const root of keys) {
    if (index.has(root)) continue;
    visit(root);
    const path: [string, number][] = [[root, 0]];
    while (path.length) {
      const top = path.at(-1)!;
      const [key, at] = top;
      const readers = next.get(key)!;
      if (at < readers.length) {
        top[1]++;
        const reader = readers[at]!;
        if (!index.has(reader)) {
          visit(reader);
          path.push([reader, 0]);
        } else if (held.has(reader)) low.set(key, Math.min(low.get(key)!, index.get(reader)!));
        continue;
      }
      path.pop();
      if (path.length) {
        const above = path.at(-1)![0];
        low.set(above, Math.min(low.get(above)!, low.get(key)!));
      }
      if (low.get(key) !== index.get(key)) continue;
      const group: string[] = [];
      for (let k = ""; k !== key;) {
        k = stack.pop()!;
        held.delete(k);
        group.push(k);
      }
      groups.push(group);
    }
  }
  // each group is found after all that read it: the order is the other way about
  return groups.reverse();
}
