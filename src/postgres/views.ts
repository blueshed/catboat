// What is known of each doc view in a schema: the types of its columns, which writes it takes, and its parts with the tables each
// reads. Working that out takes several queries, so it is kept until a view changes.
import type { SQL, TransactionSQL } from "bun";

import { both, type DocViewPart, type Invalidation, type Who } from "../core/store.ts";
import { splitUnion } from "../sqlite/view-parts.ts";
import { quoteName, type Schema, skipQuotedPg } from "./sql.ts";

const VIEW_NAME = /^doc_[a-z][a-z0-9_]*$/;
const COLUMNS = "who, doc, kind, key, fields";

/** How a column's values are compared and given. PostgreSQL won't compare a number with text, as SQLite will. */
export type ColKind = "int" | "jsonb" | "text";
type ViewTriggers = { insert: boolean; update: boolean; delete: boolean };
/** A part of a view: the query that asks for it alone, and the tables it reads row by row. */
type Part = DocViewPart & { sql: string; scans: string[] };
export type ViewMeta = {
  view: string;
  whoKind: ColKind;
  keyKind: ColKind;
  fieldsKind: ColKind;
  /** Whether it says each thing's place. */
  sort: boolean;
  /** The writes it has a trigger for. */
  triggers: ViewTriggers;
  parts: Part[];
};

const colKind = (pgType: string): ColKind => {
  const type = pgType.toLowerCase();
  if (type === "smallint" || type === "integer" || type === "bigint") return "int";
  return type === "jsonb" ? "jsonb" : "text";
};

/** A who or a key as a whole number, or null if it isn't one. */
export function parseIntWho(v: string | number): number | null {
  const isWhole = typeof v === "number" || /^(0|-?[1-9][0-9]*)$/.test(v);
  return isWhole && Number.isSafeInteger(Number(v)) ? Number(v) : null;
}

/** The condition that finds somebody's rows, with who they are as `$1`, and that value. Null, if the view can have no such who. */
export function bindWho(kind: ColKind, who: Who, column: string): { val: unknown; pred: string } | null {
  if (kind === "int") {
    const n = parseIntWho(who);
    return n == null ? null : { val: n, pred: `${column} = $1::bigint` };
  }
  if (kind === "jsonb") return { val: JSON.stringify(both(who)[0]), pred: `${column} = $1::text::jsonb` };
  return { val: String(who), pred: `${column} = $1::text` };
}

export function createViews({ schema, runRead }: Schema) {
  /** Counts the times the views may have changed. What was read before one of those isn't kept after it. */
  let version = 0;
  const known = new Map<string, ViewMeta | null>();
  let linkTables: Set<string> | null | undefined;
  let goingOn: Set<string> | undefined;
  /** For a transaction that sees the store as it was when it began: the version then. */
  const versionSeen = new WeakMap<object, number>();
  /** The transactions that have changed the views themselves, which nobody else sees yet. */
  const changing = new WeakSet<object>();

  /** What is known of a view, or null if there is no such view. */
  async function inspectView(view: string, tx?: unknown): Promise<ViewMeta | null> {
    if (!VIEW_NAME.test(view)) return null;
    if (known.has(view) && !(tx && changing.has(tx))) return known.get(view)!;
    const before = (tx ? versionSeen.get(tx) : undefined) ?? version;
    const [meta, isKept] = await runRead(
      async (its) => [await readView(its, schema, view), !(tx && (await hasReshaped(its)))] as const,
      tx,
    );
    if (before === version && isKept && !(tx && changing.has(tx))) known.set(view, meta);
    return meta;
  }

  /** The tables that alone say who a sign-in link is, or null if something else may: a function, whose tables aren't known, or
   * the clock. */
  async function getLinkTables(tx?: unknown): Promise<Set<string> | null> {
    if (linkTables !== undefined) return linkTables;
    const before = version;
    const found = await runRead((tx) => tablesOfLinks(tx, schema), tx);
    if (before === version) linkTables = found;
    return found;
  }

  /** Whether who a link is may be otherwise, after a write that changed these. */
  async function mayChangeLinks({ whole, tables }: Pick<Invalidation, "whole" | "tables">, tx?: unknown) {
    if (whole) return true;
    const linkTables = await getLinkTables(tx);
    return !linkTables || tables.some((table) => linkTables.has(table));
  }

  /** Whether more may be written as a write of these is kept: one of them has a trigger that can be left until then (`deferrable`). */
  async function mayGoOn(tables: string[], tx: TransactionSQL) {
    const before = version;
    const found = goingOn ?? (await tablesLeft(tx, schema));
    if (before === version) goingOn = found;
    return tables.some((table) => found.has(table));
  }

  /** How each doc view is asked, in words. (`src/sqlite/view-health.ts` says what for.) */
  const health = (only?: ReadonlySet<string>): Promise<string> =>
    runRead(async (tx) => {
      const views = (await tx`
        select c.relname as name, pg_get_viewdef(c.oid, true) as query
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relkind = 'v' and c.relname ~ '^doc_[a-z][a-z0-9_]*$'
        order by c.relname
      `) as { name: string; query: string }[];
      const said: string[] = [];
      for (const { name, query } of views) {
        const meta = !only || only.has(name) ? await inspectView(name, tx) : null;
        if (meta) said.push(describe(meta, query));
      }
      return `Its doc views, as asked for one doc: ${said.join(" ") || "none."}`;
    });

  return {
    inspectView,
    mayChangeLinks,
    mayGoOn,
    health,
    /** Forget what is known, as the views may have changed. */
    invalidate: () => {
      version++;
      known.clear();
      linkTables = undefined;
      goingOn = undefined;
    },
    /** Note that a transaction has changed the views, so that what it asks of one is looked at afresh, and not kept. */
    changedIn: (tx: object) => void changing.add(tx),
    /** Note that the transactions given to the function it answers see the views as they are now, whatever changes meanwhile. */
    snapshot: () => {
      const now = version;
      return (tx: object) => void versionSeen.set(tx, now);
    },
  };
}

async function readView(tx: TransactionSQL, schema: string, view: string): Promise<ViewMeta | null> {
  const types = await columnTypes(tx, schema, view);
  if (!types.size) return null;
  const triggers = await triggersOf(tx, schema, view);
  const query = await queryOf(tx, schema, view);
  if (!query) return null;
  const about = {
    view,
    whoKind: colKind(types.get("who") ?? "text"),
    keyKind: colKind(types.get("key") ?? "text"),
    fieldsKind: colKind(types.get("fields") ?? "jsonb"),
    sort: types.has("sort"),
    triggers,
  };
  return { ...about, parts: await planParts(tx, schema, about, query) };
}

/** The type of each of a view's columns, by name. */
async function columnTypes(tx: TransactionSQL, schema: string, view: string) {
  const columns = (await tx`
    select a.attname as name, format_type(a.atttypid, a.atttypmod) as type
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v' and a.attnum > 0 and not a.attisdropped
    order by a.attnum
  `) as { name: string; type: string }[];
  return new Map(columns.map(({ name, type }) => [name, type]));
}

async function triggersOf(tx: TransactionSQL, schema: string, view: string): Promise<ViewTriggers> {
  // the bits of `tgtype`: 64 is `instead of`, 4 insert, 16 update, 8 delete
  const [has] = (await tx`
    select
      coalesce(bool_or((t.tgtype & 64) <> 0 and (t.tgtype & 4) <> 0), false) as insert,
      coalesce(bool_or((t.tgtype & 64) <> 0 and (t.tgtype & 16) <> 0), false) as update,
      coalesce(bool_or((t.tgtype & 64) <> 0 and (t.tgtype & 8) <> 0), false) as delete
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = ${view} and not t.tgisinternal and t.tgenabled <> 'D'
  `) as ViewTriggers[];
  return { insert: has!.insert, update: has!.update, delete: has!.delete };
}

const withoutEnd = (query: string) => query.replace(/;\s*$/, "");

/** A view's query, or undefined if the view was dropped meanwhile. */
async function queryOf(tx: TransactionSQL, schema: string, view: string) {
  const [row] = (await tx`
    select pg_get_viewdef(c.oid, true) as query
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v'
  `) as { query: string | null }[];
  return row?.query == null ? undefined : withoutEnd(row.query);
}

const splitView = (view: string, query: string) => splitUnion(`create view ${view} as ${query}`, skipQuotedPg);

/** The parts of a view, each with what PostgreSQL's plan for it says it reads. */
async function planParts(
  tx: TransactionSQL,
  schema: string,
  { view, whoKind, sort }: Pick<ViewMeta, "view" | "whoKind" | "sort">,
  query: string,
): Promise<Part[]> {
  const columns = sort ? `${COLUMNS}, sort` : COLUMNS;
  const { parts } = splitView(view, query);
  const named = (part: string) =>
    `select * from (with catboat_part (${columns}) as (${part}) select * from catboat_part) catboat_p`;
  const queries =
    parts.length > 1 ? parts.map(named) : [`select ${columns} from ${quoteName(schema)}.${quoteName(view)}`];
  const who = { int: "$1::bigint", jsonb: "$1::jsonb", text: "$1::text" }[whoKind];
  const functions = await readingFunctions(tx, schema);

  // PostgreSQL would plan to read every row of a small table, and hide that an index is missing
  await tx.unsafe("set local enable_seqscan = off");
  const planned: Part[] = [];
  for (const sql of queries) {
    const plan = await explain(tx, `select * from (${sql}) d where d.who = ${who} and d.doc = $2::text`);
    planned.push({ sql, sort, ...analyzePgPlan(plan, sql, functions) });
  }
  await tx.unsafe("set local enable_seqscan = on");
  return planned;
}

/** Whether this transaction has itself made or changed a table or a view, which nobody else sees unless it is kept. */
async function hasReshaped(tx: TransactionSQL) {
  const locks = (await tx`
    select 1 from pg_locks
    where pid = pg_backend_pid() and locktype = 'relation' and mode = 'AccessExclusiveLock' limit 1
  `) as unknown[];
  return locks.length > 0;
}

async function explain(tx: TransactionSQL, query: string) {
  const [row] = (await tx.unsafe(`explain (generic_plan, format json, verbose) ${query}`)) as {
    "QUERY PLAN": unknown;
  }[];
  return row!["QUERY PLAN"];
}

async function tablesOfLinks(tx: TransactionSQL, schema: string): Promise<Set<string> | null> {
  const tables = new Set(["catboat_session", "catboat_account", "catboat_link", "catboat_auth", "member"]);
  const [link] = (await tx`
    select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = 'link' and c.relkind = 'v'
  `) as { oid: number }[];
  if (!link) return tables;
  const plan = await explain(tx, `select who from ${quoteName(schema)}.link where token = $1::text`);
  const functions = await readingFunctions(tx, schema);
  const { reads } = analyzePgPlan(plan, "", functions);
  // a link of the app's own may end by the clock, with nothing written. Of catboat's, only an agent's or an invitation does, and
  // no page comes by those
  const { clock } = analyzePgPlan(withoutTable(plan, "catboat_link"), "", functions);
  return reads && !clock ? tables.union(reads) : null;
}

/** The tables with a trigger of the app's that can be left until the end of the transaction. */
async function tablesLeft(tx: TransactionSQL, schema: string): Promise<Set<string>> {
  const rows = (await tx`
    select distinct c.relname as name from pg_trigger t
    join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and t.tgdeferrable and not t.tgisinternal
  `) as { name: string }[];
  return new Set(rows.map(({ name }) => name));
}

/** A plan without the steps that read one table. */
const withoutTable = (plan: unknown, table: string): unknown =>
  JSON.parse(JSON.stringify(plan), (_, step: { "Relation Name"?: string } | null) =>
    step?.["Relation Name"] === table ? null : step,
  );

function describe({ view, sort, parts }: ViewMeta, query: string) {
  const isSplit = parts.length > 1;
  const { why } = splitView(view, withoutEnd(query));
  const said = [isSplit ? `${parts.length} parts` : why ? `one part (${why})` : "one part"];
  if (!sort) said.push("no sort");
  if (parts.some((part) => part.clock)) said.push("may read the clock");
  if (parts.some((part) => !part.reads))
    said.push("asked after any write (it calls a function that isn't `immutable`)");
  for (const [i, { scans }] of parts.entries())
    if (scans.length) said.push(`${isSplit ? `part ${i + 1} ` : ""}reads every row of ${scans.join(", ")}`);
  return `${view}: ${said.join(", ")}.`;
}

// Finds what a view reads, from the plan that PostgreSQL makes for it (`explain`): its tables, those it reads row by row, and
// whether it reads the clock.

const CLOCK =
  /\b(?:now|current_timestamp|current_date|current_time|localtime|localtimestamp|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday)\b/i;
/** A call of a function in another schema, which is named with it: `other.found(`. */
const CALL_ELSEWHERE = /(?:"[^"]+"|[\w$]+)\.(?:"[^"]+"|[\w$]+)\(/;

/** One of the app's own functions: what a call of it looks like, and whether it reads the clock. */
type PgFunction = { called: RegExp; clock: boolean };

/** The app's functions that may read tables. One that says it is `immutable` doesn't. */
async function readingFunctions(tx: SQL, schema: string): Promise<PgFunction[]> {
  const rows = (await tx`
    select p.proname as name, coalesce(nullif(p.prosrc, ''), pg_get_function_sqlbody(p.oid), '') as body
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_language l on l.oid = p.prolang
    where n.nspname = ${schema} and p.provolatile <> 'i' and l.lanname not in ('c', 'internal')
      and p.prorettype <> 'trigger'::regtype
  `) as { name: string; body: string }[];
  const all = rows.map(({ name, body }) => ({
    called: new RegExp(`(?:^|[^\\w$])"?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?\\s*\\(`, "i"),
    clock: CLOCK.test(body),
    body,
  }));
  // one that calls another that reads the clock reads it too, so look again until no more are found
  for (let isMore = true; isMore;) {
    const callers = all.filter((f) => !f.clock && all.some((g) => g.clock && g.called.test(f.body)));
    for (const f of callers) f.clock = true;
    isMore = callers.length > 0;
  }
  return all;
}

/** What a view reads, by its plan. A plan doesn't say what a function in it reads, so if there is one that may read tables, `reads`
 * is null: not known. */
export function analyzePgPlan(
  plan: unknown,
  viewSql: string,
  functions: PgFunction[] = [],
): { reads: Set<string> | null; scans: string[]; clock: boolean } {
  const reads = new Set<string>();
  const scans = new Set<string>();
  let clock = CLOCK.test(viewSql);
  let isHidden = false;

  function readText(text: string) {
    const code = text.replace(/'(?:[^']|'')*'/g, "''");
    const called = functions.filter((f) => f.called.test(code));
    if (called.length || CALL_ELSEWHERE.test(code)) isHidden = true;
    if (CLOCK.test(code) || called.some((f) => f.clock)) clock = true;
  }
  function read(node: unknown) {
    if (typeof node === "string") return readText(node);
    if (!node || typeof node !== "object") return;
    const { "Relation Name": table, "Node Type": step } = node as Record<string, unknown>;
    if (typeof table === "string") {
      reads.add(table);
      if (step === "Seq Scan") scans.add(table);
    }
    for (const value of Object.values(node)) read(value);
  }
  read(plan);
  return { reads: isHidden ? null : reads, scans: [...scans].sort(), clock };
}
