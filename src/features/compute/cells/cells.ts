// What a formula reads: a member's cell, or everyone's who share it, by its path (`~/eggs/price`, `/3/eggs`, `/*/eggs`).
import type { Database } from "bun:sqlite";

import { UNANSWERED } from "../sources/kinds/post.ts";
import { AT, sourceOf } from "../sources/source-entry.ts";
import type { Json } from "./shinko/formula.ts";

/** The most a cell holds, as JSON in bytes, and so the most read of an answer. `src/features/compute/compute.sql` and
 * `src/features/compute/postgres/compute.pg.rules.sql` say it too: a trigger can't read it from here. */
export const MAX_VALUE = 5 << 20;

/** Where a cell is: whose, and its name. */
export type Spot = { member: number; path: string };
export const keyOf = ({ member, path }: Spot) => `${member}/${path}`;
/** A cell as it is kept. */
export type Row = Spot & {
  value: string | null;
  formula: string | null;
  shared: string;
  error: string | null;
  trouble: string | null;
};

/** The cell at a member's `path`, if there is one. */
export const rowOf = (db: Database, member: number, path: string) =>
  db.query<Row, [number, string]>(`select * from catboat_cell where member = ? and path = ?`).get(member, path);

/** Where a reference in a formula of `owner`'s, at `at`, points: a path of a member's, or of everyone's (`*`); or nowhere. */
export function resolve(owner: number, at: string, ref: string): { member: number | "*"; path: string } | undefined {
  const [, whose, path] = AT.exec(ref) ?? [];
  if (path) return { member: whose === undefined ? owner : whose === "*" ? "*" : Number(whose), path };
  const parts = at.split("/").slice(0, -1);
  for (const part of ref.split("/")) {
    if (part === "..") {
      if (!parts.length) return undefined;
      parts.pop();
    } else if (part !== "." && part) parts.push(part);
  }
  return parts.length ? { member: owner, path: parts.join("/") } : undefined;
}

/** Whether one path is the other, or below it: what reads one is changed by the other. */
export const meet = (a: string, b: string) => `${a}/`.startsWith(`${b}/`) || `${b}/`.startsWith(`${a}/`);
/** A path and each above it, as a list in JSON for a query: `a/b` is `["a", "a/b"]`. */
export const upTo = (path: string) => JSON.stringify(path.split("/").map((_, n, all) => all.slice(0, n + 1).join("/")));

export const parsed = (value: string | null): Json => (value === null ? undefined : (JSON.parse(value) as Json));

/** A member's cell, as a formula reads it: its value, who it is shared with, and, where the value isn't kept up, why
 * (`late`), from the cell where that began. */
export type Near = { path: string; value: Json; shared: unknown[]; late?: string };

/** The cells a path reads, of one member or of everyone, by member and in the order of their paths: the one there, those
 * above it, and those below it (between `p/` and `p0`, as "0" is the character after "/"). */
function near(db: Database, path: string, member?: number): Map<number, Near[]> {
  const rows =
    member === undefined
      ? db
          .query<Row, [string, string, string]>(
            `select * from catboat_cell where path in (select value from json_each(?1)) or path > ?2 and path < ?3
             order by member, path`,
          )
          .all(upTo(path), `${path}/`, `${path}0`)
      : // each found by its key
        db
          .query<Row, [string, string, string, number]>(
            `select * from catboat_cell where member = ?4 and path in (select value from json_each(?1))
             union all select * from catboat_cell where member = ?4 and path > ?2 and path < ?3 order by path`,
          )
          .all(upTo(path), `${path}/`, `${path}0`, member);
  const by = new Map<number, Near[]>();
  for (const { member, path, value, shared, error, trouble } of rows) {
    const cell: Near = { path, value: parsed(value), shared: JSON.parse(shared) as unknown[] };
    // a source's own cell holds what it was told to do, which is as it is whether or not it can be done
    if (!path.startsWith("sources/")) cell.late = error === null ? (trouble ?? undefined) : `${path}: ${error}`;
    (by.get(member) ?? by.set(member, []).get(member)!).push(cell);
  }
  return by;
}

/** What `reader` reads at a member's `path`, from their cells near it: its value, where they may read it; or, where
 * there is no cell there, the cells below it they may read as an object, or what the nearest cell above it holds. Each
 * cell read that isn't kept up is `told`. */
function readIn(cells: Near[], member: number, reader: number, path: string, told: (cell: Near) => void): Json {
  const may = ({ shared }: Near) => member === reader || shared.some((s) => s === "*" || s === reader);
  const read = (cell: Near) => {
    if (cell.late !== undefined) told(cell);
    return cell.value;
  };
  const at = cells.find((c) => c.path === path);
  if (at) return may(at) ? read(at) : undefined;
  const below = cells.filter((c) => c.path.startsWith(`${path}/`) && may(c));
  if (below.length) return gathered(below.map((c) => [c.path.slice(path.length + 1), read(c)]));
  const above = cells.filter((c) => path.startsWith(`${c.path}/`)).at(-1);
  if (!above || !may(above)) return undefined;
  let value = read(above);
  for (const key of path.slice(above.path.length + 1).split("/"))
    value =
      value !== null && typeof value === "object" && Object.hasOwn(value, key)
        ? (value as Record<string, Json>)[key]
        : undefined;
  return value;
}

/** Values by their paths, as one object: `eggs/price` is `{ eggs: { price } }`. An object a cell holds is copied before
 * another's value is put in it, as others read that cell; and none has a prototype, so a name reaches nothing but it. */
function gathered(values: [path: string, value: Json][]): Json {
  const made = new Set<Json>();
  const own = (value?: Json) => {
    if (made.has(value)) return value as Record<string, Json>;
    const copy: object = Array.isArray(value)
      ? [...(value as Json[])]
      : Object.assign(Object.create(null) as object, typeof value === "object" ? value : {});
    made.add(copy);
    return copy as Record<string, Json>;
  };
  const out = own();
  for (const [path, value] of values) {
    const names = path.split("/");
    const last = names.pop()!;
    let into = out;
    for (const name of names) into = into[name] = own(into[name]);
    into[last] = value;
  }
  return out;
}

/** The cell a source feeds, by its name, as its `into` says it: `~/now` is `now`. */
export const fedBy = (into: string) => into.slice(2);

/** Trouble for a cell that does not exist yet because the source feeding it (or a path meeting it) has failed or is
 * waiting for its first answer. */
function sourceTrouble(db: Database, member: number, path: string): string | undefined {
  const rows = db
    .query<{ path: string; value: string | null; error: string | null; postWhy: string | null }, [number]>(
      `select c.path, c.value, c.error, p.why postWhy from catboat_cell c
       left join catboat_post p on p.member = c.member and 'sources/' || p.source = c.path
       where c.member = ?1 and c.path glob 'sources/*' and c.path not glob 'sources/*/*'
         and c.formula is null
       order by c.path`,
    )
    .all(member);
  const fed = new Set<string>();
  for (const row of rows) {
    const source = sourceOf(parsed(row.value));
    if (typeof source === "string" || fed.has(source.into)) continue;
    fed.add(source.into);
    if (!meet(fedBy(source.into), path)) continue;
    if (row.error !== null) return `${row.path}: ${row.error}`;
    if (source.kind === "post" && row.postWhy === UNANSWERED) return `${row.path}: asked, and not answered yet`;
  }
  return undefined;
}

/** What a formula of `owner`'s, at `at`, reads by a reference: one member's cell, or everyone's who share it with them, by
 * member. The cells everyone has at a path are kept in `kept`, for the other formulas of a write that read them. Each
 * cell read that isn't kept up is `told`, with whose it is. */
export function lookup(
  db: Database,
  owner: number,
  at: string,
  ref: string,
  kept = new Map<string, Map<number, Near[]>>(),
  told?: (member: number, cell: Near) => void,
): Json {
  const to = resolve(owner, at, ref);
  if (!to) return undefined;
  const { member, path } = to;
  const read = (of: number, cells: Near[]) => {
    const val = readIn(cells, of, owner, path, (cell) => told?.(of, cell));
    if (val === undefined && of === owner && told) {
      const late = sourceTrouble(db, of, path);
      if (late) told(of, { path, value: undefined, shared: [], late });
    }
    return val;
  };
  if (member !== "*") return read(member, near(db, path, member).get(member) ?? []);
  const everyone = kept.get(path) ?? kept.set(path, near(db, path)).get(path)!;
  const out: Record<string, Json> = {};
  for (const [of, cells] of everyone) {
    const value = read(of, cells);
    if (value !== undefined) out[of] = value;
  }
  return out;
}
