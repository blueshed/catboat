// A trial of an assembly on PostgreSQL. Its files are checked in a process of their own, as on SQLite
// (`src/building/trial/trial.ts`). Its SQL is tried in the database, where a statement that never ends can be stopped, on a copy of
// the app's schema (`copy.ts`). An app gives a connection for that alone (`trialSql`), whose role can reach nothing but the copy.
//
//   createPostgresTrials  tries each assembly once it is written, by whichever server takes it first
//   testAssemblyPg        one trial, whole
//   copyForTrial          a copy for a trial or a Preview, and the connection that runs SQL there
import type { SQL, TransactionSQL } from "bun";

import { runAsync } from "../../store/in-write.ts";
import { openPostgresDocStore } from "../../store/postgres/postgres.ts";
import { quoteName, rowsPg } from "../../store/postgres/sql.ts";
import { reading, settings } from "../../store/postgres/transaction.ts";
import { type Who } from "../../store/store.ts";
import { logged, No } from "../../store/write.ts";
import { checkNextIsSeen, makeLiveOnCopy } from "../approval.ts";
import type { Files } from "../trial/check-files.ts";
import { changedViews, type Contents, failed, type Outcome, passed } from "../trial/trial-report.ts";
import { runTrial } from "../trial/trial.ts";
import { cloneTrialSchema, dropTrialSchema, makeTrialSchemaName } from "./copy.ts";
import type { Serving } from "./preview.ts";
import { type App, explainPg, migratePg, whatIsRepeatedPg } from "./sql.ts";

/** Answers a function that tries what waits to be tried, one assembly at a time, and ends when none is left. Called again as
 * it goes on, it looks once more before it ends. */
export function createPostgresTrials({ sql, trialSql, store, app, timeout, isServerUp }: Serving) {
  /** Take the next draft for this server alone, until its time is up by the database's clock, which all the servers share. */
  const takeNext = () =>
    store.mutate(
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

  /** Try the next draft, and answer whether there was one. */
  async function tryNext() {
    const [taken] = await takeNext();
    if (!taken || !isServerUp()) return false;
    const { id, draft, version } = taken;
    const { words, fails } = await testAssemblyPg(sql, store.schema, id, { ...app, trialSql, timeoutMs: timeout });
    if (!isServerUp()) return false;
    // written again meanwhile, or the app moved on: this says nothing of it as it now is
    await store.mutate(async (tx) => {
      await tx`
        update catboat_assembly
        set tested = ${words}, fails = ${fails}, trying_until = null
        where id = ${id} and draft = ${draft} and approved is null and tested is null
          and (select coalesce(max(version), 0) from catboat_assembly) = ${version}
      `;
    });
    return true;
  }

  let isBusy = false;
  let isAskedAgain = false;
  return async () => {
    isAskedAgain = true;
    if (isBusy) return;
    isBusy = true;
    while (isAskedAgain && isServerUp()) {
      isAskedAgain = false;
      try {
        while (isServerUp() && (await tryNext()));
      } catch (e) {
        logged("trying an assembly, or telling what it did, failed:", e);
      }
    }
    isBusy = false;
  };
}

async function contentsOf(tx: TransactionSQL, schema: string): Promise<Contents> {
  const tables = (await tx`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind = 'r' and not c.relispartition and c.relname !~ '^catboat_'
    order by c.relname
  `) as { name: string }[];
  const rows = new Map<string, number>();
  for (const { name } of tables) {
    const [count] = (await tx.unsafe(`select count(*)::int as n from ${quoteName(schema)}.${quoteName(name)}`)) as {
      n: number;
    }[];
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

/** The role that a draft's SQL is run as, refused if it could do anything in the database outside its copy. It may have no
 * powers of its own and be in no other role, it may make nothing in the app's schema, and it may use no table of another's,
 * and no function that runs as its owner. What an extension lets everyone use isn't counted. */
async function checkTrialRole(sql: SQL, trialSql: SQL, fromSchema: string): Promise<string> {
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

/** Make an assembly live in a copy, as approving it would in the app's schema. */
export async function applyToCopy(tx: TransactionSQL, copy: string, app: App, assembly: Who) {
  const id = Number(assembly);
  await runAsync(makeLiveOnCopy(rowsPg(tx), id));
  await migratePg(tx, id, app, copy);
}

/** Run a transaction in a copy, where no statement may take longer than `timeoutMs`. It has a connection to itself, which is
 * cleared of any lock that the SQL took for its session. */
export async function runInCopy<T>(
  sql: SQL,
  copy: string,
  timeoutMs: number,
  run: (tx: TransactionSQL) => Promise<T>,
): Promise<T> {
  const connection = await sql.reserve();
  try {
    return await connection.begin(async (tx) => {
      await tx.unsafe(settings(copy, timeoutMs));
      await tx.unsafe(`set local lock_timeout = 1000`);
      return run(tx);
    });
  } finally {
    await Promise.allSettled([connection`select pg_advisory_unlock_all()`]);
    await Promise.allSettled([connection.release()]);
  }
}

/** Copy the app's schema for one assembly, and answer the connection that is to run SQL there: `trialSql`; or the app's own, if
 * there is none, for an assembly that has no SQL. That is asked before anything is copied, and again of the copy, as the
 * draft may be written again in between, and the copy is what is run. */
export async function copyForTrial(
  sql: SQL,
  fromSchema: string,
  copy: string,
  assembly: Who,
  { secret, trialSql }: { secret: string; trialSql?: SQL },
): Promise<SQL> {
  if (trialSql) {
    const trialRole = await checkTrialRole(sql, trialSql, fromSchema);
    await cloneTrialSchema(sql, fromSchema, copy, { secret, trialRole });
    return trialSql;
  }
  const refuseSqlIn = async (schema: string) => {
    const [found] = (await sql.unsafe(
      `select exists (select 1 from ${quoteName(schema)}.catboat_assembly_code
         where assembly = $1 and name like '%.sql' and code ~ '\\S') as has_sql`,
      [Number(assembly)],
    )) as { has_sql: boolean }[];
    if (found!.has_sql) throw new No(TRIAL_SQL_NEEDED);
  };
  await refuseSqlIn(fromSchema);
  await cloneTrialSchema(sql, fromSchema, copy, { secret });
  await refuseSqlIn(copy);
  return sql;
}

/** The app's files that are live, and those that would be with the assembly. */
const filesWith = (sql: SQL, schema: string, assembly: Who, compute: boolean): Promise<Files> =>
  reading(
    sql,
    schema,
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
    };
  });

/** Try an assembly, and say what it did: check its files, and then, on a copy of the app's schema, run its SQL as approving it
 * would, and make the docs and rules once more, as the next start would. */
export async function testAssemblyPg(
  sql: SQL,
  fromSchema: string,
  assembly: Who,
  { trialSql, timeoutMs, ...app }: App & { trialSql?: SQL; timeoutMs: number },
): Promise<Outcome> {
  const { secret, compute } = app;
  const checked = await runTrial(await filesWith(sql, fromSchema, assembly, compute), timeoutMs);
  if (checked.fails) return checked;

  const copy = makeTrialSchemaName("bg");
  try {
    const trial = await copyForTrial(sql, fromSchema, copy, assembly, { secret, trialSql });
    const inCopy = <T>(run: (tx: TransactionSQL) => Promise<T>) => runInCopy(trial, copy, timeoutMs, run);
    // the app as it is comes first, made by the role that runs the draft: it can then replace any view, as it owns them all
    const before = await inCopy(async (tx) => {
      await app.remake(tx, copy);
      return contentsOf(tx, copy);
    });
    await inCopy((tx) => applyToCopy(tx, copy, app, assembly));
    const after = await inCopy(async (tx) => {
      await app.remake(tx, copy);
      const repeated = await whatIsRepeatedPg(tx, copy);
      if (repeated) throw new No(repeated);
      return contentsOf(tx, copy);
    });
    const reading = await healthOf(trial, copy, changedViews(before, after), secret, timeoutMs);
    await inCopy((tx) => runAsync(checkNextIsSeen(rowsPg(tx), "1", Number(assembly))));
    return passed(before, after, checked.words, reading);
  } catch (e) {
    return failed(await explainPg(trialSql ?? sql, copy, e));
  } finally {
    await Promise.allSettled([dropTrialSchema(trialSql ?? sql, copy)]);
  }
}

/** How the docs that an assembly changes are read, in words. */
async function healthOf(sql: SQL, copy: string, views: Set<string>, secret: string, timeoutMs: number) {
  if (!views.size) return "";
  const store = await openPostgresDocStore(sql, { schema: copy, secret, listen: false, timeoutMs });
  try {
    return await store.health(views);
  } finally {
    await store.close();
  }
}
