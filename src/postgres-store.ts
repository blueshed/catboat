// The store on PostgreSQL (`src/sqlite.ts` is SQLite's): docs read by their views and written by their triggers, each write
// one transaction that tells the other servers what it changed (`NOTIFY`), and `LISTEN` to hear theirs. A plan
// (`explain`) says which tables a view reads. Links are sealed here, and the secret never goes to PostgreSQL.
import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { docKey } from "./open-doc.ts";
import { applyPatch, deepEqual, PatchError } from "./patch.ts";
import { checkIdent, pastPg, qi } from "./postgres-sql.ts";
import { sealer } from "./seal.ts";
import type { Soon } from "./step.ts";
import {
  ANYONE,
  type AuthStore,
  both,
  type DocStore,
  type DocViewPart,
  No,
  type Outcome,
  registerHooks,
  RevokedError,
  viewOf,
  type Watcher,
  type Who,
  type Write,
} from "./store.ts";
import { cut, EVERYTHING, NOTHING } from "./touched.ts";

const VIEW_NAME = /^doc_[a-z][a-z0-9_]*$/;
const SEALED_PATH = /(\/(?:in|mcp)\/|[?&]link=)(sealed\.[A-Za-z0-9_-]+)/g;
const CLOCK_RE =
  /\b(?:now|current_timestamp|current_date|current_time|localtime|localtimestamp|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday)\b/i;
const OUTSIDE_CALL_RE = /(?:"[^"]+"|[\w$]+)\.(?:"[^"]+"|[\w$]+)\(/;

export type PgAround = (me: Who, write: Write, run: () => Promise<void>, tx: TransactionSQL) => Promise<void>;
export type PgRecorded = (me: Who, write: Write, tx: TransactionSQL) => Promise<void | (() => Promise<void>)>;

export type PostgresDocStoreOptions = {
  /** Target Postgres schema (default: `"public"`). */
  schema?: string;
  /** Secret used to seal links in-process (`LINK_KEY`); never sent to Postgres. */
  secret?: string;
  /** `LISTEN`/`NOTIFY` channel name (default: `catboat_<schema>`). */
  channel?: string;
  /** Unique process identifier for presence ownership and skipping own `NOTIFY` echo. */
  instance?: string;
  /** Presence heartbeat interval in ms while sockets are open (default: 20_000). */
  heartbeatMs?: number;
  /** Start session-mode `LISTEN` (default: `true`; set `false` for ephemeral trial schemas). */
  listen?: boolean;
  /** How long one statement may take, in ms, on a trial's copy (default: as long as it takes). */
  timeoutMs?: number;
  /** Another server has this schema open and made its triggers: it is joined as it is (default: `false`). */
  joins?: boolean;
};

/** What a transaction in `schema` begins with. Postgres isn't to compile a query (`jit`): what a doc's view asks is
 * answered sooner than it is compiled, and in a new schema, which it can't yet tell is small, a query over every doc would
 * take a second in place of a millisecond. On a trial's copy (`timeoutMs`), a statement is given a time to end. */
export const settings = (schema: string, timeoutMs?: number) =>
  [
    `set local search_path to ${qi(schema)}`,
    "set local jit = off",
    ...(timeoutMs == null ? [] : [`set local statement_timeout = ${Math.max(100, Math.floor(timeoutMs))}`]),
  ].join("; ");

/** Every value in the `fields` of some docs, however deep, as `tree (v)`. */
export const valuesIn = (docs: string) => `with recursive tree(v) as (
  select d.fields::jsonb from ${docs}
  union all
  select e.value from tree t
  cross join lateral (
    select value from jsonb_each(t.v) where jsonb_typeof(t.v) = 'object'
    union all
    select value from jsonb_array_elements(t.v) where jsonb_typeof(t.v) = 'array'
  ) e
  where jsonb_typeof(t.v) in ('object', 'array')
)`;

/** Read in `schema`, in a transaction that writes nothing. */
export const reading =
  (sql: SQL, schema: string, timeoutMs?: number) =>
  <T>(work: (tx: TransactionSQL) => Promise<T>): Promise<T> =>
    sql.begin("read only", async (tx) => {
      await tx.unsafe(settings(schema, timeoutMs));
      return work(tx);
    });

export interface PostgresDocStore extends DocStore {
  readonly sql: SQL;
  readonly schema: string;
  readonly channel: string;
  readonly instance: string;
  /** Run arbitrary Postgres work inside one transaction with `search_path` set and `NOTIFY` on commit. */
  mutate<T>(work: (tx: TransactionSQL) => Promise<T>, options?: { ddl?: boolean; lock?: boolean }): Promise<T>;
  /** Install/refresh `catboat_json_patch`, `catboat_touch`, and per-table triggers in `schema`. */
  ensureTriggers(tx?: SQL): Promise<void>;
  /** Wrap each doc write inside the same Postgres transaction. */
  around(f: PgAround): void;
  /** Run inside each doc write's Postgres transaction so side effects commit atomically. */
  recorded(f: PgRecorded): void;
  /** Apply a doc write inside an active Postgres transaction, optionally running other around/recorded hooks. */
  applyInTx(
    tx: TransactionSQL,
    me: Who,
    msg: Write,
    options?: { withHooks?: boolean; skipAround?: PgAround; skipRecorder?: PgRecorded },
  ): Promise<boolean>;
  /** Query-plan health report for `doc_*` views using `EXPLAIN (FORMAT JSON)`. */
  health(only?: ReadonlySet<string>): Promise<string>;
  /** Release presence rows, stop heartbeats, and unlisten. */
  close(): Promise<void>;
}

type ColKind = "int" | "jsonb" | "text";
type ViewTriggers = { insert: boolean; update: boolean; delete: boolean };
type ViewMeta = {
  view: string;
  whoKind: ColKind;
  keyKind: ColKind;
  fieldsKind: ColKind;
  sort: boolean;
  triggers: ViewTriggers;
  parts: (DocViewPart & { sql: string; scans: string[] })[];
};

const colKind = (pgType: string): ColKind => {
  const t = pgType.toLowerCase();
  if (t === "smallint" || t === "integer" || t === "bigint") return "int";
  if (t === "jsonb") return "jsonb";
  return "text";
};

const parseIntWho = (v: string | number): number | null => {
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : null;
  if (/^(0|-?[1-9][0-9]*)$/.test(v) && Number.isSafeInteger(Number(v))) return Number(v);
  return null;
};

const bindWho = (kind: ColKind, who: Who, col: string): { val: unknown; pred: string } | null => {
  if (kind === "int") {
    const n = parseIntWho(who);
    return n == null ? null : { val: n, pred: `${col} = $1::bigint` };
  }
  if (kind === "jsonb") return { val: JSON.stringify(both(who)[0]), pred: `${col} = $1::text::jsonb` };
  return { val: String(who), pred: `${col} = $1::text` };
};

type PgErr = { errno?: string; message: string; constraint?: string };
const RAISED = "P0001";
const CHECKED = "23514";

/** True only for deliberate app refusals (`No`, `PatchError`, trigger `RAISE EXCEPTION`, or `CHECK` constraint). What else
 * goes wrong in a function has a code beside `raise exception`'s, as `P0002` where no row was found. */
export function isPgAppRefusal(e: unknown): boolean {
  const { errno } = e as PgErr;
  return e instanceof No || e instanceof PatchError || errno === RAISED || errno === CHECKED;
}

/** Whether what went wrong is of the moment (a deadlock, a lock not had in time, a server stopping, a connection lost),
 * so it may go well the next time; anything else is wrong with what was asked. */
export const isPassing = (e: unknown) => {
  const { errno, code } = e as { errno?: string; code?: string };
  return typeof errno === "string" ? /^(?:08|40|53|55|57|58)/.test(errno) : !!code?.startsWith("ERR_POSTGRES");
};

/** Human-readable refusal words for a Postgres app refusal. */
export function pgRefusal(e: unknown): string {
  const { errno, message, constraint } = e as PgErr;
  if (errno !== CHECKED) return message;
  // a check nobody named has a name Postgres made, as `item_price_check`, which says its tables
  return constraint && !/^\w+_check\d*$/.test(constraint) ? constraint : "that couldn't be written";
}

/** A function of the app's a plan can name, whether it reads the clock, and what a call of it looks like. */
type PgFunction = { called: RegExp; clock: boolean };

/** The functions in `schema` that may read more than what they are given: all but those that say they are `immutable`. */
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
    clock: CLOCK_RE.test(body),
    body,
  }));
  // and one that calls another that reads the clock
  for (let more = true; more;) {
    const late = all.filter((f) => !f.clock && all.some((g) => g.clock && g.called.test(f.body)));
    for (const f of late) f.clock = true;
    more = late.length > 0;
  }
  return all;
}

/** What Postgres's plan (`EXPLAIN (FORMAT JSON, VERBOSE)`) says a view reads: its tables, those it scans, and whether it
 * reads the clock. `reads` is null where it calls a function that may read more, since the plan doesn't say what. */
export function analyzePgPlan(
  planJson: unknown,
  viewSql: string,
  functions: PgFunction[] = [],
): { reads: Set<string> | null; scans: string[]; clock: boolean } {
  const reads = new Set<string>();
  const scans = new Set<string>();
  let clock = CLOCK_RE.test(viewSql);
  let hidden = false;

  const said = (text: string) => {
    const code = text.replace(/'(?:[^']|'')*'/g, "''");
    if (CLOCK_RE.test(code)) clock = true;
    // a function named with its schema is one from outside the app's
    if (OUTSIDE_CALL_RE.test(code)) hidden = true;
    for (const f of functions) {
      if (!f.called.test(code)) continue;
      hidden = true;
      if (f.clock) clock = true;
    }
  };

  const walk = (node: unknown) => {
    if (typeof node === "string") return said(node);
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (typeof obj["Relation Name"] === "string") {
      reads.add(obj["Relation Name"]);
      if (obj["Node Type"] === "Seq Scan") scans.add(obj["Relation Name"]);
    }
    for (const value of Object.values(obj)) walk(value);
  };
  walk(planJson);
  return { reads: hidden ? null : reads, scans: [...scans].sort(), clock };
}

/** Unseal `/in/sealed.*`, `/mcp/sealed.*`, and `?link=sealed.*` values at any depth in doc rows without exposing `LINK_KEY` to Postgres. */
function unsealMembersThings(thingsJson: string, unseal: (kept: string | null) => string | null): string {
  const rows = JSON.parse(thingsJson) as [string, string | number, string | null, unknown?][];
  let changed = false;
  for (const row of rows) {
    if (!row[2]?.includes("sealed.")) continue;
    let rowChanged = false;
    const obj: unknown = JSON.parse(row[2], (_k, v: unknown) => {
      if (typeof v !== "string" || !v.includes("sealed.")) return v;
      const next = v.replace(SEALED_PATH, (all, pre: string, tok: string) => {
        const plain = unseal(tok);
        return plain == null ? all : `${pre}${plain}`;
      });
      if (next !== v) rowChanged = true;
      return next;
    });
    if (rowChanged) {
      row[2] = JSON.stringify(obj);
      changed = true;
    }
  }
  return changed ? JSON.stringify(rows) : thingsJson;
}

/** Serialize persistent writes and DDL per CatBoat schema using a transaction-scoped PostgreSQL advisory lock. */
export async function lockSchema(tx: TransactionSQL, schema: string) {
  await tx`select pg_advisory_xact_lock(hashtext(${`catboat:${schema}`}))`;
}

/** Install `catboat_touch` and per-table change-tracking triggers on every base table in `schema`. */
export async function installPgTriggers(tx: SQL, schema: string, channel: string) {
  checkIdent(schema, "schema");
  checkIdent(channel, "channel");
  const qSchema = qi(schema);
  await tx.unsafe(`
    create or replace function ${qSchema}.catboat_touch()
    returns trigger language plpgsql as $$
    declare
      cur text := coalesce(current_setting('catboat.touched', true), '');
    begin
      if position(',' || TG_TABLE_NAME || ',' in ',' || cur || ',') = 0 then
        perform set_config(
          'catboat.touched',
          case when cur = '' then TG_TABLE_NAME else cur || ',' || TG_TABLE_NAME end,
          true
        );
      end if;
      if coalesce(current_setting('catboat.in_write', true), '') <> '1' then
        perform pg_notify('${channel}', TG_TABLE_NAME);
      end if;
      return null;
    end;
    $$;
  `);
  const existing = new Set(
    (
      (await tx`
        select c.relname || ':' || t.tgname as k
        from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and not t.tgisinternal and t.tgname ~ '^catboat_touched_'
      `) as { k: string }[]
    ).map((r) => r.k),
  );
  const tables = (await tx`
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind in ('r', 'p') and not c.relispartition
      and c.relname not in ('catboat_pass', 'catboat_preview')
    order by c.relname
  `) as { name: string }[];
  for (const { name } of tables) {
    const qTable = `${qSchema}.${qi(name)}`;
    const safeName = name.replaceAll("'", "''");
    // Postgres cuts a name at 63 bytes, which would make these four the same: a long one is said by its hash
    const long = Buffer.byteLength(name) > 63 - "catboat_touched__i".length;
    const heard = `catboat_touched_${long ? createHash("sha256").update(name).digest("hex").slice(0, 16) : name}`;
    for (const [suffix, op] of [
      ["i", "insert"],
      ["u", "update"],
      ["d", "delete"],
    ] as const) {
      const trigName = `${heard}_${suffix}`;
      if (existing.has(`${name}:${trigName}`)) continue;
      await tx.unsafe(`
        create trigger ${qi(trigName)} after ${op} on ${qTable}
        for each row
        when (position(',${safeName},' in ',' || coalesce(current_setting('catboat.touched', true), '') || ',') = 0)
        execute function ${qSchema}.catboat_touch();
      `);
    }
    const truncName = `${heard}_t`;
    if (!existing.has(`${name}:${truncName}`)) {
      await tx.unsafe(`
        create trigger ${qi(truncName)} after truncate on ${qTable}
        for each statement execute function ${qSchema}.catboat_touch();
      `);
    }
  }
}

/** What a write tells the other servers: which write it is, and the tables it changed. Postgres takes a notice of under
 * 8,000 bytes, so a list longer than that is said as `*`, any of them. */
const noticeOf = (op: string, tables: string[]) => {
  const notice = JSON.stringify({ op, tables });
  return Buffer.byteLength(notice) < 8000 ? notice : JSON.stringify({ op, tables: ["*"] });
};

/** Whether `link` can be asked who a token opens a page as (`checkLink` is SQLite's). */
export async function linkOpensPg(tx: TransactionSQL, schema: string) {
  const cols = (await tx`
    select a.attname::text as name
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = 'link' and a.attnum > 0 and not a.attisdropped
  `) as { name: string }[];
  return ["token", "who", "agent"].every((c) => cols.some(({ name }) => name === c));
}

const DEFAULT_MAX_AGE_MS = 8 * 3_600_000;
const DEFAULT_IDLE_MS = 30 * 60_000;

/** Open a Postgres-backed `DocStore` using Bun's built-in `Bun.SQL` (session-mode `LISTEN`/`NOTIFY`). */
export async function openPostgresDocStore(
  sql: SQL,
  {
    schema = "public",
    secret = "",
    channel = `catboat_${schema}`,
    instance = randomUUID(),
    heartbeatMs = 20_000,
    listen = true,
    timeoutMs,
    joins = false,
  }: PostgresDocStoreOptions = {},
): Promise<PostgresDocStore> {
  checkIdent(schema, "schema");
  checkIdent(channel, "channel");
  const qSchema = qi(schema);
  const begins = settings(schema, timeoutMs);
  const { seal, unseal, sealed } = sealer(secret);

  const arounds: PgAround[] = [];
  const recorders: PgRecorded[] = [];
  const allWatchers = new Set<{ onChanged: Watcher; onResubscribe?: () => void }>();
  const ownOps = new Set<string>();
  const viewCache = new Map<string, ViewMeta | null>();
  /** The tables that say whose a link is, or `"any"` where a function finds it. */
  let authTableCache: Set<string> | "any" | null = null;
  // counted up as the views change, so that what was read before isn't kept after
  let viewsAt = 0;
  /** What `viewsAt` was as a snapshot began: what it reads of a view is from then. */
  const snapshots = new WeakMap<object, number>();
  let closed = false;

  const notifyLocal = (tables: string[], skip?: Watcher) => {
    if (!tables.length) return;
    for (const w of [...allWatchers]) {
      if (!allWatchers.has(w) || w.onChanged === skip) continue;
      try {
        w.onChanged(tables);
      } catch (e) {
        console.error("store watcher failed:", (e as Error).message);
      }
    }
  };

  // Startup metadata: check tables, account lock-in, link columns, presence, and clear any stale rows for this instance.
  const startup = await sql.begin(async (tx) => {
    await tx.unsafe(begins);
    if (!joins) await installPgTriggers(tx, schema, channel);
    const objs = new Set(
      (
        (await tx`
          select c.relname as name
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ${schema} and c.relkind in ('r', 'p', 'v', 'm')
        `) as { name: string }[]
      ).map((r) => r.name),
    );
    const hasAccountMode =
      objs.has("catboat_auth") &&
      ((await tx`select 1 from catboat_auth where mode = 'accounts' limit 1`) as unknown[]).length > 0;
    const hasValidLink = await linkOpensPg(tx, schema);
    const presence = objs.has("catboat_present") && objs.has("catboat_present_instance");
    if (presence) await tx`delete from catboat_present_instance where instance = ${instance}`;
    return {
      hasAccountMode,
      hasValidLink,
      presence,
      hasMemberLinks: objs.has("member_links"),
      hasAsks: objs.has("asks"),
      hasCatboatLink: objs.has("catboat_link"),
    };
  });

  const readAlone = reading(sql, schema, timeoutMs);
  const runRead = <T>(work: (tx: TransactionSQL) => Promise<T>, existingTx?: unknown): Promise<T> =>
    existingTx ? work(existingTx as TransactionSQL) : readAlone(work);

  async function inspectView(view: string, existingTx?: unknown): Promise<ViewMeta | null> {
    if (!VIEW_NAME.test(view)) return null;
    if (viewCache.has(view)) return viewCache.get(view)!;
    const at = (existingTx ? snapshots.get(existingTx) : undefined) ?? viewsAt;
    const meta = await runRead(async (tx) => {
      const cols = (await tx`
        select a.attname as name, format_type(a.atttypid, a.atttypmod) as typ
        from pg_attribute a
        join pg_class c on c.oid = a.attrelid
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v' and a.attnum > 0 and not a.attisdropped
        order by a.attnum
      `) as { name: string; typ: string }[];
      if (!cols.length) return null;
      const byName = new Map(cols.map((c) => [c.name, c.typ]));
      const sort = byName.has("sort");
      const whoKind = colKind(byName.get("who") ?? "text");
      const keyKind = colKind(byName.get("key") ?? "text");
      const fieldsKind = colKind(byName.get("fields") ?? "jsonb");
      const [trigRow] = (await tx`
        select
          coalesce(bool_or((t.tgtype & 64) <> 0 and (t.tgtype & 4) <> 0), false) as ins,
          coalesce(bool_or((t.tgtype & 64) <> 0 and (t.tgtype & 16) <> 0), false) as upd,
          coalesce(bool_or((t.tgtype & 64) <> 0 and (t.tgtype & 8) <> 0), false) as del
        from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relname = ${view} and not t.tgisinternal and t.tgenabled <> 'D'
      `) as { ins: boolean; upd: boolean; del: boolean }[];
      const triggers: ViewTriggers = { insert: trigRow!.ins, update: trigRow!.upd, delete: trigRow!.del };
      const [defRow] = (await tx`
        select pg_get_viewdef(c.oid, true) as def
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v'
      `) as { def: string | null }[];
      if (!defRow?.def) return null; // taken away since
      const def = defRow.def.replace(/;\s*$/, "");
      const columnList = sort ? "who, doc, kind, key, fields, sort" : "who, doc, kind, key, fields";
      const splitParts = cut(`create view ${view} as ${def}`, pastPg).parts;
      const partSqls =
        splitParts.length > 1
          ? splitParts.map(
              (p) => `select * from (with catboat_part (${columnList}) as (${p}) select * from catboat_part) catboat_p`,
            )
          : [`select ${columnList} from ${qSchema}.${qi(view)}`];
      const sampleWho = whoKind === "int" ? "$1::bigint" : whoKind === "jsonb" ? "$1::jsonb" : "$1::text";
      const functions = await readingFunctions(tx, schema);
      // planned as if no table were small, so one of five rows hides no missing index
      await tx.unsafe("set local enable_seqscan = off");
      const parts: (DocViewPart & { sql: string; scans: string[] })[] = [];
      for (const pSql of partSqls) {
        const [ex] = (await tx.unsafe(
          `explain (generic_plan, format json, verbose) select * from (${pSql}) d where d.who = ${sampleWho} and d.doc = $2::text`,
        )) as { "QUERY PLAN": unknown }[];
        const { reads, scans, clock } = analyzePgPlan(ex!["QUERY PLAN"], pSql, functions);
        parts.push({ sql: pSql, reads, scans, clock, sort });
      }
      await tx.unsafe("set local enable_seqscan = on");
      return { view, whoKind, keyKind, fieldsKind, sort, triggers, parts };
    }, existingTx);
    if (at === viewsAt) viewCache.set(view, meta);
    return meta;
  }

  async function getAuthTables(): Promise<Set<string> | "any"> {
    if (authTableCache) return authTableCache;
    const at = viewsAt;
    const base = new Set(["catboat_session", "catboat_account", "catboat_link", "catboat_auth", "member"]);
    const found = await runRead(async (tx) => {
      const linkExists = (await tx`
        select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relname = 'link' and c.relkind = 'v'
      `) as { oid: number }[];
      if (linkExists.length) {
        const [ex] = (await tx.unsafe(
          `explain (generic_plan, format json, verbose) select who from ${qSchema}.link where token = $1::text`,
        )) as { "QUERY PLAN": unknown }[];
        const { reads } = analyzePgPlan(ex!["QUERY PLAN"], "", await readingFunctions(tx, schema));
        if (!reads) return "any";
        for (const t of reads) base.add(t);
      }
      return base;
    });
    if (at === viewsAt) authTableCache = found;
    return found;
  }

  const invalidateParts = () => {
    viewsAt++;
    viewCache.clear();
    authTableCache = null;
  };

  async function askParts(
    view: string,
    which: number[],
    docs: { who: Who; doc: string }[],
    existingTx?: unknown,
  ): Promise<Map<string, Map<number, string>>> {
    const by = new Map<string, Map<number, string>>();
    const meta = await inspectView(view, existingTx);
    if (!meta || !which.length || !docs.length) return by;
    const valid = which.filter((i) => i >= 0 && i < meta.parts.length);
    if (!valid.length) return by;

    const fieldsExpr = meta.fieldsKind === "jsonb" ? "d.fields::text" : "d.fields::jsonb::text";
    const aggExpr = meta.sort
      ? `jsonb_agg(jsonb_build_array(d.kind, to_jsonb(d.key), ${fieldsExpr}, to_jsonb(d.sort)))::text`
      : `jsonb_agg(jsonb_build_array(d.kind, to_jsonb(d.key), ${fieldsExpr}))::text`;

    type AskedRow = { part: number; who: unknown; doc: string; things: string };
    const rows: AskedRow[] = await runRead(async (tx) => {
      if (docs.length === 1) {
        const { who: w, doc } = docs[0]!;
        const bound = bindWho(meta.whoKind, w, "d.who");
        if (!bound) return [];
        const query = valid
          .map(
            (i) =>
              `select ${i}::int as part, d.who::text as who, d.doc, ${aggExpr} as things from (${meta.parts[i]!.sql}) d where ${bound.pred} and d.doc = $2 group by d.who, d.doc`,
          )
          .join(" union all ");
        return await tx.unsafe(query, [bound.val, doc]);
      }
      // Batched multi-doc query using stateless UNNEST (no temp table needed on pooled Postgres).
      const whos: unknown[] = [];
      const docNames: string[] = [];
      for (const { who: w, doc } of docs) {
        const bound = bindWho(meta.whoKind, w, "d.who");
        if (!bound) continue;
        whos.push(bound.val);
        docNames.push(doc);
      }
      if (!whos.length) return [];
      const arrType = meta.whoKind === "int" ? "bigint[]" : meta.whoKind === "jsonb" ? "jsonb[]" : "text[]";
      const query = valid
        .map((i) =>
          meta.whoKind === "jsonb"
            ? `select ${i}::int as part, d.who::text as who, d.doc, ${aggExpr} as things
               from (${meta.parts[i]!.sql}) d
               join unnest($1::text[], $2::text[]) as a(who, doc) on a.who::jsonb = d.who and a.doc = d.doc
               group by d.who, d.doc`
            : `select ${i}::int as part, d.who::text as who, d.doc, ${aggExpr} as things
               from (${meta.parts[i]!.sql}) d
               join unnest($1::${arrType}, $2::text[]) as a(who, doc) on a.who = d.who and a.doc = d.doc
               group by d.who, d.doc`,
        )
        .join(" union all ");
      return await tx.unsafe(query, [whos, docNames]);
    }, existingTx);

    for (const r of rows) {
      const key = docKey(r.who, r.doc);
      const things = sealed && r.things.includes("sealed.") ? unsealMembersThings(r.things, unseal) : r.things;
      (by.get(key) ?? by.set(key, new Map()).get(key)!).set(r.part, things);
    }
    return by;
  }

  async function applyPgWrite(tx: TransactionSQL, meta: ViewMeta, me: Who, { doc, kind, key, fields, patch }: Write) {
    const qView = `${qSchema}.${qi(meta.view)}`;
    const boundWho = bindWho(meta.whoKind, me, "who");
    if (!boundWho) return;
    const { val: whoVal, pred: whoEq } = boundWho;

    if (key == null) {
      if (!meta.triggers.insert) return;
      const json = JSON.stringify(fields ?? {});
      const fieldsArg = meta.fieldsKind === "text" ? "$4::text" : "$4::text::jsonb";
      const whoArg = meta.whoKind === "int" ? "$1::bigint" : meta.whoKind === "jsonb" ? "$1::text::jsonb" : "$1::text";
      await tx.unsafe(`insert into ${qView} (who, doc, kind, fields) values (${whoArg}, $2, $3, ${fieldsArg})`, [
        whoVal,
        doc,
        kind,
        json,
      ]);
      return;
    }

    const op = fields == null && patch == null ? "delete" : "update";
    if (!meta.triggers[op]) return;

    let keyVal: unknown;
    let keyEq: string;
    if (meta.keyKind === "int") {
      const n = parseIntWho(key);
      if (n == null) return;
      keyVal = n;
      keyEq = "key = $4::bigint";
    } else if (meta.keyKind === "jsonb") {
      const [n, s] = both(key);
      keyVal = [JSON.stringify(n), JSON.stringify(s)];
      keyEq = "key in (select elem::jsonb from unnest($4::text[]) as elem)";
    } else {
      keyVal = String(key);
      keyEq = "key = $4::text";
    }
    const where = `${whoEq} and doc = $2 and kind = $3 and ${keyEq}`;

    if (patch != null) {
      const fieldsSel = meta.fieldsKind === "jsonb" ? "fields::text" : "fields::jsonb::text";
      const found = (await tx.unsafe(`select ${fieldsSel} as fields from ${qView} where ${where} limit 1`, [
        whoVal,
        doc,
        kind,
        keyVal,
      ])) as { fields: string | null }[];
      if (!found.length) return;
      const current = (found[0]!.fields ? (JSON.parse(found[0]!.fields) ?? {}) : {}) as Record<string, unknown>;
      const next = applyPatch(current, patch);
      if (deepEqual(next, current)) return;
      const nextJson = JSON.stringify(next);
      const valCast = meta.fieldsKind === "text" ? "$5::text" : "$5::text::jsonb";
      await tx.unsafe(`update ${qView} set fields = ${valCast} where ${where}`, [whoVal, doc, kind, keyVal, nextJson]);
      return;
    }

    if (fields == null) {
      await tx.unsafe(`delete from ${qView} where ${where}`, [whoVal, doc, kind, keyVal]);
      return;
    }

    const patchJson = JSON.stringify(fields);
    const patchedExpr =
      meta.fieldsKind === "text"
        ? `${qSchema}.catboat_json_patch(fields::jsonb, $5::text::jsonb)::text`
        : `${qSchema}.catboat_json_patch(fields::jsonb, $5::text::jsonb)`;
    await tx.unsafe(`update ${qView} set fields = ${patchedExpr} where ${where}`, [
      whoVal,
      doc,
      kind,
      keyVal,
      patchJson,
    ]);
  }

  const readTouched = async (tx: TransactionSQL) => {
    const [r] = (await tx`select coalesce(current_setting('catboat.touched', true), '') as t`) as { t: string }[];
    return r!.t ? r!.t.split(",").filter(Boolean) : [];
  };

  async function runHooked(
    tx: TransactionSQL,
    meta: ViewMeta | null,
    me: Who,
    msg: Write,
    activeArounds: PgAround[],
    activeRecs: PgRecorded[],
  ): Promise<string[]> {
    let writtenTables: string[] = [];
    const apply = async () => {
      if (!meta) return false;
      await applyPgWrite(tx, meta, me, msg);
      writtenTables = await readTouched(tx);
      return writtenTables.length > 0;
    };
    const run = async () => {
      if (!meta) return;
      if (!activeRecs.length) {
        await apply();
        return;
      }
      const done: (void | (() => Promise<void>))[] = [];
      for (const rec of activeRecs) done.push(await rec(me, msg, tx));
      if (await apply()) {
        for (const f of done) if (f) await f();
        writtenTables = await readTouched(tx);
      }
    };
    await activeArounds.reduce<() => Promise<void>>((inner, f) => () => f(me, msg, inner, tx), run)();
    return writtenTables;
  }

  async function applyInTx(
    tx: TransactionSQL,
    me: Who,
    msg: Write,
    {
      withHooks = false,
      skipAround,
      skipRecorder,
    }: { withHooks?: boolean; skipAround?: PgAround; skipRecorder?: PgRecorded } = {},
  ): Promise<boolean> {
    const meta = await inspectView(viewOf(msg.doc), tx);
    if (!meta) return false;
    const prevTouched = await readTouched(tx);
    await tx`select set_config('catboat.touched', '', true)`;
    const added = await runHooked(
      tx,
      meta,
      me,
      msg,
      withHooks ? arounds.filter((a) => a !== skipAround) : [],
      withHooks ? recorders.filter((r) => r !== skipRecorder) : [],
    );
    const merged = [...new Set([...prevTouched, ...added])].join(",");
    await tx`select set_config('catboat.touched', ${merged}, true)`;
    return added.length > 0;
  }

  const recordOp = (op: string) => {
    ownOps.add(op);
    if (ownOps.size > 64) ownOps.delete(ownOps.values().next().value!);
  };

  /** A transaction that writes, alone in its schema unless told not to be: `work` answers with the tables it changed, and as
   * it commits the other servers are told of them, and this one's watchers but `skip`. */
  async function writing<T extends { tables: string[] }>(
    work: (tx: TransactionSQL) => Promise<T>,
    { lock = true, skip }: { lock?: boolean; skip?: Watcher } = {},
  ): Promise<T> {
    const op = `${instance}:${randomUUID()}`;
    // links made here, as the secret isn't PostgreSQL's to seal one with: a trigger takes the next
    const fresh = JSON.stringify(Array.from({ length: 16 }, () => seal(randomBytes(16).toString("hex"))));
    const out = await sql.begin(async (tx) => {
      await tx.unsafe(`set local lock_timeout = '10s'`);
      if (lock) await lockSchema(tx, schema);
      await tx.unsafe(begins);
      await tx`select set_config('catboat.in_write', '1', true), set_config('catboat.fresh_tokens', ${fresh}, true), set_config('catboat.sealed', ${sealed ? "1" : "0"}, true)`;
      const done = await work(tx);
      if (done.tables.length) {
        recordOp(op);
        await tx.notify(channel, noticeOf(op, done.tables));
      }
      return done;
    });
    if (out.tables.includes("*")) invalidateParts();
    notifyLocal(out.tables, skip);
    return out;
  }

  async function commitWrite(
    me: Who,
    msg: Write,
    skip: Watcher,
    may?: (tx?: unknown, wrote?: boolean) => Soon<boolean>,
  ): Promise<Outcome> {
    let tables: string[];
    try {
      ({ tables } = await writing(
        async (tx) => {
          if (may && !(await may(tx))) throw new RevokedError();
          const meta = await inspectView(viewOf(msg.doc), tx);
          const written = await runHooked(tx, meta, me, msg, arounds, recorders);
          if (written.includes("catboat_link")) await may?.(tx, true);
          const [ddl] = (await tx`select coalesce(current_setting('catboat.ddl', true), '') as d`) as { d: string }[];
          return { tables: ddl!.d === "1" ? ["*"] : written };
        },
        { skip },
      ));
    } catch (e) {
      if (isPgAppRefusal(e)) return { no: pgRefusal(e) };
      throw e;
    }
    if (!tables.length) return { wrote: null };
    return { wrote: tables.includes("*") ? EVERYTHING : { ...NOTHING, tables } };
  }

  async function mutate<T>(work: (tx: TransactionSQL) => Promise<T>, { ddl = false, lock = true } = {}): Promise<T> {
    const { value } = await writing(
      async (tx) => {
        const value = await work(tx);
        if (ddl) await installPgTriggers(tx, schema, channel);
        return { value, tables: ddl ? ["*"] : await readTouched(tx) };
      },
      { lock: lock || ddl },
    );
    return value;
  }

  // Session-mode LISTEN across Bun processes; calls `onResubscribe` on reconnect after initial subscribe.
  let subscription: SQL.ListenSubscription | undefined;
  let listenedOnce = false;
  if (listen) {
    subscription = await sql.listen(
      channel,
      (payload) => {
        if (closed) return;
        let tables: string[];
        if (payload.startsWith("{")) {
          try {
            const parsed = JSON.parse(payload) as { op?: string; tables?: string[] };
            if (parsed.op && ownOps.delete(parsed.op)) return;
            tables = parsed.tables ?? ["*"];
          } catch (e) {
            console.error("ignoring malformed LISTEN payload:", e);
            tables = ["*"];
          }
        } else {
          tables = payload ? payload.split(",").filter(Boolean) : ["*"];
        }
        if (tables.includes("*")) invalidateParts();
        notifyLocal(tables);
      },
      () => {
        if (closed) return;
        if (!listenedOnce) {
          listenedOnce = true;
          return;
        }
        invalidateParts();
        for (const w of [...allWatchers]) w.onResubscribe?.();
      },
    );
  }

  // Presence tracking scoped to this Bun instance with DB-clock upsert heartbeat so crashed instances expire cleanly.
  const presentWhos = new Set<string>();
  let heartbeat: Timer | undefined;
  // said one after another: whoever comes and is gone at once isn't kept here by the first being the last done
  let presenceTail: Promise<unknown> = Promise.resolve();
  const inTurn = (work: () => Promise<unknown>) =>
    (presenceTail = presenceTail.then(work).catch((e: unknown) => {
      if (!closed) console.error("presence update failed:", e);
    }));
  const syncHeartbeat = () => {
    if (presentWhos.size && !heartbeat) {
      heartbeat = setInterval(() => {
        void inTurn(async () => {
          if (closed || !presentWhos.size) return;
          await sql.begin(async (tx) => {
            await tx.unsafe(begins);
            await tx`select set_config('catboat.in_write', '1', true)`;
            await tx.unsafe(
              `insert into ${qSchema}.catboat_present_instance (instance, who, seen)
               select $1, w, (extract(epoch from now()) * 1000)::bigint from unnest($2::text[]) as w
               on conflict (instance, who) do update set seen = excluded.seen`,
              [instance, [...presentWhos]],
            );
          });
        });
      }, heartbeatMs);
      heartbeat.unref();
    } else if (!presentWhos.size && heartbeat) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
  };

  const auth: AuthStore = {
    async markAccounts(now, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
      const needsUpdate = await runRead(async (tx) => {
        const rows = (await tx`select max_age, idle from catboat_auth where mode = 'accounts'`) as {
          max_age: number | string;
          idle: number | string;
        }[];
        const row = rows[0];
        if (row && Number(row.max_age) === maxAgeMs && Number(row.idle) === idleMs) {
          const unexp = (await tx`
            select 1 from catboat_link
            where label is null and until is null and member <> 1
              and member in (select id from member where agent = 0)
              and member not in (select member from catboat_account)
            limit 1
          `) as unknown[];
          if (!unexp.length) return false;
        }
        return true;
      });
      if (!needsUpdate) return;
      await mutate(async (tx) => {
        await tx`
          insert into catboat_auth (mode, at, max_age, idle) values ('accounts', ${now}, ${maxAgeMs}, ${idleMs})
          on conflict (mode) do update set max_age = excluded.max_age, idle = excluded.idle
        `;
        await tx`
          update catboat_link
          set until = to_char((now() + interval '7 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
          where label is null and until is null and member <> 1
            and member in (select id from member where agent = 0)
            and member not in (select member from catboat_account)
        `;
      });
    },
    async findSession(tokenHash, madeAfter, usedAfter, existingTx) {
      return runRead(async (tx) => {
        const rows = (await tx`
          select member, sid from catboat_session
          where token = ${tokenHash} and made > ${madeAfter} and used > ${usedAfter}
        `) as { member: number; sid: string }[];
        return rows[0] ? { member: Number(rows[0].member), sid: rows[0].sid } : null;
      }, existingTx);
    },
    async touchSession(tokenHash, now, staleBefore = now) {
      const needsTouch = await runRead(async (tx) => {
        const rows = (await tx`select used from catboat_session where token = ${tokenHash}`) as {
          used: number | string;
        }[];
        return rows[0] != null && Number(rows[0].used) < staleBefore;
      });
      if (!needsTouch) return;
      await mutate(
        async (tx) => {
          await tx`update catboat_session set used = ${now} where token = ${tokenHash} and used < ${staleBefore}`;
        },
        { lock: false },
      );
    },
    async createSession(tokenHash, sid, member, now, madeBefore, usedBefore, replaceTokenHash = "") {
      await mutate(
        async (tx) => {
          await tx`
            delete from catboat_session
            where made <= ${madeBefore} or used <= ${usedBefore} or token = ${replaceTokenHash}
          `;
          await tx`
            insert into catboat_session (token, member, made, used, sid)
            values (${tokenHash}, ${member}, ${now}, ${now}, ${sid})
          `;
        },
        { lock: false },
      );
    },
    async deleteSession(tokenHash) {
      await mutate(
        async (tx) => {
          await tx`delete from catboat_session where token = ${tokenHash}`;
        },
        { lock: false },
      );
    },
    async findAccount(issuer, subject) {
      return runRead(async (tx) => {
        const rows = (await tx`
          select member from catboat_account where issuer = ${issuer} and subject = ${subject}
        `) as { member: number }[];
        return rows[0] ? Number(rows[0].member) : null;
      });
    },
    async checkInvite(rawToken) {
      const kept = seal(rawToken)!;
      return runRead(async (tx) => {
        const rows = (await tx`
          select who from member_links
          where token = ${kept} and agent = 0 and who not in (select member::text from catboat_account)
        `) as { who: string }[];
        return rows.length > 0;
      });
    },
    async bindInvite(rawToken, issuer, subject) {
      const kept = seal(rawToken)!;
      return mutate(async (tx) => {
        const existing = (await tx`
          select member from catboat_account where issuer = ${issuer} and subject = ${subject}
        `) as { member: number }[];
        if (existing[0]) return Number(existing[0].member);
        const inv = (await tx`
          select who from member_links
          where token = ${kept} and agent = 0 and who not in (select member::text from catboat_account)
        `) as { who: string }[];
        if (!inv[0]) return null;
        const memberId = Number(inv[0].who);
        await tx`insert into catboat_account (issuer, subject, member) values (${issuer}, ${subject}, ${memberId})`;
        return memberId;
      });
    },
  };

  const whoLookup = async (
    kept: string,
    agent: boolean,
    allowGuests: boolean,
    existingTx?: unknown,
  ): Promise<Who | null> => {
    return runRead(async (tx) => {
      const rows = (await tx`
        select who from link where token = ${kept} and (agent <> 0) = ${agent} and who::text <> ${ANYONE}
      `) as { who: Who }[];
      const me = rows[0]?.who ?? null;
      if (me == null) return null;
      if (!agent && !allowGuests && startup.hasMemberLinks) {
        const ok = (await tx`
          select 1 from member_links where token = ${kept} and who::text = ${String(me)} and agent = 0
        `) as unknown[];
        if (!ok.length) return null;
      }
      return both(me)[0];
    }, existingTx);
  };

  const guestLookup = async (kept: string, existingTx?: unknown): Promise<Who | null> => {
    if (!kept) return null;
    return runRead(async (tx) => {
      const rows = (await tx`
        select who from link where token = ${kept} and agent = 0 and who::text <> ${ANYONE}
      `) as { who: Who }[];
      const me = rows[0]?.who;
      if (typeof me !== "string") return null;
      const trimmed = me.trim();
      if (!trimmed || Number.isFinite(Number(trimmed)) || /^agent\//i.test(trimmed)) return null;
      if (startup.hasCatboatLink) {
        const cl = (await tx`select 1 from catboat_link where token = ${kept} limit 1`) as unknown[];
        if (cl.length) return null;
      }
      if (startup.hasAsks) {
        const ak = (await tx`select 1 from asks where who::text = ${me} limit 1`) as unknown[];
        if (ak.length) return null;
      }
      return me;
    }, existingTx);
  };

  const listDocs = async (me: Who): Promise<string[]> =>
    runRead(async (tx) => {
      const rows = (await tx`select distinct doc from docs where who::text = ${String(me)} order by doc`) as {
        doc: string;
      }[];
      return rows.map((r) => r.doc);
    });

  const holdsPg = async (me: Who, doc: string, value: string): Promise<boolean> => {
    const view = viewOf(doc);
    const meta = await inspectView(view);
    if (!meta) return false;
    const bound = bindWho(meta.whoKind, me, "d.who");
    if (!bound) return false;
    return runRead(async (tx) => {
      const rows = (await tx.unsafe(
        `${valuesIn(`${qSchema}.${qi(view)} d where ${bound.pred} and d.doc = $2`)}
         select 1 from tree where jsonb_typeof(v) = 'string' and v #>> '{}' = $3 limit 1`,
        [bound.val, doc, value],
      )) as unknown[];
      return rows.length > 0;
    });
  };

  const calledPg = async (me: Who, doc: string, value: string): Promise<string | null> => {
    const view = viewOf(doc);
    const meta = await inspectView(view);
    if (!meta) return null;
    const bound = bindWho(meta.whoKind, me, "d.who");
    if (!bound) return null;
    return runRead(async (tx) => {
      const [row] = (await tx.unsafe(
        `with recursive tree(parent_obj, v) as (
           select null::jsonb, d.fields::jsonb from ${qSchema}.${qi(view)} d where ${bound.pred} and d.doc = $2
           union all
           select
             case when jsonb_typeof(t.v) = 'object' then t.v else null::jsonb end,
             e.value
           from tree t
           cross join lateral (
             select value from jsonb_each(t.v) where jsonb_typeof(t.v) = 'object'
             union all
             select value from jsonb_array_elements(t.v) where jsonb_typeof(t.v) = 'array'
           ) e
           where jsonb_typeof(t.v) in ('object', 'array')
         )
         select min(
           case
             when parent_obj is not null and jsonb_typeof(parent_obj -> 'name') = 'string'
             then nullif(btrim(parent_obj ->> 'name'), '')
             else null
           end
         ) as name
         from tree
         where jsonb_typeof(v) = 'string' and v #>> '{}' = $3`,
        [bound.val, doc, value],
      )) as { name: string | null }[];
      return row?.name ?? null;
    });
  };

  const healthPg = async (only?: ReadonlySet<string>): Promise<string> =>
    runRead(async (tx) => {
      const views = (await tx`
        select c.relname as name, pg_get_viewdef(c.oid, true) as def
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relkind = 'v' and c.relname ~ '^doc_[a-z][a-z0-9_]*$'
        order by c.relname
      `) as { name: string; def: string }[];
      const chosen = views.filter(({ name }) => !only || only.has(name));
      const said: string[] = [];
      for (const { name, def } of chosen) {
        const meta = await inspectView(name, tx);
        if (!meta) continue;
        const { why } = cut(`create view ${name} as ${def.replace(/;\s*$/, "")}`, pastPg);
        const of = [
          meta.parts.length > 1 ? `${meta.parts.length} parts` : why ? `one part (${why})` : "one part",
          meta.sort ? "" : "no sort",
          meta.parts.some((p) => p.clock) ? "may read the clock" : "",
          meta.parts.some((p) => !p.reads) ? "asked after any write (it calls a function that isn't `immutable`)" : "",
          ...meta.parts.map(({ scans }, i) =>
            scans.length
              ? `${meta.parts.length > 1 ? `part ${i + 1} ` : ""}reads every row of ${scans.join(", ")}`
              : "",
          ),
        ];
        said.push(`${name}: ${of.filter(Boolean).join(", ")}.`);
      }
      return `Its doc views, as asked for one doc: ${said.join(" ") || "none."}`;
    });

  const close = async () => {
    if (closed) return;
    closed = true;
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
    await presenceTail;
    if (startup.presence && presentWhos.size) {
      presentWhos.clear();
      await Promise.allSettled([
        mutate(async (tx) => {
          await tx`delete from catboat_present_instance where instance = ${instance}`;
        }),
      ]);
    }
    if (subscription) {
      await Promise.allSettled([subscription.unlisten()]);
      subscription = undefined;
    }
  };

  const watch = (onChanged: Watcher, onResubscribe?: () => void) => {
    const entry = { onChanged, onResubscribe };
    allWatchers.add(entry);
    return () => void allWatchers.delete(entry);
  };

  const store: PostgresDocStore = {
    sql,
    schema,
    channel,
    instance,
    auth,
    watch,
    mutate,
    ensureTriggers: async (tx) => {
      if (tx) await installPgTriggers(tx, schema, channel);
      else await sql.begin((t) => installPgTriggers(t, schema, channel));
    },
    around: (f) => void arounds.push(f),
    recorded: (f) => void recorders.push(f),
    applyInTx,
    health: healthPg,
    close,
  };

  registerHooks(store, {
    passing: isPassing,
    presence: startup.presence,
    hasAccountMode: startup.hasAccountMode,
    hasValidLink: startup.hasValidLink,
    seal,
    unseal,
    hasView: async (doc) => (await inspectView(viewOf(doc))) != null,
    hasAssembliesFor: async (me) =>
      runRead(async (tx) => {
        const v = (await tx`
          select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ${schema} and c.relname = 'doc_assemblies' and c.relkind = 'v'
        `) as unknown[];
        if (!v.length || !startup.hasAsks) return false;
        const a = (await tx`select 1 from asks where who::text = ${String(me)} limit 1`) as unknown[];
        return a.length > 0;
      }),
    partsOf: async (view, tx) => {
      const meta = await inspectView(view, tx);
      return meta ? meta.parts.map(({ reads, clock, sort }) => ({ reads, clock, sort })) : [];
    },
    invalidateParts,
    ask: askParts,
    snapshot: (work) =>
      sql.begin("read only isolation level repeatable read", async (tx) => {
        await tx.unsafe(begins);
        const at = viewsAt;
        return work((fn) =>
          tx.savepoint((sp) => {
            snapshots.set(sp, at);
            return fn(sp);
          }),
        );
      }),
    read: (work) => runRead(async (tx) => work(tx)),
    authTouched: async (inv) => {
      if (inv.whole) return true;
      const auth = await getAuthTables();
      return inv.tables.some((t) => auth === "any" || auth.has(t));
    },
    who: whoLookup,
    guestWhose: guestLookup,
    ownToken: async (me, existingTx) =>
      runRead(async (tx) => {
        const rows = (await tx`
          select token from link where who::text = ${String(me)} and agent = 0 limit 1
        `) as { token: string }[];
        return rows[0]?.token ?? null;
      }, existingTx),
    list: listDocs,
    holds: holdsPg,
    called: calledPg,
    present: async (me, online) => {
      if (!startup.presence || closed) return;
      const key = String(me);
      if (online) presentWhos.add(key);
      else presentWhos.delete(key);
      syncHeartbeat();
      await inTurn(() =>
        mutate(async (tx) => {
          if (online)
            await tx`
              insert into catboat_present_instance (instance, who, seen)
              values (${instance}, ${key}, (extract(epoch from now()) * 1000)::bigint)
              on conflict (instance, who) do update set seen = excluded.seen
            `;
          else await tx`delete from catboat_present_instance where instance = ${instance} and who = ${key}`;
        }),
      );
    },
    close,
    write: commitWrite,
  });

  return store;
}
