// What a formula reads by a reference: one member's cell, or the same cell of everyone who shares theirs.
import type { Database } from "bun:sqlite";

import { sourceOf } from "../sources/source-entry.ts";
import { UNANSWERED } from "../sources/source-types.ts";
import { cellFedBy, type CellRow, overlaps, parsed, pathAndParents, resolve } from "./cells.ts";
import type { Json } from "./shinko/formula.ts";

/** A cell as a formula reads it: its value, who may read it, and, where the value is out of date, why (`stale`), which names
 * the cell where that began. */
export type ReadableCell = { path: string; value: Json; shared: unknown[]; stale?: string };

/** What a formula of `owner`'s, kept in the cell at `at`, reads by the reference `ref`. One member's cell gives its value.
 * Everyone's gives an object of the values shared with `owner`, by member. What `owner` may not read reads as nothing.
 *
 * `cache` holds everyone's cells at a path, for the other formulas of one write that read them. `onStale` hears of each
 * cell read whose value is out of date, and whose it is. */
export function lookup(
  db: Database,
  owner: number,
  at: string,
  ref: string,
  cache = new Map<string, Map<number, ReadableCell[]>>(),
  onStale?: (member: number, cell: ReadableCell) => void,
): Json {
  const target = resolve(owner, at, ref);
  if (!target) return undefined;
  const { member, path } = target;

  const readFrom = (whose: number, cells: ReadableCell[]) => {
    const mayRead = ({ shared }: ReadableCell) => whose === owner || shared.some((s) => s === "*" || s === owner);
    const value = valueAt(cells, path, mayRead, (cell) => onStale?.(whose, cell));
    if (value === undefined && whose === owner && onStale) {
      const stale = whySourceBroughtNothing(db, whose, path);
      if (stale) onStale(whose, { path, value: undefined, shared: [], stale });
    }
    return value;
  };

  if (member !== "*") return readFrom(member, cellsNear(db, path, member).get(member) ?? []);
  const everyone = cache.get(path) ?? cellsNear(db, path);
  cache.set(path, everyone);
  const values: Record<string, Json> = {};
  for (const [whose, cells] of everyone) {
    const value = readFrom(whose, cells);
    if (value !== undefined) values[whose] = value;
  }
  return values;
}

/** The cells that decide what a path reads, of one member or of everyone, by member and in the order of their paths: the
 * cell there, those above it, and those below it. Those below sort between `path/` and `path0`, as "0" is the character
 * after "/". */
function cellsNear(db: Database, path: string, member?: number): Map<number, ReadableCell[]> {
  const range = [pathAndParents(path), `${path}/`, `${path}0`] as const;
  const rows =
    member === undefined
      ? db
          .query<CellRow, [string, string, string]>(
            `select * from catboat_cell where path in (select value from json_each(?1)) or path > ?2 and path < ?3
             order by member, path`,
          )
          .all(...range)
      : // two queries joined, so each finds its rows by the table's key
        db
          .query<CellRow, [string, string, string, number]>(
            `select * from catboat_cell where member = ?4 and path in (select value from json_each(?1))
             union all select * from catboat_cell where member = ?4 and path > ?2 and path < ?3 order by path`,
          )
          .all(...range, member);
  const byMember = new Map<number, ReadableCell[]>();
  for (const [whose, theirs] of Map.groupBy(rows, (row) => row.member)) byMember.set(whose, theirs.map(readable));
  return byMember;
}

function readable({ path, value, shared, error, trouble }: CellRow): ReadableCell {
  const cell: ReadableCell = { path, value: parsed(value), shared: JSON.parse(shared) as unknown[] };
  // a source's own cell holds what it is to do, which is never out of date, even when the source can't do it
  if (!path.startsWith("sources/")) cell.stale = error === null ? (trouble ?? undefined) : `${path}: ${error}`;
  return cell;
}

/** The value at `path`, from one member's `cells` near it. The cell there gives its own. With none there, the cells below
 * make an object; and with none of those, the nearest cell above is looked into for the rest of the path. */
function valueAt(
  cells: ReadableCell[],
  path: string,
  mayRead: (cell: ReadableCell) => boolean,
  onStale: (cell: ReadableCell) => void,
): Json {
  const read = (cell: ReadableCell) => {
    if (cell.stale !== undefined) onStale(cell);
    return cell.value;
  };

  const exact = cells.find((cell) => cell.path === path);
  if (exact) return mayRead(exact) ? read(exact) : undefined;

  const below = cells.filter((cell) => cell.path.startsWith(`${path}/`) && mayRead(cell));
  if (below.length) return objectFrom(below.map((cell) => [cell.path.slice(path.length + 1), read(cell)]));

  const above = cells.findLast((cell) => path.startsWith(`${cell.path}/`));
  if (!above || !mayRead(above)) return undefined;
  let value = read(above);
  for (const key of path.slice(above.path.length + 1).split("/"))
    value = isObjectWith(value, key) ? value[key] : undefined;
  return value;
}

const isObjectWith = (value: Json, key: string): value is Record<string, Json> =>
  value !== null && typeof value === "object" && Object.hasOwn(value, key);

/** Values by their paths, as one object: `eggs/price` gives `{ eggs: { price } }`. An object that a cell holds is copied
 * before another cell's value is put in it, as others read that cell. No copy has a prototype, so a name in a path reaches
 * nothing that isn't in the cells. */
function objectFrom(values: [path: string, value: Json][]): Json {
  const copies = new Set<Json>();
  const copyOf = (value?: Json) => {
    if (copies.has(value)) return value as Record<string, Json>;
    const copy: object = Array.isArray(value)
      ? [...(value as Json[])]
      : Object.assign(Object.create(null) as object, typeof value === "object" ? value : {});
    copies.add(copy);
    return copy as Record<string, Json>;
  };
  const whole = copyOf();
  for (const [path, value] of values) {
    const names = path.split("/");
    const last = names.pop()!;
    let object = whole;
    for (const name of names) object = object[name] = copyOf(object[name]);
    object[last] = value;
  }
  return whole;
}

/** Why there is nothing at `path`, where a source of the member's feeds a cell there and has failed, or waits for its first
 * answer. That cell doesn't exist yet, so it can't say so itself. */
function whySourceBroughtNothing(db: Database, member: number, path: string): string | undefined {
  const sources = db
    .query<{ path: string; value: string | null; error: string | null; postError: string | null }, [number]>(
      `select c.path, c.value, c.error, p.why postError from catboat_cell c
       left join catboat_post p on p.member = c.member and 'sources/' || p.source = c.path
       where c.member = ?1 and c.path glob 'sources/*' and c.path not glob 'sources/*/*'
         and c.formula is null
       order by c.path`,
    )
    .all(member);
  const fed = new Set<string>();
  for (const { path: name, value, error, postError } of sources) {
    const source = sourceOf(parsed(value));
    // only the first source that names a cell feeds it
    if (typeof source === "string" || fed.has(source.into)) continue;
    fed.add(source.into);
    if (!overlaps(cellFedBy(source.into), path)) continue;
    if (error !== null) return `${name}: ${error}`;
    if (source.kind === "post" && postError === UNANSWERED) return `${name}: asked, and not answered yet`;
  }
  return undefined;
}
