// Assemblies kept in PostgreSQL (`catboat/postgres`), as `src/building/assemblies.ts` keeps them in SQLite: one written is tried
// in a copy of the app's schema (`trial_…`), a person tries it in a Preview, which has another, and one approved is made
// live in the write's own transaction, for every server there is.
import type { SQL, TransactionSQL } from "bun";

import postgresRef from "../../../.claude/skills/catboat/reference/postgres.md" with { type: "text" };
import type { Instructions, Preview } from "../../features/door/mcp.ts";
import { issuePgPass, verifyPgPass } from "../../features/people/members/postgres/pass.ts";
import type { PostgresRemake } from "../../features/people/members/postgres/postgres.ts";
import { hourly } from "../../runtime/hourly.ts";
import { type Catboat } from "../../runtime/loop.ts";
import { type Socket } from "../../runtime/who/auth.ts";
import { evalAppSql, type PgAppSql } from "../../store/postgres/extras.ts";
import { promotePg } from "../../store/postgres/made.ts";
import type { PostgresDocStore } from "../../store/postgres/postgres.ts";
import { checkIdent, rowsPg } from "../../store/postgres/sql.ts";
import { reading } from "../../store/postgres/transaction.ts";
import { soon } from "../../store/step.ts";
import { logged, No, type Who } from "../../store/store.ts";
import { PREVIEW_MINUTES } from "../preview.ts";
import { approves, CODE_AT, heard, moduleRoutes } from "../serve.ts";
import { approving } from "../sql.ts";
import { served, told, words } from "../words.ts";
import pgGuideMd from "./assemblies.pg.md" with { type: "text" };
import assembliesRulesSql from "./assemblies.pg.rules.sql" with { type: "text" };
import assembliesViewsSql from "./assemblies.pg.sql" with { type: "text" };
import assembliesTablesSql from "./assemblies.pg.tables.sql" with { type: "text" };
import { sweepTrialSchemas } from "./copy.ts";
import { doings, previewingPg, type Serving } from "./preview.ts";
import { fitPg, forwardPg, StepError } from "./sql.ts";
import { testAssemblyPg } from "./trial.ts";

/** A store made before an assembly said what it needs, or held its words in `.md`, holds its code to older names: it is
 * held to those that can. */
async function namedAnew(tx: TransactionSQL) {
  const held = (await tx`
    select conname from pg_constraint where conrelid = 'catboat_assembly_code'::regclass
      and conname in (
        'code name must be like lists.sql, an-item.js or lists.css',
        'code name must be like a.sql, a.js, a.css or a.needs.json'
      )
  `) as { conname: string }[];
  for (const { conname } of held)
    await tx.unsafe(`alter table catboat_assembly_code drop constraint "${conname}",
      add constraint "code name must be like a.sql, a.js, a.css, a.md or a.needs.json"
        check (name is not null and name ~ '^[a-z][a-z0-9.-]*\\.(css|js|sql|md|needs\\.json)$')`);
}

/** A file of the example, its name and its SQL: `a.sql`, a colon, and the SQL fenced. */
const SQL_FILE = /^`([a-z.]+)`[^\n]*:\n\n```sql\n([\s\S]*?)```\n*/gm;
/** What is told on PostgreSQL: that it is, first, and then the same words, each of the example's files in its SQL. */
function inPg(words: string, pg: string) {
  const files = new Map([...pg.matchAll(SQL_FILE)].map(([, name, sql]) => [name, sql!]));
  return `${pg.replace(SQL_FILE, "").trim()}\n\n${words.replace(SQL_FILE, (all, name: string, sql: string) => all.replace(sql, () => files.get(name) ?? sql))}`;
}

const pgWords = {
  instructions: inPg(words.instructions, served(pgGuideMd, "assemblies.pg.md")),
  named: { ...words.named, postgres: served(postgresRef, "postgres") },
} satisfies Instructions;

export type PostgresAssembliesOptions = {
  /** How long one statement may take, in ms, as a draft is tried and in its Preview; as it is approved, four times that
   * (default: 5_000). */
  timeout?: number;
  /** Preview session lifetime in minutes (default: 24 * 60). */
  previewMinutes?: number;
  /** Dedicated Postgres connection logged in as a role with no rights but its own (required for draft SQL). */
  trialSql?: SQL;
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
        logged("trying an assembly, or telling what it did, failed:", e);
      }
    }
    busy = false;
  };
}

/** The app's SQL and the assemblies' around it, and what serves them (`serve`), as `assemblies` is on SQLite, for as many
 * servers as the app has. */
export function postgresAssemblies(
  sql: SQL,
  appSql: PgAppSql,
  {
    schema,
    secret,
    timeout = 5_000,
    previewMinutes = PREVIEW_MINUTES,
    trialSql,
  }: PostgresAssembliesOptions & { schema: string; secret: string },
) {
  checkIdent(schema, "schema");

  const promote = async (tx: TransactionSQL) => {
    const [{ exists }] = (await tx`select to_regclass('catboat_assembly_live') is not null as exists`) as [
      { exists: boolean },
    ];
    if (!exists) return;
    const [ran] = (await tx`select 1 from catboat_forward where name = 'assembly sql runs once'`) as unknown[];
    if (ran) return;
    const rows = (await tx`
      select c.code from catboat_assembly_live l
      join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
      where l.name like '%.sql' order by l.name
    `) as { code: string }[];
    if (rows.length) {
      await promotePg(tx, schema, async () => {
        for (const { code } of rows) if (code.trim()) await tx.unsafe(code);
      });
      await tx`delete from catboat_assembly_live where name like '%.sql'`;
    }
    await tx`
      delete from catboat_assembly_seen where assembly in (
        select id from catboat_assembly where approved is null
          and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name like '%.sql')
      )
    `;
    await tx`
      update catboat_assembly set tested = null, fails = null, trying_until = null
      where approved is null and coalesce(fails, 0) = 0
        and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name like '%.sql')
    `;
    await tx`insert into catboat_forward (name) values ('assembly sql runs once') on conflict do nothing`;
  };

  const composed = async (tx: TransactionSQL) => {
    await tx.unsafe(assembliesTablesSql);
    await tx.unsafe(`alter table catboat_assembly add column if not exists trying_until bigint`);
    await tx`insert into catboat_forward (name) values ('assembly sql runs once') on conflict do nothing`;
    await namedAnew(tx);
    return [await evalAppSql(appSql, tx), assembliesViewsSql, assembliesRulesSql]
      .filter((part) => part.trim())
      .join("\n;\n");
  };

  let join: Preview | undefined;

  return {
    preview: ((agent, id) => join?.(agent, id)) as Preview,
    sql: composed,
    promote,
    words: pgWords,

    /** `compute` is whether the app has it: a trial, a Preview and what an approval changes of the cells are given it. */
    serve(s: Catboat, store: PostgresDocStore, remake: PostgresRemake, compute = false) {
      let stopped = false;
      const goes = () => !stopped && !s.unavailable();
      const doing = doings();
      const app = { remake, secret, compute };
      const serving = { s, sql, trialSql, store, app, timeout, previewMinutes, goes, doing };
      const test = testingPg(serving);
      const previews = previewingPg(serving);
      join = previews.lookup;
      const readPg = reading(sql, store.schema);

      store.around(async (_me, w, run, tx) => {
        if (w.doc !== "assemblies" || w.kind !== "an-assembly" || !approves(w)) return run();
        const key = Number(w.key);
        const make = async () => {
          // what its trial ran on a copy, so given a time to end too: pages wait behind it to write
          await tx.unsafe(`set local statement_timeout = ${4 * timeout}`);
          await tx
            .savepoint((sp) => forwardPg(sp, key, app))
            .catch(async (e: unknown) => {
              if (e instanceof No) throw e;
              const words = await fitPg(tx, store.schema, e);
              throw new No(e instanceof StepError ? words : `its SQL: ${words}`, { cause: e });
            });
        };
        await tx.unsafe(`set local lock_timeout = '10s'`);
        if (!(await soon(approving(rowsPg(tx), key, run, make)))) return;
        // a server trying one tries it on what was live: it is free for whichever server is first
        await tx`update catboat_assembly set trying_until = null where approved is null`;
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
        if (version !== (version = now!.version)) previews.endAll();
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

      // the copies of a server that is gone are taken away: those older than any still in use
      hourly(s, "sweeping orphaned trial schemas", () =>
        sweepTrialSchemas(trialSql ?? sql, { pvMaxAgeMs: (previewMinutes + 60) * 60_000 }),
      );

      s.onStop(async () => {
        stopped = true;
        clearTimeout(freed);
        unwatch();
        previews.stop();
        await doing.end();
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
      const passOf = async (ws: Socket, me: Who) => {
        let held = livePasses.get(ws);
        // a page whose link was replaced since needs one of the new link's
        if (!held || held.until <= Date.now() || held.link !== ws.data.link) {
          const { link } = ws.data;
          endPass(ws);
          held = { ...(await issuePgPass(store, me, link, "code", 24 * 60)), link };
          livePasses.set(ws, held);
          if (ws.readyState !== WebSocket.OPEN) endPass(ws);
        }
        return held.pass;
      };
      s.hear({
        message(ws, m, me) {
          return soon(heard(ws, m, me, { trial: previews.trial, passOf }));
        },
        close(ws) {
          endPass(ws);
          previews.letGo(ws);
        },
      });

      return moduleRoutes(s, {
        holds: async (pass) => !!(await verifyPgPass(store, s, pass, "code")),
        live: (name, version) =>
          readPg(async (tx) => ((await tx.unsafe(CODE_AT, [name, version])) as { code: string }[])[0]?.code),
        tried: previews.tried,
      });
    },
  };
}

postgresAssemblies.words = pgWords;
/** Given to `postgresApp` as its `mcp`, which says whether it has compute. */
postgresAssemblies.told = (compute: boolean) => told(pgWords, compute);
