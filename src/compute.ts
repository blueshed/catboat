// Compute: each member's cells, values and formulas over other cells, kept in the store and read and written as docs
// (`src/compute.sql`): `cells` is a member's own, `cells/<id>` another's shared with them, and `credentials` the
// member's credentials for their fetch sources. A page opens them as it opens any doc, and an agent reads and writes
// them through the door's own tools. A formula is shinko's language (`src/shinko/formula.ts`): pure and bounded, it
// reads only the cells it names, `{~/price}` one's own, `{/2/guests}` member 2's where they share it, `{/*/guests}`
// everyone's who does, as `{ "2": 3, … }`, and `{./b}` or `{../b}` beside it; so a member writes one with no approval.
// Every formula a write reaches is worked out again inside that write, before it is done, so a cell and all that reads
// it change together, as one delta; one the app's own SQL changes (`store.mutate`) is worked out in a commit of its
// own, once that commit is heard. A member's sources (`src/sources.ts`), a cron, a bag, a fetch or a doc said in a
// cell under `sources/`, are run by the server from when it starts, page or none. `app(db, sql, { compute: true })`
// wires it; Preview's copy of the store works its formulas out too (`attachCompute`), and runs no source.
import type { Database } from "bun:sqlite";

import { type Catboat, No, viewOf, type Who, type Write } from "./catboat.ts";
import rules from "./compute.sql" with { type: "text" };
import { credentials, credentialTables, given, MAX_VALUE, NET, type Net, REFUSED } from "./credentials.ts";
import { forward, has } from "./forward.ts";
import needs from "./needs.sql" with { type: "text" };
import { check, FormulaError, type HostFunction, type Json, refs, run } from "./shinko/formula.ts";
import { FencedError, isStoreGone } from "./snapshot.ts";
import { type By, type Cells, sources, TIMERS, type Timers } from "./sources.ts";
import { statements, uncommented } from "./sql.ts";
import type { SqliteDocStore } from "./store.ts";
import { type Touched, touched } from "./touched.ts";

/** Compute put beside an app's SQL, where the app asks for it: its tables made, and its SQL after the app's. An app may
 * have a doc of its own that compute says too, as one made before compute may: it is refused before anything is changed,
 * or, where compute `yields`, started without it, and the log says why. */
export function besides(
  db: Database,
  sql: string | ((on: Database) => string),
  asked: boolean | ComputeOptions | undefined,
) {
  if (!asked) return { sql, compute: undefined };
  const compute = asked === true ? {} : asked;
  const held = !!db.query(`select 1 from sqlite_master where name = 'catboat_assembly_live'`).get();
  if (!mayStart(typeof sql === "string" ? sql : sql(db), held, compute)) return { sql, compute: undefined };
  computeTables(db);
  return { sql: computeSql(sql), compute };
}

/** Whether compute may start beside the app's SQL (`own`): not where the app has a doc of its own that compute says too
 * (`cells`, `credentials`, and where the store holds assemblies, `needs`), which is refused, or yielded to. */
export function mayStart(own: string, held: boolean, { yields }: ComputeOptions): boolean {
  const doc = clash(own, held);
  if (!doc) return true;
  if (!yields)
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

/** The doc of the app's own that compute says too, if it has one. */
function clash(own: string, held: boolean) {
  // the name each statement that makes a view gives it, quoted or not, with its schema or not
  const named =
    /^\s*create\s+(?:temp(?:orary)?\s+)?view\b\s*(?:if\s+not\s+exists\b\s*)?(?:[\w"'`[\]]+\s*\.\s*)?(?:["'`[]doc_(\w+)["'`\]]|doc_(\w+)(?![\w$\u0080-\uffff]))/i;
  const docs = new Set(
    statements(own).map(({ text }) => {
      const [, quoted, bare] = named.exec(uncommented(text)) ?? [];
      return (quoted ?? bare)?.toLowerCase();
    }),
  );
  return ["cells", "credentials", ...(held ? ["needs"] : [])].find((d) => docs.has(d));
}

/** Compute's tables, made once: each member's cells, what each formula reads, what a write has changed, and when each
 * source last set its cell. */
export function computeTables(db: Database) {
  const step = forward(db);
  db.run(`create table if not exists catboat_cell (member integer not null, path text not null, value text,
      formula text, type text, error text, trouble text, shared text not null default '[]', at text,
      asked integer not null default 0, primary key (member, path)) without rowid;
    create table if not exists catboat_cell_input (member integer not null, path text not null, ref_member integer,
      ref_path text not null);
    create index if not exists catboat_cell_input_ref on catboat_cell_input (ref_path);
    create index if not exists catboat_cell_input_of on catboat_cell_input (member, path);
    create table if not exists catboat_cell_dirty (member integer not null, path text not null,
      primary key (member, path)) without rowid;
    create table if not exists catboat_source_set (member integer not null, source text not null, at text not null,
      primary key (member, source)) without rowid;
    create table if not exists catboat_source_posts (member integer not null, source text not null,
      last text not null, sent text, done integer, next text, tries integer not null default 0,
      primary key (member, source)) without rowid;
    create table if not exists catboat_credential_posts (member integer not null, credential text not null,
      day text not null, posts integer not null, primary key (member, credential)) without rowid;
    create table if not exists catboat_compute_left (member integer primary key, times integer not null)`);
  // a store begun before each of these was kept
  step("compute's cells say why they are late, and its posts what they sent and when they go again", () => {
    if (!has(db, "catboat_cell", "trouble")) db.run(`alter table catboat_cell add column trouble text`);
    if (!has(db, "catboat_cell", "asked"))
      db.run(`alter table catboat_cell add column asked integer not null default 0`);
    if (!has(db, "catboat_source_posts", "sent"))
      db.run(`alter table catboat_source_posts add column sent text;
        alter table catboat_source_posts add column done integer`);
    if (!has(db, "catboat_source_posts", "tries"))
      db.run(`alter table catboat_source_posts add column next text;
        alter table catboat_source_posts add column tries integer not null default 0`);
    // a day's count was each source's: it is each credential's, all that posted with it together
    if (has(db, "catboat_source_posts", "posts"))
      db.run(`insert into catboat_credential_posts (member, credential, day, posts)
          select p.member, c.value ->> 'credential', max(p.day), sum(p.posts)
          from catboat_source_posts p join catboat_cell c on c.member = p.member and c.path = 'sources/' || p.source
          where c.value ->> 'credential' is not null and unixepoch(p.day) > unixepoch('now', '-1 day') group by 1, 2;
        alter table catboat_source_posts drop column day;
        alter table catboat_source_posts drop column posts`);
  });
  credentialTables(db, step);
  // compute was shinko's peers, each kept as a snapshot and its changes, a trial no store was released with: its cells
  // are rows now, made anew. A store that holds that trial's cells isn't brought forward, and keeps them, until they
  // are taken away by hand
  if (has(db, "catboat_compute_snapshot") && db.query(`select 1 from catboat_compute_snapshot`).get())
    throw new Error(
      "this store holds compute's cells as its first trial kept them (catboat_compute_snapshot), which isn't brought " +
        "forward: keep what you need of them, drop catboat_compute_snapshot and catboat_compute_change, and start again",
    );
  step("compute's cells are rows", () =>
    db.run(`drop table if exists catboat_compute_snapshot; drop table if exists catboat_compute_change`),
  );
}

/** The app's SQL, with compute's docs and rules after it, as `members` takes it (as `catboat/trail` adds its own); and
 * where the store holds assemblies, what they need of each member's compute (`needs.sql`). */
export const computeSql =
  (sql: string | ((on: Database) => string)) =>
  (on: Database): string =>
    `${typeof sql === "string" ? sql : sql(on)}\n;\n${rules}${
      on.query(`select 1 from sqlite_master where name = 'catboat_assembly_live'`).get() ? `\n;\n${needs}` : ""
    }`;

type Row = {
  member: number;
  path: string;
  value: string | null;
  formula: string | null;
  shared: string;
  error: string | null;
  trouble: string | null;
};

/** The most formulas one write works out before it is refused. */
const MOST = 10_000;
/** The most steps one formula does before it fails, about a tenth of a second: enough to add up a season's results, and
 * one that would run on holds nobody up for long. */
const STEPS = 10_000_000;

/** An ISO time that says its zone, or a day alone (which is a day in UTC): read the same on any server. */
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;
/** How far ahead of UTC a time says it is, in milliseconds: its day is said in that zone. */
const offset = (at: string) => {
  const zone = /([+-])(\d{2}):(\d{2})$/.exec(at);
  return zone ? (zone[1] === "-" ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3])) * 60_000 : 0;
};
/** What a formula may call beside shinko's language: `time(at)`, a time a cron wrote, as milliseconds since 1970, so
 * a deadline or an age is worked out (a time with no zone would be the server's own, which a formula never reads); and
 * `json(value)`, a value as JSON text, so what a post asks can hold what a cell does. */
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

/** Where a reference written in a formula at `at`, a cell of `owner`'s, points: a member's cell (`member` "*" for
 * everyone's), or nowhere. */
export function resolve(owner: number, at: string, ref: string): { member: number | "*"; path: string } | undefined {
  const own = /^~\/(.+)$/.exec(ref);
  if (own) return { member: owner, path: own[1]! };
  const theirs = /^\/(\d+|\*)\/(.+)$/.exec(ref);
  if (theirs) return { member: theirs[1] === "*" ? "*" : Number(theirs[1]), path: theirs[2]! };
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

const parsed = (value: string | null): Json => (value === null ? undefined : (JSON.parse(value) as Json));

/** A member's cell, as a path reads it: its value and who it is shared with, read as JSON; and why its value isn't what
 * it would be now, where it isn't (a source's own cell holds what was said, which is as it is whatever befalls it). */
type Near = { path: string; value: Json; shared: unknown[]; fails?: { why: string; from?: string } };
/** Told of each cell read whose value isn't kept up. */
type Told = (cell: Near) => void;

/** A member's cells a path reads, or everyone's: the cell there, those below it (between `p/` and `p0`, as "/" is the
 * character before "0"), and those above it, by member and then path, as SQLite orders them. */
function near(db: Database, path: string, member?: number): Map<number, Near[]> {
  const parts = path.split("/");
  const above = JSON.stringify(parts.slice(0, -1).map((_, n) => parts.slice(0, n + 1).join("/")));
  const rows =
    member === undefined
      ? db
          .query<Row, [string, string, string, string]>(
            `select * from catboat_cell
             where path = ?1 or path > ?2 and path < ?3 or path in (select value from json_each(?4))
             order by member, path`,
          )
          .all(path, `${path}/`, `${path}0`, above)
      : // one member's, each part found by its key
        db
          .query<Row, [string, string, string, string, number]>(
            `select * from (
               select * from catboat_cell where member = ?5 and path = ?1
               union all select * from catboat_cell where member = ?5 and path > ?2 and path < ?3
               union all select * from catboat_cell where member = ?5 and path in (select value from json_each(?4)))
             order by path`,
          )
          .all(path, `${path}/`, `${path}0`, above, member);
  const by = new Map<number, Near[]>();
  for (const r of rows) {
    const cells = by.get(r.member) ?? by.set(r.member, []).get(r.member)!;
    const near: Near = { path: r.path, value: parsed(r.value), shared: JSON.parse(r.shared) as unknown[] };
    if (!r.path.startsWith("sources/"))
      if (r.error !== null) near.fails = { why: r.error };
      else if (r.trouble !== null) near.fails = { why: r.trouble, from: r.path };
    cells.push(near);
  }
  return by;
}

/** What `reader` reads at a member's `path`, from their cells near it: its value, where they may read it; or, where
 * there is no cell there, the cells below it they may read as an object, or what the nearest cell above it holds. */
function readIn(cells: Near[], member: number, reader: number, path: string, told: Told): Json {
  const may = ({ shared }: Near) => member === reader || shared.some((s) => s === "*" || s === reader);
  const say = (c: Near) => void (c.fails && told(c));
  const at = cells.find((c) => c.path === path);
  if (at) return may(at) ? (say(at), at.value) : undefined;
  const below = cells.filter((c) => c.path.startsWith(`${path}/`) && may(c));
  if (below.length) {
    const out: Record<string, Json> = {};
    for (const c of below) {
      say(c);
      const keys = c.path.slice(path.length + 1).split("/");
      let into = out;
      for (const key of keys.slice(0, -1))
        into = (into[key] = typeof into[key] === "object" && into[key] !== null ? into[key] : {}) as Record<
          string,
          Json
        >;
      into[keys.at(-1)!] = c.value;
    }
    return out;
  }
  const above = cells.filter((c) => path.startsWith(`${c.path}/`)).at(-1);
  if (!above || !may(above)) return undefined;
  say(above);
  let value = above.value;
  for (const key of path.slice(above.path.length + 1).split("/"))
    value =
      value !== null && typeof value === "object" && Object.hasOwn(value, key)
        ? (value as Record<string, Json>)[key]
        : undefined;
  return value;
}

/** What everyone's at a path reads: each member's whose cells there are shared with everyone, as every reader reads
 * them (and those of them not kept up); and the rest, each member's cells near it. */
type Everyone = { open: Record<string, Json>; fails: [number, Near][]; closed: Map<number, Near[]> };

/** What a formula of `owner`'s, at `at`, reads by a reference: one member's, or everyone's who share it, by id, each
 * read as one member's is. Everyone's at a path is read once into `kept`, which a write's formulas share (no formula
 * changes what it reads): a reader who may read no more than what is shared with everyone is given that, as it is.
 * Each cell read that isn't kept up is `told`, with whose it is. */
export function lookup(
  db: Database,
  owner: number,
  at: string,
  ref: string,
  kept = new Map<string, Everyone>(),
  told?: (member: number, cell: Near) => void,
): Json {
  const to = resolve(owner, at, ref);
  if (!to) return undefined;
  const { member } = to;
  if (member !== "*")
    return readIn(near(db, to.path, member).get(member) ?? [], member, owner, to.path, (c) => told?.(member, c));
  let everyone = kept.get(to.path);
  if (!everyone) {
    everyone = { open: {}, fails: [], closed: new Map() };
    const { fails } = everyone;
    for (const [member, cells] of near(db, to.path)) {
      if (!cells.every(({ shared }) => shared.includes("*"))) everyone.closed.set(member, cells);
      else {
        const value = readIn(cells, member, member, to.path, (c) => fails.push([member, c]));
        if (value !== undefined) everyone.open[member] = value;
      }
    }
    kept.set(to.path, everyone);
  }
  for (const [member, cell] of everyone.fails) told?.(member, cell);
  const mine = [...everyone.closed]
    .map(([member, cells]) => [member, readIn(cells, member, owner, to.path, (c) => told?.(member, c))] as const)
    .filter(([, value]) => value !== undefined);
  if (!mine.length) return everyone.open;
  // a member's id is a whole number, so the object keeps them in order, however they are put
  const out: Record<string, Json> = { ...everyone.open };
  for (const [member, value] of mine) out[member] = value;
  return out;
}

/** Keep what the formula of the cell at `path` reads, as it is written now, so what reads a cell is found by it; one that
 * can't be read reads nothing, and why is thrown. */
export function keepReads(db: Database, member: number, path: string) {
  db.run(`delete from catboat_cell_input where member = ? and path = ?`, [member, path]);
  const formula = db
    .query<{ formula: string | null }, [number, string]>(
      `select formula from catboat_cell where member = ? and path = ?`,
    )
    .get(member, path)?.formula;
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

/** Work out again every formula the cells marked changed reach, inside the write that changed them: each formula's
 * references are kept as it is written (`catboat_cell_input`), so what reads a cell is found by it. Those reached are
 * worked out once each, in the order they read each other, each where it was written or what it reads changed; ones
 * that read each other round about aren't worked out, keep their values and say so. A formula that can't be read is
 * refused, and the write with it; one that fails as it runs keeps its last value and says why (`error`); and one that
 * reads a cell whose value isn't kept up (a source that feeds it fails, or its own formula) says so, and where that began
 * (`trouble`), so an old value isn't taken for a new one however far it has travelled. Settled after the app's own SQL
 * (`said`), which no member's write can be refused for, one that can't be read says why too. Answers each cell that has
 * changed, as `<member>/<path>`: those marked, and the formulas worked out anew from them. */
export function settle(db: Database, said = false) {
  const all = new Set<string>();
  const taken = db.query<{ member: number; path: string }, []>(`delete from catboat_cell_dirty returning member, path`);
  const cell = db.query<Row, [number, string]>(`select * from catboat_cell where member = ? and path = ?`);
  // what reads a cell reads it, a cell above it or one below it: each found by its path, in order (a path below
  // `p` is between `p/` and `p0`, as "/" is the character before "0")
  const reading = db.query<{ member: number; path: string }, [number, string, string, string]>(
    `select member, path from catboat_cell_input
     where ref_path in (select value from json_each(?2)) and (ref_member = ?1 or ref_member is null)
     union
     select member, path from catboat_cell_input
     where ref_path > ?3 and ref_path < ?4 and (ref_member = ?1 or ref_member is null)`,
  );
  const readers = (member: number, path: string) => {
    const parts = path.split("/");
    const at = JSON.stringify(parts.map((_, n) => parts.slice(0, n + 1).join("/")));
    return reading.all(member, at, `${path}/`, `${path}0`);
  };
  const put = db.query<unknown, [string | null, string | null, string | null, number, string]>(
    `update catboat_cell set value = ?1, error = ?2, trouble = ?3
     where member = ?4 and path = ?5 and (value is not ?1 or error is not ?2 or trouble is not ?3)`,
  );
  /** What this settle has put: what reads it was worked out with it, so it isn't heard again. */
  const ours = new Set<string>();
  /** Everyone's at a path, read once a round for the formulas that read it. A formula is worked out after all it reads
   * (what reads a cell is found as a path reads it: there, below it and above it), so none it reads is put after. */
  const kept = new Map<string, Everyone>();
  /** What can't be read, settled after the app's own SQL: why, by member/path. */
  const unread = new Map<string, string>();
  let work = 0;
  for (;;) {
    const changed = taken.all().filter(({ member, path }) => !ours.has(`${member}/${path}`));
    if (!changed.length) return all;
    for (const { member, path } of changed) all.add(`${member}/${path}`);
    ours.clear();
    kept.clear();
    // each formula written: its references kept anew, as it is written now
    for (const { member, path } of changed)
      try {
        keepReads(db, member, path);
      } catch (e) {
        if (!said) throw new No(`${path}: ${(e as Error).message}`);
        unread.set(`${member}/${path}`, (e as Error).message);
      }
    // the formulas reached, by member/path, and what reads each; those worked out whatever they read: each written,
    // and each reading a cell the write changed (its value, or who may read it)
    const due = new Map<string, Row>();
    const next = new Map<string, string[]>();
    const stirred = new Set<string>();
    const reached: string[] = [];
    const meet = (member: number, path: string) =>
      readers(member, path).map((r) => {
        const key = `${r.member}/${r.path}`;
        if (!due.has(key)) {
          const row = cell.get(r.member, r.path)!;
          due.set(key, row);
          reached.push(key);
        }
        return key;
      });
    const formulas: string[] = [];
    for (const { member, path } of changed) {
      const key = `${member}/${path}`;
      const row = cell.get(member, path);
      if (row?.formula == null) {
        for (const reader of meet(member, path)) stirred.add(reader);
        continue;
      }
      if (!due.has(key)) reached.push(key);
      due.set(key, row);
      formulas.push(key);
    }
    for (let i = 0; i < reached.length; i++) {
      const row = due.get(reached[i]!)!;
      next.set(reached[i]!, meet(row.member, row.path));
    }
    for (const key of formulas) for (const reader of [key, ...next.get(key)!]) stirred.add(reader);
    for (const group of inOrder(due.keys(), next)) {
      if (!group.some((key) => stirred.has(key))) continue;
      const round = group.length > 1 || next.get(group[0]!)!.includes(group[0]!);
      for (const key of group) {
        if (++work > MOST) {
          // after the app's own SQL, what is past the bound keeps its last value, and nothing else is kept back
          if (said) return all;
          throw new No("that is more to work out than one write may do");
        }
        const row = due.get(key)!;
        let value = row.value;
        let error: string | null = unread.get(key) ?? "it reads itself, round about";
        let trouble: string | null = null;
        // the first it reads that isn't kept up: of another member's, no more than that, as it began in a cell of
        // theirs that may be shared with no one
        const told = (member: number, { path, fails }: Near) =>
          (trouble ??=
            member === row.member
              ? fails!.from === undefined
                ? `${path}: ${fails!.why}`
                : fails!.why
              : `/${member}/${path}: it isn't up to date`);
        if (!round && !unread.has(key))
          try {
            const worked = run(
              absolute(row.formula!, row.member),
              (ref) => lookup(db, row.member, row.path, ref, kept, told),
              { steps: STEPS, functions: FUNCTIONS },
            );
            [value, error] = [worked === undefined ? null : JSON.stringify(worked), null];
          } catch (e) {
            if (!(e instanceof FormulaError)) throw e;
            [error, trouble] = [e.message, null];
          }
        if (put.run(value, error, trouble, row.member, row.path).changes) {
          ours.add(key);
          all.add(key);
          for (const reader of next.get(key)!) stirred.add(reader);
        }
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

/** A cell of `member`'s at `path` set to `value` by a source of theirs, while its entry says what it said as it began
 * (checked in the transaction that sets it: a source changed or taken away since sets nothing, and what replaced it
 * stands); its type with it if one is said (the way the member chose it shows kept, where it is the same type), and
 * all that reads it worked out again. Answers each cell that has changed (`settle`), or nothing where it isn't set. */
function setCell(db: Database, member: number, path: string, value: Json, type: string | undefined, by: By) {
  const entry = db
    .query<{ value: string | null }, [number, string]>(`select value from catboat_cell where member = ? and path = ?`)
    .get(member, `sources/${by.id}`);
  if (!entry || JSON.stringify(parsed(entry.value)) !== by.said) return;
  const json = value === undefined ? null : JSON.stringify(value);
  if (json !== null && Buffer.byteLength(json) > MAX_VALUE) throw new Error("a value is at most 5 MiB, as JSON");
  db.run(
    `insert into catboat_cell (member, path, value, type, at) values (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ'))
     on conflict (member, path) do update set value = ?3, formula = null, error = null, trouble = null,
       type = iif(substr(type, 1, length(?4) + 1) = ?4 || ';', type, coalesce(?4, type)),
       at = strftime('%Y-%m-%dT%H:%M:%fZ')`,
    [member, path, json, type ?? null],
  );
  // when the source set it, as the cell says it: one set since, by anyone, says another time
  db.run(
    `insert into catboat_source_set (member, source, at) select ?1, ?2, at from catboat_cell where member = ?1 and path = ?3
     on conflict (member, source) do update set at = excluded.at`,
    [member, by.id, path],
  );
  return settle(db);
}

/** Why a source can't run, said on its cell, and on the cell it feeds (`into`), which isn't kept up; or taken away from
 * both. Only where it differs. */
function sayCell(db: Database, member: number, path: string, why: string | undefined, into?: string) {
  db.run(`update catboat_cell set error = ?3 where member = ?1 and path = ?2 and error is not ?3`, [
    member,
    path,
    why ?? null,
  ]);
  if (into !== undefined) trouble(db, member, path, into, why);
  settle(db);
}

/** Say on the cell a source feeds that it isn't kept up, and why; or take away what that source said. One worked out by
 * a formula since isn't the source's to say of. */
function trouble(db: Database, member: number, source: string, into: string, why: string | undefined) {
  const at = into.replace(/^~\//, "");
  if (why === undefined)
    db.run(
      `update catboat_cell set trouble = null where member = ?1 and path = ?2 and formula is null
         and substr(trouble, 1, length(?3)) = ?3`,
      [member, at, `${source}: `],
    );
  else
    db.run(
      `update catboat_cell set trouble = ?3 where member = ?1 and path = ?2 and formula is null and trouble is not ?3`,
      [member, at, `${source}: ${why}`],
    );
}

/** Each write on `s` works out again the formulas it reaches, inside it; a credential given is checked as it is
 * given. The live store has this, and each Preview copy, which puts what its sources would bring in `first`. */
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

/** A credential written: given whole, and checked as `given` checks it, its value left out to keep the one given; or
 * only asked to be checked (`check`, an address), which the member's agent may ask too. */
export function credentialWritten(
  db: Database,
  asks: Asking | undefined,
  me: Who,
  { kind, key, fields: said_, patch }: Write,
) {
  const fields = said_ as Record<string, unknown> | null | undefined;
  if (!asks || String(me).startsWith("compute/")) throw new No("compute is a member's");
  // a patch would pass by what is checked here: a credential is said by its fields
  if (patch != null) throw new No("a credential is changed by its fields, not by a patch");
  if (kind !== "a-credential" || fields == null) return;
  if (Object.keys(fields).join() === "check") {
    if (key == null) throw new No("a check is asked of a credential kept, by its name");
    if (typeof fields.check !== "string") throw new No("check is an address, as https://api.example.com/");
    return;
  }
  // its name is what it is kept by: what is checked here is the one kept by that name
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
  // a source its service refused with the last one is asked to run with this one: the service did none of it. One that
  // may have been done (a post never answered) says otherwise, and is let be
  db.run(
    `update catboat_cell set asked = asked + 1 where member = ? and path glob 'sources/*' and formula is null
       and value ->> 'credential' = ? and instr(error, ?)`,
    [asks.member, String(name), REFUSED],
  );
}

/** What compute runs its sources on: a clock (`timers`), and the net a fetch goes out on; and whether it `yields` to an
 * app with a doc of its own that compute says too, which starts without compute, not refused. */
export type ComputeOptions = { timers?: Timers; net?: Net; yields?: boolean };

/** What the members' sources run on: the store's own database; or on PostgreSQL, which is read and written over a
 * connection, this server's copy of what compute keeps there (`src/postgres-compute.ts`). */
export type Ground = {
  /** What compute keeps, as it is committed. */
  db: () => Database;
  /** Work done in a commit of its own, told as a write is, and read from `db` once it resolves. */
  mutate: (work: (on: Database) => void) => Promise<unknown>;
  /** Each commit heard, once `db` has it, with the tables it changed (`*`, any). */
  watch: (hear: (tables: string[]) => void) => () => void;
  /** Whether another server has taken the store, or its members' sources, from this one. */
  fenced: () => boolean;
  /** What bag `id` of `member`'s hasn't kept yet of what its `from` was, where a commit may be heard with those after
   * it; and that it has kept, as it is written, what it was last told. */
  bags?: { been: (member: number, id: string) => Json[]; kept: (on: Database, member: number, id: string) => void };
  /** A doc's things as `who` reads it, the tables its view reads, where those are known and it reads no clock, and whether
   * it may read cells. */
  read: (who: string, doc: string) => Read | Promise<Read>;
};
type Read = { things: Json; reads?: Set<string>; cells: boolean };

/** Compute on `s`'s live store: its writes worked out, each member's sources run from as it starts, and each
 * credential asked to be checked, checked. */
export function compute(s: Catboat, options: ComputeOptions = {}) {
  attachCompute(s);
  const store = s.store as SqliteDocStore;
  // which tables a view reads is worked out as catboat works out its own (`src/touched.ts`), for the store's database as
  // it is
  const trackers = new WeakMap<Database, Touched>();
  const tracker = () => trackers.get(s.db) ?? trackers.set(s.db, touched(s.db, false)).get(s.db)!;
  const { stop } = runSources(
    {
      db: () => s.db, // as it is now: a snapshot commit closes the last
      mutate: (work) => store.mutate(work as (on: Database) => never),
      watch: (hear) => s.store.watch(hear),
      fenced: () => !!store.fenced,
      read(who, doc) {
        const view = viewOf(doc);
        if (!s.db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view)) throw noDoc(doc);
        const things = s.read(who, doc) as Json;
        const parts = tracker().parts(view);
        return { things, ...readsOf(parts) };
      },
    },
    options,
  );
  s.onStop(stop); // a stopped app's sources stop with it, on a snapshot store before its lease goes
  return { stop };
}

export const noDoc = (doc: string) => new Error(`no doc called ${doc}`);
/** The tables a view's parts read, none said where one reads what isn't known, or the clock; and whether they may read
 * cells. */
export const readsOf = (parts: { reads: ReadonlySet<string> | null; clock: boolean }[]) => ({
  reads: parts.every((p) => p.reads && !p.clock) ? new Set(parts.flatMap((p) => [...p.reads!])) : undefined,
  cells: parts.some((p) => !p.reads || p.reads.has("catboat_cell")),
});

/** Each member's sources run on `ground` from now, and each credential asked to be checked, checked. */
export function runSources(ground: Ground, { timers = TIMERS, net = NET }: ComputeOptions = {}) {
  const { db } = ground;
  // what the server writes itself goes through the store, as a write does, so the pages that read it are told; a store
  // whose lease another instance holds is written and read no more: its compute stops, as the app does
  const fenced = (e: unknown) => {
    if (e instanceof FencedError) stop();
    throw e;
  };
  const mutate = (work: (on: Database) => void) => ground.mutate(work).catch(fenced);
  // what sources set and say at once (clocks that tick together, answers that come in together) is one commit, so one
  // upload on a snapshot store: each in a savepoint of its own, so one refused is refused alone
  let together: { work: (on: Database) => void; kept: (why?: Error) => void }[] = [];
  const batched = (work: (on: Database) => void) =>
    new Promise<void>((resolve, reject) => {
      if (!together.length) setTimeout(commit);
      together.push({ work, kept: (why) => (why === undefined ? resolve() : reject(why)) });
    });
  function commit() {
    const now = together;
    together = [];
    const refused = new Map<(typeof now)[number], Error>();
    // what was set before compute stopped, and is still to be written, isn't: its sources are ended, and each wait ends
    void (
      run.stopped
        ? Promise.reject(new Error("compute has stopped"))
        : mutate((on) => {
            for (const one of now) {
              on.run(`savepoint catboat_compute_set`);
              try {
                one.work(on);
              } catch (e) {
                on.run(`rollback to catboat_compute_set`);
                refused.set(one, e as Error);
              }
              on.run(`release catboat_compute_set`);
            }
          })
    ).then(
      () => now.forEach((one) => one.kept(refused.get(one))),
      (e: Error) => now.forEach((one) => one.kept(e)),
    );
  }
  const keys = credentials(db, net);

  // each committed write is heard, once the store has it (on a snapshot store, once it is uploaded and read from):
  // what each member's sources say, the docs they read, and the credentials asked to be checked
  const hearing = new Set<() => void>();
  // and what must see each commit (a bag's from) is told at once, one by one, as each is made
  const seeing = new Set<() => void>();
  let soon: ReturnType<typeof setTimeout> | undefined;
  // each cell a source's set has changed, by its member and its path, itself or by the formulas that read it: how deep the
  // last set to change it was, and which that was, of all there have been
  const sets = new Map<number, Map<string, { depth: number; nth: number }>>();
  let nth = 0;
  const changedBy = (depth: number, cells: Set<string>) => {
    nth++;
    for (const key of cells) {
      const at = key.indexOf("/");
      const member = Number(key.slice(0, at));
      (sets.get(member) ?? sets.set(member, new Map()).get(member)!).set(key.slice(at + 1), { depth, nth });
    }
  };
  // what each member's doc sources last read, kept by member and doc until a commit writes a table its view reads
  const read = new Map<string, Read & { reads: Set<string> }>();
  /** How many commits have been heard: what was asked before one may be from before it. */
  let commits = 0;
  const unwatch = ground.watch((tables) => {
    commits++;
    if (run.stopped) return;
    for (const [key, { reads }] of read) if (tables.includes("*") || tables.some((t) => reads.has(t))) read.delete(key);
    try {
      // a cell changed by the app's own SQL (`store.mutate`) is marked and not worked out, as no write was: it is
      // worked out now, in a commit of its own, before what follows reads it: what can't be worked out says why on its
      // cell, so no mark is left to refuse the writes after it
      if (db().query(`select 1 from catboat_cell_dirty limit 1`).get())
        mutate((on) => settle(on, true)).catch((e: unknown) => {
          if (!isStoreGone(e)) console.error(e);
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
        console.error("looking at the members' sources failed, to be tried again after the next write:", e);
      }
    });
  });
  const heard = (hear: () => void) => {
    hearing.add(hear);
    return () => void hearing.delete(hear);
  };

  /** How often a member of this id has been taken away: one invited since may be given the same, and is another. */
  const left = (on: Database, member: number) =>
    on.query<{ times: number }, [number]>(`select times from catboat_compute_left where member = ?`).get(member)
      ?.times ?? 0;

  /** A member's cells, as their sources reach them, and write them (`batched`). */
  const cellsOf = (
    member: number,
    batched: (work: (on: Database) => void) => Promise<void>,
    /** The last set each source has been told the depth of. */
    asked = new Map<string, number>(),
  ): Cells => ({
    entries: () =>
      db()
        .query<{ path: string; value: string | null; asked: number }, [number]>(
          `select path, value, asked from catboat_cell where member = ? and path glob 'sources/*' and path not glob 'sources/*/*'
             and formula is null order by path`,
        )
        .all(member)
        .map(({ path, value, asked }) => [path.slice("sources/".length), parsed(value), asked]),
    get: (path) => lookup(db(), member, "", path),
    been: (id, path) => [...(ground.bags?.been(member, id) ?? []), lookup(db(), member, "", path)],
    since: (id, path) =>
      db()
        .query<{ at: string }, [number, string, string]>(
          `select s.at from catboat_source_set s join catboat_cell c on c.member = s.member and c.path = ?3 and c.at = s.at
           where s.member = ?1 and s.source = ?2`,
        )
        .get(member, id, path.replace(/^~\//, ""))?.at,
    posts: (id) => {
      const kept = db()
        .query<
          { last: string; sent: string | null; done: number; next: string | null; tries: number },
          [number, string]
        >(`select last, sent, done, next, tries from catboat_source_posts where member = ? and source = ?`)
        .get(member, id);
      if (!kept) return undefined;
      const { last, sent, done, next, tries } = kept;
      return {
        last: Date.parse(last),
        ...(sent !== null && { sent }),
        done: !!done,
        ...(next !== null && { next: Date.parse(next) }),
        tries,
      };
    },
    day: (credential) => {
      const kept = db()
        .query<{ day: string; posts: number }, [number, string]>(
          `select day, posts from catboat_credential_posts where member = ? and credential = ?`,
        )
        .get(member, credential);
      return kept ? { day: Date.parse(kept.day), posts: kept.posts } : undefined;
    },
    posted: (id, { last, sent, done, next, tries = 0 }, credential, { day, posts }) =>
      batched((on) => {
        const at = (ms: number) => new Date(ms).toISOString();
        on.run(
          `insert into catboat_source_posts (member, source, last, sent, done, next, tries)
           values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           on conflict (member, source) do update set last = ?3, sent = ?4, done = ?5, next = ?6, tries = ?7`,
          [member, id, at(last), sent ?? null, done ? 1 : 0, next === undefined ? null : at(next), tries],
        );
        // one that hasn't been posted with has no day
        if (posts)
          on.run(
            `insert into catboat_credential_posts (member, credential, day, posts) values (?1, ?2, ?3, ?4)
             on conflict (member, credential) do update set day = ?3, posts = ?4`,
            [member, credential, at(day), posts],
          );
      }),
    late: (id, into, asked = true) =>
      batched((on) => {
        const why = asked
          ? "asked, and not answered yet"
          : on
              .query<{ error: string | null }, [number, string]>(
                `select error from catboat_cell where member = ? and path = ?`,
              )
              .get(member, `sources/${id}`)?.error;
        trouble(on, member, `sources/${id}`, into, why ?? undefined);
        settle(on);
      }),
    depth: (id, path) => {
      const since = asked.get(id) ?? 0;
      asked.set(id, nth);
      if (since === nth) return 0;
      const to = path === undefined ? undefined : resolve(member, "", path);
      let deepest = 0;
      for (const [of, cells] of sets)
        if (!to || to.member === "*" || to.member === of)
          for (const [at, set] of cells)
            if (set.nth > since && set.depth > deepest && (!to || meet(at, to.path))) deepest = set.depth;
      return deepest;
    },
    set: async (path, value, type, by) => {
      let changed: Set<string> | undefined;
      await batched((on) => {
        changed = setCell(on, member, path.replace(/^~\//, ""), value, type, by);
        if (changed) changedBy(by.depth, changed);
        ground.bags?.kept(on, member, by.id);
      });
      return !!changed;
    },
    // what is said already, on the source's cell and on the one it feeds, is not written again: a write is an upload, on
    // a snapshot store
    say: (id, why, into) => {
      const path = `sources/${id}`;
      const said = db()
        .query<{ error: string | null }, [number, string]>(
          `select error from catboat_cell where member = ? and path = ?`,
        )
        .get(member, path);
      const fed =
        into === undefined
          ? null
          : db()
              .query<{ trouble: string | null }, [number, string]>(
                `select trouble from catboat_cell where member = ? and path = ? and formula is null`,
              )
              .get(member, into.replace(/^~\//, ""));
      const mends =
        fed != null && (why === undefined ? !!fed.trouble?.startsWith(`${path}: `) : fed.trouble !== `${path}: ${why}`);
      return said?.error === (why ?? null) && !mends
        ? Promise.resolve()
        : batched((on) => sayCell(on, member, path, why, into));
    },
    heard,
    tap: (see) => (seeing.add(see), () => void seeing.delete(see)),
  });
  const docsOf = (member: number) => ({
    async read(doc: string) {
      const key = `${member} ${doc}`;
      const kept = read.get(key);
      if (kept) return kept;
      const at = commits;
      const now = await ground.read(`compute/${member}`, doc); // as an agent of theirs: no link reaches a cell
      // kept until a commit writes what its view reads; one that reads what isn't known, or the clock, isn't kept
      if (now.reads && at === commits) read.set(key, { ...now, reads: now.reads });
      return now;
    },
  });

  // each member with a source runs it, from now, until the member is gone: one whose last source is taken away may have a
  // post out still, which a source added again waits for. A member invited since with the same id is another: the last
  // one's sources are ended, and what they have still to write or ask is refused
  const running = new Map<number, { times: number; stop: () => void }>();
  const run = { stop, stopped: false };
  /** Whether the server is starting: the sources run then are resumed, and a fetch waits out what is left of its wait. */
  let starting = true;
  const members = () => {
    if (run.stopped) return;
    const now = new Map(
      db()
        .query<{ id: number; runs: number; times: number }, []>(
          `select id, exists (select 1 from catboat_cell c where c.member = m.id and c.path glob 'sources/*') runs,
             coalesce(l.times, 0) times
           from member m left join catboat_compute_left l on l.member = m.id where not agent`,
        )
        .all()
        .map(({ id, runs, times }) => [id, { runs, times }]),
    );
    for (const [member, { times, stop }] of running)
      if (now.get(member)?.times !== times) {
        running.delete(member);
        stop();
      }
    for (const [member, { runs, times }] of now) {
      if (!runs || running.has(member)) continue;
      const still = (on: Database) => {
        if (left(on, member) !== times) throw new Error("its member was taken away");
      };
      const cells = cellsOf(member, (work) =>
        batched((on) => {
          still(on);
          work(on);
        }),
      );
      const stop = sources(cells, timers, {
        // fenced, nothing more is asked of the net for a store that is no longer this instance's
        web: async (url, credential, sent) => {
          if (ground.fenced()) return Promise.reject(new FencedError()).catch(fenced);
          still(db());
          return keys.fetched(String(member), url, credential, sent);
        },
        mayNot: (credential) => keys.mayNot(String(member), credential),
        docs: docsOf(member),
        resumed: starting,
      });
      running.set(member, { times, stop });
    }
  };

  // a credential asked to be checked is checked, and how its address answered is said on it: on the credential as it
  // was asked, so one changed while its check is out is checked again, not told the last one's answer
  type Asked = {
    who: string;
    name: string;
    url: string;
    host: string;
    header: string | null;
    query: string | null;
    value: string;
  };
  const checking = new Set<string>();
  const checks = () => {
    if (run.stopped) return;
    for (const asked of db()
      .query<Asked, []>(
        `select who, name, checking url, host, header, query, value from catboat_compute_credential
         where checking is not null`,
      )
      .all()) {
      const { who, name, url } = asked;
      const key = `${who}/${name}`;
      if (checking.has(key)) continue;
      checking.add(key);
      void keys
        .check(who, name, url)
        .then(
          (said) => JSON.stringify({ said }),
          (e: Error) => JSON.stringify({ said: e.message, fails: true }),
        )
        .then((said) =>
          mutate((on) =>
            on.run(
              `update catboat_compute_credential set checked = ?, checking = null
               where who = ? and name = ? and checking = ? and host = ? and header is ? and query is ? and value = ?`,
              [said, who, name, url, asked.host, asked.header, asked.query, asked.value],
            ),
          ),
        )
        // what the store can't keep is the store's to say (a fenced store stops compute, above)
        .catch(() => undefined)
        .finally(() => {
          checking.delete(key);
          // one changed while this was out is still asked
          checks();
        });
    }
  };
  heard(members);
  heard(checks);
  members();
  starting = false;
  checks();

  /** Every source ended, and none begun again: the app stops. */
  function stop() {
    run.stopped = true;
    clearTimeout(soon);
    unwatch();
    hearing.clear();
    for (const { stop: end } of running.values()) end();
    running.clear();
  }
  return run;
}
