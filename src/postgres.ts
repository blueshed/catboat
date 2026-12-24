// Postgres (`Bun.SQL`) DocStore adapter (todo 304; `docs/guide.md`, PostgreSQL):
// transactional writes with `NOTIFY` on commit, session-mode `LISTEN` across Bun processes (with `onResubscribe`
// re-checking open docs by `rev`), `UNNEST` batched part queries, `EXPLAIN (FORMAT JSON)` dependency/scan analysis,
// in-process `LINK_KEY` sealing (never sent to Postgres), multi-instance presence, isolated `trial_<id>` schemas,
// and transactional DDL approval.
import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { chosen, ROOT, SECRET } from "./app.ts";
import { type Catboat, catboat, type CatboatOptions, type Provider } from "./catboat.ts";
import type { ComputeOptions } from "./compute.ts";
import { hash, pair, rev, type Thing, tops } from "./delta.ts";
import type { FilesOptions, Store } from "./files.ts";
import { type Briefing, briefing, mcp as makeMcp, type Preview } from "./mcp.ts";
import membersRulesSql from "./members.pg.rules.sql" with { type: "text" };
import membersViewsSql from "./members.pg.sql" with { type: "text" };
import membersTablesSql from "./members.pg.tables.sql" with { type: "text" };
import { misshapen, OPTIONAL_SHARED, SHARED } from "./members.ts";
import { applyPatch, deepEqual, PatchError } from "./patch.ts";
import { postgresCompute } from "./postgres-compute.ts";
import {
  postgresFilePaths,
  postgresFiles,
  postgresFileTables,
  postgresTrail,
  postgresUndo,
} from "./postgres-extras.ts";
import { SEALED_BUT_NO_KEY, sealedWithAnother, sealer } from "./seal.ts";
import { sessionLimits, type SessionOptions, sessions, type SignIn } from "./sign-in.ts";
import {
  ANYONE,
  asyncHooks,
  type AuthStore,
  both,
  type DocStore,
  type DocViewPart,
  first,
  No,
  type Refusal,
  registerAsyncHooks,
  RevokedError,
  validateWrite,
  viewOf,
  type Who,
  type Write,
  type Written,
} from "./store.ts";
import { cut } from "./touched.ts";
import type { TrailOptions } from "./trail.ts";
import type { UndoOptions } from "./undo.ts";

const IDENT = /^[a-z_][a-z0-9_]*$/;
const VIEW_NAME = /^doc_[a-z][a-z0-9_]*$/;
const SEALED_PATH = /(\/(?:in|mcp)\/|[?&]link=)(sealed\.[A-Za-z0-9_-]+)/g;
const CLOCK_RE =
  /\b(?:now|current_timestamp|current_date|current_time|localtime|localtimestamp|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday)\b/i;
const OUTSIDE_CALL_RE = /(?:"[^"]+"|[\w$]+)\.(?:"[^"]+"|[\w$]+)\(/;

const PG_BARRED = new Set([
  "begin",
  "start",
  "commit",
  "end",
  "rollback",
  "abort",
  "savepoint",
  "release",
  "prepare",
  "copy",
  "listen",
  "notify",
  "unlisten",
  "deallocate",
  "discard",
  "vacuum",
  "cluster",
  "reindex",
  "load",
  "reassign",
  "set",
  "reset",
  "grant",
  "revoke",
  "lock",
  "checkpoint",
  "do",
]);
const PG_BARRED_PAIR = new Set([
  "create role",
  "alter role",
  "drop role",
  "create user",
  "alter user",
  "drop user",
  "alter system",
  "create extension",
  "drop extension",
  "create database",
  "alter database",
  "drop database",
  "create schema",
  "alter schema",
  "drop schema",
  "create tablespace",
  "drop tablespace",
]);

export function checkIdent(name: string, label: string) {
  if (!IDENT.test(name)) throw new Error(`${label} must be a lowercase SQL identifier: ${name}`);
  return name;
}
export const qi = (name: string) => `"${name.replaceAll('"', '""')}"`;

const PG_IDENT_START = /[A-Za-z_\u0080-\uffff]/;
const PG_IDENT_CONT = /[A-Za-z0-9_$\u0080-\uffff]/;
const PG_WORD_RE = /^[A-Za-z_\u0080-\uffff][A-Za-z0-9_$\u0080-\uffff]*/;
const PG_DOLLAR_TAG_RE = /^\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/;

/** Skip past a single Postgres string, quoted identifier, comment (including nested block comments), or dollar-quoted
 * body (`$$...$$`, `$tag$...$tag$`), returning the next index (or `i` if not at a token start). */
export function pastPg(sql: string, i: number): number {
  const c = sql[i]!;
  if (c === "'" || c === '"') {
    const isEscape =
      c === "'" && i > 0 && (sql[i - 1] === "e" || sql[i - 1] === "E") && (i === 1 || !PG_IDENT_CONT.test(sql[i - 2]!));
    for (let j = i + 1; j < sql.length; j++) {
      if (isEscape && sql[j] === "\\") {
        j++;
        continue;
      }
      if (sql[j] === c) {
        if (sql[j + 1] === c) j++;
        else return j + 1;
      }
    }
    throw new Error("unclosed quote in SQL");
  }
  if (c === "-" && sql[i + 1] === "-") {
    const nl = sql.indexOf("\n", i + 2);
    return nl < 0 ? sql.length : nl + 1;
  }
  if (c === "/" && sql[i + 1] === "*") {
    let depth = 1;
    for (let j = i + 2; j < sql.length - 1; j++) {
      if (sql[j] === "/" && sql[j + 1] === "*") {
        depth++;
        j++;
      } else if (sql[j] === "*" && sql[j + 1] === "/") {
        if (--depth === 0) return j + 2;
        j++;
      }
    }
    throw new Error("unclosed comment in SQL");
  }
  if (c === "$") {
    if (i > 0 && PG_IDENT_CONT.test(sql[i - 1]!)) return i;
    const m = PG_DOLLAR_TAG_RE.exec(sql.slice(i));
    if (m) {
      const tag = m[0];
      const end = sql.indexOf(tag, i + tag.length);
      if (end < 0) throw new Error("unclosed dollar-quoted string in SQL");
      return end + tag.length;
    }
  }
  return i;
}

/** Strip single-quoted and nested dollar-quoted string literals plus SQL comments, keeping identifiers and keywords
 * (used to inspect dollar-quoted function bodies). */
function stripPgLiteralsAndComments(sql: string): string {
  let out = "";
  for (let i = 0; i < sql.length;) {
    const c = sql[i]!;
    if (c === "'") {
      const end = pastPg(sql, i);
      out += "''";
      i = end;
    } else if (c === "$") {
      const end = pastPg(sql, i);
      if (end > i) {
        out += "''";
        i = end;
      } else {
        out += c;
        i++;
      }
    } else if (c === '"') {
      // a quoted name is kept whole: what looks like a comment in it isn't one
      const end = pastPg(sql, i);
      out += sql.slice(i, end);
      i = end;
    } else if ((c === "-" && sql[i + 1] === "-") || (c === "/" && sql[i + 1] === "*")) {
      const end = pastPg(sql, i);
      out += " ";
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out.toLowerCase().replace(/\s+/g, " ");
}

/** First keyword of each top-level Postgres statement (skipping strings, comments, and `$$...$$` function bodies),
 * outer SQL, full SQL (including dollar-quoted function bodies with literals/comments blanked), and each stripped body. */
function pgOuter(sql: string): { starts: string[]; outer: string; full: string; bodies: string[] } {
  const starts: string[] = [];
  const bodies: string[] = [];
  let outer = "";
  let full = "";
  let atStart = true;
  for (let i = 0; i < sql.length;) {
    const end = pastPg(sql, i);
    if (end > i) {
      outer += " ";
      if (sql[i] === '"') {
        // Keep double-quoted identifiers in `full` so schema qualifiers like `"public".member` are caught by `ownPg`.
        full += sql.slice(i, end);
      } else if (sql[i] === "'") {
        // Keep empty quotes so `U&'...'`, `AS '...'`, and `language '...'` remain visible without leaking literal contents.
        full += "''";
      } else if (sql[i] === "$") {
        const tag = PG_DOLLAR_TAG_RE.exec(sql.slice(i))![0];
        const body = stripPgLiteralsAndComments(sql.slice(i + tag.length, end - tag.length));
        bodies.push(body);
        full += ` ${body} `;
      } else {
        full += " ";
      }
      i = end;
      continue;
    }
    const c = sql[i]!;
    outer += c;
    full += c;
    if (c === ";") {
      atStart = true;
      i++;
    } else if (/\s/.test(c)) {
      i++;
    } else if (PG_IDENT_START.test(c)) {
      const word = PG_WORD_RE.exec(sql.slice(i))![0];
      if (atStart) {
        starts.push(word.toLowerCase());
        atStart = false;
      }
      outer += word.slice(1);
      full += word.slice(1);
      i += word.length;
    } else {
      atStart = false;
      i++;
    }
  }
  return {
    starts,
    outer: outer.toLowerCase().replace(/\s+/g, " "),
    full: full.toLowerCase().replace(/\s+/g, " "),
    bodies,
  };
}

const PG_BARRED_BODY: [RegExp, string][] = [
  [/\bas\s*(?:e\s*)?''/, "an assembly writes function bodies in `$$...$$`, not single quotes"],
  [/\bsecurity\s+definer\b/, "an assembly doesn't say `security definer`: its SQL runs with its caller's rights alone"],
  [/\bset_config"?\s*\(/, "an assembly doesn't call `set_config`: its SQL is run on this store alone"],
  [/\b(?:reset\s+role|set\s+(?:local\s+)?role|set\s+session\s+authorization)\b/, "an assembly doesn't change roles"],
  [/\bset\s+(?:local\s+)?"?search_path\b/, "an assembly doesn't change `search_path`"],
  [/\bset\s+schema\b/, "an assembly doesn't move objects between schemas"],
  [/(?:^|[^\w$])u&\s*["']/, "an assembly doesn't use unicode-escaped SQL identifiers or strings"],
  [/\bexecute\b(?!\s+(?:function|procedure)\b)/, "an assembly doesn't run dynamic `execute`"],
  [/\blanguage\s+(?!(?:sql|plpgsql)\b)(?:[a-z_"]|'')/, "an assembly writes functions in `sql` or `plpgsql` alone"],
  [
    /\b(?:dblink[a-z0-9_]*|lo_[a-z0-9_]+|loread|lowrite|(?:query|table|schema|database|cursor)_to_xml[a-z0-9_]*|ts_stat|ts_rewrite)\b/,
    "an assembly doesn't call what reads files, another database, or SQL written in a string",
  ],
  [
    /(?:^|;)\s*(?:notify|listen|unlisten)\b|\b(?:begin|then|else|loop)\s+(?:notify|listen|unlisten)\b/,
    "an assembly doesn't send or listen to Postgres notifications",
  ],
];

/** A name, and whether a dot follows it. */
const PG_NAME = /(?:"((?:[^"]|"")+)"|([a-z_\u0080-\uffff][\w$\u0080-\uffff]*))(\s*\.)?/g;

/** The schemas of every database that are never an assembly's. */
const PG_SCHEMAS = /^(?:public|information_schema|pg_.*|trial_.*)$/;

/** What an assembly may name of Postgres's own `pg_…`: the rest reads the server, or acts on it. */
const PG_MAY_NAME = new Set(["pg_typeof", "pg_trigger_depth", "pg_get_serial_sequence"]);

/** A function's body that changes the store's shape, not what it holds. */
const PG_BODY_SHAPE =
  /\b(create)\s+(?!(?:local\s+|global\s+)?temp)|(?:^|;|\b(?:begin|then|else|loop))\s*(alter|drop)\b/;

/** A temporary thing that outlives its transaction: the connection keeps it, for whoever's write comes next on it. */
const PG_STAYS = /\bcreate\s+(?:local\s+|global\s+)?temp(?:orary)?\s+(?!table\b[^;]*\bon\s+commit\s+drop\b)/;

/** The same, made by a query: `select … into temp seen from …`. In `plpgsql` a value may go into a variable named
 * `temp`, and a row into a table of that name: neither has another name after it. */
const PG_INTO_TEMP =
  /(?<!\b(?:insert|merge)\s+)\binto\s+(?:local\s+|global\s+)?temp(?:orary)?\s+(?!(?:from|where|group|having|order|limit|offset|fetch|union|intersect|except|window|for|using)\b)["a-z_\u0080-\uffff]/;

/** A trigger as SQLite has it, its writes in it, and no function it runs. */
const SQLITE_TRIGGER =
  /\bcreate\s+(?:temp(?:orary)?\s+)?trigger\b(?![^;]*\bexecute\s+(?:function|procedure)\b)[^;]*\bbegin\b/;

/** A setting a function is given for as long as it runs: `create function … set statement_timeout = 0`. */
const PG_FUNCTION_SETS = /\b(?:create\s+(?:or\s+replace\s+)?|alter\s+)(?:function|procedure|routine)\b[^;]*?\bset\b/;

const PG_BODY_UTILITY =
  /(?:^|;|\b(?:begin|then|else|loop))\s*(grant|revoke|lock|copy|set|reset|listen|notify|unlisten|prepare|deallocate|discard|vacuum|cluster|reindex|load|reassign|checkpoint|do)\b/;

/** An assembly's SQL, refused where its text says it would do more than change its own store: end the transaction, change
 * a setting or a role, act on the server, make SQL as it runs, or name one of `schemas`, the database's others. It is a
 * second look: a name made of text as it runs (`('oth' || 'er.t')::regclass`) isn't seen here, and the trial role's
 * rights and a person's approval are what hold. */
export function ownPg(code: string, schemas: string[] = []) {
  const { starts, outer, full, bodies } = pgOuter(code);
  if (SQLITE_TRIGGER.test(outer))
    throw new Error(
      'this is SQLite\'s SQL, and this store is PostgreSQL: a trigger here runs a function (`create trigger … execute function …`). `read_instructions` with {"name": "postgres"} says how each is written',
    );
  for (const w of starts) {
    if (PG_BARRED.has(w))
      throw new Error(`an assembly doesn't say \`${w}\`: its SQL is run on this store alone, all of it or none`);
  }
  for (const pairWord of PG_BARRED_PAIR) {
    if (new RegExp(`\\b${pairWord.replace(" ", "\\s+")}\\b`).test(full))
      throw new Error(`an assembly doesn't say \`${pairWord}\`: its SQL is run on this store alone, all of it or none`);
  }
  for (const body of bodies) {
    const shape = PG_BODY_SHAPE.exec(body);
    if (shape)
      throw new Error(
        `an assembly's functions don't say \`${shape[1] ?? shape[2]}\`: its files make the store's shape. A table a function makes for itself is \`create temp table … on commit drop\``,
      );
  }
  for (const [re, msg] of PG_BARRED_BODY) {
    if (re.test(full)) throw new Error(msg);
  }
  if (PG_STAYS.test(full) || PG_INTO_TEMP.test(full))
    throw new Error(
      "an assembly makes nothing temporary but `create temp table … on commit drop`: another would stay, for the next write",
    );
  if ([outer, ...bodies].some((text) => PG_FUNCTION_SETS.test(text)))
    throw new Error("an assembly's functions don't change a setting: they run with the server's own");
  for (const body of bodies) {
    const util = PG_BODY_UTILITY.exec(body);
    if (util)
      throw new Error(`an assembly doesn't say \`${util[1]}\`: its SQL is run on this store alone, all of it or none`);
  }
  // spaces as `full` has them
  const others = new Set(schemas.map((name) => name.toLowerCase().replace(/\s+/g, " ")));
  for (const [, quoted, bare, dot] of full.matchAll(PG_NAME)) {
    const name = quoted?.replaceAll('""', '"') ?? bare!;
    if (dot && (PG_SCHEMAS.test(name) || others.has(name)))
      throw new Error(
        `an assembly doesn't name another schema, and \`${name}\` is one in this database: its SQL runs in its own alone`,
      );
    if (name.startsWith("pg_") && !PG_MAY_NAME.has(name))
      throw new Error(`an assembly doesn't name \`${name}\`: it is the server's, not this store's`);
  }
  return code;
}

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

/** Issue a short-lived multi-replica pass (`file` or `code` scope) in `catboat_pass` so any Bun replica can verify it. */
export async function issuePgPass(
  store: PostgresDocStore,
  who: Who,
  sealedLink: string,
  scope: "file" | "code",
  minutes = 10,
): Promise<{ pass: string; until: number }> {
  const pass = randomBytes(16).toString("hex");
  const now = Date.now();
  const until = now + minutes * 60_000;
  await store.mutate(
    async (tx) => {
      await tx`delete from catboat_pass where until < ${now}`;
      await tx`
        insert into catboat_pass (pass, who, link, scope, until)
        values (${pass}, ${String(who)}, ${sealedLink}, ${scope}, ${until})
      `;
    },
    { lock: false },
  );
  return { pass, until };
}

/** Verify a multi-replica `catboat_pass` row and confirm its underlying link still authorizes the same `who`. */
export async function verifyPgPass(
  store: PostgresDocStore,
  s: Catboat,
  pass: string,
  scope: "file" | "code",
): Promise<{ who: Who } | undefined> {
  const row = await reading(
    store.sql,
    store.schema,
  )(async (tx) => {
    const rows = (await tx`
      select who, link from catboat_pass where pass = ${pass} and scope = ${scope} and until > ${Date.now()}
    `) as { who: string; link: string }[];
    return rows[0];
  });
  if (!row) return undefined;
  const who = await whoStill(store, s, row, scope === "file");
  return who == null ? undefined : { who };
}

/** Who a pass was given to, while the link it was given for still opens the app as them: an `agent`'s, or a page's. */
export async function whoStill(
  store: PostgresDocStore,
  s: Catboat,
  { who, link }: { who: string; link: string },
  agent: boolean,
): Promise<Who | undefined> {
  const hooks = asyncHooks(store)!;
  const plain = hooks.unseal(link);
  if (!plain) return undefined;
  const live = agent
    ? await s.whoAsync(plain, true)
    : ((s.guest() ? await hooks.guestWhose(link) : null) ?? (await s.whoAsync(plain, false)));
  return live != null && String(live) === who ? live : undefined;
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

/** Rebuild the union `docs` view across every `doc_*` view in `schema`. */
export async function rebuildPgDocsView(tx: SQL, schema: string) {
  checkIdent(schema, "schema");
  const qSchema = qi(schema);
  const views = (await tx`
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind = 'v' and c.relname ~ '^doc_[a-z][a-z0-9_]*$'
    order by c.relname
  `) as { name: string }[];
  await tx.unsafe(`drop view if exists ${qSchema}.docs`);
  if (!views.length) {
    await tx.unsafe(`
      create view ${qSchema}.docs (who, doc, kind, key, fields) as
      select null::text, null::text, null::text, null::jsonb, null::jsonb where false
    `);
    return;
  }
  const union = views
    .map(
      ({ name }) => `select who::text, doc::text, kind::text, to_jsonb(key), fields::jsonb from ${qSchema}.${qi(name)}`,
    )
    .join(" union all ");
  await tx.unsafe(`create view ${qSchema}.docs (who, doc, kind, key, fields) as ${union}`);
}

/** Drop every view and non-`catboat_` user trigger in `schema` before remaking them on start or approval. */
export async function dropPgViews(tx: SQL, schema: string) {
  checkIdent(schema, "schema");
  const qSchema = qi(schema);
  const trigs = (await tx`
    select c.relname as tbl, t.tgname as name
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind in ('r', 'p')
      and not t.tgisinternal and t.tgname !~ '^catboat_'
    order by c.relname, t.tgname
  `) as { tbl: string; name: string }[];
  for (const { tbl, name } of trigs) await tx.unsafe(`drop trigger if exists ${qi(name)} on ${qSchema}.${qi(tbl)}`);
  const views = (await tx`
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind = 'v'
    order by c.relname
  `) as { name: string }[];
  for (const { name } of views) await tx.unsafe(`drop view if exists ${qSchema}.${qi(name)} cascade`);
}

export type PostgresMembersOptions = {
  /** Target Postgres schema (default: `"public"`). */
  schema?: string;
  /** First member's sign-in link (`ROOT_TOKEN`). Required. */
  root: string;
  /** Secret used to seal links in-process (`LINK_KEY`). */
  secret?: string;
  /** First member's display name (default: `"Root"`). */
  owner?: string;
  /** `LISTEN`/`NOTIFY` channel for installed triggers (default: `catboat_<schema>`). */
  channel?: string;
};

/** What an app may say itself of what catboat asks (`link`, `approvers`, `trail`) has the columns it asks for, as on SQLite. */
export async function checkShapesPg(tx: TransactionSQL, schema: string) {
  const rows = (await tx`
    select c.relname as name, array_agg(a.attname::text) as cols
    from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
    where n.nspname = ${schema} and c.relkind in ('r', 'p', 'v', 'm') and a.attnum > 0 and not a.attisdropped
    group by c.relname
  `) as { name: string; cols: string[] }[];
  const has = new Map(rows.map((r) => [r.name, r.cols]));
  for (const [name, cols] of [...SHARED.map(([name, , cols]) => [name, cols] as const), ...OPTIONAL_SHARED])
    if (has.has(name) && cols.some((c) => !has.get(name)!.includes(c))) throw misshapen(name, cols);
}

export type PostgresRemake = ((tx: TransactionSQL) => Promise<void>) & {
  schema: string;
  secret: string;
};

/** Create Postgres trust-network tables, seed owner `ROOT_TOKEN` (sealed in Bun, never passing `LINK_KEY` to PG),
 * run app SQL, create `link`, `doc_members`, `docs`, and install change-tracking triggers. */
export async function postgresMembers(
  sql: SQL,
  appSql: string | ((tx: TransactionSQL) => string | Promise<string>),
  { schema = "public", root, secret = "", owner = "Root", channel = `catboat_${schema}` }: PostgresMembersOptions,
): Promise<PostgresRemake> {
  checkIdent(schema, "schema");
  checkIdent(channel, "channel");
  if (!root || !root.trim()) throw new Error("ROOT_TOKEN is required to seed the first member");
  const { seal, unseal, sealed } = sealer(secret);
  const qSchema = qi(schema);

  // As a start on SQLite does: each link `table` holds is kept encrypted where a secret is said, one from before there
  // was a secret too, and a start stops where it holds one this secret can't open.
  const keepSealed = async (tx: TransactionSQL, table: string, where: string) => {
    const qTable = `${qSchema}.${qi(table)}`;
    const kept = (await tx.unsafe(`
      select distinct token, coalesce(to_jsonb(t) ->> 'until', '9') > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as live
      from ${qTable} t where token is not null and ${where}
    `)) as { token: string; live: boolean }[];
    const closed = kept.filter((k) => k.live && k.token.startsWith("sealed.") && (!sealed || unseal(k.token) == null));
    if (closed.length) throw new Error(sealed ? sealedWithAnother(closed.length) : SEALED_BUT_NO_KEY);
    if (!sealed) return;
    for (const { token } of kept)
      if (!token.startsWith("sealed."))
        await tx.unsafe(`update ${qTable} set token = $1 where token = $2`, [seal(token), token]);
  };

  /** A credential given to compute before a secret was said is sealed with it, as a link is. */
  const keepCredentials = async (tx: TransactionSQL) => {
    const [{ kept }] = (await tx`select to_regclass('catboat_compute_credential') is not null as kept`) as [
      { kept: boolean },
    ];
    if (!kept || !sealed) return;
    const said = (await tx`select distinct value from catboat_compute_credential where value not like 'sealed.%'`) as {
      value: string;
    }[];
    for (const { value } of said)
      await tx`update catboat_compute_credential set value = ${seal(value)} where value = ${value}`;
  };

  const remakeViews = async (tx: TransactionSQL) => {
    await tx.unsafe(`set local search_path to ${qSchema}`);
    await dropPgViews(tx, schema);
    await tx.unsafe(membersViewsSql);
    const body = typeof appSql === "function" ? await appSql(tx) : appSql;
    if (body.trim()) await tx.unsafe(body);
    await tx.unsafe(membersRulesSql);
    await checkShapesPg(tx, schema);
    await rebuildPgDocsView(tx, schema);
    await installPgTriggers(tx, schema, channel);
  };

  await sql.begin(async (tx) => {
    await tx.unsafe(`set local lock_timeout = '10s'`);
    await lockSchema(tx, schema);
    await tx.unsafe(`create schema if not exists ${qSchema}`);
    await tx.unsafe(`set local search_path to ${qSchema}`);
    await tx.unsafe(membersTablesSql);
    const sealedRoot = seal(root)!;
    const existing = (await tx`select id from member where id = 1`) as { id: number }[];
    if (!existing.length) {
      await tx`insert into member (id, name, inviter, agent) values (1, ${owner}, null, 0)`;
      await tx`select setval(pg_get_serial_sequence(${`${qSchema}.member`}, 'id'), greatest((select coalesce(max(id), 1) from member), 1))`;
      await tx`insert into catboat_link (token, member, label, until) values (${sealedRoot}, 1, null, null)`;
    } else {
      const linkRow = (await tx`select id, token from catboat_link where member = 1 and label is null`) as {
        id: number;
        token: string;
      }[];
      // the first member's own is ROOT_TOKEN's, whatever sealed the last; with no secret said, theirs is asked of too
      await keepSealed(tx, "catboat_link", sealed ? "(member is distinct from 1 or label is not null)" : "true");
      if (!linkRow.length) {
        await tx`insert into catboat_link (token, member, label, until) values (${sealedRoot}, 1, null, null)`;
      } else if (linkRow[0]!.token !== sealedRoot) {
        await tx`update catboat_link set token = ${sealedRoot}, until = null where id = ${linkRow[0]!.id}`;
        // another ROOT_TOKEN signs them out; the same one, sealed for the first time, doesn't
        if (linkRow[0]!.token !== root) {
          await tx`delete from catboat_account where member = 1`;
          await tx`delete from catboat_session where member = 1`;
        }
      }
    }
    await remakeViews(tx);
    const others = (await tx`
      select c.relname as name
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schema} and c.relkind in ('r', 'p') and c.relname not in ('catboat_link', 'catboat_session')
        and a.attname = 'token' and a.atttypid in ('text'::regtype, 'varchar'::regtype) and not a.attisdropped
    `) as { name: string }[];
    for (const { name } of others) await keepSealed(tx, name, `token in (select token from ${qSchema}.link)`);
    await keepCredentials(tx);
  });

  return Object.assign(remakeViews, { schema, secret });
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
  const allWatchers = new Set<{ onChanged: (touched: string[]) => void; onResubscribe?: () => void }>();
  const ownOps = new Set<string>();
  const viewCache = new Map<string, ViewMeta | null>();
  /** The tables that say whose a link is, or `"any"` where a function finds it. */
  let authTableCache: Set<string> | "any" | null = null;
  // counted up as the views change, so that what was read before isn't kept after
  let viewsAt = 0;
  /** What `viewsAt` was as a snapshot began: what it reads of a view is from then. */
  const snapshots = new WeakMap<object, number>();
  let closed = false;

  const notifyLocal = (tables: string[], skip?: (touched: string[]) => void) => {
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
    const linkCols = new Set(
      (
        (await tx`
          select a.attname as name
          from pg_attribute a
          join pg_class c on c.oid = a.attrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ${schema} and c.relname = 'link' and a.attnum > 0 and not a.attisdropped
        `) as { name: string }[]
      ).map((c) => c.name.toLowerCase()),
    );
    const hasValidLink = ["token", "who", "agent"].every((c) => linkCols.has(c));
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
      const key = pair(String(r.who), r.doc);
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

  const sealedFlag = secret ? "1" : "0";
  const freshTokenBatch = () =>
    JSON.stringify(Array.from({ length: 16 }, () => seal(randomBytes(16).toString("hex"))!));

  async function commitWrite(
    me: Who,
    msg: Write,
    onCommitted?: (flushed: string[]) => Promise<void>,
    skipWatcher?: (touched: string[]) => void,
    authorize?: (tx: unknown, wrote?: boolean) => Promise<boolean>,
  ): Promise<Written | Refusal> {
    validateWrite(msg);
    const view = viewOf(msg.doc);
    const op = `${instance}:${randomUUID()}`;
    const freshTokens = freshTokenBatch();
    let tables: string[];

    try {
      tables = await sql.begin(async (tx) => {
        await tx.unsafe(`set local lock_timeout = '10s'`);
        await lockSchema(tx, schema);
        await tx.unsafe(begins);
        await tx`select set_config('catboat.in_write', '1', true), set_config('catboat.fresh_tokens', ${freshTokens}, true), set_config('catboat.sealed', ${sealedFlag}, true)`;
        if (authorize && !(await authorize(tx))) throw new RevokedError();
        const meta = await inspectView(view, tx);
        let writtenTables = await runHooked(tx, meta, me, msg, arounds, recorders);
        if (authorize && writtenTables.includes("catboat_link")) await authorize(tx, true);
        const [ddlRow] = (await tx`select coalesce(current_setting('catboat.ddl', true), '') as d`) as { d: string }[];
        if (ddlRow!.d === "1") writtenTables = ["*"];
        if (writtenTables.length) {
          recordOp(op);
          await tx.notify(channel, noticeOf(op, writtenTables));
        }
        return writtenTables;
      });
    } catch (e) {
      if (isPgAppRefusal(e)) return { no: pgRefusal(e) };
      throw e;
    }

    if (tables.length) {
      if (tables.includes("*")) invalidateParts();
      // it is kept: where telling its own pages fails, they are told as any other server's are
      const told = await onCommitted?.(tables).then(
        () => true,
        (e: unknown) => void console.error("telling what a write changed failed, to be told again:", e),
      );
      notifyLocal(tables, told ? skipWatcher : undefined);
    }
    return { changed: tables.length > 0, touched: tables };
  }

  async function mutate<T>(work: (tx: TransactionSQL) => Promise<T>, { ddl = false, lock = true } = {}): Promise<T> {
    const op = `${instance}:${randomUUID()}`;
    const freshTokens = freshTokenBatch();
    const out = await sql.begin(async (tx) => {
      await tx.unsafe(`set local lock_timeout = '10s'`);
      if (lock || ddl) await lockSchema(tx, schema);
      await tx.unsafe(begins);
      await tx`select set_config('catboat.in_write', '1', true), set_config('catboat.fresh_tokens', ${freshTokens}, true), set_config('catboat.sealed', ${sealedFlag}, true)`;
      const value = await work(tx);
      let tables: string[];
      if (ddl) {
        await installPgTriggers(tx, schema, channel);
        tables = ["*"];
      } else {
        tables = await readTouched(tx);
      }
      if (tables.length) {
        recordOp(op);
        await tx.notify(channel, noticeOf(op, tables));
      }
      return { value, tables };
    });
    if (out.tables.includes("*")) invalidateParts();
    if (out.tables.length) notifyLocal(out.tables);
    return out.value;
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

  const readDocPg = async (me: Who, doc: string): Promise<{ things: Thing[]; rev: string }> => {
    const view = viewOf(doc);
    const meta = await inspectView(view);
    if (!meta) return { things: [], rev: rev(0n) };
    const asked = await askParts(view, [...meta.parts.keys()], [{ who: me, doc }]);
    const texts = asked.get(pair(String(me), doc));
    type Row = { kind: string; key: string | number; fields: string | null; sort?: unknown };
    const rows: Row[] = [];
    let sum = 0n;
    for (const i of meta.parts.keys()) {
      const text = texts?.get(i) ?? "[]";
      const seen = new Set<string>();
      for (const said of JSON.parse(text) as [string, string | number, string | null, unknown?][]) {
        const [kind, key, fields] = said;
        const row: Row = said.length > 3 ? { kind, key, fields, sort: said[3] } : { kind, key, fields };
        rows.push(row);
        const n = pair(kind, key);
        if (seen.has(n)) continue;
        seen.add(n);
        sum += hash(n, fields, meta.sort ? row.sort : undefined);
      }
    }
    if (meta.sort) rows.sort((a, b) => first(a.sort, b.sort));
    const json = `[${rows.map((r) => `{"kind":${JSON.stringify(r.kind)},"key":${JSON.stringify(r.key)},"fields":${r.fields ?? "null"}}`).join(",")}]`;
    return { things: tops(json, doc), rev: rev(sum) };
  };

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
        // who is asking is found in these two, for every doc there is: nothing its view could say otherwise
        const scans = meta.parts.map((p) => p.scans.filter((table) => table !== "member" && table !== "catboat_link"));
        const of = [
          meta.parts.length > 1 ? `${meta.parts.length} parts` : why ? `one part (${why})` : "one part",
          meta.sort ? "" : "no sort",
          meta.parts.some((p) => p.clock) ? "may read the clock" : "",
          meta.parts.some((p) => !p.reads) ? "asked after any write (it calls a function that isn't `immutable`)" : "",
          ...scans.map((s, i) =>
            s.length ? `${meta.parts.length > 1 ? `part ${i + 1} ` : ""}reads every row of ${s.join(", ")}` : "",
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

  const watch = (onChanged: (touched: string[]) => void, onResubscribe?: () => void) => {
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
    who: (token, agent) => whoLookup(seal(token)!, agent, true),
    list: listDocs,
    read: readDocPg,
    write: (me, msg) => commitWrite(me, msg),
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

  registerAsyncHooks(store, {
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
    read: (work) => runRead((tx) => work(tx)),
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
    writeAsync: commitWrite,
    watch: (onChanged, onResubscribe) => watch(onChanged, onResubscribe),
  });

  return store;
}

const TRIAL_CLEARED = new Set([
  "catboat_trail",
  "catboat_undo",
  "catboat_session",
  "catboat_account",
  "catboat_auth",
  "catboat_pass",
  "catboat_preview",
  "catboat_present_instance",
  "catboat_compute_lead",
]);

const TRIAL_NAME_RE = /^trial_(bg|pv)_([0-9a-z]+)_[0-9a-f]{12}$/;

/** Generate a timestamped trial schema name (`trial_bg_<base36sec>_<hex>` or `trial_pv_<base36sec>_<hex>`) so
 * orphaned schemas from crashed processes can be swept safely without an extra bookkeeping table. */
export function makeTrialSchemaName(kind: "bg" | "pv", nowMs = Date.now()): string {
  const sec = Math.floor(nowMs / 1000).toString(36);
  return `trial_${kind}_${sec}_${randomBytes(6).toString("hex")}`;
}

/** Sweep orphaned `trial_bg_*` / `trial_pv_*` schemas older than their respective TTLs (skipping `active` ones). One that
 * can't be dropped is said, and the rest are. */
export async function sweepTrialSchemas(
  sql: SQL,
  {
    active = new Set<string>(),
    bgMaxAgeMs = 15 * 60_000,
    pvMaxAgeMs = 25 * 60 * 60_000,
    nowMs = Date.now(),
  }: { active?: ReadonlySet<string>; bgMaxAgeMs?: number; pvMaxAgeMs?: number; nowMs?: number } = {},
): Promise<string[]> {
  const rows = (await sql`
    select nspname as name from pg_namespace where nspname like 'trial_%' order by nspname
  `) as { name: string }[];
  const dropped: string[] = [];
  for (const { name } of rows) {
    if (active.has(name)) continue;
    const m = TRIAL_NAME_RE.exec(name);
    if (!m) continue;
    const createdMs = Number.parseInt(m[2]!, 36) * 1000;
    const maxAge = m[1] === "bg" ? bgMaxAgeMs : pvMaxAgeMs;
    if (nowMs - createdMs < maxAge) continue;
    try {
      await dropTrialSchema(sql, name);
      dropped.push(name);
    } catch (e) {
      console.error(`${name} couldn't be dropped:`, (e as Error).message);
    }
  }
  return dropped;
}

/** Clone all base tables, constraints, foreign keys, sequences, and non-sensitive rows from `fromSchema` into an
 * isolated `trial_*` schema inside one `REPEATABLE READ` snapshot, scrubbing every `token` column with fake copy
 * tokens and optionally transferring ownership to `trialRole`. A partitioned table is copied as one plain table. */
export async function cloneTrialSchema(
  sql: SQL,
  fromSchema: string,
  trialSchema: string,
  { secret = "", trialRole }: { secret?: string; trialRole?: string } = {},
) {
  checkIdent(fromSchema, "fromSchema");
  checkIdent(trialSchema, "trialSchema");
  if (!trialSchema.startsWith("trial_")) throw new Error("trial schema name must start with trial_");
  if (trialRole) checkIdent(trialRole, "trialRole");
  const qFrom = qi(fromSchema);
  const qTrial = qi(trialSchema);
  const { seal } = sealer(secret);

  await sql.begin("isolation level repeatable read", async (tx) => {
    await tx.unsafe(`drop schema if exists ${qTrial} cascade`);
    await tx.unsafe(`create schema ${qTrial}`);
    const tables = (await tx`
      select c.relname as name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${fromSchema} and c.relkind in ('r', 'p') and not c.relispartition
      order by c.relname
    `) as { name: string }[];

    const createdSeqs = new Set<string>();
    for (const { name } of tables) {
      const qT = qi(name);
      await tx.unsafe(`create table ${qTrial}.${qT} (like ${qFrom}.${qT} including all)`);
      // Detach any serial nextval() defaults that still reference sequences in `fromSchema` and bind ownership to the column.
      const defaults = (await tx`
        select a.attname as col, s.relname as seq
        from pg_attrdef d
        join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
        join pg_class c on c.oid = d.adrelid
        join pg_namespace n on n.oid = c.relnamespace
        join pg_depend u on u.classid = 'pg_attrdef'::regclass and u.objid = d.oid and u.refclassid = 'pg_class'::regclass
        join pg_class s on s.oid = u.refobjid and s.relkind = 'S'
        where n.nspname = ${trialSchema} and c.relname = ${name} and pg_get_expr(d.adbin, d.adrelid) ~* '^nextval\\('
      `) as { col: string; seq: string }[];
      for (const { col, seq } of defaults) {
        const qSeq = `${qTrial}.${qi(seq)}`;
        await tx.unsafe(`create sequence if not exists ${qSeq} owned by ${qTrial}.${qT}.${qi(col)}`);
        await tx.unsafe(
          `alter table ${qTrial}.${qT} alter column ${qi(col)} set default nextval('${qSeq.replaceAll("'", "''")}'::regclass)`,
        );
        createdSeqs.add(seq);
      }
      if (!TRIAL_CLEARED.has(name)) {
        // Copy non-generated columns explicitly so tables with `GENERATED ALWAYS AS (...) STORED` copy cleanly.
        const copyCols = (await tx`
          select a.attname as col
          from pg_attribute a
          join pg_class c on c.oid = a.attrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ${trialSchema} and c.relname = ${name}
            and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
          order by a.attnum
        `) as { col: string }[];
        if (copyCols.length) {
          const colList = copyCols.map((c) => qi(c.col)).join(", ");
          await tx.unsafe(
            `insert into ${qTrial}.${qT} (${colList}) overriding system value select ${colList} from ${qFrom}.${qT}`,
          );
        }
      }
    }

    // Sync identity and serial sequences inside `trialSchema`.
    const seqCols = (await tx`
      select c.relname as tbl, a.attname as col
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${trialSchema} and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
        and (a.attidentity <> '' or exists (
          select 1 from pg_attrdef d where d.adrelid = c.oid and d.adnum = a.attnum
            and pg_get_expr(d.adbin, d.adrelid) ~* '^nextval\\('
        ))
    `) as { tbl: string; col: string }[];
    for (const { tbl, col } of seqCols) {
      const [sRow] = (await tx`select pg_get_serial_sequence(${`${qTrial}.${qi(tbl)}`}, ${col}) as seq`) as {
        seq: string | null;
      }[];
      if (sRow?.seq) {
        await tx.unsafe(
          `select setval($1::regclass, greatest(max(${qi(col)}), 1), max(${qi(col)}) is not null) from ${qTrial}.${qi(tbl)}`,
          [sRow.seq],
        );
      }
    }

    // Recreate foreign keys pointing within `trialSchema` (not back to `fromSchema`): read from `fromSchema`, where a
    // key names its table alone, and made in `trialSchema`, where that name is the copy's.
    await tx.unsafe(`set local search_path to ${qFrom}`);
    const fks = (await tx`
      select c.relname as tbl, con.conname as name, pg_get_constraintdef(con.oid) as def
      from pg_constraint con
      join pg_class c on c.oid = con.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${fromSchema} and con.contype = 'f' and con.conparentid = 0
      order by c.relname, con.conname
    `) as { tbl: string; name: string; def: string }[];
    await tx.unsafe(`set local search_path to ${qTrial}`);
    for (const fk of fks)
      await tx.unsafe(`alter table ${qTrial}.${qi(fk.tbl)} add constraint ${qi(fk.name)} ${fk.def}`);

    // Scrub every `token` column in any cloned table so no production link opens anything in the trial.
    const tokenTables = (await tx`
      select c.relname as tbl
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${trialSchema} and c.relkind = 'r' and a.attname = 'token' and a.attnum > 0 and not a.attisdropped
    `) as { tbl: string }[];
    for (const { tbl } of tokenTables) {
      const ids = (await tx.unsafe(`select ctid::text as cid from ${qTrial}.${qi(tbl)} where token is not null`)) as {
        cid: string;
      }[];
      for (const { cid } of ids) {
        const fake = seal(`copy.${randomBytes(16).toString("hex")}`)!;
        await tx.unsafe(`update ${qTrial}.${qi(tbl)} set token = $1 where ctid = $2::tid`, [fake, cid]);
      }
    }

    // nor is a member's credential, though sealed, any draft's to read
    if (tables.some((t) => t.name === "catboat_compute_credential"))
      await tx.unsafe(`update ${qTrial}.catboat_compute_credential set value = ''`);

    if (trialRole) {
      const qRole = qi(trialRole);
      // Transfer ownership of the schema and every cloned table/sequence to `trialRole` so migrations and view remakes
      // (`ALTER TABLE`, `DROP VIEW`, `CREATE INDEX`, etc.) succeed cleanly while `trialRole` holds zero live privileges.
      await tx.unsafe(`alter schema ${qTrial} owner to ${qRole}`);
      for (const { name } of tables) await tx.unsafe(`alter table ${qTrial}.${qi(name)} owner to ${qRole}`);
      for (const seqName of createdSeqs) await tx.unsafe(`alter sequence ${qTrial}.${qi(seqName)} owner to ${qRole}`);
    }
  });
}

/** Drop an isolated `trial_*` schema and every object inside it. */
export async function dropTrialSchema(sql: SQL, trialSchema: string) {
  checkIdent(trialSchema, "trialSchema");
  if (!trialSchema.startsWith("trial_")) throw new Error("refusing to drop non-trial schema");
  await sql.unsafe(`drop schema if exists ${qi(trialSchema)} cascade`);
}

export type PostgresAppOptions = Partial<PostgresMembersOptions> & {
  channel?: string;
  instance?: string;
  heartbeatMs?: number;
  signIn?: SignIn;
  session?: SessionOptions;
  trail?: boolean | TrailOptions;
  undo?: boolean | UndoOptions;
  files?: { store: Store } & FilesOptions;
  /** What an agent is told, or a function that gives it, told whether the app has compute. */
  mcp?: false | Briefing;
  /** Each member's cells, credentials and sources (`src/postgres-compute.ts`): `true`, or the clock and net they run on. */
  compute?: boolean | ComputeOptions;
  preview?: Preview;
  guestLinks?: boolean;
  publicFiles?: boolean;
};

/** Start a CatBoat app backed by Postgres (`Bun.SQL`): runs `postgresMembers()`, opens `PostgresDocStore` with
 * session-mode `LISTEN`/`NOTIFY`, wires `sessions()`, optional `trail`, `compute`, `undo`, `files`, and
 * `/mcp/:token`, and returns `{ s, store, remake, stop, compute, trail?, undo? }`. */
export async function postgresApp(
  sql: SQL,
  appSql: string | ((tx: TransactionSQL) => string | Promise<string>),
  {
    schema = "public",
    root = ROOT,
    secret = SECRET,
    owner,
    channel = `catboat_${schema}`,
    instance,
    heartbeatMs,
    signIn = chosen(),
    session,
    trail: trailOpt,
    undo: undoOpt,
    files: filesOpt,
    mcp,
    compute: computeOpt,
    preview,
    guestLinks,
    publicFiles,
  }: PostgresAppOptions,
) {
  let sqlChain: string | ((tx: TransactionSQL) => string | Promise<string>) = appSql;
  const computeMod = computeOpt ? postgresCompute(sqlChain, secret, computeOpt === true ? {} : computeOpt) : undefined;
  if (computeMod) sqlChain = computeMod.sql;
  const trailMod = trailOpt ? postgresTrail(sqlChain, trailOpt === true ? {} : trailOpt) : undefined;
  if (trailMod) sqlChain = trailMod.sql;
  const undoMod = undoOpt ? postgresUndo(sqlChain, undoOpt === true ? {} : undoOpt) : undefined;
  if (undoMod) sqlChain = undoMod.sql;
  const finalSql = filesOpt
    ? async (tx: TransactionSQL) => {
        await postgresFileTables(tx);
        return typeof sqlChain === "function" ? await sqlChain(tx) : sqlChain;
      }
    : sqlChain;

  const remake = await postgresMembers(sql, finalSql, { schema, root, secret, owner, channel });
  const store = await openPostgresDocStore(sql, { schema, secret, channel, instance, heartbeatMs });
  let provider: Provider | undefined;
  if (signIn) {
    const { maxAgeMs, idleMs } = sessionLimits(session);
    await store.auth.markAccounts(Date.now(), maxAgeMs, idleMs);
    provider = sessions(store, signIn, session);
  }
  const catOpts: CatboatOptions = { guestLinks, publicFiles };
  const s: Catboat = catboat(store, secret, provider, undefined, catOpts);
  trailMod?.serve(s, store);
  const compute = !!computeMod?.on();
  if (compute) await computeMod!.serve(s, store);
  undoMod?.serve(s, store);
  if (filesOpt) Object.assign(s.routes, postgresFiles(s, store, filesOpt.store, filesOpt));
  if (mcp) {
    const filePaths = filesOpt ? postgresFilePaths(s, store) : undefined;
    Object.assign(s.routes, { "/mcp/:token": makeMcp(s, briefing(mcp, compute), filePaths, filesOpt?.store, preview) });
  }
  const stop = async () => {
    s.closeAll(1001, "Server shutting down: reconnect.");
    await s.drain();
  };
  return {
    s,
    store,
    remake,
    stop,
    /** Whether compute is on: where it was asked for, but for an app with a doc of its own that it yields to. */
    compute,
    ...(trailMod ? { trail: trailMod } : {}),
    ...(undoMod ? { undo: undoMod } : {}),
  };
}

export {
  blankPostgres,
  type BlankPostgresOptions,
  postgresAssemblies,
  type PostgresAssembliesOptions,
  remadePg,
} from "./postgres-assemblies.ts";
export {
  attachUndoPg,
  postgresFilePaths,
  postgresFiles,
  postgresFileTables,
  postgresTrail,
  postgresUndo,
  undoOptionsOfPg,
} from "./postgres-extras.ts";
export {
  extractNamedChecks,
  globToRegex,
  sqliteToPostgres,
  type SqliteToPostgresOptions,
  type SqliteToPostgresResult,
} from "./postgres-migrate.ts";
