// Assemblies kept in PostgreSQL (`catboat/postgres`), as `src/assemblies.ts` keeps them in SQLite: one written is tried
// in a copy of the app's schema (`trial_…`), a person tries it in a Preview, which has another, and one approved is made
// live in the write's own transaction, for every server there is. And Blank, served from PostgreSQL.
import { randomBytes, randomUUID } from "node:crypto";

import type { BunRequest, Server, SQL, TransactionSQL } from "bun";

import postgresRef from "../.claude/skills/catboat/reference/postgres.md" with { type: "text" };
import { ROOT, SECRET } from "./app.ts";
import pgGuideMd from "./assemblies.pg.md" with { type: "text" };
import assembliesRulesSql from "./assemblies.pg.rules.sql" with { type: "text" };
import assembliesViewsSql from "./assemblies.pg.sql" with { type: "text" };
import assembliesTablesSql from "./assemblies.pg.tables.sql" with { type: "text" };
import { assemblies, served, told } from "./assemblies.ts";
import {
  APPROVED_SINCE,
  approves,
  CODE_AT,
  heard,
  moduleRoutes,
  PREVIEW_MINUTES,
  PreviewExpired,
  previewRefuses,
  tryable,
} from "./assembly-serve.ts";
import { twice } from "./assembly-sql.ts";
import { changedViews, failed, type Holds, type Outcome, ran, runTrial, type Scripts } from "./assembly-trial.ts";
import { type Catboat, catboat, No, type Socket, type Who, type Write } from "./catboat.ts";
import type { Store } from "./files.ts";
import type { Instructions, Preview } from "./mcp.ts";
import membersRulesSql from "./members.pg.rules.sql" with { type: "text" };
import membersViewsSql from "./members.pg.sql" with { type: "text" };
import { toSetUp } from "./needs.ts";
import { attachComputePg, computeSqlPg, computeTablesPg, settlePg } from "./postgres-compute.ts";
import { attachUndoPg, previews, undoOptionsOfPg } from "./postgres-extras.ts";
import { dropPgViews, type PostgresRemake, rebuildPgDocsView } from "./postgres-members.ts";
import { issuePgPass, verifyPgPass, whoStill } from "./postgres-pass.ts";
import { checkIdent, ownPg, pastPg, qi } from "./postgres-sql.ts";
import { linkOpensPg, openPostgresDocStore, type PostgresDocStore, reading, settings } from "./postgres-store.ts";
import { cloneTrialSchema, dropTrialSchema, makeTrialSchemaName, sweepTrialSchemas } from "./postgres-trial.ts";
import { postgresApp, type PostgresAppOptions } from "./postgres.ts";
import { NO_LINK, sealer } from "./seal.ts";
import { type Dialect, remade } from "./sql.ts";
import { viewOf } from "./store.ts";
import trailRulesSql from "./trail.pg.rules.sql" with { type: "text" };
import undoRulesSql from "./undo.pg.rules.sql" with { type: "text" };

const PG_SQL: Dialect = { skip: pastPg, remade: ["view", "function", "trigger"] };

/** SQL run at every start, as `remade` holds it on SQLite. */
export const remadePg = (sql: string, label?: string) => remade(sql, label, PG_SQL);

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

/** What is live of the assemblies' SQL, in the order of its files' names, each read alone first. */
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
    try {
      await tx.unsafe(code);
    } catch (e) {
      throw new StepError(name, e);
    }
    await tx`insert into catboat_forward (name) values (${`assembly ${assembly}: ${name}`})`;
  }
}

/** What must hold once an assembly is made live, as `checkGuards` says it on SQLite; what a row points at, PostgreSQL
 * holds to itself. */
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

/** Words for a thing a doc says twice, differently, as anyone sees it; or nothing: as `findTwice` says it in a trial on SQLite. */
async function findTwicePg(tx: TransactionSQL, sql: SQL, schema: string): Promise<string | undefined> {
  const suspect = (await tx`
    select distinct who, doc from docs where who not like 'compute/%'
    group by who, doc, kind, key
    having count(distinct coalesce(fields::text, 'null')) > 1 or bool_or(fields::text ~ '"fields": (\\{|null)')
  `) as { who: string; doc: string }[];
  for (const { who, doc } of suspect) {
    const thing = twice(
      await tx`select kind, key, fields::text as fields from docs where who = ${who} and doc = ${doc}`,
    );
    if (!thing) continue;
    const view = viewOf(doc);
    const [there] = (await tx`
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v'
    `) as unknown[];
    const kind = (await writtenPg(sql, schema, thing.kind)) ? thing.kind : "a thing";
    return `${kind} is said twice in ${there ? `a doc of ${view}` : "a doc"}, differently`;
  }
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
  if (!(await linkOpensPg(tx, schema))) throw new Error(NO_LINK);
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

/** What a trial's schema holds that its words are about. */
async function holdsPg(tx: TransactionSQL, schema: string): Promise<Holds> {
  const tables = (await tx`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind = 'r' and not c.relispartition and c.relname !~ '^catboat_'
    order by c.relname
  `) as { name: string }[];
  const rows = new Map<string, number>();
  for (const { name } of tables) {
    const [count] = (await tx.unsafe(`select count(*)::int as n from ${qi(schema)}.${qi(name)}`)) as { n: number }[];
    rows.set(name, count!.n);
  }
  const defs = (await tx`
    select c.relname as name, pg_get_viewdef(c.oid, true) as def
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind = 'v' and c.relname ~ '^doc_[a-z][a-z0-9_]*$'
    order by c.relname
  `) as { name: string; def: string }[];
  const views = new Map(defs.map(({ name, def }) => [name, def]));
  const instructions = views.has("doc_instructions")
    ? ((await tx`
        select key::text as key from doc_instructions where who::text = '1' and doc = 'instructions' order by key
      `) as { key: string }[])
    : [];
  return { rows, views, instructions: instructions.map(({ key }) => key) };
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
  const { secret, compute } = app;
  // its scripts and needs are read before anything is copied
  const scripts = await reading(
    sql,
    fromSchema,
  )(async (tx) => {
    const live = (await tx`
      select l.name, c.code from catboat_assembly_live l
      join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
      order by l.name
    `) as { name: string; code: string }[];
    const draft = (await tx`
      select name, code from catboat_assembly_code where assembly = ${Number(assembly)} order by name
    `) as { name: string; code: string }[];
    const next = new Map([...live, ...draft].map(({ name, code }) => [name, code]));
    return {
      live: new Map(live.map(({ name, code }) => [name, code])),
      next: new Map([...next].filter(([, code]) => code)),
      compute,
    } satisfies Scripts;
  });
  const read = await runTrial(scripts, timeoutMs);
  if (read.fails) return read;

  const trialSchema = makeTrialSchemaName("bg");
  try {
    const execSql = await copyForTrial(sql, fromSchema, trialSchema, assembly, { secret, trialSql });
    const inTrial = <T>(fn: (tx: TransactionSQL) => Promise<T>) => runInTrial(execSql, trialSchema, timeoutMs, fn);
    // what is live is made first, as the role that tries the draft, so each view is its own to make again
    const before = await inTrial(async (tx) => {
      await remakeInSchema(tx, trialSchema, app, fromSchema);
      return holdsPg(tx, trialSchema);
    });
    await inTrial(async (tx) => {
      await applyLivePg(tx, assembly);
      await runStepsPg(tx, assembly);
      await remakeInSchema(tx, trialSchema, app, fromSchema);
      await checkGuardsPg(tx);
      if (compute) await settlePg(tx, secret);
    });
    // and a start after it, which runs its SQL again
    const after = await inTrial(async (tx) => {
      await remakeInSchema(tx, trialSchema, app, fromSchema);
      const fault = await findTwicePg(tx, execSql, trialSchema);
      if (fault) throw new No(fault);
      return holdsPg(tx, trialSchema);
    });

    const changed = changedViews(before, after);
    let asked = "";
    if (changed.size) {
      const store = await openPostgresDocStore(execSql, { schema: trialSchema, secret, listen: false, timeoutMs });
      try {
        asked = await store.health(changed);
      } finally {
        await store.close();
      }
    }
    return ran(before, after, read.words, asked);
  } catch (e) {
    return failed(await fitPg(trialSql ?? sql, trialSchema, e));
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
  instructions: inPg(assemblies.words.instructions, served(pgGuideMd, "assemblies.pg.md")),
  named: { ...assemblies.words.named, postgres: served(postgresRef, "postgres") },
} satisfies Instructions;

/** A page's Preview: the assembly it tries, which draft of it on which version of the app, and its copy; the id an agent
 * joins it by, the pass its frame reads by, the page's link, and when it ends. */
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

/** Work begun that nobody waits for, but a server told to stop: what fails of it is said. */
function doings() {
  const all = new Set<Promise<unknown>>();
  /** Waited for at the end too, by whoever stops the server. */
  function also<T>(work: Promise<T>) {
    const done: Promise<unknown> = work.catch(() => {}).finally(() => all.delete(done));
    all.add(done);
    return work;
  }
  return {
    also,
    begin: (what: string, work: Promise<unknown>) => void also(work).catch((e) => console.error(`${what} failed:`, e)),
    async end() {
      while (all.size) await Promise.all(all);
    },
  };
}

/** What a server does assemblies with: the app and its store, whether it still goes, and what it has begun. */
type Serving = Required<Pick<PostgresAssembliesOptions, "timeout" | "previewMinutes">> & {
  s: Catboat;
  sql: SQL;
  trialSql?: SQL;
  store: PostgresDocStore;
  app: App;
  goes: () => boolean;
  doing: ReturnType<typeof doings>;
};

/** Tries what is written and not yet tried, one at a time, each by the server that takes it first. */
function testingPg({ sql, trialSql, store, app, timeout, goes }: Serving) {
  /** Try the next there is; whether there was one. */
  async function next() {
    // one server alone takes it, for as long as a trial may last by PostgreSQL's clock, which is the one they share
    const [draft] = await store.mutate(
      async (tx) =>
        (await tx`
          update catboat_assembly set trying_until = (extract(epoch from clock_timestamp()) * 1000)::bigint + ${timeout + 15_000}
          where id = (
            select id from catboat_assembly
            where tested is null and approved is null
              and (trying_until is null or trying_until < (extract(epoch from clock_timestamp()) * 1000)::bigint)
            order by id limit 1)
          returning id, draft, (select coalesce(max(version), 0)::int from catboat_assembly) as version
        `) as { id: number; draft: number; version: number }[],
    );
    if (!draft || !goes()) return false;
    const { words, fails } = await testAssemblyPg(sql, store.schema, draft.id, {
      ...app,
      trialSql,
      timeoutMs: timeout,
    });
    if (!goes()) return false;
    await store.mutate(async (tx) => {
      await tx`
        update catboat_assembly
        set tested = ${words}, fails = ${fails}, trying_until = null
        where id = ${draft.id} and draft = ${draft.draft} and approved is null and tested is null
          and (select coalesce(max(version), 0) from catboat_assembly) = ${draft.version}
      `;
    });
    return true;
  }
  let busy = false;
  let again = false;
  return async () => {
    again = true;
    if (busy) return;
    busy = true;
    while (again && goes()) {
      again = false;
      try {
        while (goes() && (await next()));
      } catch (e) {
        console.error("trying an assembly, or telling what it did, failed:", e);
      }
    }
    busy = false;
  };
}

/** The Previews open, on this server and on any other: each a copy of the store of its own, with the assembly it tries
 * made. */
function previewingPg({ s, sql, trialSql, store, app, timeout, previewMinutes, goes, doing }: Serving) {
  const { secret, compute } = app;
  const readPg = reading(sql, store.schema);
  const trying = new Map<Socket, Trying>();
  /** Pages whose Preview ended before they shut it: the assembly it tried, and why. */
  const ended = new Map<Socket, { assembly: Who; why: No }>();
  /** Copies another server made, joined here for a file or an agent. */
  const joined = new Map<string, { t: Promise<Catboat>; until: number }>();
  const takenAway = "taking away what a page left";

  /** No server serves it from here on, and its copy goes. */
  function drop({ id, preview }: Trying) {
    doing.begin(
      takenAway,
      store.mutate(async (tx) => void (await tx`delete from catboat_preview where id = ${id}`), { lock: false }),
    );
    doing.begin(takenAway, preview.close());
  }
  function letGo(ws: Socket) {
    const active = trying.get(ws);
    trying.delete(ws);
    ended.delete(ws);
    if (active) drop(active);
  }
  function end(ws: Socket, assembly: Who, why: No) {
    letGo(ws);
    ended.set(ws, { assembly, why });
    return why;
  }
  /** Another is approved: what each shows is an app that is no longer. */
  function endAll() {
    for (const [ws, { assembly }] of trying) end(ws, assembly, new No(APPROVED_SINCE));
  }

  const latest = () =>
    readPg(async (tx) => {
      const [row] = (await tx`
        select coalesce(max(version), 0)::int as v from catboat_assembly where approved is not null
      `) as { v: number }[];
      return row!.v;
    });
  const waiting = (assembly: Who) =>
    readPg(async (tx) => {
      const rows = (await tx`
        select draft, tested, fails from catboat_assembly where id = ${Number(assembly)} and approved is null
      `) as { draft: number; tested: string | null; fails: number | null }[];
      return rows[0];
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
    if (at)
      doing.begin(
        takenAway,
        at.t.then((t) => t.drain()),
      );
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

  /** The copy an agent joins by its trial's id: only one let in for the person who holds that Preview. */
  const lookup: Preview = async (agent, id) => {
    const kept = await previewBy("id", id);
    if (!kept) return;
    // asked of the store, never of the copy
    const [owner] = await readPg(
      async (tx) =>
        (await tx`select member from asks where who = ${String(agent)} and agent <> 0`) as { member: number }[],
    );
    if (
      String(owner?.member) !== String(kept.who) ||
      (await waiting(kept.assembly))?.draft !== kept.draft ||
      (await latest()) !== kept.version
    )
      return;
    return { t: await appOn(kept), refuses: previewRefuses };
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

  /** The copy a page tries an assembly in: the one it has, or one made now. */
  async function copyFor(ws: Socket, assembly: Who, me: Who): Promise<Trying> {
    const was = ended.get(ws);
    if (was?.assembly === assembly) throw was.why;
    const { draft } = tryable(await waiting(assembly));
    const had = trying.get(ws);
    if (had && had.assembly === assembly && had.draft === draft) {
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
      throw end(ws, assembly, new PreviewExpired());
    }
    letGo(ws);
    const version = await latest();
    const preview = await openAssemblyPreviewPg(sql, store.schema, assembly, {
      ...app,
      trialSql,
      timeoutMs: timeout,
      relay: ({ who, ...thing }) => {
        if (String(who) === String(me) && holds()) ws.send(JSON.stringify({ try: assembly, ...thing }));
      },
    });
    const undoOpts = undoOptionsOfPg(s);
    if (undoOpts) attachUndoPg(preview.t, preview.store, undoOpts);
    const holds = () => trying.get(ws)?.preview === preview;
    const active: Trying = {
      id: randomUUID(),
      assembly,
      draft,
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
            values (${active.id}, ${active.pass}, ${String(me)}, ${active.link}, ${Number(assembly)}, ${draft}, ${version},
              ${preview.schema}, ${active.expiresAt})`;
        },
        { lock: false },
      );
      if (!goes() || ws.readyState !== WebSocket.OPEN) throw new No("the page has gone");
    } catch (e) {
      drop(active);
      throw e;
    }
    trying.set(ws, active);
    return active;
  }

  /** Keep that a person has previewed it, on which of the app's versions: an approval asks it of one the app moved past. */
  const seen = ({ assembly, draft, version }: Trying, me: Who) =>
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

  /** What a page trying an assembly says, done in its copy of the store. */
  async function trial(ws: Socket, m: Record<string, unknown>, me: Who) {
    if (m.shut) return letGo(ws);
    const active = trying.get(ws);
    if (m.seen) {
      if (active && String(active.assembly) === String(m.try) && active.expiresAt > Date.now()) await seen(active, me);
      return;
    }
    const { open, close, tell, ...answer } = heard(ws, m);
    try {
      if (!answer.allowed()) return answer.opened();
      const { preview, pass, id, expiresAt } = await doing.also(copyFor(ws, m.try as Who, me));
      const { t } = preview;
      if (close !== undefined) return void t.close(me, [close]);
      if (open !== undefined) {
        tell({ pass, trial: id, expiresAt });
        // told whole, in one, as the server tells a page
        tell({ doc: open, things: await t.openAsync(me, open) });
        return answer.opened();
      }
      if (active && active.id !== id) tell({ trial: id, expiresAt });
      await t.writeAsync(me, m as Write);
      answer.done();
    } catch (e) {
      answer.refused(e);
    }
  }

  return {
    endAll,
    letGo,
    lookup,
    trial,
    /** A file live in the Preview a pass opens. */
    tried: async (pass: string) => {
      const kept = await previewBy("pass", pass);
      if (!kept) return undefined;
      const at = qi(kept.copy);
      return async (name: string) => {
        const [file] = (await (trialSql ?? sql).unsafe(
          `select c.code from ${at}.catboat_assembly_live l
           join ${at}.catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
           where l.name = $1`,
          [name],
        )) as { code: string }[];
        return file?.code;
      };
    },
    stop() {
      endAll();
      for (const id of joined.keys()) leave(id);
    },
  };
}

/** The app's SQL and the assemblies' around it, and what serves them (`serve`), as `assemblies` is on SQLite, for as many
 * servers as the app has. */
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

  let join: Preview | undefined;

  return {
    preview: ((agent, id) => join?.(agent, id)) as Preview,
    sql: composed,
    words: pgWords,

    /** `compute` is whether the app has it: a trial, a Preview and what an approval changes of the cells are given it. */
    serve(s: Catboat, store: PostgresDocStore, remake: PostgresRemake, compute = false) {
      let stopped = false;
      const goes = () => !stopped && !s.unavailable();
      const doing = doings();
      const app = { appSql, secret, compute };
      const serving = { s, sql, trialSql, store, app, timeout, previewMinutes, goes, doing };
      const test = testingPg(serving);
      const previewing = previewingPg(serving);
      const { letGo, trial } = previewing;
      join = previewing.lookup;
      const readPg = reading(sql, store.schema);

      store.around(async (_me, w, run, tx) => {
        if (w.doc !== "assemblies" || w.kind !== "an-assembly") return run();
        const key = Number(w.key);
        const waits = async () =>
          ((await tx`select 1 from catboat_assembly where id = ${key} and approved is null`) as unknown[]).length > 0;
        if (!approves(w) || !(await waits())) return run();
        await tx.unsafe(`set local lock_timeout = '10s'`);
        await run();
        if (await waits()) return;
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
      });

      let version = 0;
      let freed: ReturnType<typeof setTimeout> | undefined;
      /** Ask how the assemblies stand: whether another was approved, by whichever server, and what there is to try. */
      async function look() {
        if (!goes()) return;
        const [now] = await readPg(
          async (tx) =>
            (await tx`
              select coalesce(max(version), 0)::int as version, (
                select min(coalesce(trying_until, 0)) - (extract(epoch from clock_timestamp()) * 1000)::bigint
                from catboat_assembly where tested is null and approved is null)::float8 as wait
              from catboat_assembly where approved is not null
            `) as { version: number; wait: number | null }[],
        );
        if (!goes()) return;
        if (version !== (version = now!.version)) previewing.endAll();
        // when the next is free to try: now, or once the server that took it has had its time
        clearTimeout(freed);
        const { wait } = now!;
        if (wait == null) return;
        if (wait < 0) void doing.also(test());
        else freed = setTimeout(looks, wait + 1).unref();
      }
      const looks = () => doing.begin("looking for a draft to try", look());
      const unwatch = store.watch((tables) => {
        if (tables.some((t) => t === "*" || t.startsWith("catboat_assembly"))) looks();
      }, looks);
      looks();

      // the copies of a server that is gone are taken away, now and each hour: those older than any still in use
      const sweep = () =>
        doing.begin(
          "sweeping orphaned trial schemas",
          sweepTrialSchemas(trialSql ?? sql, { pvMaxAgeMs: (previewMinutes + 60) * 60_000 }),
        );
      sweep();
      const sweeps = setInterval(sweep, 60 * 60_000);
      sweeps.unref();

      s.onStop(async () => {
        stopped = true;
        clearInterval(sweeps);
        clearTimeout(freed);
        unwatch();
        previewing.stop();
        await doing.end();
      });

      const isPerson = (me: Who) =>
        readPg(async (tx) => {
          const rows =
            (await tx`select 1 from member where id::text = ${String(me)} and agent = 0 limit 1`) as unknown[];
          return rows.length > 0;
        });

      const livePasses = new Map<Socket, { pass: string; until: number; link: string }>();
      const endPass = (ws: Socket) => {
        const held = livePasses.get(ws);
        livePasses.delete(ws);
        if (!held || stopped) return;
        doing.begin(
          "taking away what a page left",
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

      return moduleRoutes(s, {
        holds: async (pass) => !!(await verifyPgPass(store, s, pass, "code")),
        live: (name, version) =>
          readPg(async (tx) => ((await tx.unsafe(CODE_AT, [name, version])) as { code: string }[])[0]?.code),
        tried: previewing.tried,
      });
    },
  };
}

postgresAssemblies.words = pgWords;
/** Given to `postgresApp` as its `mcp`, which says whether it has compute. */
postgresAssemblies.told = (compute: boolean) => told(pgWords, compute);

/** The door of the first member's Writer link: by `token` where it is said, else the link there is, or a new one. A link is
 * sealed here, so `LINK_KEY` is never sent to PostgreSQL. */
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

/** Blank, its store in PostgreSQL (`Bun.SQL`): the same page, door, assemblies, undo and trail. Compute is on unless `compute` is `false`, but for an app with a doc of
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
