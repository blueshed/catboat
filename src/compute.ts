// Compute: each member's cells, which are values, and formulas over other cells, kept in the store and read and written
// as docs (`src/compute.sql`). `app(db, sql, { compute: true })` wires it, and docs/guide.md (Compute) says how it works.
//
// - A formula is shinko's language (`src/shinko/formula.ts`): it reads only the cells it names, so a member writes one with
//   no approval. Every formula a write reaches is worked out inside that write (`settle`), so a cell and all that reads
//   it change together.
// - A member's sources (`src/sources.ts`) bring in what no formula reaches: the time, an address's answer, a doc. The
//   server runs them from when it starts, whether or not a page is open (`runSources`).
// - A Preview's copy of the store works its formulas out too (`attachCompute`), and runs no source.
// - PostgreSQL has the same, by this code (`src/postgres-compute.ts`).
import type { Database } from "bun:sqlite";

import { type Catboat, No, viewOf, type Who, type Write } from "./catboat.ts";
import rules from "./compute.sql" with { type: "text" };
import { credentials, credentialTables, given, MAX_VALUE, NET, type Net, REFUSED } from "./credentials.ts";
import type { Migrations, SQL } from "./members.ts";
import { has, left } from "./migrations.ts";
import needs from "./needs.sql" with { type: "text" };
import { check, FormulaError, type HostFunction, type Json, refs, run } from "./shinko/formula.ts";
import { FencedError, isStoreGone } from "./snapshot/fenced.ts";
import { AT, type By, type Cells, type Kept, sourceOf, sources, TIMERS, type Timers, UNANSWERED } from "./sources.ts";
import { viewsLeft } from "./sql.ts";
import { logged, type SqliteDocStore } from "./store.ts";
import { type Touched, touched } from "./touched.ts";

const holdsAssemblies = (db: Database) => has(db, "catboat_assembly_live");

/** Compute put beside an app's SQL, where the app asks for it and it may start (`mayStart`): its tables made, and its own
 * SQL after the app's. */
export function besides(db: Database, sql: SQL, once: Migrations, asked: boolean | ComputeOptions | undefined) {
  if (!asked) return { sql, compute: undefined };
  const compute = asked === true ? {} : asked;
  const own = [...left(db, once), typeof sql === "string" ? sql : sql(db)];
  if (!mayStart(viewsLeft(own), holdsAssemblies(db))) return { sql, compute: undefined };
  computeTables(db);
  return { sql: computeSql(sql), compute };
}

/** Whether compute may start beside the app's `views`: not where the app has a doc of its own that compute has too
 * (`cells`, `credentials` and, where the store `holds` assemblies, `needs`), as one made before compute may. That is
 * refused, before anything is changed; but an app with assemblies, whose docs its people wrote, starts without compute, and
 * the log says why. */
export function mayStart(views: Set<string>, holds: boolean): boolean {
  const doc = ["cells", "credentials", ...(holds ? ["needs"] : [])].find((name) => views.has(`doc_${name}`));
  if (!doc) return true;
  if (!holds)
    throw new Error(
      `the app has a doc of its own called ${doc}, which compute has too, so compute wasn't started: the ` +
        `store opens as before on the catboat it ran on. Rename the app's doc (its view doc_${doc}) there, or start it ` +
        `with compute off`,
    );
  console.warn(
    `Compute is off: the app has a doc of its own called ${doc}, which compute has too. Rename the app's doc (its ` +
      `view doc_${doc}), and the next start has compute.`,
  );
  return false;
}

/** Compute's tables, made where they aren't. */
export function computeTables(db: Database) {
  db.run(`create table if not exists catboat_cell (member integer not null, path text not null, value text,
      formula text, type text, error text, trouble text, shared text not null default '[]', at text,
      asked integer not null default 0, primary key (member, path)) without rowid;
    -- what each formula reads: a member's path, or, with no ref_member, everyone's
    create table if not exists catboat_cell_input (member integer not null, path text not null, ref_member integer,
      ref_path text not null);
    create index if not exists catboat_cell_input_ref on catboat_cell_input (ref_path);
    create index if not exists catboat_cell_input_of on catboat_cell_input (member, path);
    -- the cells a write has changed, until what reads them is worked out
    create table if not exists catboat_cell_dirty (member integer not null, path text not null,
      primary key (member, path)) without rowid;
    -- when each source last set the cell it feeds
    create table if not exists catboat_source_set (member integer not null, source text not null, at text not null,
      primary key (member, source)) without rowid;
    -- each post source's last post (LastPost, src/sources.ts), kept though the source is changed or taken away, so neither
    -- sends it again
    create table if not exists catboat_post (member integer not null, source text not null, asks text not null, why text,
      primary key (member, source)) without rowid;
    -- each credential's day: when it began, and how many posts were sent with it since
    create table if not exists catboat_credential_posts (member integer not null, credential text not null,
      day text not null, posts integer not null, primary key (member, credential)) without rowid`);
  credentialTables(db);
}

/** The app's SQL with compute's docs and rules after it; and, where the store holds assemblies, what those need of each
 * member's compute (`src/needs.sql`). */
export const computeSql =
  (sql: SQL) =>
  (on: Database): string =>
    [typeof sql === "string" ? sql : sql(on), rules, ...(holdsAssemblies(on) ? [needs] : [])].join("\n;\n");

/** Where a cell is: whose, and its name. */
type Spot = { member: number; path: string };
const keyOf = ({ member, path }: Spot) => `${member}/${path}`;
/** A cell as it is kept. */
type Row = Spot & {
  value: string | null;
  formula: string | null;
  shared: string;
  error: string | null;
  trouble: string | null;
};

/** The cell at a member's `path`, if there is one. */
export const rowOf = (db: Database, member: number, path: string) =>
  db.query<Row, [number, string]>(`select * from catboat_cell where member = ? and path = ?`).get(member, path);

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

/** Whether one path is the other, or below it: what reads one is changed by the other. */
const meet = (a: string, b: string) => `${a}/`.startsWith(`${b}/`) || `${b}/`.startsWith(`${a}/`);
/** A path and each above it, as a list in JSON for a query: `a/b` is `["a", "a/b"]`. */
const upTo = (path: string) => JSON.stringify(path.split("/").map((_, n, all) => all.slice(0, n + 1).join("/")));

const parsed = (value: string | null): Json => (value === null ? undefined : (JSON.parse(value) as Json));

/** A member's cell, as a formula reads it: its value, who it is shared with, and, where the value isn't kept up, why
 * (`late`), from the cell where that began. */
type Near = { path: string; value: Json; shared: unknown[]; late?: string };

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

/** The cell a source feeds, by its name, as its `into` says it: `~/now` is `now`. */
const fedBy = (into: string) => into.slice(2);

/** Set the cell a source of `member`'s feeds, and work out all that reads it, while the source's entry says what it said
 * as it began: one changed or taken away since sets nothing. The cell takes the type said, but where that is the type it
 * has, the way the member chose to show it is kept. Answers each cell that has changed (`settle`), or nothing where it
 * isn't set. */
function setCell(db: Database, member: number, into: string, value: Json, type: string | undefined, by: By) {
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
function sayCell(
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

/** Each write on `s` works out the formulas it reaches, inside it, and a credential is checked as it is given. A Preview's
 * copy puts what its sources would bring in the cells `first`. */
export function attachCompute(s: Catboat, first?: (db: Database) => void) {
  s.recorded((me, write, db) => {
    if (write.doc === "credentials")
      credentialWritten(
        db,
        db.query<Asking, [Who]>(`select member, agent from asks where who = ?`).get(me) ?? undefined,
        me,
        write,
      );
    return () => {
      first?.(db);
      settle(db);
    };
  });
}

/** Whose a write is, and whether by an agent of theirs, as `asks` says. */
export type Asking = { member: number; agent: number };

/** Refuse a write of a credential that can't be what it says (`given`), or isn't the member's own: their agent may only ask
 * that one be checked (`check`, an address). */
export function credentialWritten(db: Database, asks: Asking | undefined, me: Who, write: Write) {
  const { kind, key, patch } = write;
  const fields = write.fields as Record<string, unknown> | null | undefined;
  if (!asks || String(me).startsWith("compute/")) throw new No("compute is a member's");
  // what is checked here is its fields, which a patch hasn't
  if (patch != null) throw new No("a credential is changed by its fields, not by a patch");
  if (kind !== "a-credential" || fields == null) return;
  if (Object.keys(fields).join() === "check") {
    if (key == null) throw new No("a check is asked of a credential kept, by its name");
    if (typeof fields.check !== "string") throw new No("check is an address, as https://api.example.com/");
    return;
  }
  // what is checked here is the one kept by that name
  if (key != null && fields.name !== undefined && fields.name !== key)
    throw new No("a credential keeps its name: forget it, and give one by the other");
  if (asks.agent) throw new No("a credential is given at your own page, never by an agent");
  const who = String(asks.member);
  const keys = credentials(() => db);
  const was = key == null ? undefined : keys.told(who).find((t) => t.name === key);
  if (key != null && !was) throw new No(`no credential called ${key}`);
  // as the doc patches it: a field said null is taken away
  const said = Object.fromEntries(Object.entries({ ...was, ...fields }).filter(([, v]) => v != null));
  const { name = key, check: _, ...rest } = said;
  if (key == null && keys.told(who).some((t) => t.name === name))
    throw new No(`there is a credential called ${String(name)}: change it`);
  try {
    if (given(name, rest, (n) => keys.kept(who, n)).value === null)
      throw new Error(`${String(name)} can't be opened with this server's LINK_KEY: give it again`);
  } catch (e) {
    throw new No((e as Error).message);
  }
  // a fetch whose service refused the last one is run again with this one; a post is its member's to run
  db.run(
    `update catboat_cell set asked = asked + 1 where member = ? and path glob 'sources/*' and formula is null
       and value ->> 'kind' = 'fetch' and value ->> 'credential' = ? and instr(error, ?)`,
    [asks.member, String(name), REFUSED],
  );
}

/** What compute runs its sources on: a clock (`timers`), and the net a fetch goes out on. An app with a doc of its own that
 * compute has too is refused; one with assemblies starts without it (`mayStart`). */
export type ComputeOptions = { timers?: Timers; net?: Net };

/** What the members' sources run on: the store's own database; or, on PostgreSQL, this server's copy of what compute
 * keeps there (`src/postgres-compute.ts`). */
export type Ground = {
  /** What compute keeps, as it is committed. */
  db: () => Database;
  /** Do work in a commit of its own, told as a write is, and in `db` once it resolves. */
  mutate: (work: (on: Database) => void) => Promise<unknown>;
  /** Hear each commit, once `db` has it, with the tables it changed (`*`, any). */
  watch: (hear: (tables: string[]) => void) => () => void;
  /** Whether another server has taken the store, or its members' sources, from this one. */
  fenced: () => boolean;
  /** Where commits may be heard together, what a bag's `from` has been since the bag was last told; and that what it was
   * told is kept, said in the commit that keeps it. */
  bags?: { been: (member: number, id: string) => Json[]; kept: (on: Database, member: number, id: string) => void };
  /** A doc's things as `who` reads it, and what its view reads. */
  read: (who: string, doc: string) => Read | Promise<Read>;
};
type Read = { things: Json } & ReturnType<typeof readsOf>;

/** What the view of a doc reads, by its parts: the tables, but where it reads what isn't known, or the clock; and
 * whether it may read cells. */
export function readsOf(doc: string, parts: { reads: ReadonlySet<string> | null; clock: boolean }[]) {
  if (!parts.length) throw new Error(`no doc called ${doc}`);
  return {
    reads: parts.every((p) => p.reads && !p.clock) ? new Set(parts.flatMap((p) => [...p.reads!])) : undefined,
    cells: parts.some((p) => !p.reads || p.reads.has("catboat_cell")),
  };
}

/** Compute on `s`'s live store: its writes worked out, and each member's sources run from as it starts. */
export function compute(s: Catboat, options: ComputeOptions = {}) {
  attachCompute(s);
  const store = s.store as SqliteDocStore;
  // the store's database is another once a snapshot is committed
  const trackers = new WeakMap<Database, Touched>();
  const tracker = () => trackers.get(s.db) ?? trackers.set(s.db, touched(s.db, false)).get(s.db)!;
  const { stop } = runSources(
    {
      db: () => s.db,
      mutate: (work) => store.mutate(work as (on: Database) => never),
      watch: (hear) => s.store.watch(hear),
      fenced: () => !!store.fenced,
      read(who, doc) {
        const reads = readsOf(doc, tracker().parts(viewOf(doc)));
        return { things: s.read(who, doc), ...reads };
      },
    },
    options,
  );
  s.onStop(stop); // a stopped app's sources stop with it, on a snapshot store before its lease goes
  return { stop };
}

/** Work done in commits (`mutate`), all that is asked for at once in one, as each is an upload on a snapshot store. One
 * that is refused is refused alone: the rest are done again without it, so nothing hears of what it wrote. None is begun
 * once compute has stopped. */
function together(mutate: Ground["mutate"], stopped: () => boolean) {
  type One = { work: (on: Database) => void } & Omit<PromiseWithResolvers<void>, "promise">;
  let asked: One[] = [];
  async function commit() {
    let now = asked;
    asked = [];
    while (now.length) {
      let doing: One | undefined;
      try {
        if (stopped()) throw new Error("compute has stopped");
        await mutate((on) => {
          for (doing of now) doing.work(on);
          doing = undefined;
        });
        for (const { resolve } of now) resolve();
        return;
      } catch (e) {
        const refused = doing ? [doing] : now;
        for (const { reject } of refused) reject(e);
        now = now.filter((one) => !refused.includes(one));
      }
    }
  }
  return (work: One["work"]) => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    if (!asked.length) setTimeout(() => void commit());
    asked.push({ work, resolve, reject });
    return promise;
  };
}

/** The sets of sources there have been, by the cells each has changed, itself or by the formulas that read it: how many
 * sets, each changing what the next reads, led to the last that changed a cell (`depth`), so a source fed by what it
 * sets is found. */
function depths() {
  const cells = new Map<number, Map<string, { depth: number; nth: number }>>();
  let count = 0;
  return {
    /** A set, `depth` deep, has changed cells, each said as `<member>/<path>`. */
    changed(depth: number, keys: Set<string>) {
      count++;
      for (const key of keys) {
        const at = key.indexOf("/");
        const member = Number(key.slice(0, at));
        (cells.get(member) ?? cells.set(member, new Map()).get(member)!).set(key.slice(at + 1), { depth, nth: count });
      }
    },
    /** How many sets there have been. */
    count: () => count,
    /** How deep the deepest was of those after the first `since` that changed what a path reads, or, with none, any cell. */
    after(since: number, to?: ReturnType<typeof resolve>) {
      let deepest = 0;
      if (since === count) return deepest;
      for (const [member, changed] of cells)
        if (!to || to.member === "*" || to.member === member)
          for (const [path, { depth, nth }] of changed)
            if (nth > since && depth > deepest && (!to || meet(path, to.path))) deepest = depth;
      return deepest;
    },
  };
}

/** Run each member's sources on `ground` from now, and check each credential asked to be checked. */
export function runSources(ground: Ground, { timers = TIMERS, net = NET }: ComputeOptions = {}) {
  const { db } = ground;
  const run = { stop, stopped: false };
  /** A store another server has taken is written and read no more: compute stops. */
  const fenced = (e: unknown) => {
    if (e instanceof FencedError) stop();
    throw e;
  };
  const mutate: Ground["mutate"] = (work) => ground.mutate(work).catch(fenced);
  const batched = together(mutate, () => run.stopped);
  const keys = credentials(db, net);
  const sets = depths();

  /** What looks again after each commit; those that come together are looked at once. */
  const hearing = new Set<() => void>();
  /** What must see every commit, as each is made (a bag's `from`). */
  const seeing = new Set<() => void>();
  let soon: ReturnType<typeof setTimeout> | undefined;
  /** What the members' doc sources last read, by member and doc, until a commit writes a table its view reads. */
  const read = new Map<string, Read>();
  /** How many commits have been heard: what was asked for before one may be from before it. */
  let commits = 0;
  const unwatch = ground.watch((tables) => {
    commits++;
    // one stopped as a commit is told may hear it still
    if (run.stopped) return;
    for (const [key, { reads }] of read)
      if (tables.includes("*") || tables.some((t) => reads!.has(t))) read.delete(key);
    try {
      // a cell changed by the app's own SQL (`store.mutate`) is marked, and no write has worked it out
      if (db().query(`select 1 from catboat_cell_dirty limit 1`).get())
        mutate((on) => settle(on, true)).catch((e: unknown) => {
          if (!isStoreGone(e)) logged("working out what the app's SQL changed failed:", e);
        });
      for (const see of [...seeing]) see();
    } catch (e) {
      if (!isStoreGone(e)) throw e;
      return stop();
    }
    soon ??= setTimeout(() => {
      soon = undefined;
      try {
        for (const hear of [...hearing]) hear();
      } catch (e) {
        if (isStoreGone(e)) return stop();
        logged("looking at the members' sources failed, to be tried again after the next write:", e);
      }
    });
  });

  /** A member's cells, as their sources reach them; `batched`, how they are written. */
  function cellsOf(member: number, batched: (work: (on: Database) => void) => Promise<void>): Cells {
    /** How many sets there had been when each source last asked how deep they go. */
    const asked = new Map<string, number>();
    const reads = (at: () => Database): Kept => ({
      entries: () =>
        at()
          .query<{ path: string; value: string | null; asked: number }, [number]>(
            `select path, value, asked from catboat_cell where member = ? and path glob 'sources/*' and path not glob 'sources/*/*'
               and formula is null order by path`,
          )
          .all(member)
          .map(({ path, value, asked }) => [path.slice("sources/".length), parsed(value), asked]),
      get: (path) => lookup(at(), member, "", path),
      post: (id) => {
        const kept = at()
          .query<{ asks: string; why: string | null }, [number, string]>(
            `select asks, why from catboat_post where member = ? and source = ?`,
          )
          .get(member, id);
        return kept ? { asks: kept.asks, why: kept.why ?? undefined } : undefined;
      },
      day: (credential) => {
        const kept = at()
          .query<{ day: string; posts: number }, [number, string]>(
            `select day, posts from catboat_credential_posts where member = ? and credential = ?`,
          )
          .get(member, credential);
        return kept ? { day: Date.parse(kept.day), posts: kept.posts } : undefined;
      },
    });
    /** What `into` says of the source that feeds it, where that says `why`, or is `late`. */
    const behind = (why?: string, late?: boolean) => (late ? "asked, and not answered yet" : why);
    const commit: Cells["commit"] = async (work) => {
      let done: ReturnType<typeof work>;
      await batched((on) => {
        done = work({
          ...reads(() => on),
          set: (into, value, type, by) => {
            const changed = on.transaction(() => setCell(on, member, into, value, type, by))();
            if (changed) sets.changed(by.depth, changed);
            ground.bags?.kept(on, member, by.id);
            return !!changed;
          },
          say: (id, why, into, late) => sayCell(on, member, `sources/${id}`, why, into, behind(why, late)),
          posted: (id, { asks, why }) =>
            on.run(
              `insert into catboat_post (member, source, asks, why) values (?1, ?2, ?3, ?4)
               on conflict (member, source) do update set asks = ?3, why = ?4`,
              [member, id, asks, why ?? null],
            ),
          counted: (credential, { day, posts }) =>
            on.run(
              `insert into catboat_credential_posts (member, credential, day, posts) values (?1, ?2, ?3, ?4)
               on conflict (member, credential) do update set day = ?3, posts = ?4`,
              [member, credential, new Date(day).toISOString(), posts],
            ),
        });
      });
      return done!;
    };
    return {
      ...reads(db),
      commit,
      been: (id, path) => [...(ground.bags?.been(member, id) ?? []), lookup(db(), member, "", path)],
      since: (id, into) =>
        db()
          .query<{ at: string }, [number, string, string]>(
            `select s.at from catboat_source_set s join catboat_cell c on c.member = s.member and c.path = ?3 and c.at = s.at
             where s.member = ?1 and s.source = ?2`,
          )
          .get(member, id, fedBy(into))?.at,
      depth: (id, path) => {
        const since = asked.get(id) ?? 0;
        asked.set(id, sets.count());
        return sets.after(since, path === undefined ? undefined : resolve(member, "", path));
      },
      set: (...of) => commit((on) => on.set(...of)),
      // what is said already isn't written again, as a write is an upload on a snapshot store
      say: async (id, why, into, late) => {
        const source = `sources/${id}`;
        const said = rowOf(db(), member, source)?.error === (why ?? null);
        const fed = into === undefined ? null : rowOf(db(), member, fedBy(into));
        const now = behind(why, late);
        const told =
          fed?.formula !== null ||
          (now === undefined ? !fed.trouble?.startsWith(`${source}: `) : fed.trouble === `${source}: ${now}`);
        if (!said || !told) await commit((on) => on.say(id, why, into, late));
      },
      heard: (hear) => (hearing.add(hear), () => void hearing.delete(hear)),
      tap: (see) => (seeing.add(see), () => void seeing.delete(see)),
    };
  }

  /** A doc as an agent of a member's reads it, so no link reaches a cell. */
  async function docOf(member: number, doc: string) {
    const key = `${member} ${doc}`;
    const kept = read.get(key);
    if (kept) return kept;
    const at = commits;
    const now = await ground.read(`compute/${member}`, doc);
    if (now.reads && at === commits) read.set(key, now);
    return now;
  }

  /** Each member whose sources are run, from the first they have until the member is gone: one whose last source is taken
   * away may have a post out still, which a source added again waits for. */
  const running = new Map<number, () => void>();
  /** Run the sources of each member who has any, and end those of each who is gone; `resumed`, as the server starts. */
  function members(resumed = false) {
    if (run.stopped) return;
    const now = new Map(
      db()
        .query<{ id: number; runs: number }, []>(
          `select id, exists (select 1 from catboat_cell c where c.member = m.id and c.path glob 'sources/*') runs
           from member m where not agent`,
        )
        .all()
        .map(({ id, runs }) => [id, runs]),
    );
    for (const [member, end] of running)
      if (!now.has(member)) {
        running.delete(member);
        end();
      }
    for (const [member, runs] of now) {
      if (!runs || running.has(member)) continue;
      const still = (on: Database) => {
        if (!on.query(`select 1 from member where id = ?`).get(member)) throw new Error("its member was taken away");
      };
      const cells = cellsOf(member, (work) =>
        batched((on) => {
          still(on);
          work(on);
        }),
      );
      const end = sources(cells, timers, {
        web: async (url, credential, sent) => {
          // stopped in a turn of its own, as other members' sources may be starting in this one
          if (ground.fenced()) return Promise.reject(new FencedError()).catch(fenced);
          still(db());
          return keys.fetched(String(member), url, credential, sent);
        },
        mayNot: (credential, url) => keys.mayNot(String(member), credential, url),
        holds: (credential) => JSON.stringify(keys.kept(String(member), credential)),
        doc: (doc) => docOf(member, doc),
        resumed,
      });
      running.set(member, end);
    }
  }

  const checking = new Set<string>();
  /** Check each credential asked to be checked, and say on it how its address answered; but one changed while its check
   * is out is checked again, not told the last one's answer. */
  function checks() {
    if (run.stopped) return;
    type Asked = Record<"who" | "name" | "url" | "host" | "value", string> & Record<"header" | "query", string | null>;
    const asked = db().query<Asked, []>(
      `select who, name, checking url, host, header, query, value from catboat_compute_credential
       where checking is not null`,
    );
    for (const { who, name, url, host, header, query, value } of asked.all()) {
      const key = `${who}/${name}`;
      if (checking.has(key)) continue;
      checking.add(key);
      void keys
        .check(who, name, url)
        .then(
          (said) => ({ said }),
          (e: Error) => ({ said: e.message, fails: true }),
        )
        .then((checked) =>
          mutate((on) =>
            on.run(
              `update catboat_compute_credential set checked = ?, checking = null
               where who = ? and name = ? and checking = ? and host = ? and header is ? and query is ? and value = ?`,
              [JSON.stringify(checked), who, name, url, host, header, query, value],
            ),
          ),
        )
        // what the store can't keep is the store's to say
        .catch(() => undefined)
        .finally(() => {
          checking.delete(key);
          checks();
        });
    }
  }

  hearing.add(members);
  hearing.add(checks);
  members(true);
  checks();

  /** End every source, and begin none again: the app stops. */
  function stop() {
    run.stopped = true;
    clearTimeout(soon);
    unwatch();
    hearing.clear();
    for (const end of running.values()) end();
    running.clear();
  }
  return run;
}
