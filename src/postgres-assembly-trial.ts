// A trial of an assembly on PostgreSQL: a copy of the app's schema (`src/postgres-trial.ts`), where it is made live as
// approving it would, and what that did is said in the same words as on SQLite (`src/assembly-trial.ts`).
import type { SQL, TransactionSQL } from "bun";

import assembliesRulesSql from "./assemblies.pg.rules.sql" with { type: "text" };
import assembliesViewsSql from "./assemblies.pg.sql" with { type: "text" };
import { makeLive } from "./assembly-sql.ts";
import { changedViews, failed, type Holds, type Outcome, ran, runTrial, type Scripts } from "./assembly-trial.ts";
import { No, type Who } from "./catboat.ts";
import membersRulesSql from "./members.pg.rules.sql" with { type: "text" };
import membersViewsSql from "./members.pg.sql" with { type: "text" };
import { findTwicePg, fitPg, forwardPg, liveSqlPg } from "./postgres-assembly-sql.ts";
import { computeSqlPg, settlePg } from "./postgres-compute.ts";
import { dropPgViews, rebuildPgDocsView } from "./postgres-members.ts";
import { qi, rowsPg } from "./postgres-sql.ts";
import { linkOpensPg, openPostgresDocStore, reading, settings } from "./postgres-store.ts";
import { cloneTrialSchema, dropTrialSchema, makeTrialSchemaName } from "./postgres-trial.ts";
import { NO_LINK } from "./seal.ts";
import { soon } from "./step.ts";
import trailRulesSql from "./trail.pg.rules.sql" with { type: "text" };
import undoRulesSql from "./undo.pg.rules.sql" with { type: "text" };

/** The app as a trial or a Preview has it: its own SQL, how its links are sealed, and whether it has compute. */
export type App = { appSql: string; secret: string; compute: boolean };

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

/** Make an assembly live in a trial's schema, as approving it would. */
export async function tryLive(tx: TransactionSQL, schema: string, app: App, assembly: Who, liveSchema: string) {
  const id = Number(assembly);
  await soon(makeLive(rowsPg(tx), id));
  await forwardPg(tx, id, () => remakeInSchema(tx, schema, app, liveSchema));
  if (app.compute) await settlePg(tx, app.secret);
}

/** Run a transaction in a trial's schema, each statement given `timeoutMs`, on one reserved connection, and release any
 * session advisory locks on exit. */
export async function runInTrial<T>(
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
export async function copyForTrial(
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

/** Try an assembly on a copy of the store, as approving it would, and say what it did. */
export async function testAssemblyPg(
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
    await inTrial((tx) => tryLive(tx, trialSchema, app, assembly, fromSchema));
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
