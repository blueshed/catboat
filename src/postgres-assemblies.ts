// Assemblies kept in Postgres (`catboat/postgres`), powering full Blank functionality (building loop, JS + isolated
// `trial_<id>` validation, interactive Preview iframe relay + MCP `trial` join, transactional DDL approval with
// cross-replica `NOTIFY "*"` fan-out, and versioned ES module serving).
import { randomBytes, randomUUID } from "node:crypto";

import type { BunRequest, Server, SQL, TransactionSQL } from "bun";

import elements from "../.claude/skills/catboat/reference/elements.md" with { type: "text" };
import pageRef from "../.claude/skills/catboat/reference/page-and-routes.md" with { type: "text" };
import patterns from "../.claude/skills/catboat/reference/patterns.md" with { type: "text" };
import postgresRef from "../.claude/skills/catboat/reference/postgres.md" with { type: "text" };
import queryRef from "../.claude/skills/catboat/reference/query.md" with { type: "text" };
import writesRef from "../.claude/skills/catboat/reference/writes-and-rules.md" with { type: "text" };
import modelling from "../.claude/skills/modelling-catboat/SKILL.md" with { type: "text" };
import { ROOT, SECRET } from "./app.ts";
import assemblyMd from "./assemblies.md" with { type: "text" };
import pgGuideMd from "./assemblies.pg.md" with { type: "text" };
import assembliesRulesSql from "./assemblies.pg.rules.sql" with { type: "text" };
import assembliesViewsSql from "./assemblies.pg.sql" with { type: "text" };
import assembliesTablesSql from "./assemblies.pg.tables.sql" with { type: "text" };
import { JS_NAME, runTrial, served, told, VERSION } from "./assemblies.ts";
import { literalInstructionKeys, type Outcome, ranWords } from "./assembly-sql.ts";
import { twice as said } from "./attrs.ts";
import { browserModules } from "./browser-modules.ts";
import { type Catboat, catboat, No, type Socket, unavailableResponse, type Who, type Write } from "./catboat.ts";
import type { Store } from "./files.ts";
import type { Instructions, Preview } from "./mcp.ts";
import membersRulesSql from "./members.pg.rules.sql" with { type: "text" };
import membersViewsSql from "./members.pg.sql" with { type: "text" };
import needs from "./needs.md" with { type: "text" };
import { heldNeeds, toSetUp } from "./needs.ts";
import { deepEqual } from "./patch.ts";
import { attachComputePg, computeSqlPg, computeTablesPg, settlePg } from "./postgres-compute.ts";
import { attachUndoPg, previews, undoOptionsOfPg } from "./postgres-extras.ts";
import {
  checkIdent,
  checkShapesPg,
  cloneTrialSchema,
  dropPgViews,
  dropTrialSchema,
  issuePgPass,
  makeTrialSchemaName,
  openPostgresDocStore,
  ownPg,
  pastPg,
  postgresApp,
  type PostgresAppOptions,
  type PostgresDocStore,
  type PostgresRemake,
  qi,
  reading,
  rebuildPgDocsView,
  settings,
  sweepTrialSchemas,
  verifyPgPass,
  whoStill,
} from "./postgres.ts";
import { sealer } from "./seal.ts";
import { viewOf } from "./store.ts";
import trailRulesSql from "./trail.pg.rules.sql" with { type: "text" };
import undoRulesSql from "./undo.pg.rules.sql" with { type: "text" };

const PREVIEW_MINUTES = 24 * 60;
const PREVIEW_EXPIRED = "This preview ended. Preview again from live to open a fresh copy: what you did here goes.";

const REMADE_KINDS = new Set(["view", "function", "trigger"]);

type PgStmtHead = string[];

/** Split Postgres SQL into top-level statement token heads (skipping strings, comments, and `$$...$$` bodies). */
function pgStatementHeads(sql: string): PgStmtHead[] {
  const out: PgStmtHead[] = [];
  let head: string[] = [];
  let hasToken = false;
  const flush = () => {
    if (hasToken) out.push(head);
    head = [];
    hasToken = false;
  };
  for (let i = 0; i < sql.length;) {
    const end = pastPg(sql, i);
    const c = sql[i]!;
    if (end > i) {
      if (c !== "-" && c !== "/") {
        hasToken = true;
        if (head.length < 8) head.push(c === '"' ? sql.slice(i, end) : "");
      }
      i = end;
    } else if (c === ";") {
      flush();
      i++;
    } else if (/\s/.test(c)) {
      i++;
    } else if (/[A-Za-z_]/.test(c)) {
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i))![0];
      hasToken = true;
      if (head.length < 8) head.push(word.toLowerCase());
      i += word.length;
    } else {
      hasToken = true;
      if (head.length < 8) head.push(c);
      i++;
    }
  }
  flush();
  return out;
}

/** Check whether a Postgres statement head creates or drops a view, function, or trigger in the current schema only. */
function isPgRemadeHead(head: PgStmtHead): { ok: true } | { ok: false; kind: string } {
  const verb = head[0];
  if (verb === "create") {
    let idx = 1;
    if (head[idx] === "or" && head[idx + 1] === "replace") idx += 2;
    const kind = head[idx];
    if (kind && REMADE_KINDS.has(kind)) {
      const nameIdx = idx + 1;
      if (head[nameIdx + 1] === ".") return { ok: false, kind: `create ${kind} ${head[nameIdx]}.…` };
      return { ok: true };
    }
    const mod = head[1] === "temp" || head[1] === "temporary" || head[1] === "unique" || head[1] === "or";
    return {
      ok: false,
      kind: head
        .slice(0, mod ? 3 : 2)
        .filter(Boolean)
        .join(" "),
    };
  }
  if (verb === "drop") {
    const kind = head[1];
    if (kind && REMADE_KINDS.has(kind)) {
      let nameIdx = 2;
      if (head[nameIdx] === "if" && head[nameIdx + 1] === "exists") nameIdx += 2;
      if (head[nameIdx + 1] === ".") return { ok: false, kind: `drop ${kind} ${head[nameIdx]}.…` };
      return { ok: true };
    }
    return { ok: false, kind: head.slice(0, 2).filter(Boolean).join(" ") };
  }
  return { ok: false, kind: verb === "alter" ? head.slice(0, 2).filter(Boolean).join(" ") : verb || "that statement" };
}

/** Validate Postgres start-time SQL (`*.sql`): allows only unqualified views, functions, and triggers in the current schema. */
export function remadePg(sql: string, label?: string) {
  for (const head of pgStatementHeads(sql)) {
    const check = isPgRemadeHead(head);
    if (!check.ok) {
      const prefix = label ? `${label}: ` : "";
      throw new Error(
        `${prefix}only views, functions and triggers run at every start, not \`${check.kind}\`: put tables, indexes and seeds in a run-once migration`,
      );
    }
  }
  return sql;
}

/** Whether `words` are written in the schema's views and functions, or in an assembly's code, quoted as SQL quotes them;
 * a name (`ident`), as a word of its own too. */
async function writtenPg(on: SQL, schema: string, words: string, ident = false): Promise<boolean> {
  const quoted = [`'${words.replaceAll("'", "''")}'`, ...(ident ? [`"${words.replaceAll('"', '""')}"`] : [])];
  const bare = ident && /^[a-z_][a-z0-9_]*$/.test(words) ? `\\m${words}\\M` : null;
  const rows = (await on.unsafe(
    `select 1 from (
       select code from ${qi(schema)}.catboat_assembly_code
       union all
       select pg_get_viewdef(c.oid, true) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = $1 and c.relkind = 'v'
       union all
       select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1
     ) as written (words)
     where exists (select 1 from jsonb_array_elements_text($2::text::jsonb) as q where position(q in words) > 0)
        or words ~* $3
     limit 1`,
    [schema, JSON.stringify(quoted), bare],
  )) as unknown[];
  return rows.length > 0;
}

/** What went wrong with an assembly's SQL, in words a writer may read, as `fit` says it on SQLite: what Postgres quotes
 * may be a value from any member's row, so it is told only where SQL says it. `on` can read `schema`. */
async function fitPg(on: SQL, schema: string, e: unknown): Promise<string> {
  if (e instanceof StepError) return `${e.file}: ${await fitPg(on, schema, e.raw)}`;
  const { errno, message } = e as { errno?: string; message: string };
  if (typeof errno !== "string") return message;
  if (/^P0/.test(errno))
    return (await writtenPg(on, schema, message)) ? message : "a rule refused it, in words its SQL doesn't say";
  let out = message;
  for (const m of message.matchAll(/(?:'((?:[^']|'')*)'|"([^"]+)")/g)) {
    const isSingle = m[1] !== undefined;
    const inner = isSingle ? m[1]!.replaceAll("''", "'") : m[2]!;
    if (!(await writtenPg(on, schema, inner, !isSingle))) out = out.replace(m[0], isSingle ? "'…'" : '"…"');
  }
  return out;
}

/** Collect and validate every live `*.sql` file (excluding `*.migration.sql`) in name order. */
async function liveSqlPg(tx: TransactionSQL, liveSchema?: string): Promise<string> {
  const files = (await tx`
    select l.name, c.code
    from catboat_assembly_live l
    join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
    where l.name like '%.sql' and l.name not like '%.migration.sql'
    order by l.name
  `) as { name: string; code: string }[];
  return files
    .map(({ name, code }) => {
      ownPg(code, liveSchema ? [liveSchema] : []);
      return remadePg(code, name);
    })
    .join("\n;\n");
}

class StepError extends Error {
  constructor(
    readonly file: string,
    readonly raw: unknown,
  ) {
    super(`${file}: ${(raw as Error).message}`);
  }
}

/** Run an assembly's `*.migration.sql` files once in name order, recording each in `catboat_forward`: all its SQL is
 * read first (`ownPg`), beside the schemas this database has. */
async function runStepsPg(tx: TransactionSQL, assembly: Who) {
  const files = (await tx`
    select name, code
    from catboat_assembly_code
    where assembly = ${Number(assembly)} and name like '%.sql' and code <> ''
    order by name
  `) as { name: string; code: string }[];
  const schemas = ((await tx`select nspname as name from pg_namespace`) as { name: string }[]).map((s) => s.name);
  for (const { name, code } of files)
    try {
      ownPg(code, schemas);
    } catch (e) {
      throw new StepError(name, e);
    }
  for (const { name, code } of files.filter((file) => file.name.endsWith(".migration.sql"))) {
    const key = `assembly ${assembly}: ${name}`;
    const done = (await tx`select 1 from catboat_forward where name = ${key}`) as unknown[];
    if (done.length) continue;
    try {
      await tx.unsafe(code);
    } catch (e) {
      throw new StepError(name, e);
    }
    await tx`insert into catboat_forward (name) values (${key})`;
  }
}

/** Post-remake invariants enforced on both trial and approval: `members`, `code`, and all waiting assemblies visible to member 1. */
async function checkGuardsPg(tx: TransactionSQL) {
  for (const doc of ["members", "code"]) {
    const rows = (await tx`select 1 from docs where who = '1' and doc = ${doc} limit 1`) as unknown[];
    if (!rows.length) throw new No(`it takes ${doc} from the page`);
  }
  const [shown] = (await tx`select count(*)::int as n from docs where who = '1' and doc = 'assemblies'`) as {
    n: number;
  }[];
  const [waiting] = (await tx`select count(*)::int as n from catboat_assembly where approved is null`) as {
    n: number;
  }[];
  if (shown!.n !== waiting!.n) throw new No("it takes assemblies from the page");
}

/** Check whether any doc says the same `(who, doc, kind, key)` twice with differing fields (or mismatched legacy inline `fields`). */
async function findTwicePg(tx: TransactionSQL, sql: SQL, schema: string, redact = false): Promise<string | undefined> {
  const format = async (doc: string, kind: string, key: unknown) => {
    if (!redact) return `${kind} ${String(key)} is said twice in ${doc}, differently`;
    const view = viewOf(doc);
    const there = (await tx`
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v' limit 1
    `) as unknown[];
    const kindOk = await writtenPg(sql, schema, kind);
    return `${kindOk ? kind : "a thing"} is said twice in ${there.length ? `a doc of ${view}` : "a doc"}, differently`;
  };
  const hits = (await tx`
    select who, doc, kind, key,
           count(distinct coalesce(fields::text, 'null')) > 1 as dup,
           bool_or(fields::text ~ '"fields": (\\{|null)') as inline
    from docs where who not like 'compute/%'
    group by who, doc, kind, key
    having count(distinct coalesce(fields::text, 'null')) > 1
        or bool_or(fields::text ~ '"fields": (\\{|null)')
  `) as { who: string; doc: string; kind: string; key: unknown; dup: boolean; inline: boolean }[];
  for (const h of hits) {
    if (!h.dup) continue;
    const vals = (
      (await tx`
        select fields::text as fields from docs
        where who = ${h.who} and doc = ${h.doc} and kind = ${h.kind} and key = ${JSON.stringify(h.key)}::text::jsonb
      `) as { fields: string | null }[]
    ).map((r) => (r.fields ? (JSON.parse(r.fields) as unknown) : null));
    if (vals.slice(1).some((v) => !deepEqual(vals[0], v))) return format(h.doc, h.kind, h.key);
  }
  const inlineDocs = new Map<string, [string, string]>();
  for (const h of hits) if (h.inline) inlineDocs.set(JSON.stringify([h.who, h.doc]), [h.who, h.doc]);
  for (const [who, doc] of inlineDocs.values()) {
    const things = (
      (await tx`select kind, key, fields::text as fields from docs where who = ${who} and doc = ${doc}`) as {
        kind: string;
        key: string | number;
        fields: string | null;
      }[]
    ).map((r) => ({
      kind: r.kind,
      key: r.key,
      fields: r.fields ? (JSON.parse(r.fields) as Record<string, unknown>) : null,
    }));
    const t = said(things);
    if (t) return format(doc, t.kind, t.key);
  }
  return undefined;
}

/** A store made before an assembly said what it needs holds its code to names that can't say it: it is held to those that
 * can. */
async function namedAnew(tx: TransactionSQL) {
  const was = "code name must be like lists.sql, an-item.js or lists.css";
  const held = (await tx`
    select 1 from pg_constraint where conrelid = 'catboat_assembly_code'::regclass and conname = ${was}
  `) as unknown[];
  if (held.length)
    await tx.unsafe(`alter table catboat_assembly_code drop constraint "${was}",
      add constraint "code name must be like a.sql, a.js, a.css or a.needs.json"
        check (name is not null and name ~ '^[a-z][a-z0-9.-]*\\.(css|js|sql|needs\\.json)$')`);
}

async function applyLivePg(tx: TransactionSQL, assembly: Who) {
  const id = Number(assembly);
  await tx`
    delete from catboat_assembly_live
    where name in (select name from catboat_assembly_code where assembly = ${id} and code = '')
  `;
  await tx`
    insert into catboat_assembly_live (name, assembly, since)
    select name, assembly, since from catboat_assembly_place where assembly = ${id}
    on conflict (name) do update set assembly = excluded.assembly
  `;
}

/** The app as a trial or a Preview has it: its own SQL, how its links are sealed, and whether it has compute. */
type App = { appSql: string; secret: string; compute: boolean };

async function remakeInSchema(
  tx: TransactionSQL,
  schema: string,
  { appSql, compute }: Pick<App, "appSql" | "compute">,
  liveSchema?: string,
) {
  await tx.unsafe(`set local search_path to ${qi(schema)}`);
  await dropPgViews(tx, schema);
  await tx.unsafe(membersViewsSql);
  if (appSql.trim()) await tx.unsafe(appSql);
  const live = await liveSqlPg(tx, liveSchema);
  if (live.trim()) await tx.unsafe(live);
  await tx.unsafe(assembliesViewsSql);
  await tx.unsafe(assembliesRulesSql);
  if (compute) await tx.unsafe(await computeSqlPg(tx));
  await tx.unsafe(membersRulesSql);
  await checkShapesPg(tx, schema);
  const extras = new Set(
    (
      (await tx`
        select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relname in ('catboat_trail', 'catboat_undo') and c.relkind = 'r'
      `) as { name: string }[]
    ).map((r) => r.name),
  );
  if (extras.has("catboat_trail")) await tx.unsafe(trailRulesSql);
  if (extras.has("catboat_undo")) await tx.unsafe(undoRulesSql);
  await rebuildPgDocsView(tx, schema);
}

async function userTableCounts(tx: TransactionSQL, schema: string): Promise<Map<string, number>> {
  const qSchema = qi(schema);
  const tbls = (await tx`
    select c.relname as name
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind = 'r' and not c.relispartition and c.relname !~ '^catboat_'
    order by c.relname
  `) as { name: string }[];
  const counts = new Map<string, number>();
  for (const { name } of tbls) {
    const [r] = (await tx.unsafe(`select count(*)::int as n from ${qSchema}.${qi(name)}`)) as { n: number }[];
    counts.set(name, r!.n);
  }
  return counts;
}

async function docViewDefs(tx: TransactionSQL, schema: string): Promise<Map<string, string>> {
  const rows = (await tx`
    select c.relname as name, pg_get_viewdef(c.oid, true) as def
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind = 'v' and c.relname ~ '^doc_[a-z][a-z0-9_]*$'
    order by c.relname
  `) as { name: string; def: string }[];
  return new Map(rows.map((r) => [r.name, r.def]));
}

async function instructionKeysPg(tx: TransactionSQL, schema: string): Promise<string[]> {
  const has = (await tx`
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = 'doc_instructions' and c.relkind = 'v' limit 1
  `) as unknown[];
  if (!has.length) return [];
  const rows = (await tx`
    select key::text as key from doc_instructions where who::text = '1' and doc = 'instructions' order by key
  `) as { key: string }[];
  return rows.map((r) => r.key);
}

const TRIAL_SQL_NEEDED =
  "draft SQL on Postgres needs a separate trialSql connection (POSTGRES_TRIAL_URL) with no rights on the live schema";

/** The role a draft's SQL is tried as, refused where it could do more in the database than what its copy holds: it is a
 * plain role in no other, that makes nothing where the app is, reads no table that isn't its own, and runs no function
 * as someone else. What an extension gives everyone isn't counted. */
async function verifyTrialSql(sql: SQL, trialSql: SQL, fromSchema: string): Promise<string> {
  const [{ role } = { role: "" }] = (await trialSql`select current_user as role`) as { role: string }[];
  const [found] = (await sql`
    with others as (
      select oid from pg_namespace
      where nspname !~ '^(pg_|trial_)' and nspname <> 'information_schema'
        and pg_get_userbyid(nspowner) <> ${role} and has_schema_privilege(${role}, oid, 'USAGE')
    )
    select ${role} = current_user
      or (select rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication from pg_roles where rolname = ${role})
      or exists (select 1 from pg_roles r where r.rolname <> ${role} and pg_has_role(${role}, r.oid, 'MEMBER'))
      or has_schema_privilege(${role}, ${fromSchema}, 'CREATE')
      or exists (
        select 1 from pg_class c
        where c.relnamespace in (select oid from others)
          and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
          and case
            when c.relkind = 'S' then has_sequence_privilege(${role}, c.oid, 'USAGE,SELECT,UPDATE')
            when c.relkind in ('r', 'p', 'v', 'm', 'f') then
              has_table_privilege(${role}, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              or has_any_column_privilege(${role}, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
          end
      )
      or exists (
        select 1 from pg_proc p
        where p.pronamespace in (select oid from others) and p.prosecdef and has_function_privilege(${role}, p.oid, 'EXECUTE')
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
      ) as more
  `) as { more: boolean }[];
  if (found!.more)
    throw new No(
      "POSTGRES_TRIAL_URL must connect as a role with no rights but its own: not a superuser, in no other role, making no role or database, and with no privileges on the live schema or another's tables",
    );
  return role;
}

/** Run a transaction in a trial's schema, each statement given `timeoutMs`, on one reserved connection, and release any
 * session advisory locks on exit. */
async function runInTrial<T>(
  execSql: SQL,
  schema: string,
  timeoutMs: number,
  fn: (tx: TransactionSQL) => Promise<T>,
): Promise<T> {
  const conn = await execSql.reserve();
  try {
    return await conn.begin(async (tx) => {
      await tx.unsafe(settings(schema, timeoutMs));
      await tx.unsafe(`set local lock_timeout = 1000`);
      return fn(tx);
    });
  } finally {
    await Promise.allSettled([conn`select pg_advisory_unlock_all()`]);
    await Promise.allSettled([conn.release()]);
  }
}

/** Copy the live schema for one assembly's trial or Preview, and say who runs it: `trialSql`, or the app's own connection
 * where the draft holds no SQL. That is asked of the draft before anything is copied, and of the copy, which is what is run:
 * the draft may be edited meanwhile. */
async function copyForTrial(
  sql: SQL,
  fromSchema: string,
  trialSchema: string,
  assembly: Who,
  { secret, trialSql }: { secret: string; trialSql?: SQL },
): Promise<SQL> {
  if (trialSql) {
    const trialRole = await verifyTrialSql(sql, trialSql, fromSchema);
    await cloneTrialSchema(sql, fromSchema, trialSchema, { secret, trialRole });
    return trialSql;
  }
  const holdsNoSql = async (schema: string) => {
    const [written] = (await sql.unsafe(
      `select exists (select 1 from ${qi(schema)}.catboat_assembly_code
         where assembly = $1 and name like '%.sql' and code ~ '\\S') as in_sql`,
      [Number(assembly)],
    )) as { in_sql: boolean }[];
    if (written!.in_sql) throw new No(TRIAL_SQL_NEEDED);
  };
  await holdsNoSql(fromSchema);
  await cloneTrialSchema(sql, fromSchema, trialSchema, { secret });
  await holdsNoSql(trialSchema);
  return sql;
}

async function testAssemblyPg(
  sql: SQL,
  fromSchema: string,
  assembly: Who,
  { trialSql, timeoutMs, ...app }: App & { trialSql?: SQL; timeoutMs: number },
): Promise<Outcome> {
  const id = Number(assembly);
  const { secret, compute } = app;
  // 1. Read what it needs of each member's compute, its formulas worked out from their examples, and its web components
  // (syntax, allowed imports, sibling exports, cycles), before cloning Postgres schema.
  const { drafts, beside, scripts } = await reading(
    sql,
    fromSchema,
  )(async (tx) => {
    const liveRows = (await tx`
      select l.name, c.code from catboat_assembly_live l
      join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
      order by l.name
    `) as { name: string; code: string }[];
    const draftRows = (await tx`
      select name, code from catboat_assembly_code where assembly = ${id} order by name
    `) as { name: string; code: string }[];
    const live = new Map(liveRows.map((r) => [r.name, r.code]));
    const next = new Map(live);
    for (const { name, code } of draftRows) {
      if (code) next.set(name, code);
      else next.delete(name);
    }
    const needs = (files: { name: string; code: string }[]) => files.filter((f) => f.name.endsWith(".needs.json"));
    const own = new Set(draftRows.map((r) => r.name));
    return {
      drafts: needs(draftRows.filter((r) => r.code)),
      beside: needs(liveRows.filter((r) => !own.has(r.name))),
      scripts: { live: [...live], next: [...next], compute },
    };
  });
  try {
    heldNeeds(drafts, beside);
  } catch (e) {
    return { words: `It fails on a copy of the store: ${(e as Error).message}`, fails: 1 };
  }
  const read = await runTrial(scripts, timeoutMs);
  if (read.fails) return read;

  // 2. Clone into an isolated `trial_bg_*` schema and run migrations, two remakes, guards, duplicate check, and health.
  const trialSchema = makeTrialSchemaName("bg");
  try {
    const execSql = await copyForTrial(sql, fromSchema, trialSchema, assembly, { secret, trialSql });

    // Apply current live views as the trial role so it owns all views/functions and captures before-state `doc_*` defs.
    const { beforeCounts, beforeViews, beforeInstructions } = await runInTrial(
      execSql,
      trialSchema,
      timeoutMs,
      async (tx) => {
        await remakeInSchema(tx, trialSchema, app, fromSchema);
        return {
          beforeCounts: await userTableCounts(tx, trialSchema),
          beforeViews: await docViewDefs(tx, trialSchema),
          beforeInstructions: await instructionKeysPg(tx, trialSchema),
        };
      },
    );

    await runInTrial(execSql, trialSchema, timeoutMs, async (tx) => {
      await applyLivePg(tx, assembly);
      await runStepsPg(tx, assembly);
      await remakeInSchema(tx, trialSchema, app, fromSchema);
      await checkGuardsPg(tx);
      if (compute) await settlePg(tx, secret);
    });

    // Cold start after approval: remake views & triggers again and verify no duplicate rows.
    const { afterCounts, afterViews, afterInstructions } = await runInTrial(
      execSql,
      trialSchema,
      timeoutMs,
      async (tx) => {
        await remakeInSchema(tx, trialSchema, app, fromSchema);
        const dup = await findTwicePg(tx, execSql, trialSchema, true);
        if (dup) throw new No(dup);
        return {
          afterCounts: await userTableCounts(tx, trialSchema),
          afterViews: await docViewDefs(tx, trialSchema),
          afterInstructions: new Set(await instructionKeysPg(tx, trialSchema)),
        };
      },
    );

    const lost = [...beforeCounts]
      .filter(([t, n]) => (afterCounts.get(t) ?? 0) < n)
      .map(([t, n]) => `${t} ${n} → ${afterCounts.get(t) ?? "gone"}`);
    const fresh = [...afterCounts].filter(([t]) => !beforeCounts.has(t)).map(([t]) => t);
    const grew = [...afterCounts]
      .filter(([t, n]) => beforeCounts.has(t) && n > beforeCounts.get(t)!)
      .map(([t, n]) => `${t} ${beforeCounts.get(t)} → ${n}`);

    const staticKeys = literalInstructionKeys(
      beforeViews.has("doc_instructions")
        ? `create view doc_instructions as ${beforeViews
            .get("doc_instructions")!
            .replace(/::[a-z_][a-z0-9_ ]*(?=\s*(?:as\b|,|\bfrom\b|\bwhere\b|\bunion\b|$))/gi, "")}`
        : undefined,
    );
    const droppedInstructions = beforeInstructions.filter((k) => !afterInstructions.has(k));
    const droppedPublic = droppedInstructions.filter((k) => staticKeys.has(k));
    const droppedHidden = droppedInstructions.length - droppedPublic.length;
    const lostInstructions = droppedInstructions.length
      ? `instructions no longer says: ${[...droppedPublic, ...(droppedHidden ? [`${droppedHidden} other`] : [])].join(", ")}.`
      : "";

    const changed = new Set([...afterViews].flatMap(([name, def]) => (beforeViews.get(name) === def ? [] : name)));
    let asked = "";
    if (changed.size) {
      const trialStore = await openPostgresDocStore(execSql, { schema: trialSchema, secret, listen: false, timeoutMs });
      try {
        asked = await trialStore.health(changed);
      } finally {
        await trialStore.close();
      }
    }

    return { words: ranWords({ lost, fresh, grew, unsaid: lostInstructions, untried: read.words, asked }), fails: 0 };
  } catch (e) {
    return { words: `It fails on a copy of the store: ${await fitPg(trialSql ?? sql, trialSchema, e)}`, fails: 1 };
  } finally {
    await Promise.allSettled([dropTrialSchema(trialSql ?? sql, trialSchema)]);
  }
}

/** Compute on a Preview's copy: its formulas are worked out as the app's are, and no source is run. */
async function previewCompute(t: Catboat, store: PostgresDocStore, secret: string) {
  const live = await reading(
    store.sql,
    store.schema,
  )(
    async (tx) =>
      (await tx`
        select l.name, c.code from catboat_assembly_live l
        join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name where l.name like '%.needs.json'
      `) as { name: string; code: string }[],
  );
  const copy = await attachComputePg(t, store, secret, live);
  t.onStop(copy.close);
}

async function openAssemblyPreviewPg(
  sql: SQL,
  fromSchema: string,
  assembly: Who,
  {
    trialSql,
    timeoutMs,
    relay,
    ...app
  }: App & { trialSql?: SQL; timeoutMs: number; relay: Parameters<typeof catboat>[3] },
) {
  const { secret, compute } = app;
  const trialSchema = makeTrialSchemaName("pv");
  try {
    const execSql = await copyForTrial(sql, fromSchema, trialSchema, assembly, { secret, trialSql });
    await runInTrial(execSql, trialSchema, timeoutMs, async (tx) => {
      await tx.unsafe(membersViewsSql);
      await tx.unsafe(assembliesViewsSql);
      if (compute) await computeTablesPg(tx);
      await applyLivePg(tx, assembly);
      await runStepsPg(tx, assembly);
      await remakeInSchema(tx, trialSchema, app, fromSchema);
      await checkGuardsPg(tx);
      if (compute) await settlePg(tx, secret);
    });
    // it listens: an agent that joins it may write by another server
    const store = await openPostgresDocStore(execSql, { schema: trialSchema, secret, timeoutMs });
    const t = catboat(store, secret, undefined, relay);
    if (compute) await previewCompute(t, store, secret);
    return {
      schema: trialSchema,
      store,
      t,
      close: async () => {
        await t.drain();
        await Promise.allSettled([dropTrialSchema(execSql, trialSchema)]);
      },
    };
  } catch (e) {
    const words = await fitPg(trialSql ?? sql, trialSchema, e);
    await Promise.allSettled([dropTrialSchema(trialSql ?? sql, trialSchema)]);
    throw new No(words, { cause: e });
  }
}

/** A file of the example, its name and its SQL: `a.sql`, a colon, and the SQL fenced. */
const SQL_FILE = /^`([a-z.]+)`[^\n]*:\n\n```sql\n([\s\S]*?)```\n*/gm;
/** What is told on PostgreSQL: that it is, first, and then the same words, each of the example's files in its SQL. */
function inPg(words: string, pg: string) {
  const files = new Map([...pg.matchAll(SQL_FILE)].map(([, name, sql]) => [name, sql!]));
  return `${pg.replace(SQL_FILE, "").trim()}\n\n${words.replace(SQL_FILE, (all, name: string, sql: string) => all.replace(sql, () => files.get(name) ?? sql))}`;
}

const pgWords = {
  instructions: inPg(served(assemblyMd, "assemblies.md"), served(pgGuideMd, "assemblies.pg.md")),
  named: Object.fromEntries(
    Object.entries({
      modelling,
      query: queryRef,
      writes: writesRef,
      elements,
      page: pageRef,
      patterns,
      postgres: postgresRef,
      needs,
    }).map(([name, text]) => [name, served(text, name)]),
  ),
} satisfies Instructions;

export type PostgresAssembliesOptions = {
  schema?: string;
  /** How long one statement may take, in ms, as a draft is tried and in its Preview; as it is approved, four times that
   * (default: 5_000). */
  timeout?: number;
  /** Preview session lifetime in minutes (default: 24 * 60). */
  previewMinutes?: number;
  /** Dedicated Postgres connection logged in as a role with no rights but its own (required for draft SQL). */
  trialSql?: SQL;
  /** Secret used when scrubbing trial tokens (default: `LINK_KEY`). */
  secret?: string;
};

/** Full assemblies runtime for Postgres (`catboat/postgres`): composes `assemblies.pg.*` views/rules around `appSql`
 * and live assembly `*.sql`, runs JS + `trial_*` background trials, serves interactive Preview frames + MCP `trial`
 * join, executes transactional DDL approvals with cross-replica `NOTIFY "*"`, and serves versioned ES modules. */
export function postgresAssemblies(
  sql: SQL,
  appSql: string,
  {
    schema = "public",
    timeout = 5_000,
    previewMinutes = PREVIEW_MINUTES,
    trialSql,
    secret = SECRET,
  }: PostgresAssembliesOptions = {},
) {
  checkIdent(schema, "schema");

  const composed = async (tx: TransactionSQL) => {
    await tx.unsafe(assembliesTablesSql);
    await tx.unsafe(`alter table catboat_assembly add column if not exists trying_until bigint`);
    await namedAnew(tx);
    const live = await liveSqlPg(tx, schema);
    return [appSql, live, assembliesViewsSql, assembliesRulesSql].filter((part) => part.trim()).join("\n;\n");
  };

  let lookup: Preview | undefined;

  return {
    preview: ((agent, id) => lookup?.(agent, id)) as Preview,
    sql: composed,
    words: pgWords,

    /** `compute` is whether the app has it: a trial, a Preview and what an approval changes of the cells are given it. */
    serve(s: Catboat, store: PostgresDocStore, remake: PostgresRemake, compute = false) {
      const app: App = { appSql, secret, compute };
      const readPg = reading(sql, store.schema);

      const maxVersion = () =>
        readPg(async (tx) => {
          const [row] = (await tx`
            select coalesce(max(version), 0)::int as v from catboat_assembly where approved is not null
          `) as { v: number }[];
          return row!.v;
        });

      type Trying = {
        id: string;
        assembly: Who;
        draft: number;
        version: number;
        preview: Awaited<ReturnType<typeof openAssemblyPreviewPg>>;
        pass: string;
        link: string;
        expiresAt: number;
      };
      /** A Preview as every server reads it. */
      type Kept = {
        id: string;
        who: string;
        link: string;
        assembly: number;
        draft: number;
        version: number;
        copy: string;
        until: number;
      };
      const trying = new Map<Socket, Trying>();
      const gone = new Map<Socket, Who>();
      const expired = new Map<Socket, Who>();
      const pendingDrops = new Set<Promise<unknown>>();
      /** Copies another server made, joined here for a file or an agent. */
      const joined = new Map<string, { t: Promise<Catboat>; until: number }>();

      const trackClose = (p: Promise<unknown>) => {
        const done: Promise<unknown> = p
          .catch((e) => console.error("taking away what a page left failed:", e))
          .finally(() => void pendingDrops.delete(done));
        pendingDrops.add(done);
      };

      /** No server serves it from here on, and its copy goes. */
      const end = ({ id, preview }: Pick<Trying, "id" | "preview">) => {
        trackClose(
          store.mutate(async (tx) => void (await tx`delete from catboat_preview where id = ${id}`), { lock: false }),
        );
        trackClose(preview.close());
      };

      const letGo = (ws: Socket) => {
        const active = trying.get(ws);
        trying.delete(ws);
        gone.delete(ws);
        expired.delete(ws);
        if (active) end(active);
      };

      const clearTrying = () => {
        for (const [ws, active] of trying) {
          gone.set(ws, active.assembly);
          end(active);
        }
        trying.clear();
      };

      // Background trial queue: validates JS + isolated `trial_<id>` Postgres schema one assembly at a time.
      let stopped = false;
      let due: ReturnType<typeof setTimeout> | undefined;
      let freed: ReturnType<typeof setTimeout> | undefined;
      let draining = false;
      let rerun = false;
      let activeTrial: Promise<void> | undefined;
      const pendingSyncs = new Set<Promise<void>>();
      const schedule = () => {
        if (stopped || s.unavailable()) return;
        due ??= setTimeout(() => {
          due = undefined;
          activeTrial = untested();
        });
      };

      const untested = async () => {
        if (draining) {
          rerun = true;
          return;
        }
        draining = true;
        try {
          for (;;) {
            if (stopped || s.unavailable()) break;
            // Atomically claim one untested draft across replicas via `trying_until` so only one replica clones & runs it,
            // until then by Postgres's clock, which is the one they share.
            const next = await store.mutate(async (tx) => {
              const rows = (await tx`
                select id, draft, (select coalesce(max(version), 0)::int from catboat_assembly) as version
                from catboat_assembly
                where tested is null and approved is null and (trying_until is null or trying_until < (extract(epoch from clock_timestamp()) * 1000)::bigint)
                order by id
                limit 1
              `) as { id: number; draft: number; version: number }[];
              const picked = rows[0];
              if (!picked) return undefined;
              await tx`update catboat_assembly set trying_until = (extract(epoch from clock_timestamp()) * 1000)::bigint + ${timeout + 15_000} where id = ${picked.id} and draft = ${picked.draft}`;
              return picked;
            });
            if (!next || stopped || s.unavailable()) break;
            const { words, fails } = await testAssemblyPg(sql, store.schema, next.id, {
              ...app,
              trialSql,
              timeoutMs: timeout,
            });
            if (stopped || s.unavailable()) break;
            await store.mutate(async (tx) => {
              await tx`
                update catboat_assembly
                set tested = ${words}, fails = ${fails}, trying_until = null
                where id = ${next.id} and draft = ${next.draft} and approved is null and tested is null
                  and (select coalesce(max(version), 0) from catboat_assembly) = ${next.version}
              `;
            });
          }
        } catch (e) {
          console.error("trying an assembly, or telling what it did, failed:", e);
        } finally {
          draining = false;
          if (rerun && !stopped) {
            rerun = false;
            schedule();
          }
        }
      };

      // Transactional DDL approval hook inside the same Postgres transaction as `catboat_approve_assembly`.
      store.around(async (me, w, run, tx) => {
        if (w.doc !== "assemblies" || w.kind !== "an-assembly") return run();
        if (
          w.patch?.some(
            (op) => op.op !== "test" && (op.path === "/approve" || op.path.startsWith("/approve/") || op.path === ""),
          )
        )
          throw new No("approve an assembly with fields: { approve: { draft, version } }");
        const fields = (w.fields ?? {}) as Record<string, unknown>;
        if (w.key != null && "approve" in fields) {
          const key = Number(w.key);
          const pending = (await tx`
            select 1 from catboat_assembly where id = ${key} and approved is null limit 1
          `) as unknown[];
          if (!pending.length) return run();
          const memberOk = (await tx`select 1 from asks where who = ${String(me)} limit 1`) as unknown[];
          if (!memberOk.length) return run();
          if ("code" in fields || "says" in fields || "places" in fields)
            throw new No("an assembly is approved, or written again: not both at once");
          if (fields.approve == null)
            throw new No(
              'approve names the draft and app version you were shown: {"approve": {"draft": 1, "version": 0}}',
            );
          await tx.unsafe(`set local lock_timeout = '10s'`);
          await run();
          const approved = (await tx`
            select 1 from catboat_assembly where id = ${key} and approved is not null limit 1
          `) as unknown[];
          if (!approved.length) return;
          // what its trial ran on a copy, so given a time to end too: pages wait behind it to write
          await tx.unsafe(`set local statement_timeout = ${4 * timeout}`);
          await tx
            .savepoint(async (sp) => {
              await runStepsPg(sp, key);
              await remake(sp);
            })
            .catch(async (e: unknown) => {
              const words = await fitPg(tx, store.schema, e);
              throw new No(e instanceof StepError ? words : `its SQL: ${words}`, { cause: e });
            });
          await checkGuardsPg(tx);
          // what its migrations changed of the cells is worked out in the same transaction, as a write's is
          if (compute) await settlePg(tx, secret);
          await tx`update catboat_assembly set tested = null, fails = null, trying_until = null where approved is null`;
          await tx`select set_config('catboat.ddl', '1', true)`;
          return;
        }
        await run();
      });

      let lastVersion = 0;
      const syncState = () => {
        if (stopped || s.unavailable()) return;
        const p: Promise<void> = readPg(async (tx) => {
          const [ver] = (await tx`
            select coalesce(max(version), 0)::int as v,
                   (
                     select min(coalesce(trying_until, 0)) - (extract(epoch from clock_timestamp()) * 1000)::bigint from catboat_assembly
                     where tested is null and approved is null
                   )::float8 as wait
            from catboat_assembly
            where approved is not null
          `) as { v: number; wait: number | null }[];
          if (stopped) return;
          if (ver!.v !== lastVersion) {
            lastVersion = ver!.v;
            clearTrying();
          }
          // when the next untested draft is free to try: now, or once the server that took it has had its time
          clearTimeout(freed);
          if (ver!.wait == null) return;
          if (ver!.wait < 0) schedule();
          else freed = setTimeout(syncState, ver!.wait + 1).unref();
        })
          .catch((e) => {
            if (!stopped) console.error("looking for a draft to try failed:", e);
          })
          .finally(() => void pendingSyncs.delete(p));
        pendingSyncs.add(p);
      };
      const unwatch = store.watch((tables) => {
        if (tables.includes("*") || tables.some((t) => t.startsWith("catboat_assembly"))) syncState();
      }, syncState);
      syncState();

      // Sweep orphaned `trial_*` schemas from crashed processes on startup and periodically.
      const sweepOrphans = () => {
        if (stopped) return;
        const activeSchemas = new Set<string>();
        for (const t of trying.values()) activeSchemas.add(t.preview.schema);
        const p: Promise<void> = sweepTrialSchemas(trialSql ?? sql, {
          active: activeSchemas,
          pvMaxAgeMs: (previewMinutes + 60) * 60_000,
        })
          .then(() => undefined)
          .catch((e) => {
            if (!stopped) console.error("sweeping orphaned trial schemas failed:", e);
          })
          .finally(() => void pendingDrops.delete(p));
        pendingDrops.add(p);
      };
      sweepOrphans();
      const orphanTimer = setInterval(sweepOrphans, 60 * 60_000);
      orphanTimer.unref();

      s.onStop(async () => {
        stopped = true;
        clearInterval(orphanTimer);
        unwatch();
        clearTimeout(due);
        due = undefined;
        if (pendingSyncs.size) await Promise.allSettled([...pendingSyncs]);
        clearTimeout(freed);
        if (activeTrial) await Promise.allSettled([activeTrial]);
        clearTrying();
        for (const id of joined.keys()) leave(id);
        // a Preview still being made is taken away once it is
        while (pendingDrops.size) await Promise.allSettled([...pendingDrops]);
      });

      const isPerson = (me: Who) =>
        readPg(async (tx) => {
          const rows =
            (await tx`select 1 from member where id::text = ${String(me)} and agent = 0 limit 1`) as unknown[];
          return rows.length > 0;
        });

      const currentOf = (assembly: Who) =>
        readPg(async (tx) => {
          const rows = (await tx`
            select draft, tested, fails from catboat_assembly where id = ${Number(assembly)} and approved is null
          `) as { draft: number; tested: string | null; fails: number | null }[];
          return rows[0];
        });

      const recordSeen = (assembly: Who, me: Who, draft: number, version: number) =>
        store.mutate(async (tx) => {
          await tx`
            insert into catboat_assembly_seen (assembly, member, draft, version)
            select ${Number(assembly)}, ${Number(me)}, ${draft}, ${version}
            where (select coalesce(max(version), 0) from catboat_assembly) = ${version}
              and exists (
                select 1 from catboat_assembly
                where id = ${Number(assembly)} and draft = ${draft} and approved is null
              )
            on conflict (assembly, member) do update set draft = excluded.draft, version = excluded.version
          `;
        });

      const trialRoot = (doc: unknown) => (typeof doc === "string" ? doc.split("/")[0] : "");
      const trialRefuses = (name: string, doc: unknown) => {
        const root = trialRoot(doc);
        return root === "assemblies" || (root === "members" && name !== "read_doc");
      };

      const memberOf = (agent: Who) =>
        readPg(async (tx) => {
          const rows = (await tx`select member from asks where who = ${String(agent)} and agent <> 0`) as {
            member: number;
          }[];
          return rows[0]?.member;
        });

      /** An open Preview, by its ID or its pass, on whichever server its page is, while its page's link opens the app as it
       * did. */
      const previewBy = async (by: "id" | "pass", value: string) => {
        const [kept] = await readPg(
          async (tx) =>
            (await tx.unsafe(
              `select id, who, link, assembly, draft, version, copy, until::float8 as until from catboat_preview
               where ${by} = $1 and until > $2`,
              [value, Date.now()],
            )) as Kept[],
        );
        const who = kept && (await whoStill(store, s, kept, false));
        return who == null ? undefined : { ...kept!, who };
      };

      const leave = (id: string) => {
        const at = joined.get(id);
        joined.delete(id);
        if (at) trackClose(at.t.then((t) => t.drain()));
      };
      /** The app on a Preview's copy: this server's, or one joined, and left by the next joined once the Preview has ended. */
      const appOn = async ({ id, copy, until }: Pick<Kept, "id" | "copy" | "until">) => {
        for (const active of trying.values()) if (active.id === id) return active.preview.t;
        for (const [was, at] of joined) if (at.until < Date.now()) leave(was);
        const had = joined.get(id);
        if (had) return had.t;
        const t = openPostgresDocStore(trialSql ?? sql, {
          schema: copy,
          secret,
          listen: false,
          timeoutMs: timeout,
          joins: true,
        }).then(async (on) => {
          const t = catboat(on, secret);
          if (compute) await previewCompute(t, on, secret);
          const undo = undoOptionsOfPg(s);
          if (undo) attachUndoPg(t, on, undo);
          return t;
        });
        joined.set(id, { t, until });
        // one that couldn't be opened is asked for again the next time
        t.catch(() => joined.delete(id));
        return t;
      };

      previews.set(s, async (pass) => {
        const kept = await previewBy("pass", pass);
        return kept && { who: kept.who, t: await appOn(kept) };
      });

      lookup = async (agent, id) => {
        const kept = await previewBy("id", id);
        if (
          !kept ||
          String(await memberOf(agent)) !== String(kept.who) ||
          (await currentOf(kept.assembly))?.draft !== kept.draft ||
          (await maxVersion()) !== kept.version
        )
          return undefined;
        return { t: await appOn(kept), refuses: trialRefuses };
      };

      /** What the assembly needs of the member previewing it set up on their copy; one that can't be (a credential, or one
       * refused) is left as it is, to be said in Needs. */
      const setUp = async (t: Catboat, me: Who, assembly: Who) => {
        const files = await readPg(
          async (tx) =>
            (await tx`select name from catboat_assembly_code where assembly = ${Number(assembly)}`) as {
              name: string;
            }[],
        );
        const things = await t.readAsync(me, "needs");
        for (const key of toSetUp(
          things,
          files.map((f) => f.name),
        ))
          try {
            await t.writeAsync(me, { doc: "needs", kind: "a-need", key, fields: { use: "mine" } });
          } catch {
            // refused in the member's own terms, as it would be in Needs: the copy shows the rest
          }
      };

      class PreviewExpired extends No {}

      async function copyFor(ws: Socket, assembly: Who, me: Who): Promise<Trying> {
        if (gone.get(ws) === assembly) throw new No("another assembly has been approved since: try it again");
        if (expired.get(ws) === assembly) throw new PreviewExpired(PREVIEW_EXPIRED);
        const at = await currentOf(assembly);
        if (!at) throw new No("that assembly isn't there to try: it is approved, or taken away");
        if (at.tested == null) throw new No("it is being tested on a copy of the store: look again in a moment");
        if (at.fails) throw new No(at.tested.replace(/^It fails on a copy of the store: /, ""));
        const had = trying.get(ws);
        if (had && had.assembly === assembly && had.draft === at.draft) {
          if (had.expiresAt > Date.now()) {
            // its page's link was replaced since: it stands by the new one
            if (had.link !== ws.data.link) {
              had.link = ws.data.link;
              await store.mutate(
                async (tx) => void (await tx`update catboat_preview set link = ${had.link} where id = ${had.id}`),
                { lock: false },
              );
            }
            return had;
          }
          letGo(ws);
          expired.set(ws, assembly);
          throw new PreviewExpired(PREVIEW_EXPIRED);
        }
        letGo(ws);
        const version = await maxVersion();
        const making = openAssemblyPreviewPg(sql, store.schema, assembly, {
          ...app,
          trialSql,
          timeoutMs: timeout,
          relay: ({ who, ...thing }) => {
            if (String(who) === String(me) && holds()) ws.send(JSON.stringify({ try: assembly, ...thing }));
          },
        });
        trackClose(Promise.allSettled([making]));
        const preview = await making;
        const undoOpts = undoOptionsOfPg(s);
        if (undoOpts) attachUndoPg(preview.t, preview.store, undoOpts);
        const holds = () => trying.get(ws)?.preview === preview;
        const active: Trying = {
          id: randomUUID(),
          assembly,
          draft: at.draft,
          version,
          preview,
          pass: randomBytes(16).toString("hex"),
          link: ws.data.link,
          expiresAt: Date.now() + previewMinutes * 60_000,
        };
        try {
          if (compute) await setUp(preview.t, me, assembly);
          await store.mutate(
            async (tx) => {
              await tx`delete from catboat_preview where until < ${Date.now()}`;
              await tx`
                insert into catboat_preview (id, pass, who, link, assembly, draft, version, copy, until)
                values (${active.id}, ${active.pass}, ${String(me)}, ${active.link}, ${Number(assembly)}, ${at.draft}, ${version},
                  ${preview.schema}, ${active.expiresAt})`;
            },
            { lock: false },
          );
          if (stopped || ws.readyState !== WebSocket.OPEN) throw new No("the page has gone");
        } catch (e) {
          end(active);
          throw e;
        }
        trying.set(ws, active);
        return active;
      }

      async function trial(ws: Socket, m: Record<string, unknown>, me: Who) {
        if (m.shut) return void letGo(ws);
        if (m.seen) {
          const active = trying.get(ws);
          if (
            active &&
            String(active.assembly) === String(m.try) &&
            (await currentOf(active.assembly))?.draft === active.draft &&
            active.version === (await maxVersion()) &&
            active.expiresAt > Date.now()
          )
            await recordSeen(active.assembly, me, active.draft, active.version);
          return;
        }
        const tell = (saidMsg: object) => ws.send(JSON.stringify({ try: m.try, ...saidMsg }));
        const open = typeof m.open === "string" ? m.open : undefined;
        const close = typeof m.close === "string" ? m.close : undefined;
        const writes = open === undefined && close === undefined;
        const doc = (open ?? close ?? m.doc) as string;
        const kept = trialRoot(doc) === "assemblies";
        const opened = () => open !== undefined && tell({ doc: open, opened: 1 });
        if (kept && !writes) return void opened();
        const mark = typeof m.mark === "number" ? m.mark : undefined;
        try {
          if (writes && trialRefuses("write", doc))
            throw new No("an assembly is tried without writing who's in, or the assemblies");
          const hadId = trying.get(ws)?.id;
          const active = await copyFor(ws, m.try as Who, me);
          const {
            preview: { t },
            pass: tryPass,
            id,
            expiresAt,
          } = active;
          if (close !== undefined) return void t.close(me, [close]);
          if (open !== undefined) {
            tell({ pass: tryPass, trial: id, expiresAt });
            // told whole, in one, as the server tells a page
            tell({ doc: open, things: await t.openAsync(me, open) });
            return void opened();
          }
          if (hadId && hadId !== id) tell({ trial: id, expiresAt });
          await t.writeAsync(me, m as Write);
          if (mark !== undefined) tell({ doc, done: mark });
        } catch (e) {
          tell({ doc, no: (e as Error).message, mark, ...(e instanceof PreviewExpired && { expired: 1 }) });
          opened();
        }
      }

      const livePasses = new Map<Socket, { pass: string; until: number; link: string }>();
      const endPass = (ws: Socket) => {
        const held = livePasses.get(ws);
        livePasses.delete(ws);
        if (!held || stopped) return;
        trackClose(
          store.mutate(async (tx) => void (await tx`delete from catboat_pass where pass = ${held.pass}`), {
            lock: false,
          }),
        );
      };
      s.hear({
        async message(ws, m, me) {
          if (m.try != null) {
            if (await isPerson(me)) await trial(ws, m, me);
            else ws.send(JSON.stringify({ try: m.try, no: "an assembly is tried by a member" }));
            return true;
          }
          if (m.open === "code") {
            let held = livePasses.get(ws);
            // a page whose link was replaced since needs one of the new link's
            if (!held || held.until <= Date.now() || held.link !== ws.data.link) {
              const { link } = ws.data;
              endPass(ws);
              held = { ...(await issuePgPass(store, me, link, "code", 24 * 60)), link };
              livePasses.set(ws, held);
              if (ws.readyState !== WebSocket.OPEN) endPass(ws);
            }
            ws.send(JSON.stringify({ codePass: held.pass }));
          }
          return false;
        },
        close(ws) {
          endPass(ws);
          letGo(ws);
        },
      });

      const jsRes = (body: string, cache: string, cors = false, etag?: string) =>
        new Response(body, {
          headers: {
            "content-type": "text/javascript; charset=utf-8",
            "cache-control": cache,
            "x-content-type-options": "nosniff",
            ...(cors ? { "access-control-allow-origin": "*" } : {}),
            ...(etag ? { etag } : {}),
          },
        });

      const liveModule = async (versionStr: string, name: string) => {
        if (!JS_NAME.test(name) || !VERSION.test(versionStr)) return new Response("not found", { status: 404 });
        const version = Number.parseInt(versionStr, 10);
        return readPg(async (tx) => {
          const [maxRow] = (await tx`
            select coalesce(max(version), 0)::int as v from catboat_assembly where approved is not null
          `) as { v: number }[];
          if (version > maxRow!.v) return new Response("not found", { status: 404 });
          const atVersion = (await tx`
            select c.code from catboat_assembly_code c join catboat_assembly a on a.id = c.assembly
            where c.name = ${name} and a.version <= ${version} and a.approved is not null
            order by a.version desc limit 1
          `) as { code: string }[];
          if (atVersion[0]?.code) return jsRes(atVersion[0].code, "private, max-age=31536000, immutable");
          const firstAfter = (await tx`
            select c.code from catboat_assembly_code c join catboat_assembly a on a.id = c.assembly
            where c.name = ${name} and a.version > ${version} and a.approved is not null and c.code <> ''
            order by a.version asc limit 1
          `) as { code: string }[];
          if (!firstAfter[0]?.code) return new Response("not found", { status: 404 });
          return jsRes(firstAfter[0].code, "private, max-age=31536000, immutable");
        });
      };

      return {
        "/_catboat/:name": async (req: BunRequest<"/_catboat/:name">) => {
          const mods = await browserModules();
          const mod = mods.get(req.params.name);
          if (!mod) return new Response("not found", { status: 404 });
          if (!mod.chunk && req.headers.get("if-none-match") === mod.etag)
            return new Response(null, {
              status: 304,
              headers: {
                "cache-control": "public, no-cache",
                etag: mod.etag,
                "access-control-allow-origin": "*",
              },
            });
          return jsRes(
            mod.code,
            mod.chunk ? "public, max-age=31536000, immutable" : "public, no-cache",
            true,
            mod.etag,
          );
        },
        "/code/v/:version/:name": async (req: BunRequest<"/code/v/:version/:name">) => {
          if (s.unavailable()) return unavailableResponse();
          if ((await s.whoOfAsync(req, false)) == null)
            return new Response("That link opens nothing.", { status: 401 });
          return liveModule(req.params.version, req.params.name);
        },
        "/code/p/:pass/v/:version/:name": async (req: BunRequest<"/code/p/:pass/v/:version/:name">) => {
          if (s.unavailable()) return unavailableResponse();
          if (!(await verifyPgPass(store, s, req.params.pass, "code")))
            return new Response("That link opens nothing.", { status: 401 });
          return liveModule(req.params.version, req.params.name);
        },
        "/code/try/:pass/:name": async (req: BunRequest<"/code/try/:pass/:name">) => {
          if (s.unavailable()) return unavailableResponse();
          const kept = await previewBy("pass", req.params.pass);
          if (!kept) return new Response("That link opens nothing.", { status: 401 });
          const { name } = req.params;
          if (!JS_NAME.test(name)) return new Response("not found", { status: 404 });
          const at = qi(kept.copy);
          const rows = (await (trialSql ?? sql).unsafe(
            `select c.code from ${at}.catboat_assembly_live l
             join ${at}.catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
             where l.name = $1`,
            [name],
          )) as { code: string }[];
          if (!rows[0]?.code) return new Response("not found", { status: 404 });
          return jsRes(rows[0].code, "no-store", true);
        },
      };
    },
  };
}

postgresAssemblies.words = pgWords;
/** Given to `postgresApp` as its `mcp`, which says whether it has compute. */
postgresAssemblies.told = (compute: boolean) => told(pgWords, compute);

/** Seed or retrieve member 1's `Writer` agent link in Postgres (sealed in Bun; `LINK_KEY` never leaves Bun). */
async function seedWriterPg(store: PostgresDocStore, secret: string, token?: string): Promise<string> {
  const { seal, unseal } = sealer(secret);
  if (token) {
    const kept = seal(token)!;
    await store.mutate(async (tx) => {
      await tx`delete from catboat_link where member = 1 and label = 'Writer' and token <> ${kept}`;
      const existing = (await tx`select 1 from catboat_link where token = ${kept}`) as unknown[];
      if (!existing.length) await tx`insert into catboat_link (token, member, label) values (${kept}, 1, 'Writer')`;
      await tx`update catboat_link set until = null where token = ${kept}`;
    });
    return `/mcp/${token}`;
  }
  return store.mutate(async (tx) => {
    // the first that opens still: one that has ended may have been sealed with another secret
    const kept = (await tx`
      select token from catboat_link
      where member = 1 and label is not null
        and (until is null or until > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
      order by id limit 1
    `) as { token: string }[];
    const opens = kept[0] && unseal(kept[0].token);
    if (opens) return `/mcp/${opens}`;
    const fresh = randomBytes(16).toString("hex");
    await tx`insert into catboat_link (token, member, label) values (${seal(fresh)!}, 1, 'Writer')`;
    return `/mcp/${fresh}`;
  });
}

const BLANK_PG_SQL = `create view approvers (member) as select 1;`;

export type BlankPostgresOptions = Omit<PostgresAppOptions, "mcp" | "preview" | "files"> & {
  port?: number;
  store?: Store;
  max?: number;
  writer?: string;
  fresh?: boolean;
  timeout?: number;
  previewMinutes?: number;
  trialSql?: SQL;
};

/** Full Blank server backed by PostgreSQL (`Bun.SQL`): serves `/`, `/:page`, `/_catboat/*`, `/code/*`, `/file/:name`,
 * `/mcp/:token`, background assembly trials, Preview frames + MCP `trial` join, undo/redo, optional audit trail,
 * and cross-replica `LISTEN`/`NOTIFY` approval. Compute is on unless `compute` is `false`, but for an app with a doc of
 * its own that compute says too, which starts without it. */
export async function blankPostgres(
  sql: SQL,
  page: Parameters<Catboat["page"]>[1],
  {
    port = Number(process.env.PORT ?? 3433),
    root = ROOT,
    secret = SECRET,
    store: blobStore,
    max,
    writer: token = process.env.WRITER_TOKEN,
    trail = process.env.TRAIL === "1",
    undo = true,
    fresh = false,
    schema = "public",
    timeout,
    previewMinutes,
    trialSql,
    compute: asked = { yields: true },
    ...appOpts
  }: BlankPostgresOptions,
) {
  const a = postgresAssemblies(sql, BLANK_PG_SQL, { schema, timeout, previewMinutes, trialSql, secret });
  const started = await postgresApp(sql, a.sql, {
    ...appOpts,
    schema,
    root,
    secret,
    trail: trail === true ? { keep: { rows: 1000, days: 90 } } : trail,
    undo,
    files: blobStore ? { store: blobStore, max } : undefined,
    mcp: postgresAssemblies.told,
    compute: asked,
    preview: a.preview,
  });
  const tries = a.serve(started.s, started.store, started.remake, started.compute);
  const writer = await seedWriterPg(started.store, secret, token);
  // where compute is off, what the page has for it is left out
  const without = started.compute ? "" : "[data-compute]";
  const pages = started.s.page("/:page", page, { fresh, guest: true, without });
  type Serve = (req: BunRequest<"/:page">, at: Server<unknown>) => Response | Promise<Response>;
  const named = pages["/:page"] as Serve;
  const only: Serve = (req, at) =>
    /^[a-z][a-z0-9-]*$/.test(req.params.page)
      ? named(req, at)
      : new Response("There is no such page.", { status: 404 });
  const server = Bun.serve({
    port,
    routes: {
      ...started.s.page("/", page, { fresh, without }),
      ...pages,
      "/:page": only,
      ...started.s.routes,
      ...tries,
    },
    websocket: started.s.websocket,
  });
  started.s.onStop(async () => {
    await server.stop(true);
  });
  return {
    server,
    s: started.s,
    store: started.store,
    remake: started.remake,
    writer,
    stop: started.stop,
    ...(started.trail ? { trail: started.trail } : {}),
    ...(started.undo ? { undo: started.undo } : {}),
  };
}
